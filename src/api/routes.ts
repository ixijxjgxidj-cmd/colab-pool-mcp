import {
  normalizeDriveAccessMode,
  normalizeDrivePurpose,
  type RcloneDriveService,
} from "../core/driveService.js";
import { HttpError } from "../core/guards.js";
import { buildPoolOverview } from "../core/poolView.js";
import { sanitizeRemoteName, sanitizeSubpath } from "../core/rclone.js";
import type { ColabReconciler } from "../core/reconciler.js";
import type { ColabScheduler } from "../core/scheduler.js";
import {
  encryptCredentials,
  generatePkcePair,
  getVaultKeyVersion,
  sanitizeErrorMessage,
} from "../crypto/vault.js";
import type { PoolStore } from "../db/store.js";
import type { ColabProvider } from "../providers/types.js";
import {
  newId,
  toPublicAccount,
  type AccountTier,
  type AuthProviderType,
  type DriveOAuthSessionRow,
  type Env,
  type OAuthSessionRow,
} from "../types.js";
import { renderOAuthResultPage } from "../ui/oauthPage.js";
import { requireAdminAuth, requireMcpAuth } from "./auth.js";

const COLAB_OAUTH_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/colaboratory",
  "https://www.googleapis.com/auth/drive.file",
];

const RCLONE_DRIVE_RW_SCOPES = [
  "https://www.googleapis.com/auth/drive",
];

const RCLONE_DRIVE_STRICT_RO_SCOPES = [
  "https://www.googleapis.com/auth/drive.readonly",
];

const GCLOUD_SDK_DRIVE_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/drive",
];

const COLAB_REMOTE_CODE_REDIRECT_URI =
  "https://sdk.cloud.google.com/applicationdefaultauthcode.html";

const GCLOUD_SDK_CODE_REDIRECT_URI =
  "https://sdk.cloud.google.com/authcode.html";

const RCLONE_LOOPBACK_REDIRECT_URI = "http://127.0.0.1:53682/";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function parseBody<T = Record<string, unknown>>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new HttpError(400, "Invalid JSON body", "INVALID_JSON");
  }
}

export interface ApiDependencies {
  store: PoolStore;
  scheduler: ColabScheduler;
  reconciler: ColabReconciler;
  driveService: RcloneDriveService;
  provider: ColabProvider;
  env: Env;
  oauthFetch?: typeof fetch;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c),
  );
}

function resolveOAuthConfig(env: Env, preferredMode?: string): {
  mode: "web_callback" | "colab_public_code" | null;
  clientId: string;
  clientSecret: string;
  webCallbackAvailable: boolean;
  publicCodeAvailable: boolean;
} {
  const webAvailable = Boolean(
    env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET,
  );
  const publicAvailable = Boolean(
    env.COLAB_PUBLIC_OAUTH_CLIENT_ID && env.COLAB_PUBLIC_OAUTH_CLIENT_SECRET,
  );

  if (preferredMode === "web_callback" && webAvailable) {
    return {
      mode: "web_callback",
      clientId: env.GOOGLE_OAUTH_CLIENT_ID!,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      publicCodeAvailable: publicAvailable,
    };
  }
  if (preferredMode === "colab_public_code" && publicAvailable) {
    return {
      mode: "colab_public_code",
      clientId: env.COLAB_PUBLIC_OAUTH_CLIENT_ID!,
      clientSecret: env.COLAB_PUBLIC_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      publicCodeAvailable: publicAvailable,
    };
  }
  if (webAvailable) {
    return {
      mode: "web_callback",
      clientId: env.GOOGLE_OAUTH_CLIENT_ID!,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      publicCodeAvailable: publicAvailable,
    };
  }
  if (publicAvailable) {
    return {
      mode: "colab_public_code",
      clientId: env.COLAB_PUBLIC_OAUTH_CLIENT_ID!,
      clientSecret: env.COLAB_PUBLIC_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      publicCodeAvailable: publicAvailable,
    };
  }
  return {
    mode: null,
    clientId: "",
    clientSecret: "",
    webCallbackAvailable: false,
    publicCodeAvailable: false,
  };
}

/**
 * Resolve OAuth client specifically for Rclone Google Drive.
 * Priority:
 *  1. web_callback (user's own GOOGLE_OAUTH_CLIENT_* -> zero-paste auto-callback to Worker)
 *  2. gcloud_sdk_code (Google Cloud SDK public OAuth client -> Chrome copy-link + authcode.html, ZERO PowerShell!)
 *  3. rclone_loopback (optional custom RCLONE_OAUTH_CLIENT_* -> loopback 127.0.0.1:53682)
 * NEVER falls back to COLAB_PUBLIC_OAUTH_CLIENT_ID because Google blocks full `drive`
 * scope on the Colab CLI public OAuth client ("此应用已被阻止").
 */
function resolveDriveOAuthConfig(env: Env, preferredMode?: string): {
  mode: "web_callback" | "gcloud_sdk_code" | "rclone_loopback" | null;
  clientId: string;
  clientSecret: string;
  webCallbackAvailable: boolean;
  gcloudSdkCodeAvailable: boolean;
  rcloneLoopbackAvailable: boolean;
} {
  const webAvailable = Boolean(
    env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET,
  );
  const gcloudAvailable = Boolean(
    env.GCLOUD_SDK_OAUTH_CLIENT_ID && env.GCLOUD_SDK_OAUTH_CLIENT_SECRET,
  );
  const rcloneAvailable = Boolean(
    env.RCLONE_OAUTH_CLIENT_ID && env.RCLONE_OAUTH_CLIENT_SECRET,
  );

  if (preferredMode === "web_callback" && webAvailable) {
    return {
      mode: "web_callback",
      clientId: env.GOOGLE_OAUTH_CLIENT_ID!,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      gcloudSdkCodeAvailable: gcloudAvailable,
      rcloneLoopbackAvailable: rcloneAvailable,
    };
  }
  if (preferredMode === "gcloud_sdk_code" && gcloudAvailable) {
    return {
      mode: "gcloud_sdk_code",
      clientId: env.GCLOUD_SDK_OAUTH_CLIENT_ID!,
      clientSecret: env.GCLOUD_SDK_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      gcloudSdkCodeAvailable: gcloudAvailable,
      rcloneLoopbackAvailable: rcloneAvailable,
    };
  }
  if (preferredMode === "rclone_loopback" && rcloneAvailable) {
    return {
      mode: "rclone_loopback",
      clientId: env.RCLONE_OAUTH_CLIENT_ID!,
      clientSecret: env.RCLONE_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      gcloudSdkCodeAvailable: gcloudAvailable,
      rcloneLoopbackAvailable: rcloneAvailable,
    };
  }
  if (webAvailable) {
    return {
      mode: "web_callback",
      clientId: env.GOOGLE_OAUTH_CLIENT_ID!,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      gcloudSdkCodeAvailable: gcloudAvailable,
      rcloneLoopbackAvailable: rcloneAvailable,
    };
  }
  if (gcloudAvailable) {
    return {
      mode: "gcloud_sdk_code",
      clientId: env.GCLOUD_SDK_OAUTH_CLIENT_ID!,
      clientSecret: env.GCLOUD_SDK_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      gcloudSdkCodeAvailable: gcloudAvailable,
      rcloneLoopbackAvailable: rcloneAvailable,
    };
  }
  if (rcloneAvailable) {
    return {
      mode: "rclone_loopback",
      clientId: env.RCLONE_OAUTH_CLIENT_ID!,
      clientSecret: env.RCLONE_OAUTH_CLIENT_SECRET!,
      webCallbackAvailable: webAvailable,
      gcloudSdkCodeAvailable: gcloudAvailable,
      rcloneLoopbackAvailable: rcloneAvailable,
    };
  }
  return {
    mode: null,
    clientId: "",
    clientSecret: "",
    webCallbackAvailable: false,
    gcloudSdkCodeAvailable: false,
    rcloneLoopbackAvailable: false,
  };
}

