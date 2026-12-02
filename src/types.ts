export type AccountTier = "free" | "paid";
export type AuthProviderType = "colab_oauth" | "gcloud_adc";
export type TokenHealth = "healthy" | "expiring" | "error";

export type DriveAccessMode = "ro" | "rw";
export type DrivePurpose = "archive" | "transit" | "dataset" | "general";
export type DriveOperation =
  | "read"
  | "write"
  | "mount_ro"
  | "mount_rw"
  | "backup_archive"
  | "transit_upload"
  | "transit_download";

export interface StoredRcloneConfig {
  remote_type: string;
  config: Record<string, string>;
}

export interface RcloneDriveRow {
  drive_id: string;
  name: string;
  label: string;
  remote_type: string;
  account_id: string | null;
  account_email: string | null;
  access_mode: DriveAccessMode;
  purpose: DrivePurpose;
  base_path: string | null;
  notes: string;
  encrypted_rclone_config: string;
  config_keys_json: string;
  priority: number;
  enabled: number;
  created_at: string;
  updated_at: string;
}

/** Public-safe drive view: NEVER contains encrypted_rclone_config or plaintext tokens/keys. */
export interface PublicRcloneDriveView {
  drive_id: string;
  name: string;
  label: string;
  remote_type: string;
  account_id: string | null;
  account_email: string | null;
  account_label: string | null;
  access_mode: DriveAccessMode;
  purpose: DrivePurpose;
  base_path: string | null;
  notes: string;
  config_keys: string[];
  vault_isolation: "v2-hkdf-isolated" | "v1-shared" | "unknown";
  priority: number;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface DriveGrantRow {
  grant_id: string;
  drive_id: string;
  drive_name: string;
  instance_id: string | null;
  agent: string;
  thread_id: string | null;
  operation: DriveOperation;
  effective_mode: DriveAccessMode;
  target_subpath: string | null;
  purpose_note: string | null;
  created_at: string;
  expires_at: string;
  redeemed_at: string | null;
}

export interface DriveAccessLogRow {
  log_id: string;
  drive_id: string;
  drive_name: string;
  instance_id: string | null;
  agent: string;
  thread_id: string | null;
  operation: DriveOperation;
  requested_mode: DriveAccessMode;
  target_subpath: string | null;
  purpose_note: string | null;
  decision: "allowed" | "denied";
  deny_reason: string | null;
  created_at: string;
}

export type HardwareType =
  | "cpu"
  | "highmem_cpu"
  | "t4"
  | "l4"
  | "a100"
  | "h100"
  | "tpu_v5e1"
  | "tpu_v6e1";

export type InstanceState =
  | "provisioning"
  | "active"
  | "idle_warning"
  | "orphaned"
  | "releasing"
  | "terminated";

export type TaskSize = "small" | "large";

export type OverflowReason =
  | "slot_full"
  | "http_400"
  | "http_503_recovered"
  | "http_503_failed"
  | "ccu_below_floor"
  | "cooldown"
  | "token_error"
  | "tier_exhausted";

export interface StoredCredentials {
  provider: AuthProviderType;
  refresh_token: string;
  client_id?: string;
  client_secret?: string;
  token_uri?: string;
  quota_project_id?: string;
  scopes?: string[];
  email?: string;
  raw_type?: string;
}

export interface ColabAccountRow {
  account_id: string;
  email: string;
  label: string;
  tier: AccountTier;
  auth_provider: AuthProviderType;
  encrypted_credentials: string;
  quota_project: string | null;
  max_cpu_slots: number;
  max_gpu_slots: number;
  ccu_balance: number;
  ccu_reserve_floor: number;
  cpu_cooldown_until: string | null;
  gpu_cooldown_until: string | null;
  token_health: TokenHealth;
  last_error: string | null;
  priority: number;
  enabled: number;
  created_at: string;
  updated_at: string;
}

/** Public-safe account view: NEVER contains encrypted_credentials or plaintext tokens. */
export interface PublicAccountView {
  account_id: string;
  email: string;
  label: string;
  tier: AccountTier;
  auth_provider: AuthProviderType;
  quota_project: string | null;
  max_cpu_slots: number;
  max_gpu_slots: number;
  ccu_balance: number;
  ccu_reserve_floor: number;
  cpu_cooldown_until: string | null;
  gpu_cooldown_until: string | null;
  cpu_in_cooldown: boolean;
  gpu_in_cooldown: boolean;
  token_health: TokenHealth;
  vault_isolation: "v2-hkdf-isolated" | "v1-shared" | "unknown";
  last_error: string | null;
  priority: number;
  enabled: boolean;
  active_cpu_count: number;
  active_gpu_count: number;
  orphaned_count: number;
  created_at: string;
  updated_at: string;
}

export interface ColabInstanceRow {
  instance_id: string;
  account_id: string;
  endpoint_id: string;
  session_name: string;
  notebook_hash: string;
  hardware_type: HardwareType;
  cpu_model: string | null;
  accelerator: string | null;
  state: InstanceState;
  owner_agent: string | null;
  owner_thread_id: string | null;
  task_title: string | null;
  task_progress: string | null;
  claimed_at: string;
  last_heartbeat_at: string;
  released_at: string | null;
  estimated_ccu_used: number;
}

export interface DispatchAttemptStep {
  account_id: string;
  account_label: string;
  tier: AccountTier;
  result:
    | "skipped"
    | "assigned"
    | "http_400"
    | "http_503_recovered"
    | "http_503_failed"
    | "error";
  reason?: OverflowReason | string;
  detail?: string;
}

export interface DispatchEventRow {
  event_id: string;
  request_id: string;
  requested_task_size: string;
  requested_hardware: string;
  owner_agent: string;
  owner_thread_id: string | null;
  task_title: string | null;
  allow_paid_fallback: number;
  attempted_path_json: string;
  overflow_reason: string | null;
  final_account_id: string | null;
  final_account_label: string | null;
  final_instance_id: string | null;
  final_hardware_type: string | null;
  outcome: "assigned" | "failed";
  error_message: string | null;
  created_at: string;
}

export interface CcuSnapshotRow {
  snapshot_id: string;
  account_id: string;
  account_label: string;
  tier: AccountTier;
  ccu_balance: number;
  active_cpu_count: number;
  active_gpu_count: number;
  orphaned_count: number;
  sampled_at: string;
}

export interface PoolSettings {
  small_task_allow_paid_fallback: boolean;
  idle_warning_minutes: number;
  orphan_auto_reap_paid_gpu_minutes: number;
  default_cooldown_minutes: number;
}

export interface Env {
  DB: D1Database;
  VAULT_MASTER_KEY: string;
  MCP_API_KEY: string;
  ADMIN_TOKEN: string;
  COLAB_PROVIDER?: string;
  ENABLE_DEMO_SEED?: string;
  DEFAULT_COOLDOWN_MINUTES?: string;
  HTTP_503_RETRY_DELAY_MS?: string;
  PUBLIC_BASE_URL?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  COLAB_PUBLIC_OAUTH_CLIENT_ID?: string;
  COLAB_PUBLIC_OAUTH_CLIENT_SECRET?: string;
  GCLOUD_SDK_OAUTH_CLIENT_ID?: string;
  GCLOUD_SDK_OAUTH_CLIENT_SECRET?: string;
  RCLONE_OAUTH_CLIENT_ID?: string;
  RCLONE_OAUTH_CLIENT_SECRET?: string;
}

export interface OAuthSessionRow {
  session_id: string;
  flow_mode: "web_callback" | "colab_public_code";
  status: "pending" | "completed" | "failed" | "expired";
  tier: AccountTier;
  label: string | null;
  max_cpu_slots: number;
  max_gpu_slots: number;
  ccu_reserve_floor: number;
  priority: number;
  quota_project: string | null;
  pkce_verifier: string | null;
  redirect_uri: string;
  client_id: string;
  imported_account_id: string | null;
  imported_email: string | null;
  imported_label: string | null;
  vault_key_version: string | null;
  error_message: string | null;
  created_at: string;
  expires_at: string;
  completed_at: string | null;
}

export interface DriveOAuthSessionRow {
  session_id: string;
  flow_mode: "web_callback" | "gcloud_sdk_code" | "rclone_loopback";
  status: "pending" | "completed" | "failed" | "expired";
  access_mode: DriveAccessMode;
  strict_ro_scope: number;
  purpose: DrivePurpose;
  remote_name: string | null;
  label: string | null;
  account_id: string | null;
  base_path: string | null;
  notes: string;
  quota_project: string | null;
  priority: number;
  pkce_verifier: string | null;
  redirect_uri: string;
  client_id: string;
  imported_drive_id: string | null;
  imported_drive_name: string | null;
  imported_email: string | null;
  imported_label: string | null;
  vault_key_version: string | null;
  error_message: string | null;
  created_at: string;
  expires_at: string;
  completed_at: string | null;
}

export function isGpuOrTpuHardware(hw: HardwareType): boolean {
  return hw !== "cpu" && hw !== "highmem_cpu";
}

export function isHighMemHardware(hw: HardwareType): boolean {
  return hw === "highmem_cpu";
}

export function isActiveLedgerState(state: InstanceState): boolean {
  return (
    state === "provisioning" ||
    state === "active" ||
    state === "idle_warning" ||
    state === "releasing"
  );
}

export function normalizeHardwareType(input?: string | null, highRam?: boolean): HardwareType {
  if (!input || input.trim() === "") {
    return highRam ? "highmem_cpu" : "cpu";
  }
  const v = input.trim().toLowerCase().replace(/[\s-]+/g, "_");
  switch (v) {
    case "cpu":
    case "standard_cpu":
      return highRam ? "highmem_cpu" : "cpu";
    case "highmem":
    case "high_mem":
    case "highmem_cpu":
    case "high_ram":
    case "cpu_highmem":
      return "highmem_cpu";
    case "t4":
    case "nvidia_t4":
    case "tesla_t4":
      return "t4";
    case "l4":
    case "nvidia_l4":
      return "l4";
    case "a100":
    case "nvidia_a100":
      return "a100";
    case "h100":
    case "nvidia_h100":
      return "h100";
    case "v5e1":
    case "tpu_v5e1":
    case "v5e_1":
      return "tpu_v5e1";
    case "v6e1":
    case "tpu_v6e1":
    case "v6e_1":
      return "tpu_v6e1";
    default:
      throw new Error(`Unsupported hardware_type: ${input}`);
  }
}

export function newId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

export function nowIso(now?: Date): string {
  return (now ?? new Date()).toISOString();
}

export function toPublicAccount(
  row: ColabAccountRow,
  counts: { activeCpu: number; activeGpu: number; orphaned: number },
  nowMs: number = Date.now(),
): PublicAccountView {
  const cpuCd = row.cpu_cooldown_until ? Date.parse(row.cpu_cooldown_until) > nowMs : false;
  const gpuCd = row.gpu_cooldown_until ? Date.parse(row.gpu_cooldown_until) > nowMs : false;
  return {
    account_id: row.account_id,
    email: row.email,
    label: row.label,
    tier: row.tier,
    auth_provider: row.auth_provider,
    quota_project: row.quota_project,
    max_cpu_slots: row.max_cpu_slots,
    max_gpu_slots: row.max_gpu_slots,
    ccu_balance: Number(row.ccu_balance.toFixed(2)),
    ccu_reserve_floor: Number(row.ccu_reserve_floor.toFixed(2)),
    cpu_cooldown_until: row.cpu_cooldown_until,
    gpu_cooldown_until: row.gpu_cooldown_until,
    cpu_in_cooldown: cpuCd,
    gpu_in_cooldown: gpuCd,
    token_health: row.token_health,
    vault_isolation: row.encrypted_credentials.startsWith("v2:")
      ? "v2-hkdf-isolated"
      : row.encrypted_credentials.startsWith("v1:")
        ? "v1-shared"
        : "unknown",
    last_error: row.last_error,
    priority: row.priority,
    enabled: row.enabled === 1,
    active_cpu_count: counts.activeCpu,
    active_gpu_count: counts.activeGpu,
    orphaned_count: counts.orphaned,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function toPublicDrive(
  row: RcloneDriveRow,
  linkedAccount?: { email: string; label: string } | null,
): PublicRcloneDriveView {
  let configKeys: string[] = [];
  try {
    const parsed = JSON.parse(row.config_keys_json);
    if (Array.isArray(parsed)) configKeys = parsed.map(String);
  } catch {
    configKeys = [];
  }
  return {
    drive_id: row.drive_id,
    name: row.name,
    label: row.label,
    remote_type: row.remote_type,
    account_id: row.account_id,
    account_email: row.account_email ?? linkedAccount?.email ?? null,
    account_label: linkedAccount?.label ?? null,
    access_mode: row.access_mode,
    purpose: row.purpose,
    base_path: row.base_path,
    notes: row.notes,
    config_keys: configKeys,
    vault_isolation: row.encrypted_rclone_config.startsWith("v2:")
      ? "v2-hkdf-isolated"
      : row.encrypted_rclone_config.startsWith("v1:")
        ? "v1-shared"
        : "unknown",
    priority: row.priority,
    enabled: row.enabled === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
