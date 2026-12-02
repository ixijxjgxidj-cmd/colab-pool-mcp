import { sanitizeErrorMessage } from "../crypto/vault.js";
import type { HardwareType, StoredCredentials } from "../types.js";
import {
  ColabApiError,
  type AssignRequest,
  type AssignResult,
  type ColabProvider,
  type ProviderAccountContext,
  type RemoteAssignment,
  type RemoteCcuInfo,
  type RuntimeExecOutput,
  type RuntimeExecRequest,
  type RuntimeExecResult,
  type RuntimeFileEntry,
  type RuntimeFileReadResult,
  type RuntimeFileWriteRequest,
  type RuntimeProxyInfo,
} from "./types.js";

/**
 * Direct Google Colab REST + Runtime Proxy API provider.
 * Uses the exact official Colab tunnel endpoints (`colab.research.google.com/tun/m/*`)
 * and talks directly to each assigned VM's Jupyter Server REST & WebSocket API
 * (`runtimeProxyInfo.url` + `X-Colab-Runtime-Proxy-Token`) without invoking `colab-cli`.
 */
const COLAB_TUN_BASE = "https://colab.research.google.com/tun/m";
const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";
const COLAB_CLIENT_AGENT = "colab-cli";

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

interface CachedProxy {
  info: RuntimeProxyInfo;
  expiresAtMs: number;
}

function stripXssiPrefix(text: string): string {
  return text.replace(/^\)\]\}'\s*\n?/, "");
}

function parseJsonWithXssi<T>(raw: string): T {
  const cleaned = stripXssiPrefix(raw).trim();
  if (!cleaned) return {} as T;
  return JSON.parse(cleaned) as T;
}

/**
 * Convert a 32-hex / UUID notebook hash into Colab's 44-char web-safe notebook hash (`nbh`).
 * Matches `uuid_to_web_safe_base64` from Colab tunnel protocol.
 */
export function formatColabNotebookHash(rawHash: string): string {
  const hex = rawHash.replace(/[^0-9a-fA-F]/g, "").toLowerCase();
  if (hex.length >= 32) {
    const uuidFormatted = `${hex.slice(0, 8)}_${hex.slice(8, 12)}_${hex.slice(12, 16)}_${hex.slice(16, 20)}_${hex.slice(20, 32)}`;
    return uuidFormatted + ".".repeat(Math.max(0, 44 - uuidFormatted.length));
  }
  const safe = rawHash.replace(/-/g, "_");
  return safe.length >= 44 ? safe.slice(0, 44) : safe + ".".repeat(44 - safe.length);
}

function mapHardwareToColabParams(hw: HardwareType): {
  variant: "DEFAULT" | "GPU" | "TPU";
  accelerator?: string;
  shape?: "hm";
} {
  switch (hw) {
    case "cpu":
      return { variant: "DEFAULT" };
    case "highmem_cpu":
      return { variant: "DEFAULT", shape: "hm" };
    case "t4":
      return { variant: "GPU", accelerator: "T4" };
    case "l4":
      return { variant: "GPU", accelerator: "L4" };
    case "a100":
      return { variant: "GPU", accelerator: "A100", shape: "hm" };
    case "h100":
      return { variant: "GPU", accelerator: "H100", shape: "hm" };
    case "tpu_v5e1":
      return { variant: "TPU", accelerator: "V5E1" };
    case "tpu_v6e1":
      return { variant: "TPU", accelerator: "V6E1" };
  }
}

function inferHardwareFromRemote(raw: Record<string, unknown>): HardwareType {
  const accel = String(raw.accelerator ?? raw.gpu ?? "").toUpperCase();
  const variant = String(raw.variant ?? "").toUpperCase();
  const shape = String(raw.machineShape ?? raw.shape ?? "").toUpperCase();

  if (accel.includes("H100")) return "h100";
  if (accel.includes("A100")) return "a100";
  if (accel.includes("L4")) return "l4";
  if (accel.includes("T4")) return "t4";
  if (accel.includes("V6E1")) return "tpu_v6e1";
  if (accel.includes("V5E1")) return "tpu_v5e1";
  if (variant === "TPU" || variant === "2") return "tpu_v5e1";
  if (variant === "GPU" || variant === "1") return "t4";
  if (shape.includes("HIGH") || shape === "HM" || shape === "1") return "highmem_cpu";
  return "cpu";
}

