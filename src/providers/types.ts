import type { HardwareType, StoredCredentials } from "../types.js";

export interface ProviderAccountContext {
  account_id: string;
  email: string;
  label: string;
  tier: "free" | "paid";
  quota_project: string | null;
  credentials: StoredCredentials;
}

export interface RemoteCcuInfo {
  ccu_balance: number;
  consumption_rate_hourly?: number;
  assignments_count?: number;
  eligible_gpus: string[];
  subscription_tier?: string;
}

export interface RuntimeProxyInfo {
  url: string;
  token: string;
  token_expires_in_seconds: number;
}

export interface RemoteAssignment {
  endpoint_id: string;
  notebook_hash: string;
  hardware_type: HardwareType;
  accelerator?: string | null;
  cpu_model?: string | null;
  variant?: string;
  created_at?: string;
  runtime_proxy_info?: RuntimeProxyInfo | null;
}

export interface AssignRequest {
  notebook_hash: string;
  hardware_type: HardwareType;
  session_name: string;
}

export interface AssignResult {
  endpoint_id: string;
  notebook_hash: string;
  hardware_type: HardwareType;
  accelerator: string | null;
  cpu_model: string | null;
  runtime_proxy_info?: RuntimeProxyInfo | null;
}

export interface RuntimeExecRequest {
  endpoint_id: string;
  code: string;
  language?: "python" | "bash";
  timeout_seconds?: number;
}

export interface RuntimeExecOutput {
  output_type: "stream" | "execute_result" | "display_data" | "error";
  name?: "stdout" | "stderr";
  text?: string;
  ename?: string;
  evalue?: string;
  traceback?: string[];
}

export interface RuntimeExecResult {
  status: "ok" | "error";
  stdout: string;
  stderr: string;
  outputs: RuntimeExecOutput[];
  kernel_id?: string;
  duration_ms: number;
}

export interface RuntimeFileEntry {
  name: string;
  path: string;
  type: "file" | "directory" | "notebook";
  size?: number | null;
  last_modified?: string | null;
}

export interface RuntimeFileWriteRequest {
  endpoint_id: string;
  remote_path: string;
  content: string;
  encoding?: "utf8" | "base64";
}

export interface RuntimeFileReadResult {
  path: string;
  type: string;
  format: "text" | "base64" | "json";
  content: string;
  size?: number | null;
}

export class ColabApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code:
      | "QUOTA_EXCEEDED"
      | "SERVICE_UNAVAILABLE"
      | "AUTH_FAILED"
      | "NOT_FOUND"
      | "API_ERROR",
  ) {
    super(message);
    this.name = "ColabApiError";
  }
}

export interface ColabProvider {
  readonly mode: "real" | "mock";
  getCcuInfo(account: ProviderAccountContext): Promise<RemoteCcuInfo>;
  listAssignments(account: ProviderAccountContext): Promise<RemoteAssignment[]>;
  assign(account: ProviderAccountContext, request: AssignRequest): Promise<AssignResult>;
  unassign(account: ProviderAccountContext, endpointId: string): Promise<void>;
  /** Resolve live Colab Runtime Proxy URL + short-lived proxy token via direct API (no colab-cli). */
  getRuntimeProxyInfo(
    account: ProviderAccountContext,
    endpointId: string,
  ): Promise<RuntimeProxyInfo>;
  /** Execute Python or Bash code directly on the Colab VM via Jupyter Kernel REST/WebSocket API. */
  execCode(
    account: ProviderAccountContext,
    request: RuntimeExecRequest,
  ): Promise<RuntimeExecResult>;
  /** Upload/write a file directly into the Colab VM via Jupyter Contents REST API. */
  writeFile(
    account: ProviderAccountContext,
    request: RuntimeFileWriteRequest,
  ): Promise<{ path: string; bytes: number }>;
  /** Read/download a file directly from the Colab VM via Jupyter Contents REST API. */
  readFile(
    account: ProviderAccountContext,
    endpointId: string,
    remotePath: string,
  ): Promise<RuntimeFileReadResult>;
  /** List files in a directory on the Colab VM via Jupyter Contents REST API. */
  listFiles(
    account: ProviderAccountContext,
    endpointId: string,
    remotePath?: string,
  ): Promise<RuntimeFileEntry[]>;
}