export async function handleApiRequest(
  request: Request,
  url: URL,
  deps: ApiDependencies,
): Promise<Response> {
  const { store, scheduler, reconciler, driveService, provider, env } = deps;
  const oauthFetch = deps.oauthFetch ?? fetch;
  const path = url.pathname;
  const method = request.method.toUpperCase();

  try {
    // Public health probe (no credentials, no account data)
    if (path === "/api/health" && method === "GET") {
      const oauthCfg = resolveOAuthConfig(env);
      const driveOauthCfg = resolveDriveOAuthConfig(env);
      return json({
        status: "ok",
        service: "colab-pool-mcp",
        provider_mode: provider.mode,
        oauth_web_enabled: oauthCfg.webCallbackAvailable,
        oauth_public_code_enabled: oauthCfg.publicCodeAvailable,
        oauth_ready: oauthCfg.mode !== null,
        oauth_default_mode: oauthCfg.mode,
        drive_oauth_web_enabled: driveOauthCfg.webCallbackAvailable,
        drive_oauth_gcloud_enabled: driveOauthCfg.gcloudSdkCodeAvailable,
        drive_oauth_rclone_enabled: driveOauthCfg.rcloneLoopbackAvailable,
        drive_oauth_ready: driveOauthCfg.mode !== null,
        drive_oauth_default_mode: driveOauthCfg.mode,
        direct_colab_api_exec: true,
        timestamp: new Date().toISOString(),
      });
    }

    // Google OAuth2 callback (handles redirect from Chrome for both Colab accounts & Rclone Drives)
    if (path === "/api/oauth/google/callback" && method === "GET") {
      const stateParam = url.searchParams.get("state") ?? "";
      if (stateParam.startsWith("doauth_")) {
        return handleDriveOAuthCallback(url, store, driveService, env, oauthFetch);
      }
      return handleGoogleOAuthCallback(url, store, env, oauthFetch);
    }

    // All other /api/* endpoints require at least MCP_API_KEY or ADMIN_TOKEN
    const authRes = requireMcpAuth(request, env);
    if (authRes instanceof Response) return authRes;
    const isAdmin = authRes === "admin";

    if (path === "/api/pool" && method === "GET") {
      const overview = await buildPoolOverview(store, provider.mode);
      return json(overview);
    }

    if (path === "/api/dispatch-events" && method === "GET") {
      const limit = Number(url.searchParams.get("limit") ?? "50") || 50;
      const rows = await store.listDispatchEvents(limit);
      return json({
        events: rows.map((r) => ({
          ...r,
          allow_paid_fallback: r.allow_paid_fallback === 1,
          attempted_path: JSON.parse(r.attempted_path_json),
        })),
      });
    }

    if (path === "/api/ccu-snapshots" && method === "GET") {
      const limit = Number(url.searchParams.get("limit") ?? "100") || 100;
      const rows = await store.listCcuSnapshots(limit);
      return json({ snapshots: rows });
    }

    if (path === "/api/settings" && method === "GET") {
      return json({ settings: await store.getSettings() });
    }

    if (path === "/api/settings" && method === "PATCH") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const body = await parseBody<Record<string, unknown>>(request);
      const updated = await store.updateSettings({
        small_task_allow_paid_fallback:
          typeof body.small_task_allow_paid_fallback === "boolean"
            ? body.small_task_allow_paid_fallback
            : undefined,
        idle_warning_minutes:
          typeof body.idle_warning_minutes === "number"
            ? body.idle_warning_minutes
            : undefined,
        orphan_auto_reap_paid_gpu_minutes:
          typeof body.orphan_auto_reap_paid_gpu_minutes === "number"
            ? body.orphan_auto_reap_paid_gpu_minutes
            : undefined,
        default_cooldown_minutes:
          typeof body.default_cooldown_minutes === "number"
            ? body.default_cooldown_minutes
            : undefined,
      });
      return json({ settings: updated });
    }

    // Account management (Admin only for write/delete)
    if (path === "/api/accounts" && method === "GET") {
      const overview = await buildPoolOverview(store, provider.mode);
      return json({ accounts: overview.accounts });
    }

    if (path === "/api/accounts" && method === "POST") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const body = await parseBody<Record<string, unknown>>(request);
      const email = String(body.email ?? "").trim();
      const label = String(body.label ?? email.split("@")[0] ?? "").trim();
      const tier: AccountTier = body.tier === "paid" ? "paid" : "free";
      const authProvider: AuthProviderType =
        body.auth_provider === "gcloud_adc" ? "gcloud_adc" : "colab_oauth";
      const creds = (body.credentials ?? {}) as Record<string, unknown>;
      const refreshToken = String(creds.refresh_token ?? "").trim();

      if (!email) throw new HttpError(400, "email is required", "INVALID_INPUT");
      if (!refreshToken) {
        throw new HttpError(
          400,
          "credentials.refresh_token is required",
          "INVALID_INPUT",
        );
      }

      const existing =
        (typeof body.account_id === "string"
          ? await store.getAccountById(body.account_id)
          : null) ?? (await store.getAccountByEmail(email));
      const resolvedAccountId =
        existing?.account_id ??
        (typeof body.account_id === "string" && body.account_id.trim()
          ? body.account_id.trim()
          : newId("acct"));

      // Encrypt using per-account HKDF-SHA256 isolated subkey bound to resolvedAccountId
      const encrypted = await encryptCredentials(
        {
          provider: authProvider,
          refresh_token: refreshToken,
          client_id: creds.client_id ? String(creds.client_id) : undefined,
          client_secret: creds.client_secret ? String(creds.client_secret) : undefined,
          token_uri: creds.token_uri ? String(creds.token_uri) : undefined,
          quota_project_id: creds.quota_project_id
            ? String(creds.quota_project_id)
            : typeof body.quota_project === "string"
              ? body.quota_project
              : undefined,
          email,
        },
        env.VAULT_MASTER_KEY,
        resolvedAccountId,
      );

      const saved = await store.upsertAccount({
        account_id: resolvedAccountId,
        email,
        label,
        tier,
        auth_provider: authProvider,
        encrypted_credentials: encrypted,
        quota_project:
          typeof body.quota_project === "string" ? body.quota_project : null,
        max_cpu_slots:
          typeof body.max_cpu_slots === "number" ? body.max_cpu_slots : undefined,
        max_gpu_slots:
          typeof body.max_gpu_slots === "number" ? body.max_gpu_slots : undefined,
        ccu_balance:
          typeof body.ccu_balance === "number" ? body.ccu_balance : undefined,
        ccu_reserve_floor:
          typeof body.ccu_reserve_floor === "number"
            ? body.ccu_reserve_floor
            : undefined,
        priority: typeof body.priority === "number" ? body.priority : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      });

      return json(
        {
          account: toPublicAccount(saved, {
            activeCpu: 0,
            activeGpu: 0,
            orphaned: 0,
          }),
        },
        201,
      );
    }

    const accountMatch = path.match(/^\/api\/accounts\/([^/]+)$/);
    if (accountMatch) {
      const accountId = decodeURIComponent(accountMatch[1]);
      if (method === "PATCH") {
        const adminDenied = requireAdminAuth(request, env);
        if (adminDenied) return adminDenied;
        const body = await parseBody<Record<string, unknown>>(request);
        const updated = await store.updateAccount(accountId, {
          label: typeof body.label === "string" ? body.label : undefined,
          tier:
            body.tier === "free" || body.tier === "paid"
              ? (body.tier as AccountTier)
              : undefined,
          quota_project:
            body.quota_project === null
              ? null
              : typeof body.quota_project === "string"
                ? body.quota_project
                : undefined,
          max_cpu_slots:
            typeof body.max_cpu_slots === "number" ? body.max_cpu_slots : undefined,
          max_gpu_slots:
            typeof body.max_gpu_slots === "number" ? body.max_gpu_slots : undefined,
          ccu_balance:
            typeof body.ccu_balance === "number" ? body.ccu_balance : undefined,
          ccu_reserve_floor:
            typeof body.ccu_reserve_floor === "number"
              ? body.ccu_reserve_floor
              : undefined,
          cpu_cooldown_until:
            body.cpu_cooldown_until === null
              ? null
              : typeof body.cpu_cooldown_until === "string"
                ? body.cpu_cooldown_until
                : undefined,
          gpu_cooldown_until:
            body.gpu_cooldown_until === null
              ? null
              : typeof body.gpu_cooldown_until === "string"
                ? body.gpu_cooldown_until
                : undefined,
          priority: typeof body.priority === "number" ? body.priority : undefined,
          enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        });
        if (!updated) throw new HttpError(404, `Account ${accountId} not found`, "NOT_FOUND");
        return json({
          account: toPublicAccount(updated, {
            activeCpu: 0,
            activeGpu: 0,
            orphaned: 0,
          }),
        });
      }
      if (method === "DELETE") {
        const adminDenied = requireAdminAuth(request, env);
        if (adminDenied) return adminDenied;
        const deleted = await store.deleteAccount(accountId);
        if (!deleted) throw new HttpError(404, `Account ${accountId} not found`, "NOT_FOUND");
        return json({ deleted: true, account_id: accountId });
      }
    }

    const clearCooldownMatch = path.match(/^\/api\/accounts\/([^/]+)\/clear-cooldown$/);
    if (clearCooldownMatch && method === "POST") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const accountId = decodeURIComponent(clearCooldownMatch[1]);
      const updated = await store.updateAccount(accountId, {
        cpu_cooldown_until: null,
        gpu_cooldown_until: null,
        last_error: null,
      });
      if (!updated) throw new HttpError(404, `Account ${accountId} not found`, "NOT_FOUND");
      return json({
        account: toPublicAccount(updated, {
          activeCpu: 0,
          activeGpu: 0,
          orphaned: 0,
        }),
      });
    }

    // Instance lifecycle endpoints
    if (path === "/api/instances/claim" && method === "POST") {
      const body = await parseBody<Record<string, unknown>>(request);
      const res = await scheduler.claim({
        agent: String(body.agent ?? ""),
        thread_id: body.thread_id ? String(body.thread_id) : undefined,
        task_title: String(body.task_title ?? ""),
        task_size: body.task_size === "large" ? "large" : "small",
        hardware_type: body.hardware_type ? String(body.hardware_type) : undefined,
        high_ram: body.high_ram === true,
        allow_paid_fallback:
          typeof body.allow_paid_fallback === "boolean"
            ? body.allow_paid_fallback
            : undefined,
        session_name: body.session_name ? String(body.session_name) : undefined,
        task_progress: body.task_progress ? String(body.task_progress) : undefined,
      });
      return json(res, 201);
    }

    const heartbeatMatch = path.match(/^\/api\/instances\/([^/]+)\/heartbeat$/);
    if (heartbeatMatch && method === "POST") {
      const instanceId = decodeURIComponent(heartbeatMatch[1]);
      const body = await parseBody<Record<string, unknown>>(request);
      const updated = await scheduler.heartbeat({
        instance_id: instanceId,
        agent: String(body.agent ?? ""),
        task_progress: body.task_progress ? String(body.task_progress) : undefined,
      });
      return json({ instance: updated });
    }

    const releaseMatch = path.match(/^\/api\/instances\/([^/]+)\/release$/);
    if (releaseMatch && method === "POST") {
      const instanceId = decodeURIComponent(releaseMatch[1]);
      const body = await parseBody<Record<string, unknown>>(request);
      const res = await scheduler.release({
        instance_id: instanceId,
        agent: String(body.agent ?? ""),
        note: body.note ? String(body.note) : undefined,
      });
      return json(res);
    }

    const connectionMatch = path.match(/^\/api\/instances\/([^/]+)\/connection$/);
    if (connectionMatch && method === "GET") {
      const instanceId = decodeURIComponent(connectionMatch[1]);
      const agent = url.searchParams.get("agent") ?? "";
      const guide = await scheduler.getConnection({
        instance_id: instanceId,
        agent,
        isAdmin: isAdmin && !agent,
      });
      return json({ connection: guide });
    }

    // Direct Colab Runtime API Execution (Python / Bash) — NO colab-cli required
    const execMatch = path.match(/^\/api\/instances\/([^/]+)\/exec$/);
    if (execMatch && method === "POST") {
      const instanceId = decodeURIComponent(execMatch[1]);
      const body = await parseBody<Record<string, unknown>>(request);
      const res = await scheduler.execCode({
        instance_id: instanceId,
        agent: String(body.agent ?? ""),
        code: String(body.code ?? ""),
        language: body.language === "bash" ? "bash" : "python",
        timeout_seconds:
          typeof body.timeout_seconds === "number" ? body.timeout_seconds : undefined,
        isAdmin: isAdmin && !body.agent,
      });
      return json(res);
    }

    // Direct Colab Runtime API File Operations (List / Read / Write) — NO colab-cli required
    const filesMatch = path.match(/^\/api\/instances\/([^/]+)\/files$/);
    if (filesMatch) {
      const instanceId = decodeURIComponent(filesMatch[1]);
      if (method === "GET") {
        const agent = url.searchParams.get("agent") ?? "";
        const remotePath = url.searchParams.get("path") ?? "/content";
        const readContent = url.searchParams.get("content") === "1";
        if (readContent) {
          const file = await scheduler.readFile({
            instance_id: instanceId,
            agent,
            remote_path: remotePath,
            isAdmin: isAdmin && !agent,
          });
          return json({ file });
        }
        const listing = await scheduler.listFiles({
          instance_id: instanceId,
          agent,
          remote_path: remotePath,
          isAdmin: isAdmin && !agent,
        });
        return json(listing);
      }
      if (method === "PUT" || method === "POST") {
        const body = await parseBody<Record<string, unknown>>(request);
        const written = await scheduler.writeFile({
          instance_id: instanceId,
          agent: String(body.agent ?? ""),
          remote_path: String(body.path ?? body.remote_path ?? ""),
          content: String(body.content ?? ""),
          encoding: body.encoding === "base64" ? "base64" : "utf8",
          isAdmin: isAdmin && !body.agent,
        });
        return json(written);
      }
    }

    // Direct API Rclone Mount / Sync Execution on Colab VM (redeems grant server-side, zero local CLI/PowerShell)
    const driveExecMatch = path.match(/^\/api\/instances\/([^/]+)\/drive-exec$/);
    if (driveExecMatch && method === "POST") {
      const instanceId = decodeURIComponent(driveExecMatch[1]);
      const body = await parseBody<Record<string, unknown>>(request);
      const agent = String(body.agent ?? "");
      const grantId = String(body.grant_id ?? "").trim();
      if (!grantId) {
        throw new HttpError(400, "grant_id is required", "INVALID_INPUT");
      }
      // Validate instance existence, active state, and ownership BEFORE consuming the single-use grant
      await scheduler.assertOwnedActiveInstance(
        instanceId,
        agent,
        "drive_exec",
        isAdmin && !agent,
      );
      const redeemed = await driveService.redeemGrant({
        grant_id: grantId,
        agent,
        isAdmin: isAdmin && !agent,
      });
      const res = await scheduler.executeDriveGrantOnInstance({
        instance_id: instanceId,
        agent,
        grant_id: grantId,
        rclone_conf_ini: redeemed.rclone_conf_ini,
        drive_name: redeemed.drive_name,
        operation: redeemed.operation,
        effective_mode: redeemed.effective_mode,
        resolved_remote_path: redeemed.resolved_remote_path,
        local_path: typeof body.local_path === "string" ? body.local_path : undefined,
        mount_point: typeof body.mount_point === "string" ? body.mount_point : undefined,
        isAdmin: isAdmin && !agent,
      });
      return json(res);
    }

    const adoptMatch = path.match(/^\/api\/instances\/([^/]+)\/adopt$/);
    if (adoptMatch && method === "POST") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const instanceId = decodeURIComponent(adoptMatch[1]);
      const body = await parseBody<Record<string, unknown>>(request);
      const updated = await scheduler.adoptOrphan({
        instance_id: instanceId,
        owner_agent: String(body.owner_agent ?? body.agent ?? ""),
        task_title: body.task_title ? String(body.task_title) : undefined,
        task_progress: body.task_progress ? String(body.task_progress) : undefined,
        owner_thread_id:
          body.owner_thread_id !== undefined
            ? body.owner_thread_id
              ? String(body.owner_thread_id)
              : null
            : undefined,
      });
      return json({ instance: updated });
    }

    const forceTermMatch = path.match(/^\/api\/instances\/([^/]+)\/force-terminate$/);
    if (forceTermMatch && method === "POST") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const instanceId = decodeURIComponent(forceTermMatch[1]);
      let reason: string | undefined;
      try {
        const body = (await request.json()) as Record<string, unknown>;
        reason = body.reason ? String(body.reason) : undefined;
      } catch {
        reason = undefined;
      }
      const res = await scheduler.forceTerminate({ instance_id: instanceId, reason });
      return json(res);
    }

    if (path === "/api/reconcile" && method === "POST") {
      let accountId: string | undefined;
      let refreshCcu = false;
      try {
        const body = (await request.json()) as Record<string, unknown>;
        accountId = body.account_id ? String(body.account_id) : undefined;
        refreshCcu = body.refresh_ccu === true;
      } catch {
        accountId = undefined;
      }
      const report = await reconciler.reconcile(accountId, { refreshCcu });
      return json(report);
    }

    // ---- Rclone Cloud Drive Hub Endpoints ----

    if (path === "/api/drives" && method === "GET") {
      const onlyEnabled = url.searchParams.get("enabled") === "true";
      const accountId = url.searchParams.get("account_id") || undefined;
      const accessModeParam = url.searchParams.get("access_mode");
      const purposeParam = url.searchParams.get("purpose");
      const drives = await driveService.listPublicDrives({
        onlyEnabled,
        accountId,
        accessMode: accessModeParam ? normalizeDriveAccessMode(accessModeParam) : undefined,
        purpose: purposeParam ? normalizeDrivePurpose(purposeParam) : undefined,
      });
      return json({ drives });
    }

    if (path === "/api/drives" && method === "POST") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const body = await parseBody<Record<string, unknown>>(request);
      const accessMode = normalizeDriveAccessMode(body.access_mode, "ro");
      const purpose = normalizeDrivePurpose(body.purpose, "general");

      if (typeof body.rclone_conf_ini === "string" && body.rclone_conf_ini.trim()) {
        const imported = await driveService.importFromIni({
          rclone_conf_ini: body.rclone_conf_ini,
          access_mode: accessMode,
          purpose,
          account_id: typeof body.account_id === "string" && body.account_id.trim() ? body.account_id.trim() : null,
          account_email: typeof body.account_email === "string" && body.account_email.trim() ? body.account_email.trim() : null,
          base_path: typeof body.base_path === "string" ? body.base_path : null,
          notes: typeof body.notes === "string" ? body.notes : "",
          label_prefix: typeof body.label_prefix === "string" ? body.label_prefix : undefined,
          label_override: typeof body.label === "string" ? body.label : undefined,
          priority: typeof body.priority === "number" ? body.priority : 100,
          enabled: typeof body.enabled === "boolean" ? body.enabled : true,
        });
        return json({ imported_count: imported.length, drives: imported, drive: imported[0] }, 201);
      }

      const saved = await driveService.upsertDrive({
        drive_id: typeof body.drive_id === "string" ? body.drive_id : undefined,
        name: String(body.name ?? ""),
        label: typeof body.label === "string" ? body.label : undefined,
        remote_type: typeof body.remote_type === "string" ? body.remote_type : undefined,
        rclone_config:
          body.rclone_config && typeof body.rclone_config === "object"
            ? (body.rclone_config as Record<string, string>)
            : undefined,
        access_mode: accessMode,
        purpose,
        account_id: typeof body.account_id === "string" && body.account_id.trim() ? body.account_id.trim() : null,
        account_email: typeof body.account_email === "string" && body.account_email.trim() ? body.account_email.trim() : null,
        base_path: typeof body.base_path === "string" ? body.base_path : null,
        notes: typeof body.notes === "string" ? body.notes : "",
        priority: typeof body.priority === "number" ? body.priority : 100,
        enabled: typeof body.enabled === "boolean" ? body.enabled : true,
      });
      return json({ imported_count: 1, drives: [saved], drive: saved }, 201);
    }

    if (path === "/api/drives/request" && method === "POST") {
      const body = await parseBody<Record<string, unknown>>(request);
      const plan = await driveService.requestDriveAccess({
        agent: String(body.agent ?? ""),
        operation: String(body.operation ?? "read"),
        drive_id: typeof body.drive_id === "string" ? body.drive_id : undefined,
        drive_name: typeof body.drive_name === "string" ? body.drive_name : undefined,
        purpose: body.purpose ? normalizeDrivePurpose(body.purpose) : undefined,
        account_id: typeof body.account_id === "string" ? body.account_id : undefined,
        instance_id: typeof body.instance_id === "string" ? body.instance_id : undefined,
        thread_id: typeof body.thread_id === "string" ? body.thread_id : undefined,
        target_subpath: typeof body.target_subpath === "string" ? body.target_subpath : undefined,
        local_path: typeof body.local_path === "string" ? body.local_path : undefined,
        mount_point: typeof body.mount_point === "string" ? body.mount_point : undefined,
        purpose_note: typeof body.purpose_note === "string" ? body.purpose_note : undefined,
        isAdmin,
      });
      return json({ plan }, 201);
    }

    const redeemGrantMatch = path.match(/^\/api\/drives\/grants\/([^/]+)\/redeem$/);
    if (redeemGrantMatch && method === "POST") {
      const grantId = decodeURIComponent(redeemGrantMatch[1]);
      let agent = "";
      try {
        const body = (await request.json()) as Record<string, unknown>;
        agent = String(body.agent ?? "");
      } catch {
        agent = "";
      }
      const redeemed = await driveService.redeemGrant({
        grant_id: grantId,
        agent,
        isAdmin: isAdmin && !agent,
      });
      return json(redeemed);
    }

    if (path === "/api/drive-logs" && method === "GET") {
      const limit = Number(url.searchParams.get("limit") ?? "50") || 50;
      const driveId = url.searchParams.get("drive_id") || undefined;
      const logs = await store.listDriveAccessLogs(limit, driveId);
      return json({ logs });
    }

    const driveMatch = path.match(/^\/api\/drives\/([^/]+)$/);
    if (driveMatch) {
      const driveId = decodeURIComponent(driveMatch[1]);
      if (method === "PATCH") {
        const adminDenied = requireAdminAuth(request, env);
        if (adminDenied) return adminDenied;
        const body = await parseBody<Record<string, unknown>>(request);
        const updated = await driveService.updateDrive(driveId, {
          label: typeof body.label === "string" ? body.label : undefined,
          access_mode:
            body.access_mode !== undefined
              ? normalizeDriveAccessMode(body.access_mode)
              : undefined,
          purpose:
            body.purpose !== undefined
              ? normalizeDrivePurpose(body.purpose)
              : undefined,
          account_id:
            body.account_id === null
              ? null
              : typeof body.account_id === "string"
                ? body.account_id
                : undefined,
          account_email:
            body.account_email === null
              ? null
              : typeof body.account_email === "string"
                ? body.account_email
                : undefined,
          base_path:
            body.base_path === null
              ? null
              : typeof body.base_path === "string"
                ? body.base_path
                : undefined,
          notes: typeof body.notes === "string" ? body.notes : undefined,
          priority: typeof body.priority === "number" ? body.priority : undefined,
          enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
          rclone_conf_ini:
            typeof body.rclone_conf_ini === "string" ? body.rclone_conf_ini : undefined,
          rclone_config:
            body.rclone_config && typeof body.rclone_config === "object"
              ? (body.rclone_config as Record<string, string>)
              : undefined,
        });
        return json({ drive: updated });
      }
      if (method === "DELETE") {
        const adminDenied = requireAdminAuth(request, env);
        if (adminDenied) return adminDenied;
        const deleted = await store.deleteDrive(driveId);
        if (!deleted) throw new HttpError(404, `Drive ${driveId} not found`, "DRIVE_NOT_FOUND");
        return json({ deleted: true, drive_id: driveId });
      }
    }

    // Step 1: Generate copyable Google OAuth authorization link (with stateful session + PKCE)
    if (path === "/api/oauth/google/start" && method === "POST") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;

      const body = await parseBody<Record<string, unknown>>(request);
      const preferredMode =
        typeof body.flow_mode === "string" ? body.flow_mode : undefined;
      const oauthCfg = resolveOAuthConfig(env, preferredMode);

      if (!oauthCfg.mode) {
        return json(
          {
            configured: false,
            error:
              "未配置 OAuth Client。请在 Worker 设置 GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET（全自动回调模式）或 COLAB_PUBLIC_OAUTH_CLIENT_ID / COLAB_PUBLIC_OAUTH_CLIENT_SECRET（零配置 Colab 授权码模式）。",
          },
          400,
        );
      }

      const tier: AccountTier = body.tier === "paid" ? "paid" : "free";
      const label = typeof body.label === "string" ? body.label.trim() : "";
      const maxCpu =
        typeof body.max_cpu_slots === "number"
          ? body.max_cpu_slots
          : tier === "paid"
            ? 4
            : 2;
      const maxGpu =
        typeof body.max_gpu_slots === "number"
          ? body.max_gpu_slots
          : tier === "paid"
            ? 2
            : 1;
      const ccuFloor =
        typeof body.ccu_reserve_floor === "number"
          ? body.ccu_reserve_floor
          : tier === "paid"
            ? 10
            : 0;
      const priority =
        typeof body.priority === "number" ? body.priority : 100;
      const quotaProject =
        typeof body.quota_project === "string" && body.quota_project.trim()
          ? body.quota_project.trim()
          : null;

      const pkce = await generatePkcePair();
      const base = (env.PUBLIC_BASE_URL || url.origin).replace(/\/$/, "");
      const redirectUri =
        oauthCfg.mode === "web_callback"
          ? `${base}/api/oauth/google/callback`
          : COLAB_REMOTE_CODE_REDIRECT_URI;

      const session = await store.createOAuthSession({
        flow_mode: oauthCfg.mode,
        tier,
        label: label || null,
        max_cpu_slots: maxCpu,
        max_gpu_slots: maxGpu,
        ccu_reserve_floor: ccuFloor,
        priority,
        quota_project: quotaProject,
        pkce_verifier: pkce.verifier,
        redirect_uri: redirectUri,
        client_id: oauthCfg.clientId,
        ttl_minutes: 15,
      });

      const authUrl = new URL(
        oauthCfg.mode === "colab_public_code"
          ? "https://accounts.google.com/o/oauth2/auth"
          : "https://accounts.google.com/o/oauth2/v2/auth",
      );
      authUrl.searchParams.set("client_id", oauthCfg.clientId);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("access_type", "offline");
      authUrl.searchParams.set("prompt", "consent select_account");
      authUrl.searchParams.set("scope", COLAB_OAUTH_SCOPES.join(" "));
      authUrl.searchParams.set("code_challenge", pkce.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("state", session.session_id);
      if (oauthCfg.mode === "colab_public_code") {
        authUrl.searchParams.set("token_usage", "remote");
      }

      return json({
        configured: true,
        session_id: session.session_id,
        flow_mode: session.flow_mode,
        authorize_url: authUrl.toString(),
        redirect_uri: redirectUri,
        expires_at: session.expires_at,
        auto_callback: session.flow_mode === "web_callback",
        web_callback_available: oauthCfg.webCallbackAvailable,
        public_code_available: oauthCfg.publicCodeAvailable,
      });
    }

    // Step 2a: Poll OAuth session status (for auto-callback mode while user finishes in Chrome)
    const oauthStatusMatch = path.match(/^\/api\/oauth\/google\/sessions\/([^/]+)$/);
    if (oauthStatusMatch && method === "GET") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const sessionId = decodeURIComponent(oauthStatusMatch[1]);
      const session = await store.getOAuthSession(sessionId);
      if (!session) {
        throw new HttpError(404, `OAuth session ${sessionId} not found`, "NOT_FOUND");
      }
      if (session.status === "pending" && Date.parse(session.expires_at) < Date.now()) {
        await store.completeOAuthSession(sessionId, {
          status: "expired",
          error_message: "Authorization link expired after 15 minutes",
        });
        session.status = "expired";
      }
      return json({
        session_id: session.session_id,
        flow_mode: session.flow_mode,
        status: session.status,
        imported_account_id: session.imported_account_id,
        imported_email: session.imported_email,
        imported_label: session.imported_label,
        vault_key_version: session.vault_key_version,
        error_message: session.error_message,
        expires_at: session.expires_at,
        completed_at: session.completed_at,
      });
    }

    // Step 2b: Complete OAuth session by submitting authorization code (for colab_public_code flow)
    const oauthExchangeMatch = path.match(/^\/api\/oauth\/google\/sessions\/([^/]+)\/exchange$/);
    if (oauthExchangeMatch && method === "POST") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const sessionId = decodeURIComponent(oauthExchangeMatch[1]);
      const body = await parseBody<Record<string, unknown>>(request);
      const rawCode = String(body.code ?? "").trim();
      if (!rawCode) {
        throw new HttpError(400, "authorization code is required", "INVALID_INPUT");
      }

      // Allow user to paste either raw code or full callback URL containing ?code=...
      let code = rawCode;
      if (rawCode.startsWith("http://") || rawCode.startsWith("https://")) {
        try {
          const parsedUrl = new URL(rawCode);
          code = parsedUrl.searchParams.get("code") || rawCode;
        } catch {
          code = rawCode;
        }
      }

      const session = await store.getOAuthSession(sessionId);
      if (!session) {
        throw new HttpError(404, `OAuth session ${sessionId} not found`, "NOT_FOUND");
      }
      if (session.status !== "pending") {
        throw new HttpError(
          409,
          `OAuth session already in state=${session.status}`,
          "OAUTH_SESSION_CONSUMED",
        );
      }
      if (Date.parse(session.expires_at) < Date.now()) {
        await store.completeOAuthSession(sessionId, {
          status: "expired",
          error_message: "Authorization session expired",
        });
        throw new HttpError(410, "OAuth session expired; please generate a new link", "OAUTH_EXPIRED");
      }

      const result = await finalizeOAuthCodeExchange(
        session,
        code,
        store,
        env,
        oauthFetch,
      );
      return json({
        status: "completed",
        account: result.publicAccount,
        vault_isolation: result.vaultKeyVersion,
      });
    }

    // ---- Rclone Google Drive OAuth Flow (Copy-link -> Chrome -> Auto-callback / Code exchange) ----

    if (path === "/api/oauth/drive/start" && method === "POST") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;

      const body = await parseBody<Record<string, unknown>>(request);
      const preferredMode =
        typeof body.flow_mode === "string" ? body.flow_mode : undefined;
      const oauthCfg = resolveDriveOAuthConfig(env, preferredMode);

      if (!oauthCfg.mode) {
        return json(
          {
            configured: false,
            error:
              "未配置 Google Drive OAuth Client。请在 Worker 设置 GCLOUD_SDK_OAUTH_CLIENT_ID / GCLOUD_SDK_OAUTH_CLIENT_SECRET（Google Cloud SDK Chrome 授权链接模式，零 PowerShell）或 GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET（全自动回调模式）。",
          },
          400,
        );
      }

      const accessMode = normalizeDriveAccessMode(body.access_mode, "ro");
      // Note: Google Cloud SDK OAuth client only authorizes full `drive` scope (rejects `drive.readonly`),
      // while colab-pool-mcp still enforces strict RO protection at MCP/Grant/rclone --read-only layers.
      const strictRoScope =
        body.strict_ro_scope === true &&
        accessMode === "ro" &&
        oauthCfg.mode !== "gcloud_sdk_code";
      const purpose = normalizeDrivePurpose(body.purpose, "archive");
      const remoteName =
        typeof body.remote_name === "string" && body.remote_name.trim()
          ? sanitizeRemoteName(body.remote_name)
          : null;
      const label = typeof body.label === "string" ? body.label.trim() : "";
      const accountId =
        typeof body.account_id === "string" && body.account_id.trim()
          ? body.account_id.trim()
          : null;
      if (accountId) {
        const linked = await store.getAccountById(accountId);
        if (!linked) {
          throw new HttpError(404, `Linked account ${accountId} not found`, "ACCOUNT_NOT_FOUND");
        }
      }
      const basePath = sanitizeSubpath(typeof body.base_path === "string" ? body.base_path : null) || null;
      const notes = typeof body.notes === "string" ? body.notes : "";
      const quotaProject =
        typeof body.quota_project === "string" && body.quota_project.trim()
          ? body.quota_project.trim()
          : null;
      const priority = typeof body.priority === "number" ? body.priority : 100;

      const pkce = await generatePkcePair();
      const base = (env.PUBLIC_BASE_URL || url.origin).replace(/\/$/, "");
      const redirectUri =
        oauthCfg.mode === "web_callback"
          ? `${base}/api/oauth/google/callback`
          : oauthCfg.mode === "gcloud_sdk_code"
            ? GCLOUD_SDK_CODE_REDIRECT_URI
            : RCLONE_LOOPBACK_REDIRECT_URI;

      const session = await store.createDriveOAuthSession({
        flow_mode: oauthCfg.mode,
        access_mode: accessMode,
        strict_ro_scope: strictRoScope,
        purpose,
        remote_name: remoteName,
        label: label || null,
        account_id: accountId,
        base_path: basePath,
        notes,
        quota_project: quotaProject,
        priority,
        pkce_verifier: pkce.verifier,
        redirect_uri: redirectUri,
        client_id: oauthCfg.clientId,
        ttl_minutes: 15,
      });

      const scopes =
        oauthCfg.mode === "gcloud_sdk_code"
          ? GCLOUD_SDK_DRIVE_SCOPES
          : strictRoScope
            ? RCLONE_DRIVE_STRICT_RO_SCOPES
            : RCLONE_DRIVE_RW_SCOPES;

      const authUrl = new URL(
        oauthCfg.mode === "gcloud_sdk_code"
          ? "https://accounts.google.com/o/oauth2/auth"
          : "https://accounts.google.com/o/oauth2/v2/auth",
      );
      authUrl.searchParams.set("client_id", oauthCfg.clientId);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("access_type", "offline");
      authUrl.searchParams.set("prompt", "consent select_account");
      authUrl.searchParams.set("scope", scopes.join(" "));
      authUrl.searchParams.set("code_challenge", pkce.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("state", session.session_id);
      if (oauthCfg.mode === "gcloud_sdk_code") {
        authUrl.searchParams.set("token_usage", "remote");
      }

      return json({
        configured: true,
        session_id: session.session_id,
        flow_mode: session.flow_mode,
        authorize_url: authUrl.toString(),
        redirect_uri: redirectUri,
        expires_at: session.expires_at,
        auto_callback: session.flow_mode === "web_callback",
        access_mode: session.access_mode,
        strict_ro_scope: session.strict_ro_scope === 1,
        web_callback_available: oauthCfg.webCallbackAvailable,
        gcloud_sdk_code_available: oauthCfg.gcloudSdkCodeAvailable,
        rclone_loopback_available: oauthCfg.rcloneLoopbackAvailable,
      });
    }

    const driveOauthStatusMatch = path.match(/^\/api\/oauth\/drive\/sessions\/([^/]+)$/);
    if (driveOauthStatusMatch && method === "GET") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const sessionId = decodeURIComponent(driveOauthStatusMatch[1]);
      const session = await store.getDriveOAuthSession(sessionId);
      if (!session) {
        throw new HttpError(404, `Drive OAuth session ${sessionId} not found`, "NOT_FOUND");
      }
      if (session.status === "pending" && Date.parse(session.expires_at) < Date.now()) {
        await store.completeDriveOAuthSession(sessionId, {
          status: "expired",
          error_message: "Drive authorization link expired after 15 minutes",
        });
        session.status = "expired";
      }
      return json({
        session_id: session.session_id,
        flow_mode: session.flow_mode,
        status: session.status,
        access_mode: session.access_mode,
        purpose: session.purpose,
        imported_drive_id: session.imported_drive_id,
        imported_drive_name: session.imported_drive_name,
        imported_email: session.imported_email,
        imported_label: session.imported_label,
        vault_key_version: session.vault_key_version,
        error_message: session.error_message,
        expires_at: session.expires_at,
        completed_at: session.completed_at,
      });
    }

    const driveOauthExchangeMatch = path.match(/^\/api\/oauth\/drive\/sessions\/([^/]+)\/exchange$/);
    if (driveOauthExchangeMatch && method === "POST") {
      const adminDenied = requireAdminAuth(request, env);
      if (adminDenied) return adminDenied;
      const sessionId = decodeURIComponent(driveOauthExchangeMatch[1]);
      const body = await parseBody<Record<string, unknown>>(request);
      const rawCode = String(body.code ?? "").trim();
      if (!rawCode) {
        throw new HttpError(400, "authorization code is required", "INVALID_INPUT");
      }

      let code = rawCode;
      if (rawCode.startsWith("http://") || rawCode.startsWith("https://")) {
        try {
          const parsedUrl = new URL(rawCode);
          code = parsedUrl.searchParams.get("code") || rawCode;
        } catch {
          code = rawCode;
        }
      }

      const session = await store.getDriveOAuthSession(sessionId);
      if (!session) {
        throw new HttpError(404, `Drive OAuth session ${sessionId} not found`, "NOT_FOUND");
      }
      if (session.status !== "pending") {
        throw new HttpError(
          409,
          `Drive OAuth session already in state=${session.status}`,
          "OAUTH_SESSION_CONSUMED",
        );
      }
      if (Date.parse(session.expires_at) < Date.now()) {
        await store.completeDriveOAuthSession(sessionId, {
          status: "expired",
          error_message: "Drive authorization session expired",
        });
        throw new HttpError(
          410,
          "Drive OAuth session expired; please generate a new link",
          "OAUTH_EXPIRED",
        );
      }

      const result = await finalizeDriveOAuthCodeExchange(
        session,
        code,
        store,
        driveService,
        env,
        oauthFetch,
      );
      return json({
        status: "completed",
        drive: result.publicDrive,
        vault_isolation: result.vaultKeyVersion,
      });
    }

    return json({ error: `Not Found: ${method} ${path}` }, 404);
  } catch (err) {
    if (err instanceof HttpError) {
      return json(
        {
          error: sanitizeErrorMessage(err.message),
          code: err.code,
          ...(err.details ? { details: err.details } : {}),
        },
        err.status,
      );
    }
    return json(
      {
        error: sanitizeErrorMessage(err),
        code: "INTERNAL_ERROR",
      },
      500,
    );
  }
}