function parseRuntimeProxyInfo(raw: unknown): RuntimeProxyInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const url = typeof obj.url === "string" ? obj.url.replace(/\/+$/, "") : "";
  const token = typeof obj.token === "string" ? obj.token : "";
  if (!url || !token) return null;
  const ttl = Number(obj.tokenExpiresInSeconds ?? obj.token_expires_in_seconds ?? 3600);
  return {
    url,
    token,
    token_expires_in_seconds: Number.isFinite(ttl) && ttl > 0 ? ttl : 3600,
  };
}

function toBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function wrapBashInPython(bashScript: string): string {
  const encoded = toBase64Utf8(bashScript);
  return [
    "import base64, subprocess, sys",
    `_script = base64.b64decode(${JSON.stringify(encoded)}).decode("utf-8")`,
    `_proc = subprocess.run(["bash", "-lc", _script], capture_output=True, text=True)`,
    "if _proc.stdout: sys.stdout.write(_proc.stdout)",
    "if _proc.stderr: sys.stderr.write(_proc.stderr)",
    "if _proc.returncode != 0:",
    "    raise RuntimeError(f'Bash command exited with code {_proc.returncode}')",
  ].join("\n");
}

function encodeContentsPath(remotePath: string): string {
  return remotePath
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export class RealColabProvider implements ColabProvider {
  readonly mode = "real" as const;
  private readonly tokenCache = new Map<string, CachedToken>();
  private readonly proxyCache = new Map<string, CachedProxy>();

  constructor(
    private readonly defaultClientId?: string,
    private readonly defaultClientSecret?: string,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  private doFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const fn = this.fetchImpl;
    return fn(input, init);
  }

  private async getAccessToken(account: ProviderAccountContext): Promise<string> {
    const cached = this.tokenCache.get(account.account_id);
    if (cached && cached.expiresAtMs > Date.now() + 60_000) {
      return cached.accessToken;
    }

    const creds: StoredCredentials = account.credentials;
    const clientId = creds.client_id || this.defaultClientId;
    const clientSecret = creds.client_secret || this.defaultClientSecret;
    const tokenUri = creds.token_uri || GOOGLE_TOKEN_URI;

    if (!clientId) {
      throw new ColabApiError(
        "OAuth client_id missing for account refresh",
        401,
        "AUTH_FAILED",
      );
    }

    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: creds.refresh_token,
      client_id: clientId,
    });
    if (clientSecret) {
      body.set("client_secret", clientSecret);
    }

    const resp = await this.doFetch(tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!resp.ok) {
      const errText = sanitizeErrorMessage(await resp.text());
      throw new ColabApiError(
        `OAuth2 token refresh failed (${resp.status}): ${errText}`,
        resp.status === 400 || resp.status === 401 ? 401 : resp.status,
        "AUTH_FAILED",
      );
    }

    const payload = (await resp.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!payload.access_token) {
      throw new ColabApiError("OAuth2 response missing access_token", 401, "AUTH_FAILED");
    }

    const ttlSec = Math.max(60, Number(payload.expires_in ?? 3600));
    this.tokenCache.set(account.account_id, {
      accessToken: payload.access_token,
      expiresAtMs: Date.now() + ttlSec * 1000,
    });
    return payload.access_token;
  }

  private async colabRequest<T>(
    account: ProviderAccountContext,
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const accessToken = await this.getAccessToken(account);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${accessToken}`);
    headers.set("Accept", "application/json");
    headers.set("X-Colab-Client-Agent", COLAB_CLIENT_AGENT);
    if (account.quota_project) {
      headers.set("X-Goog-User-Project", account.quota_project);
    }

    const fullUrl = new URL(`${COLAB_TUN_BASE}${path}`);
    if (!fullUrl.searchParams.has("authuser")) {
      fullUrl.searchParams.set("authuser", "0");
    }

    const resp = await this.doFetch(fullUrl.toString(), {
      ...init,
      headers,
    });
    const text = await resp.text();

    if (resp.status === 401 || resp.status === 403) {
      this.tokenCache.delete(account.account_id);
      throw new ColabApiError(
        `Colab auth rejected (${resp.status}): ${sanitizeErrorMessage(text)}`,
        resp.status,
        "AUTH_FAILED",
      );
    }
    if (resp.status === 400 || resp.status === 412 || resp.status === 429) {
      throw new ColabApiError(
        `Colab quota/slot unavailable (${resp.status}): ${sanitizeErrorMessage(text)}`,
        400,
        "QUOTA_EXCEEDED",
      );
    }
    if (resp.status === 503 || resp.status === 502 || resp.status === 504) {
      throw new ColabApiError(
        `Colab backend temporary error (${resp.status}): ${sanitizeErrorMessage(text)}`,
        503,
        "SERVICE_UNAVAILABLE",
      );
    }
    if (resp.status === 404) {
      throw new ColabApiError(
        `Colab resource not found (404): ${sanitizeErrorMessage(text)}`,
        404,
        "NOT_FOUND",
      );
    }
    if (!resp.ok) {
      throw new ColabApiError(
        `Colab API error (${resp.status}): ${sanitizeErrorMessage(text)}`,
        resp.status,
        "API_ERROR",
      );
    }

    return parseJsonWithXssi<T>(text);
  }

  async getCcuInfo(account: ProviderAccountContext): Promise<RemoteCcuInfo> {
    const data = await this.colabRequest<Record<string, unknown>>(
      account,
      "/ccu-info",
      { method: "GET" },
    );
    const balance = Number(
      data.currentBalance ??
        data.paidComputeUnitsBalance ??
        data.computeUnitsBalance ??
        data.ccuBalance ??
        0,
    );
    const rate = Number(data.consumptionRateHourly ?? 0);
    const assignmentsCount = Number(data.assignmentsCount ?? 0);
    const gpus = Array.isArray(data.eligibleGpus)
      ? data.eligibleGpus.map(String)
      : [];
    return {
      ccu_balance: Number.isFinite(balance) ? balance : 0,
      consumption_rate_hourly: Number.isFinite(rate) ? rate : 0,
      assignments_count: Number.isFinite(assignmentsCount) ? assignmentsCount : 0,
      eligible_gpus: gpus,
      subscription_tier:
        typeof data.subscriptionTier === "string" ? data.subscriptionTier : undefined,
    };
  }

  async listAssignments(account: ProviderAccountContext): Promise<RemoteAssignment[]> {
    const data = await this.colabRequest<Record<string, unknown>>(
      account,
      "/assignments",
      { method: "GET" },
    );
    const items = Array.isArray(data.assignments)
      ? (data.assignments as Record<string, unknown>[])
      : [];

    const nowMs = Date.now();
    return items
      .map((item): RemoteAssignment | null => {
        const endpointId = String(item.endpoint ?? item.endpointId ?? "");
        if (!endpointId) return null;
        const proxyInfo = parseRuntimeProxyInfo(item.runtimeProxyInfo);
        if (proxyInfo) {
          this.proxyCache.set(`${account.account_id}:${endpointId}`, {
            info: proxyInfo,
            expiresAtMs: nowMs + Math.max(60, proxyInfo.token_expires_in_seconds - 60) * 1000,
          });
        }
        return {
          endpoint_id: endpointId,
          notebook_hash: String(item.nbh ?? item.notebookHash ?? ""),
          hardware_type: inferHardwareFromRemote(item),
          accelerator: item.accelerator ? String(item.accelerator) : null,
          cpu_model: item.cpuModel ? String(item.cpuModel) : null,
          variant: item.variant !== undefined ? String(item.variant) : undefined,
          runtime_proxy_info: proxyInfo,
        };
      })
      .filter((x): x is RemoteAssignment => x !== null);
  }

  async assign(
    account: ProviderAccountContext,
    request: AssignRequest,
  ): Promise<AssignResult> {
    const mapped = mapHardwareToColabParams(request.hardware_type);
    const nbh = formatColabNotebookHash(request.notebook_hash);
    const params = new URLSearchParams({
      nbh,
      variant: mapped.variant,
    });
    if (mapped.accelerator) {
      params.set("accelerator", mapped.accelerator);
    }
    if (mapped.shape) {
      params.set("shape", mapped.shape);
    }

    // Step 1: GET /tun/m/assign to obtain XSRF token or existing assignment
    const probe = await this.colabRequest<Record<string, unknown>>(
      account,
      `/assign?${params.toString()}`,
      { method: "GET" },
    );

    if (probe.endpoint) {
      const proxyInfo = parseRuntimeProxyInfo(probe.runtimeProxyInfo);
      if (proxyInfo) {
        this.proxyCache.set(`${account.account_id}:${String(probe.endpoint)}`, {
          info: proxyInfo,
          expiresAtMs:
            Date.now() + Math.max(60, proxyInfo.token_expires_in_seconds - 60) * 1000,
        });
      }
      return {
        endpoint_id: String(probe.endpoint),
        notebook_hash: nbh,
        hardware_type: request.hardware_type,
        accelerator: mapped.accelerator ?? null,
        cpu_model: probe.cpuModel ? String(probe.cpuModel) : null,
        runtime_proxy_info: proxyInfo,
      };
    }

    const xsrfToken = String(probe.token ?? "");
    const headers: Record<string, string> = {};
    if (xsrfToken) {
      headers["X-Goog-Colab-Token"] = xsrfToken;
    }

    // Step 2: POST /tun/m/assign to allocate runtime
    const assigned = await this.colabRequest<Record<string, unknown>>(
      account,
      `/assign?${params.toString()}`,
      {
        method: "POST",
        headers,
      },
    );

    if (!assigned.endpoint) {
      const outcome = String(assigned.outcome ?? "UNKNOWN");
      if (outcome.includes("QUOTA") || outcome.includes("DENYLIST") || outcome.includes("TOO_MANY")) {
        throw new ColabApiError(`Colab assign denied: ${outcome}`, 400, "QUOTA_EXCEEDED");
      }
      throw new ColabApiError(
        `Colab assign did not return endpoint (${outcome})`,
        503,
        "SERVICE_UNAVAILABLE",
      );
    }

    const proxyInfo = parseRuntimeProxyInfo(assigned.runtimeProxyInfo);
    if (proxyInfo) {
      this.proxyCache.set(`${account.account_id}:${String(assigned.endpoint)}`, {
        info: proxyInfo,
        expiresAtMs:
          Date.now() + Math.max(60, proxyInfo.token_expires_in_seconds - 60) * 1000,
      });
    }

    return {
      endpoint_id: String(assigned.endpoint),
      notebook_hash: nbh,
      hardware_type: request.hardware_type,
      accelerator: mapped.accelerator ?? null,
      cpu_model: assigned.cpuModel ? String(assigned.cpuModel) : "Intel Xeon",
      runtime_proxy_info: proxyInfo,
    };
  }

  async unassign(account: ProviderAccountContext, endpointId: string): Promise<void> {
    this.proxyCache.delete(`${account.account_id}:${endpointId}`);
    const probe = await this.colabRequest<Record<string, unknown>>(
      account,
      `/unassign/${encodeURIComponent(endpointId)}`,
      { method: "GET" },
    );
    const xsrfToken = String(probe.token ?? "");
    const headers: Record<string, string> = {};
    if (xsrfToken) {
      headers["X-Goog-Colab-Token"] = xsrfToken;
    }
    await this.colabRequest<Record<string, unknown>>(
      account,
      `/unassign/${encodeURIComponent(endpointId)}`,
      { method: "POST", headers },
    );
  }

  async getRuntimeProxyInfo(
    account: ProviderAccountContext,
    endpointId: string,
  ): Promise<RuntimeProxyInfo> {
    const cacheKey = `${account.account_id}:${endpointId}`;
    const cached = this.proxyCache.get(cacheKey);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.info;
    }

    const assignments = await this.listAssignments(account);
    const matched = assignments.find((a) => a.endpoint_id === endpointId);
    if (!matched || !matched.runtime_proxy_info) {
      throw new ColabApiError(
        `Runtime proxy info unavailable for endpoint ${endpointId} (instance may have terminated on Colab backend)`,
        404,
        "NOT_FOUND",
      );
    }
    return matched.runtime_proxy_info;
  }

  private async runtimeRequest(
    proxy: RuntimeProxyInfo,
    apiPath: string,
    init: RequestInit = {},
    cacheKey?: string,
  ): Promise<Response> {
    const url = new URL(`${proxy.url}${apiPath}`);
    url.searchParams.set("authuser", "0");
    url.searchParams.set("colab-runtime-proxy-token", proxy.token);

    const headers = new Headers(init.headers);
    headers.set("X-Colab-Client-Agent", COLAB_CLIENT_AGENT);
    headers.set("X-Colab-Runtime-Proxy-Token", proxy.token);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }

    const resp = await this.doFetch(url.toString(), { ...init, headers });
    if (!resp.ok) {
      if ((resp.status === 401 || resp.status === 403) && cacheKey) {
        this.proxyCache.delete(cacheKey);
      }
      const txt = sanitizeErrorMessage(await resp.text());
      throw new ColabApiError(
        `Colab Runtime API error (${resp.status}) on ${apiPath}: ${txt}`,
        resp.status,
        resp.status === 404 ? "NOT_FOUND" : resp.status === 401 || resp.status === 403 ? "AUTH_FAILED" : "API_ERROR",
      );
    }
    return resp;
  }

  private async ensureKernelId(
    proxy: RuntimeProxyInfo,
    cacheKey?: string,
  ): Promise<string> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const listResp = await this.runtimeRequest(proxy, "/api/kernels", { method: "GET" }, cacheKey);
        const kernels = (await listResp.json()) as Array<{ id?: string; execution_state?: string }>;
        const existing = kernels.find((k) => k.id && k.execution_state !== "dead");
        if (existing?.id) return existing.id;

        const createResp = await this.runtimeRequest(
          proxy,
          "/api/kernels",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "python3" }),
          },
          cacheKey,
        );
        const created = (await createResp.json()) as { id?: string };
        if (!created.id) {
          throw new ColabApiError("Colab runtime failed to start python3 kernel", 500, "API_ERROR");
        }
        return created.id;
      } catch (err) {
        lastError = err;
        const retryable =
          err instanceof ColabApiError &&
          (err.status === 502 || err.status === 503 || err.status === 504 || err.status === 500);
        if (!retryable || attempt >= 2) throw err;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new ColabApiError("Failed to ensure Colab kernel", 502, "SERVICE_UNAVAILABLE");
  }

  private decodeJupyterWsMessage(data: unknown): Record<string, unknown> | null {
    if (typeof data === "string") {
      return JSON.parse(data) as Record<string, unknown>;
    }
    const bytes =
      data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : null;
    if (!bytes || bytes.byteLength === 0) return null;

    // Plain UTF-8 JSON sent in a binary frame
    if (bytes[0] === 0x7b /* '{' */) {
      return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    }

    // Jupyter default binary WebSocket protocol:
    // [uint32_be nbufs][uint32_be offset_0]...[uint32_be offset_(nbufs-1)][json_bytes][buf1...]
    if (bytes.byteLength >= 12) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const nbufs = view.getUint32(0, false);
      if (nbufs >= 1 && 4 * (nbufs + 1) <= bytes.byteLength) {
        const jsonStart = view.getUint32(4, false);
        const jsonStop = nbufs >= 2 ? view.getUint32(8, false) : bytes.byteLength;
        if (jsonStart >= 4 * (nbufs + 1) && jsonStart <= jsonStop && jsonStop <= bytes.byteLength) {
          return JSON.parse(
            new TextDecoder().decode(bytes.subarray(jsonStart, jsonStop)),
          ) as Record<string, unknown>;
        }
      }
    }

    // Fallback: try raw UTF-8 decode
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  }

  async execCode(
    account: ProviderAccountContext,
    request: RuntimeExecRequest,
  ): Promise<RuntimeExecResult> {
    const startMs = Date.now();
    const cacheKey = `${account.account_id}:${request.endpoint_id}`;
    const proxy = await this.getRuntimeProxyInfo(account, request.endpoint_id);
    const kernelId = await this.ensureKernelId(proxy, cacheKey);

    const pythonCode =
      request.language === "bash" ? wrapBashInPython(request.code) : request.code;
    const timeoutMs = Math.min(Math.max((request.timeout_seconds ?? 60) * 1000, 1000), 180_000);

    const sessionId = crypto.randomUUID();
    const executeMsgId = crypto.randomUUID();

    // Connect directly to Jupyter Kernel WebSocket channel via Cloudflare Workers outbound WebSocket fetch
    const wsUrl = new URL(`${proxy.url}/api/kernels/${encodeURIComponent(kernelId)}/channels`);
    wsUrl.searchParams.set("session_id", sessionId);
    wsUrl.searchParams.set("authuser", "0");
    wsUrl.searchParams.set("colab-runtime-proxy-token", proxy.token);

    const upgradeResp = await this.doFetch(wsUrl.toString(), {
      method: "GET",
      headers: {
        Upgrade: "websocket",
        "X-Colab-Client-Agent": COLAB_CLIENT_AGENT,
        "X-Colab-Runtime-Proxy-Token": proxy.token,
      },
    });

    const ws = (upgradeResp as unknown as { webSocket?: WebSocket }).webSocket;
    if (!ws) {
      if (upgradeResp.status === 401 || upgradeResp.status === 403) {
        this.proxyCache.delete(cacheKey);
      }
      throw new ColabApiError(
        `Colab Runtime kernel WebSocket upgrade failed (HTTP ${upgradeResp.status})`,
        upgradeResp.status >= 400 ? upgradeResp.status : 502,
        upgradeResp.status === 401 || upgradeResp.status === 403 ? "AUTH_FAILED" : "SERVICE_UNAVAILABLE",
      );
    }

    (ws as unknown as { accept: () => void }).accept();

    const outputs: RuntimeExecOutput[] = [];
    let stdout = "";
    let stderr = "";
    let status: "ok" | "error" = "ok";

    const buildJupyterMsg = (
      msgType: string,
      msgId: string,
      content: Record<string, unknown>,
      channel = "shell",
    ) =>
      JSON.stringify({
        header: {
          msg_id: msgId,
          username: "colab-pool-mcp",
          session: sessionId,
          date: new Date().toISOString(),
          msg_type: msgType,
          version: "5.3",
        },
        msg_id: msgId,
        msg_type: msgType,
        parent_header: {},
        metadata: {},
        content,
        buffers: [],
        channel,
      });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let sawExecuteReply = false;
      let sawIdle = false;
      let executeSent = false;
      let readyProbeTimer: ReturnType<typeof setInterval> | null = null;
      const probeIds = new Set<string>();
      const seenMsgTypes: string[] = [];

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (readyProbeTimer) {
          clearInterval(readyProbeTimer);
          readyProbeTimer = null;
        }
        try {
          ws.close(1000, "done");
        } catch {
          // ignore close errors
        }
        if (err) reject(err);
        else resolve();
      };

      const sendExecuteRequest = () => {
        if (executeSent || settled) return;
        executeSent = true;
        if (readyProbeTimer) {
          clearInterval(readyProbeTimer);
          readyProbeTimer = null;
        }
        ws.send(
          buildJupyterMsg("execute_request", executeMsgId, {
            code: pythonCode,
            silent: false,
            store_history: true,
            user_expressions: {},
            allow_stdin: false,
            stop_on_error: true,
          }),
        );
      };

      const sendKernelInfoProbe = () => {
        if (executeSent || settled) return;
        const probeId = crypto.randomUUID();
        probeIds.add(probeId);
        try {
          ws.send(buildJupyterMsg("kernel_info_request", probeId, {}));
        } catch {
          // ignore if closing
        }
      };

      const timer = setTimeout(() => {
        const diag = `execute_sent=${executeSent}, saw_reply=${sawExecuteReply}, saw_idle=${sawIdle}, seen=${seenMsgTypes.slice(-8).join(",") || "none"}`;
        finish(
          new ColabApiError(
            `Colab runtime execution timed out after ${Math.round(timeoutMs / 1000)}s (${diag})`,
            504,
            "SERVICE_UNAVAILABLE",
          ),
        );
      }, timeoutMs);

      ws.addEventListener("error", () => {
        finish(new ColabApiError("Colab kernel WebSocket error", 502, "SERVICE_UNAVAILABLE"));
      });

      ws.addEventListener("close", (ev) => {
        if (settled) return;
        if (sawExecuteReply && sawIdle) {
          finish();
        } else {
          const closeCode = typeof (ev as CloseEvent)?.code === "number" ? (ev as CloseEvent).code : 1006;
          const diag = `execute_sent=${executeSent}, saw_reply=${sawExecuteReply}, saw_idle=${sawIdle}, seen=${seenMsgTypes.slice(-8).join(",") || "none"}`;
          finish(
            new ColabApiError(
              `Colab kernel WebSocket closed prematurely (code=${closeCode}) before execution completed (${diag})`,
              502,
              "SERVICE_UNAVAILABLE",
            ),
          );
        }
      });

      ws.addEventListener("message", (event) => {
        try {
          const msg = this.decodeJupyterWsMessage(event.data) as {
            msg_type?: string;
            header?: { msg_type?: string; msg_id?: string };
            parent_header?: { msg_id?: string };
            content?: Record<string, unknown>;
          } | null;
          if (!msg) return;

          const msgType = msg.msg_type ?? msg.header?.msg_type ?? "";
          const parentId = msg.parent_header?.msg_id ?? "";
          const content = msg.content ?? {};
          if (msgType) {
            seenMsgTypes.push(
              msgType === "status"
                ? `status:${String(content.execution_state ?? "")}`
                : msgType,
            );
          }

          // Detect kernel death / restart broadcast
          if (
            msgType === "status" &&
            (content.execution_state === "dead" || content.execution_state === "restarting")
          ) {
            finish(
              new ColabApiError(
                `Colab kernel entered state '${String(content.execution_state)}' before execution completed`,
                502,
                "SERVICE_UNAVAILABLE",
              ),
            );
            return;
          }

          // Once kernel responds to kernel_info_request (or announces idle/starting->idle),
          // its ZMQ shell & iopub channels are live — now send execute_request.
          if (!executeSent) {
            if (
              (msgType === "kernel_info_reply" && probeIds.has(parentId)) ||
              (msgType === "status" && content.execution_state === "idle")
            ) {
              sendExecuteRequest();
            }
            return;
          }

          if (parentId !== executeMsgId) return;

          if (msgType === "stream") {
            const streamName = content.name === "stderr" ? "stderr" : "stdout";
            const text = String(content.text ?? "");
            if (streamName === "stderr") stderr += text;
            else stdout += text;
            outputs.push({ output_type: "stream", name: streamName, text });
          } else if (msgType === "execute_result" || msgType === "display_data") {
            const dataObj = (content.data ?? {}) as Record<string, unknown>;
            const plain = dataObj["text/plain"] ? String(dataObj["text/plain"]) : "";
            if (plain) stdout += (stdout && !stdout.endsWith("\n") ? "\n" : "") + plain + "\n";
            outputs.push({ output_type: msgType, text: plain });
          } else if (msgType === "error") {
            status = "error";
            const ename = String(content.ename ?? "Error");
            const evalue = String(content.evalue ?? "");
            const traceback = Array.isArray(content.traceback)
              ? content.traceback.map(String)
              : [];
            stderr += `${ename}: ${evalue}\n`;
            outputs.push({ output_type: "error", ename, evalue, traceback });
          } else if (msgType === "execute_reply") {
            sawExecuteReply = true;
            if (content.status === "error") status = "error";
          } else if (msgType === "status" && content.execution_state === "idle") {
            sawIdle = true;
          }

          if (sawExecuteReply && sawIdle) {
            finish();
          }
        } catch {
          // ignore unparseable frames
        }
      });

      // Probe kernel readiness first (mirrors jupyter_kernel_client.wait_for_ready)
      // so newly-started Colab kernels do not silently drop execute_request while booting.
      sendKernelInfoProbe();
      readyProbeTimer = setInterval(sendKernelInfoProbe, 1000);
    });

    return {
      status,
      stdout,
      stderr,
      outputs,
      kernel_id: kernelId,
      duration_ms: Date.now() - startMs,
    };
  }

  async writeFile(
    account: ProviderAccountContext,
    request: RuntimeFileWriteRequest,
  ): Promise<{ path: string; bytes: number }> {
    const cacheKey = `${account.account_id}:${request.endpoint_id}`;
    const proxy = await this.getRuntimeProxyInfo(account, request.endpoint_id);
    const cleanPath = request.remote_path.replace(/^\/+/, "");
    const b64 =
      request.encoding === "base64" ? request.content : toBase64Utf8(request.content);
    const filename = cleanPath.split("/").pop() || "file";

    await this.runtimeRequest(
      proxy,
      `/api/contents/${encodeContentsPath(cleanPath)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: filename,
          path: cleanPath,
          type: "file",
          format: "base64",
          content: b64,
        }),
      },
      cacheKey,
    );

    const bytes = Math.floor((b64.replace(/=+$/, "").length * 3) / 4);
    return { path: `/${cleanPath}`, bytes };
  }

  async readFile(
    account: ProviderAccountContext,
    endpointId: string,
    remotePath: string,
  ): Promise<RuntimeFileReadResult> {
    const cacheKey = `${account.account_id}:${endpointId}`;
    const proxy = await this.getRuntimeProxyInfo(account, endpointId);
    const cleanPath = remotePath.replace(/^\/+/, "");
    const resp = await this.runtimeRequest(
      proxy,
      `/api/contents/${encodeContentsPath(cleanPath)}?content=1`,
      { method: "GET" },
      cacheKey,
    );
    const data = (await resp.json()) as {
      path?: string;
      type?: string;
      format?: "text" | "base64" | "json";
      content?: unknown;
      size?: number | null;
    };
    return {
      path: `/${String(data.path ?? cleanPath).replace(/^\/+/, "")}`,
      type: String(data.type ?? "file"),
      format: data.format === "base64" ? "base64" : data.format === "json" ? "json" : "text",
      content:
        typeof data.content === "string"
          ? data.content
          : JSON.stringify(data.content ?? "", null, 2),
      size: data.size ?? null,
    };
  }

  async listFiles(
    account: ProviderAccountContext,
    endpointId: string,
    remotePath = "/content",
  ): Promise<RuntimeFileEntry[]> {
    const cacheKey = `${account.account_id}:${endpointId}`;
    const proxy = await this.getRuntimeProxyInfo(account, endpointId);
    const cleanPath = remotePath.replace(/^\/+/, "");
    const resp = await this.runtimeRequest(
      proxy,
      `/api/contents/${encodeContentsPath(cleanPath)}`,
      { method: "GET" },
      cacheKey,
    );
    const data = (await resp.json()) as {
      type?: string;
      content?: Array<{
        name?: string;
        path?: string;
        type?: string;
        size?: number | null;
        last_modified?: string | null;
      }>;
    };
    const items = Array.isArray(data.content) ? data.content : [];
    return items.map((item) => ({
      name: String(item.name ?? ""),
      path: `/${String(item.path ?? "").replace(/^\/+/, "")}`,
      type:
        item.type === "directory"
          ? "directory"
          : item.type === "notebook"
            ? "notebook"
            : "file",
      size: item.size ?? null,
      last_modified: item.last_modified ?? null,
    }));
  }
}
