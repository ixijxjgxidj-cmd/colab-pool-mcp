import { isGpuOrTpuHardware, newId, type HardwareType } from "../types.js";
import {
  ColabApiError,
  type AssignRequest,
  type AssignResult,
  type ColabProvider,
  type ProviderAccountContext,
  type RemoteAssignment,
  type RemoteCcuInfo,
  type RuntimeExecRequest,
  type RuntimeExecResult,
  type RuntimeFileEntry,
  type RuntimeFileReadResult,
  type RuntimeFileWriteRequest,
  type RuntimeProxyInfo,
} from "./types.js";

export type MockFaultRule =
  | { type: "http_400"; remaining?: number; message?: string }
  | {
      type: "http_503_implicit_create";
      remaining?: number;
      message?: string;
    }
  | {
      type: "http_503_hard_fail";
      remaining?: number;
      message?: string;
    }
  | {
      type: "auth_failed";
      remaining?: number;
      message?: string;
    }
  | {
      type: "unassign_stuck";
      endpoint_id?: string;
      remaining?: number;
    };

export interface MockAccountRuntimeState {
  ccu_balance: number;
  eligible_gpus: string[];
  assignments: RemoteAssignment[];
  faults: MockFaultRule[];
}

function defaultAcceleratorFor(hw: HardwareType): string | null {
  switch (hw) {
    case "t4":
      return "NVIDIA T4";
    case "l4":
      return "NVIDIA L4";
    case "a100":
      return "NVIDIA A100-SXM4-40GB";
    case "h100":
      return "NVIDIA H100-80GB";
    case "tpu_v5e1":
      return "TPU v5e-1";
    case "tpu_v6e1":
      return "TPU v6e-1";
    default:
      return null;
  }
}

function defaultCpuFor(hw: HardwareType): string {
  return hw === "highmem_cpu"
    ? "Intel Xeon 8 vCPU / 51GB RAM"
    : "Intel Xeon 2 vCPU / 12.7GB RAM";
}

function ccuBurnPerAssign(hw: HardwareType): number {
  switch (hw) {
    case "cpu":
      return 0.08;
    case "highmem_cpu":
      return 0.25;
    case "t4":
      return 1.96;
    case "l4":
      return 4.82;
    case "a100":
      return 11.77;
    case "h100":
      return 18.5;
    case "tpu_v5e1":
      return 3.2;
    case "tpu_v6e1":
      return 6.4;
  }
}

export class MockColabProvider implements ColabProvider {
  readonly mode = "mock" as const;
  private readonly accounts = new Map<string, MockAccountRuntimeState>();
  private readonly mockFiles = new Map<string, Map<string, string>>();
  public readonly execHistory: Array<{
    account_id: string;
    endpoint_id: string;
    language: "python" | "bash";
    code: string;
  }> = [];
  public readonly callLog: Array<{
    op:
      | "getCcuInfo"
      | "listAssignments"
      | "assign"
      | "unassign"
      | "execCode"
      | "writeFile"
      | "readFile"
      | "listFiles";
    account_id: string;
    detail?: string;
  }> = [];

  private ensureAccount(account: ProviderAccountContext): MockAccountRuntimeState {
    let state = this.accounts.get(account.account_id);
    if (!state) {
      state = {
        ccu_balance: account.tier === "paid" ? 100 : 0,
        eligible_gpus:
          account.tier === "paid" ? ["T4", "L4", "A100", "H100"] : ["T4"],
        assignments: [],
        faults: [],
      };
      this.accounts.set(account.account_id, state);
    }
    return state;
  }

  /** Test & demo helper: initialize or override account balance/assignments directly. */
  setAccountState(
    accountId: string,
    patch: Partial<MockAccountRuntimeState>,
  ): MockAccountRuntimeState {
    const current: MockAccountRuntimeState = this.accounts.get(accountId) ?? {
      ccu_balance: 0,
      eligible_gpus: ["T4"],
      assignments: [],
      faults: [],
    };
    const next: MockAccountRuntimeState = {
      ccu_balance: patch.ccu_balance ?? current.ccu_balance,
      eligible_gpus: patch.eligible_gpus ?? current.eligible_gpus,
      assignments: patch.assignments ? [...patch.assignments] : current.assignments,
      faults: patch.faults ? [...patch.faults] : current.faults,
    };
    this.accounts.set(accountId, next);
    return next;
  }

  injectFault(accountId: string, fault: MockFaultRule): void {
    const state = this.accounts.get(accountId) ?? this.setAccountState(accountId, {});
    state.faults.push({ ...fault });
  }

  injectExternalAssignment(accountId: string, assignment: RemoteAssignment): void {
    const state = this.accounts.get(accountId) ?? this.setAccountState(accountId, {});
    state.assignments.push({ ...assignment });
  }

  silentlyTerminateEndpoint(accountId: string, endpointId: string): boolean {
    const state = this.accounts.get(accountId);
    if (!state) return false;
    const before = state.assignments.length;
    state.assignments = state.assignments.filter((a) => a.endpoint_id !== endpointId);
    return state.assignments.length < before;
  }