async function finalizeOAuthCodeExchange(
  session: OAuthSessionRow,
  code: string,
  store: PoolStore,
  env: Env,
  oauthFetch: typeof fetch,
) {
  const clientSecret =
    session.flow_mode === "web_callback"
      ? env.GOOGLE_OAUTH_CLIENT_SECRET
      : env.COLAB_PUBLIC_OAUTH_CLIENT_SECRET;

  if (!clientSecret) {
    throw new HttpError(500, "OAuth client_secret not configured on Worker", "OAUTH_MISCONFIGURED");
  }

  const form = new URLSearchParams({
    code,
    client_id: session.client_id,
    client_secret: clientSecret,
    redirect_uri: session.redirect_uri,
    grant_type: "authorization_code",
  });
  if (session.pkce_verifier) {
    form.set("code_verifier", session.pkce_verifier);
  }

  const tokenResp = await oauthFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });

  if (!tokenResp.ok) {
    const errDetail = sanitizeErrorMessage(await tokenResp.text());
    await store.completeOAuthSession(session.session_id, {
      status: "failed",
      error_message: `Token exchange failed (${tokenResp.status}): ${errDetail}`,
    });
    throw new HttpError(
      502,
      `Google OAuth token exchange failed (${tokenResp.status}): ${errDetail}`,
      "OAUTH_EXCHANGE_FAILED",
    );
  }

  const tokenData = (await tokenResp.json()) as {
    access_token?: string;
    refresh_token?: string;
    scope?: string;
  };
  if (!tokenData.refresh_token || !tokenData.access_token) {
    await store.completeOAuthSession(session.session_id, {
      status: "failed",
      error_message: "Google response missing refresh_token (ensure prompt=consent)",
    });
    throw new HttpError(
      400,
      "Google did not return a refresh_token. Please revoke old consent in Google Account Security and authorize again.",
      "MISSING_REFRESH_TOKEN",
    );
  }

  const userResp = await oauthFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const userInfo = userResp.ok
    ? ((await userResp.json()) as { email?: string; name?: string })
    : {};
  const email = (userInfo.email || `google-user-${Date.now()}@unknown.local`).trim();
  const label = session.label?.trim() || email.split("@")[0];

  // Probe live Colab CCU balance via official /tun/m/ccu-info endpoint (best-effort)
  let detectedCcu = 0;
  let detectedTier: AccountTier = session.tier;
  try {
    const colabInfoResp = await oauthFetch("https://colab.research.google.com/tun/m/ccu-info?authuser=0", {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: "application/json",
        "X-Colab-Client-Agent": "colab-cli",
        ...(session.quota_project ? { "X-Goog-User-Project": session.quota_project } : {}),
      },
    });
    if (colabInfoResp.ok) {
      const rawText = (await colabInfoResp.text()).replace(/^\)\]\}'\s*\n?/, "").trim();
      if (rawText) {
        const colabInfo = JSON.parse(rawText) as Record<string, unknown>;
        const bal = Number(
          colabInfo.currentBalance ??
            colabInfo.paidComputeUnitsBalance ??
            colabInfo.computeUnitsBalance ??
            colabInfo.ccuBalance ??
            0,
        );
        if (Number.isFinite(bal)) detectedCcu = bal;
        const subTier = String(colabInfo.subscriptionTier ?? "").toUpperCase();
        if (detectedCcu > 0 || subTier.includes("PRO") || subTier.includes("PAYG")) {
          detectedTier = "paid";
        }
      }
    }
  } catch {
    // Non-fatal: reconciler will sync CCU on next cycle
  }

  const existing = await store.getAccountByEmail(email);
  const resolvedAccountId = existing?.account_id ?? newId("acct");

  // Encrypt all secrets under this account's unique HKDF-SHA256 derived AES-256-GCM subkey
  const encrypted = await encryptCredentials(
    {
      provider: "colab_oauth",
      refresh_token: tokenData.refresh_token,
      client_id: session.client_id,
      client_secret: clientSecret,
      token_uri: "https://oauth2.googleapis.com/token",
      quota_project_id: session.quota_project ?? undefined,
      scopes: tokenData.scope ? tokenData.scope.split(/\s+/) : COLAB_OAUTH_SCOPES,
      email,
    },
    env.VAULT_MASTER_KEY,
    resolvedAccountId,
  );

  const saved = await store.upsertAccount({
    account_id: resolvedAccountId,
    email,
    label,
    tier: detectedTier,
    auth_provider: "colab_oauth",
    encrypted_credentials: encrypted,
    quota_project: session.quota_project,
    max_cpu_slots: session.max_cpu_slots,
    max_gpu_slots: session.max_gpu_slots,
    ccu_balance: detectedCcu,
    ccu_reserve_floor: session.ccu_reserve_floor,
    priority: session.priority,
    enabled: true,
  });

  const vaultKeyVersion = getVaultKeyVersion(saved.encrypted_credentials);

  await store.completeOAuthSession(session.session_id, {
    status: "completed",
    imported_account_id: saved.account_id,
    imported_email: saved.email,
    imported_label: saved.label,
    vault_key_version: vaultKeyVersion,
  });

  return {
    saved,
    vaultKeyVersion,
    publicAccount: toPublicAccount(saved, { activeCpu: 0, activeGpu: 0, orphaned: 0 }),
  };
}