  deductCcu(accountId: string, amount: number): number {
    const state = this.accounts.get(accountId) ?? this.setAccountState(accountId, {});
    state.ccu_balance = Math.max(0, Number((state.ccu_balance - amount).toFixed(2)));
    return state.ccu_balance;
  }

  getAccountAssignmentsSnapshot(accountId: string): RemoteAssignment[] {
    return [...(this.accounts.get(accountId)?.assignments ?? [])];
  }

  getTotalBackendInstances(): number {
    let total = 0;
    for (const s of this.accounts.values()) {
      total += s.assignments.length;
    }
    return total;
  }

  private consumeFault(
    state: MockAccountRuntimeState,
    types: MockFaultRule["type"][],
    endpointId?: string,
  ): MockFaultRule | null {
    const idx = state.faults.findIndex((f) => {
      if (!types.includes(f.type)) return false;
      if (f.type === "unassign_stuck" && f.endpoint_id && f.endpoint_id !== endpointId) {
        return false;
      }
      return f.remaining === undefined || f.remaining > 0;
    });
    if (idx === -1) return null;
    const rule = state.faults[idx];
    if (rule.remaining !== undefined) {
      rule.remaining -= 1;
      if (rule.remaining <= 0) {
        state.faults.splice(idx, 1);
      }
    } else {
      state.faults.splice(idx, 1);
    }
    return rule;
  }

  async getCcuInfo(account: ProviderAccountContext): Promise<RemoteCcuInfo> {
    this.callLog.push({ op: "getCcuInfo", account_id: account.account_id });
    const state = this.ensureAccount(account);
    const authFault = this.consumeFault(state, ["auth_failed"]);
    if (authFault && authFault.type === "auth_failed") {
      throw new ColabApiError(
        authFault.message ?? "Mock OAuth token revoked",
        401,
        "AUTH_FAILED",
      );
    }
    return {
      ccu_balance: state.ccu_balance,
      eligible_gpus: [...state.eligible_gpus],
      subscription_tier: account.tier === "paid" ? "COLAB_PRO_PLUS" : "FREE",
    };
  }

  async listAssignments(account: ProviderAccountContext): Promise<RemoteAssignment[]> {
    this.callLog.push({ op: "listAssignments", account_id: account.account_id });
    const state = this.ensureAccount(account);
    return state.assignments.map((a) => ({ ...a }));
  }

  async assign(
    account: ProviderAccountContext,
    request: AssignRequest,
  ): Promise<AssignResult> {
    this.callLog.push({
      op: "assign",
      account_id: account.account_id,
      detail: `${request.hardware_type}:${request.notebook_hash}`,
    });
    const state = this.ensureAccount(account);

    // Idempotent return if same notebook_hash already exists
    const existing = state.assignments.find(
      (a) => a.notebook_hash === request.notebook_hash,
    );
    if (existing) {
      return {
        endpoint_id: existing.endpoint_id,
        notebook_hash: existing.notebook_hash,
        hardware_type: existing.hardware_type,
        accelerator: existing.accelerator ?? null,
        cpu_model: existing.cpu_model ?? defaultCpuFor(existing.hardware_type),
      };
    }

    const fault = this.consumeFault(state, [
      "auth_failed",
      "http_400",
      "http_503_implicit_create",
      "http_503_hard_fail",
    ]);

    if (fault?.type === "auth_failed") {
      throw new ColabApiError(
        fault.message ?? "Mock OAuth credentials expired",
        401,
        "AUTH_FAILED",
      );
    }
    if (fault?.type === "http_400") {
      throw new ColabApiError(
        fault.message ?? "HTTP 400: Quota exceeded or concurrent runtime limit reached",
        400,
        "QUOTA_EXCEEDED",
      );
    }
    if (fault?.type === "http_503_hard_fail") {
      throw new ColabApiError(
        fault.message ?? "HTTP 503: Colab backend temporarily unavailable",
        503,
        "SERVICE_UNAVAILABLE",
      );
    }

    const created: RemoteAssignment = {
      endpoint_id: `m-s-${newId("ep").slice(3)}`,
      notebook_hash: request.notebook_hash,
      hardware_type: request.hardware_type,
      accelerator: defaultAcceleratorFor(request.hardware_type),
      cpu_model: defaultCpuFor(request.hardware_type),
      variant: isGpuOrTpuHardware(request.hardware_type) ? "GPU" : "DEFAULT",
      created_at: new Date().toISOString(),
    };
    state.assignments.push(created);

    if (account.tier === "paid") {
      const burn = ccuBurnPerAssign(request.hardware_type);
      state.ccu_balance = Math.max(0, Number((state.ccu_balance - burn).toFixed(2)));
    }

    if (fault?.type === "http_503_implicit_create") {
      throw new ColabApiError(
        fault.message ??
          "HTTP 503: Gateway timeout after backend assignment succeeded",
        503,
        "SERVICE_UNAVAILABLE",
      );
    }

    return {
      endpoint_id: created.endpoint_id,
      notebook_hash: created.notebook_hash,
      hardware_type: created.hardware_type,
      accelerator: created.accelerator ?? null,
      cpu_model: created.cpu_model ?? null,
    };
  }

  async unassign(account: ProviderAccountContext, endpointId: string): Promise<void> {
    this.callLog.push({
      op: "unassign",
      account_id: account.account_id,
      detail: endpointId,
    });
    const state = this.ensureAccount(account);
    const stuck = this.consumeFault(state, ["unassign_stuck"], endpointId);
    if (stuck) {
      // Simulate silent unassign failure: backend keeps the assignment alive
      return;
    }
    state.assignments = state.assignments.filter((a) => a.endpoint_id !== endpointId);
    this.mockFiles.delete(`${account.account_id}:${endpointId}`);
  }

  async getRuntimeProxyInfo(
    account: ProviderAccountContext,
    endpointId: string,
  ): Promise<RuntimeProxyInfo> {
    const state = this.ensureAccount(account);
    const exists = state.assignments.some((a) => a.endpoint_id === endpointId);
    if (!exists) {
      throw new ColabApiError(`Mock endpoint ${endpointId} not found`, 404, "NOT_FOUND");
    }
    return {
      url: `https://mock-runtime.colab.local/${endpointId}`,
      token: `mock_proxy_tok_${endpointId}`,
      token_expires_in_seconds: 3600,
    };
  }

  async execCode(
    account: ProviderAccountContext,
    request: RuntimeExecRequest,
  ): Promise<RuntimeExecResult> {
    const state = this.ensureAccount(account);
    const assignment = state.assignments.find((a) => a.endpoint_id === request.endpoint_id);
    if (!assignment) {
      throw new ColabApiError(
        `Mock endpoint ${request.endpoint_id} not found`,
        404,
        "NOT_FOUND",
      );
    }
    const language = request.language ?? "python";
    this.callLog.push({
      op: "execCode",
      account_id: account.account_id,
      detail: `${request.endpoint_id}:${language}`,
    });
    this.execHistory.push({
      account_id: account.account_id,
      endpoint_id: request.endpoint_id,
      language,
      code: request.code,
    });
    const stdout = `[mock-api-exec:${assignment.hardware_type}] executed ${language} (${request.code.length} bytes)\n`;
    return {
      status: "ok",
      stdout,
      stderr: "",
      outputs: [{ output_type: "stream", name: "stdout", text: stdout }],
      kernel_id: `mock-kernel-${request.endpoint_id}`,
      duration_ms: 12,
    };
  }

  async writeFile(
    account: ProviderAccountContext,
    request: RuntimeFileWriteRequest,
  ): Promise<{ path: string; bytes: number }> {
    const state = this.ensureAccount(account);
    if (!state.assignments.some((a) => a.endpoint_id === request.endpoint_id)) {
      throw new ColabApiError(
        `Mock endpoint ${request.endpoint_id} not found`,
        404,
        "NOT_FOUND",
      );
    }
    this.callLog.push({
      op: "writeFile",
      account_id: account.account_id,
      detail: `${request.endpoint_id}:${request.remote_path}`,
    });
    const key = `${account.account_id}:${request.endpoint_id}`;
    const map = this.mockFiles.get(key) ?? new Map<string, string>();
    const normalized = "/" + request.remote_path.replace(/^\/+/, "");
    map.set(normalized, request.content);
    this.mockFiles.set(key, map);
    return { path: normalized, bytes: request.content.length };
  }

  async readFile(
    account: ProviderAccountContext,
    endpointId: string,
    remotePath: string,
  ): Promise<RuntimeFileReadResult> {
    this.callLog.push({
      op: "readFile",
      account_id: account.account_id,
      detail: `${endpointId}:${remotePath}`,
    });
    const key = `${account.account_id}:${endpointId}`;
    const normalized = "/" + remotePath.replace(/^\/+/, "");
    const content = this.mockFiles.get(key)?.get(normalized);
    if (content === undefined) {
      throw new ColabApiError(`Mock file not found: ${normalized}`, 404, "NOT_FOUND");
    }
    return {
      path: normalized,
      type: "file",
      format: "text",
      content,
      size: content.length,
    };
  }

  async listFiles(
    account: ProviderAccountContext,
    endpointId: string,
    remotePath = "/content",
  ): Promise<RuntimeFileEntry[]> {
    this.callLog.push({
      op: "listFiles",
      account_id: account.account_id,
      detail: `${endpointId}:${remotePath}`,
    });
    const key = `${account.account_id}:${endpointId}`;
    const prefix = ("/" + remotePath.replace(/^\/+/, "")).replace(/\/+$/, "");
    const map = this.mockFiles.get(key);
    if (!map) return [];
    const entries: RuntimeFileEntry[] = [];
    for (const [p, content] of map.entries()) {
      if (p.startsWith(prefix + "/") || prefix === "/") {
        entries.push({
          name: p.split("/").pop() || p,
          path: p,
          type: "file",
          size: content.length,
        });
      }
    }
    return entries;
  }
}

let sharedDemoMockProvider: MockColabProvider | null = null;

export function getSharedDemoMockProvider(): MockColabProvider {
  if (!sharedDemoMockProvider) {
    sharedDemoMockProvider = new MockColabProvider();
  }
  return sharedDemoMockProvider;
}