async function handleGoogleOAuthCallback(
  url: URL,
  store: PoolStore,
  env: Env,
  oauthFetch: typeof fetch,
): Promise<Response> {
  const code = url.searchParams.get("code");
  const stateSessionId = url.searchParams.get("state");
  const errParam = url.searchParams.get("error");

  const renderPage = (title: string, detail: string, ok: boolean) =>
    renderOAuthResultPage(title, detail, ok, "COLAB ACCOUNT · VAULT RECEIPT");

  if (errParam) {
    if (stateSessionId) {
      await store.completeOAuthSession(stateSessionId, {
        status: "failed",
        error_message: `Google OAuth denied: ${errParam}`,
      });
    }
    return renderPage("授权已取消或失败", `Google 返回错误：${escapeHtml(errParam)}`, false);
  }

  if (!code || !stateSessionId) {
    return renderPage("回调参数缺失", "缺少 OAuth code 或 state 会话标识，请从控制台重新生成授权链接。", false);
  }

  const session = await store.getOAuthSession(stateSessionId);
  if (!session) {
    return renderPage("授权会话无效", "未找到对应的授权会话或已失效，请返回控制台重新生成链接。", false);
  }
  if (session.status !== "pending") {
    return renderPage(
      "该授权链接已使用",
      `当前状态：${escapeHtml(session.status)}（账号：${escapeHtml(session.imported_email || "-")}）。每个授权链接仅限使用一次。`,
      session.status === "completed",
    );
  }
  if (Date.parse(session.expires_at) < Date.now()) {
    await store.completeOAuthSession(session.session_id, {
      status: "expired",
      error_message: "Authorization link expired",
    });
    return renderPage("授权链接已过期", "该链接已超过 15 分钟有效期，请返回控制台重新生成。", false);
  }

  try {
    const result = await finalizeOAuthCodeExchange(
      session,
      code,
      store,
      env,
      oauthFetch,
    );
    return renderPage(
      "Google 账号已自动加密导入",
      `账号 <strong>${escapeHtml(result.saved.email)}</strong>（标签：${escapeHtml(result.saved.label)}，层级：${result.saved.tier.toUpperCase()}）的全部密钥已使用独立子密钥（<code>${escapeHtml(result.vaultKeyVersion)}</code>）加密存入安全仓。<br/>你可以直接关闭此 Chrome 标签页，控制台将自动刷新显示新账号。`,
      true,
    );
  } catch (err) {
    return renderPage(
      "密钥交换失败",
      escapeHtml(sanitizeErrorMessage(err)),
      false,
    );
  }
}

async function finalizeDriveOAuthCodeExchange(
  session: DriveOAuthSessionRow,
  code: string,
  store: PoolStore,
  driveService: RcloneDriveService,
  env: Env,
  oauthFetch: typeof fetch,
) {
  const clientSecret =
    session.flow_mode === "web_callback"
      ? env.GOOGLE_OAUTH_CLIENT_SECRET
      : session.flow_mode === "gcloud_sdk_code"
        ? env.GCLOUD_SDK_OAUTH_CLIENT_SECRET
        : env.RCLONE_OAUTH_CLIENT_SECRET;

  if (!clientSecret) {
    throw new HttpError(
      500,
      "Drive OAuth client_secret not configured on Worker",
      "OAUTH_MISCONFIGURED",
    );
  }

  const form = new URLSearchParams({
    code,
    client_id: session.client_id,
    client_secret: clientSecret,
    redirect_uri: session.redirect_uri,
    grant_type: "authorization_code",
  });
  if (session.pkce_verifier) {
    form.set("code_verifier", session.pkce_verifier);
  }

  const tokenResp = await oauthFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });

  if (!tokenResp.ok) {
    const errDetail = sanitizeErrorMessage(await tokenResp.text());
    await store.completeDriveOAuthSession(session.session_id, {
      status: "failed",
      error_message: `Token exchange failed (${tokenResp.status}): ${errDetail}`,
    });
    throw new HttpError(
      502,
      `Google OAuth token exchange failed (${tokenResp.status}): ${errDetail}`,
      "OAUTH_EXCHANGE_FAILED",
    );
  }

  const tokenData = (await tokenResp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
    scope?: string;
  };

  if (!tokenData.refresh_token || !tokenData.access_token) {
    await store.completeDriveOAuthSession(session.session_id, {
      status: "failed",
      error_message: "Google response missing refresh_token (ensure prompt=consent)",
    });
    throw new HttpError(
      400,
      "Google did not return a refresh_token. Please revoke previous consent in Google Account Security and authorize again.",
      "MISSING_REFRESH_TOKEN",
    );
  }

  // Query Google email using Drive API itself (requires ONLY Drive scope, zero extra Cloud/OpenID scopes!)
  let email = "";
  try {
    const aboutResp = await oauthFetch(
      "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)",
      { headers: { Authorization: `Bearer ${tokenData.access_token}` } },
    );
    if (aboutResp.ok) {
      const aboutData = (await aboutResp.json()) as {
        user?: { emailAddress?: string; displayName?: string };
      };
      if (aboutData.user?.emailAddress) {
        email = aboutData.user.emailAddress.trim();
      }
    }
  } catch {
    // fallback to userinfo below
  }
  if (!email) {
    const userResp = await oauthFetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const userInfo = userResp.ok
      ? ((await userResp.json()) as { email?: string; name?: string })
      : {};
    email = (userInfo.email || `gdrive-user-${Date.now()}@unknown.local`).trim();
  }
  const emailPrefix = email.split("@")[0].replace(/[^a-zA-Z0-9._-]/g, "_");

  // Auto-link matching Colab account by email if user did not specify an explicit account_id
  let resolvedAccountId = session.account_id;
  if (!resolvedAccountId && email.includes("@")) {
    const matchedAcct = await store.getAccountByEmail(email);
    if (matchedAcct) {
      resolvedAccountId = matchedAcct.account_id;
    }
  }

  const remoteName = session.remote_name?.trim()
    ? sanitizeRemoteName(session.remote_name)
    : sanitizeRemoteName(`gdrive_${emailPrefix}`);
  const label = session.label?.trim() || `Google Drive (${emailPrefix})`;

  const expiryIso = new Date(
    Date.now() + Math.max(60, Number(tokenData.expires_in ?? 3599)) * 1000,
  ).toISOString();
  const rcloneTokenJson = JSON.stringify({
    access_token: tokenData.access_token,
    token_type: tokenData.token_type || "Bearer",
    refresh_token: tokenData.refresh_token,
    expiry: expiryIso,
  });

  const rcloneConfig: Record<string, string> = {
    type: "drive",
    client_id: session.client_id,
    client_secret: clientSecret,
    scope: session.strict_ro_scope === 1 ? "drive.readonly" : "drive",
    token: rcloneTokenJson,
  };
  if (session.quota_project) {
    rcloneConfig.quota_project = session.quota_project;
  }

  const publicDrive = await driveService.upsertDrive({
    name: remoteName,
    label,
    remote_type: "drive",
    rclone_config: rcloneConfig,
    access_mode: session.access_mode,
    purpose: session.purpose,
    account_id: resolvedAccountId,
    account_email: email,
    base_path: session.base_path,
    notes: session.notes,
    priority: session.priority,
    enabled: true,
  });

  await store.completeDriveOAuthSession(session.session_id, {
    status: "completed",
    imported_drive_id: publicDrive.drive_id,
    imported_drive_name: publicDrive.name,
    imported_email: email,
    imported_label: publicDrive.label,
    vault_key_version: publicDrive.vault_isolation,
  });

  return {
    publicDrive,
    vaultKeyVersion: publicDrive.vault_isolation,
  };
}

async function handleDriveOAuthCallback(
  url: URL,
  store: PoolStore,
  driveService: RcloneDriveService,
  env: Env,
  oauthFetch: typeof fetch,
): Promise<Response> {
  const code = url.searchParams.get("code");
  const stateSessionId = url.searchParams.get("state");
  const errParam = url.searchParams.get("error");

  const renderPage = (title: string, detail: string, ok: boolean) =>
    renderOAuthResultPage(title, detail, ok, "RCLONE DRIVE · VAULT RECEIPT");

  if (errParam) {
    if (stateSessionId) {
      await store.completeDriveOAuthSession(stateSessionId, {
        status: "failed",
        error_message: `Google Drive OAuth denied: ${errParam}`,
      });
    }
    return renderPage("网盘授权已取消或失败", `Google 返回错误：${escapeHtml(errParam)}`, false);
  }

  if (!code || !stateSessionId) {
    return renderPage("回调参数缺失", "缺少 OAuth code 或 state 会话标识，请从控制台重新生成网盘授权链接。", false);
  }

  const session = await store.getDriveOAuthSession(stateSessionId);
  if (!session) {
    return renderPage("网盘授权会话无效", "未找到对应的网盘授权会话或已失效，请返回控制台重新生成链接。", false);
  }
  if (session.status !== "pending") {
    return renderPage(
      "该网盘授权链接已使用",
      `当前状态：${escapeHtml(session.status)}（网盘：${escapeHtml(session.imported_drive_name || "-")} / ${escapeHtml(session.imported_email || "-")}）。每个授权链接仅限使用一次。`,
      session.status === "completed",
    );
  }
  if (Date.parse(session.expires_at) < Date.now()) {
    await store.completeDriveOAuthSession(session.session_id, {
      status: "expired",
      error_message: "Drive authorization link expired",
    });
    return renderPage("网盘授权链接已过期", "该链接已超过 15 分钟有效期，请返回控制台重新生成。", false);
  }

  try {
    const result = await finalizeDriveOAuthCodeExchange(
      session,
      code,
      store,
      driveService,
      env,
      oauthFetch,
    );
    const modeLabel = result.publicDrive.access_mode === "rw" ? "可读写 (RW)" : "只读 (RO)";
    return renderPage(
      "Rclone Google Drive 网盘已自动加密导入",
      `网盘 <strong>${escapeHtml(result.publicDrive.label)}</strong>（Remote：<code>${escapeHtml(result.publicDrive.name)}</code>，邮箱：${escapeHtml(result.publicDrive.account_email || "-")}，权限：<strong>${modeLabel}</strong>）的 Rclone 凭据已使用独立子密钥（<code>${escapeHtml(result.vaultKeyVersion)}</code>）加密存入安全仓。<br/>你可以直接关闭此 Chrome 标签页，控制台将自动刷新显示新网盘。`,
      true,
    );
  } catch (err) {
    return renderPage(
      "网盘密钥交换失败",
      escapeHtml(sanitizeErrorMessage(err)),
      false,
    );
  }
}
