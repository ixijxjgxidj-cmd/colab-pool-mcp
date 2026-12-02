import type {
  AccountTier,
  AuthProviderType,
  CcuSnapshotRow,
  ColabAccountRow,
  ColabInstanceRow,
  DispatchAttemptStep,
  DispatchEventRow,
  DriveAccessLogRow,
  DriveAccessMode,
  DriveGrantRow,
  DriveOAuthSessionRow,
  DriveOperation,
  DrivePurpose,
  HardwareType,
  InstanceState,
  OAuthSessionRow,
  OverflowReason,
  PoolSettings,
  RcloneDriveRow,
  TokenHealth,
} from "../types.js";
import { newId, nowIso } from "../types.js";

export interface UpsertAccountInput {
  account_id?: string;
  email: string;
  label: string;
  tier: AccountTier;
  auth_provider: AuthProviderType;
  encrypted_credentials: string;
  quota_project?: string | null;
  max_cpu_slots?: number;
  max_gpu_slots?: number;
  ccu_balance?: number;
  ccu_reserve_floor?: number;
  priority?: number;
  enabled?: boolean;
}

export interface UpdateAccountPatch {
  label?: string;
  tier?: AccountTier;
  quota_project?: string | null;
  max_cpu_slots?: number;
  max_gpu_slots?: number;
  ccu_balance?: number;
  ccu_reserve_floor?: number;
  cpu_cooldown_until?: string | null;
  gpu_cooldown_until?: string | null;
  token_health?: TokenHealth;
  last_error?: string | null;
  priority?: number;
  enabled?: boolean;
  encrypted_credentials?: string;
}

export interface CreateInstanceInput {
  instance_id?: string;
  account_id: string;
  endpoint_id: string;
  session_name: string;
  notebook_hash: string;
  hardware_type: HardwareType;
  cpu_model?: string | null;
  accelerator?: string | null;
  state: InstanceState;
  owner_agent: string | null;
  owner_thread_id?: string | null;
  task_title?: string | null;
  task_progress?: string | null;
  claimed_at?: string;
  last_heartbeat_at?: string;
  estimated_ccu_used?: number;
}

export class PoolStore {
  constructor(private readonly db: D1Database) {}

  async listAccounts(onlyEnabled = false): Promise<ColabAccountRow[]> {
    const sql = onlyEnabled
      ? `SELECT * FROM colab_accounts WHERE enabled = 1 ORDER BY priority ASC, created_at ASC`
      : `SELECT * FROM colab_accounts ORDER BY priority ASC, created_at ASC`;
    const res = await this.db.prepare(sql).all<ColabAccountRow>();
    return res.results ?? [];
  }

  async listAccountsByTier(tier: AccountTier): Promise<ColabAccountRow[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM colab_accounts
         WHERE tier = ? AND enabled = 1
         ORDER BY priority ASC, created_at ASC`,
      )
      .bind(tier)
      .all<ColabAccountRow>();
    return res.results ?? [];
  }

  async getAccountById(accountId: string): Promise<ColabAccountRow | null> {
    const row = await this.db
      .prepare(`SELECT * FROM colab_accounts WHERE account_id = ?`)
      .bind(accountId)
      .first<ColabAccountRow>();
    return row ?? null;
  }

  async getAccountByEmail(email: string): Promise<ColabAccountRow | null> {
    const row = await this.db
      .prepare(`SELECT * FROM colab_accounts WHERE lower(email) = lower(?)`)
      .bind(email)
      .first<ColabAccountRow>();
    return row ?? null;
  }

  async upsertAccount(input: UpsertAccountInput, now = new Date()): Promise<ColabAccountRow> {
    const existing =
      (input.account_id ? await this.getAccountById(input.account_id) : null) ??
      (await this.getAccountByEmail(input.email));
    const ts = nowIso(now);

    if (existing) {
      await this.db
        .prepare(
          `UPDATE colab_accounts
           SET email = ?, label = ?, tier = ?, auth_provider = ?,
               encrypted_credentials = ?, quota_project = ?,
               max_cpu_slots = ?, max_gpu_slots = ?,
               ccu_balance = ?, ccu_reserve_floor = ?,
               priority = ?, enabled = ?, token_health = 'healthy', last_error = NULL,
               updated_at = ?
           WHERE account_id = ?`,
        )
        .bind(
          input.email,
          input.label,
          input.tier,
          input.auth_provider,
          input.encrypted_credentials,
          input.quota_project ?? existing.quota_project,
          input.max_cpu_slots ?? existing.max_cpu_slots,
          input.max_gpu_slots ?? existing.max_gpu_slots,
          input.ccu_balance ?? existing.ccu_balance,
          input.ccu_reserve_floor ?? existing.ccu_reserve_floor,
          input.priority ?? existing.priority,
          input.enabled === undefined ? existing.enabled : input.enabled ? 1 : 0,
          ts,
          existing.account_id,
        )
        .run();
      return (await this.getAccountById(existing.account_id))!;
    }

    const accountId = input.account_id ?? newId("acct");
    const defaultCpu = input.tier === "paid" ? 4 : 2;
    const defaultGpu = input.tier === "paid" ? 2 : 1;
    const defaultFloor = input.tier === "paid" ? 10 : 0;

    await this.db
      .prepare(
        `INSERT INTO colab_accounts (
          account_id, email, label, tier, auth_provider, encrypted_credentials,
          quota_project, max_cpu_slots, max_gpu_slots, ccu_balance, ccu_reserve_floor,
          cpu_cooldown_until, gpu_cooldown_until, token_health, last_error,
          priority, enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'healthy', NULL, ?, ?, ?, ?)`,
      )
      .bind(
        accountId,
        input.email,
        input.label,
        input.tier,
        input.auth_provider,
        input.encrypted_credentials,
        input.quota_project ?? null,
        input.max_cpu_slots ?? defaultCpu,
        input.max_gpu_slots ?? defaultGpu,
        input.ccu_balance ?? 0,
        input.ccu_reserve_floor ?? defaultFloor,
        input.priority ?? 100,
        input.enabled === false ? 0 : 1,
        ts,
        ts,
      )
      .run();

    return (await this.getAccountById(accountId))!;
  }

  async updateAccount(
    accountId: string,
    patch: UpdateAccountPatch,
    now = new Date(),
  ): Promise<ColabAccountRow | null> {
    const existing = await this.getAccountById(accountId);
    if (!existing) return null;

    const sets: string[] = [];
    const values: unknown[] = [];

    const addField = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      values.push(val);
    };

    if (patch.label !== undefined) addField("label", patch.label);
    if (patch.tier !== undefined) addField("tier", patch.tier);
    if (patch.quota_project !== undefined) addField("quota_project", patch.quota_project);
    if (patch.max_cpu_slots !== undefined) addField("max_cpu_slots", patch.max_cpu_slots);
    if (patch.max_gpu_slots !== undefined) addField("max_gpu_slots", patch.max_gpu_slots);
    if (patch.ccu_balance !== undefined) addField("ccu_balance", patch.ccu_balance);
    if (patch.ccu_reserve_floor !== undefined) addField("ccu_reserve_floor", patch.ccu_reserve_floor);
    if (patch.cpu_cooldown_until !== undefined) addField("cpu_cooldown_until", patch.cpu_cooldown_until);
    if (patch.gpu_cooldown_until !== undefined) addField("gpu_cooldown_until", patch.gpu_cooldown_until);
    if (patch.token_health !== undefined) addField("token_health", patch.token_health);
    if (patch.last_error !== undefined) addField("last_error", patch.last_error);
    if (patch.priority !== undefined) addField("priority", patch.priority);
    if (patch.enabled !== undefined) addField("enabled", patch.enabled ? 1 : 0);
    if (patch.encrypted_credentials !== undefined) {
      addField("encrypted_credentials", patch.encrypted_credentials);
    }

    if (sets.length === 0) return existing;

    addField("updated_at", nowIso(now));
    values.push(accountId);

    await this.db
      .prepare(`UPDATE colab_accounts SET ${sets.join(", ")} WHERE account_id = ?`)
      .bind(...values)
      .run();

    return this.getAccountById(accountId);
  }

  async deleteAccount(accountId: string): Promise<boolean> {
    const res = await this.db
      .prepare(`DELETE FROM colab_accounts WHERE account_id = ?`)
      .bind(accountId)
      .run();
    return (res.meta?.changes ?? 0) > 0;
  }

  async listInstances(includeTerminated = false): Promise<ColabInstanceRow[]> {
    const sql = includeTerminated
      ? `SELECT * FROM colab_instances ORDER BY claimed_at DESC`
      : `SELECT * FROM colab_instances WHERE state != 'terminated' ORDER BY claimed_at DESC`;
    const res = await this.db.prepare(sql).all<ColabInstanceRow>();
    return res.results ?? [];
  }

  async listNonTerminatedInstancesByAccount(accountId: string): Promise<ColabInstanceRow[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM colab_instances
         WHERE account_id = ? AND state != 'terminated'
         ORDER BY claimed_at DESC`,
      )
      .bind(accountId)
      .all<ColabInstanceRow>();
    return res.results ?? [];
  }

  async getInstanceById(instanceId: string): Promise<ColabInstanceRow | null> {
    const row = await this.db
      .prepare(`SELECT * FROM colab_instances WHERE instance_id = ?`)
      .bind(instanceId)
      .first<ColabInstanceRow>();
    return row ?? null;
  }

  async getActiveInstanceByEndpoint(
    accountId: string,
    endpointId: string,
  ): Promise<ColabInstanceRow | null> {
    const row = await this.db
      .prepare(
        `SELECT * FROM colab_instances
         WHERE account_id = ? AND endpoint_id = ? AND state != 'terminated'
         LIMIT 1`,
      )
      .bind(accountId, endpointId)
      .first<ColabInstanceRow>();
    return row ?? null;
  }

  async createInstance(input: CreateInstanceInput, now = new Date()): Promise<ColabInstanceRow> {
    const ts = nowIso(now);
    const id = input.instance_id ?? newId("inst");
    await this.db
      .prepare(
        `INSERT INTO colab_instances (
          instance_id, account_id, endpoint_id, session_name, notebook_hash,
          hardware_type, cpu_model, accelerator, state,
          owner_agent, owner_thread_id, task_title, task_progress,
          claimed_at, last_heartbeat_at, released_at, estimated_ccu_used
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(
        id,
        input.account_id,
        input.endpoint_id,
        input.session_name,
        input.notebook_hash,
        input.hardware_type,
        input.cpu_model ?? null,
        input.accelerator ?? null,
        input.state,
        input.owner_agent,
        input.owner_thread_id ?? null,
        input.task_title ?? null,
        input.task_progress ?? null,
        input.claimed_at ?? ts,
        input.last_heartbeat_at ?? ts,
        input.estimated_ccu_used ?? 0,
      )
      .run();

    return (await this.getInstanceById(id))!;
  }

  async updateInstance(
    instanceId: string,
    patch: Partial<{
      endpoint_id: string;
      hardware_type: HardwareType;
      cpu_model: string | null;
      accelerator: string | null;
      state: InstanceState;
      owner_agent: string | null;
      owner_thread_id: string | null;
      task_title: string | null;
      task_progress: string | null;
      last_heartbeat_at: string;
      released_at: string | null;
      estimated_ccu_used: number;
    }>,
  ): Promise<ColabInstanceRow | null> {
    const existing = await this.getInstanceById(instanceId);
    if (!existing) return null;

    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) {
        sets.push(`${k} = ?`);
        values.push(v);
      }
    }
    if (sets.length === 0) return existing;

    values.push(instanceId);
    await this.db
      .prepare(`UPDATE colab_instances SET ${sets.join(", ")} WHERE instance_id = ?`)
      .bind(...values)
      .run();

    return this.getInstanceById(instanceId);
  }

  async recordDispatchEvent(input: {
    request_id: string;
    requested_task_size: string;
    requested_hardware: string;
    owner_agent: string;
    owner_thread_id?: string | null;
    task_title?: string | null;
    allow_paid_fallback: boolean;
    attempted_path: DispatchAttemptStep[];
    overflow_reason?: OverflowReason | string | null;
    final_account_id?: string | null;
    final_account_label?: string | null;
    final_instance_id?: string | null;
    final_hardware_type?: HardwareType | null;
    outcome: "assigned" | "failed";
    error_message?: string | null;
    now?: Date;
  }): Promise<DispatchEventRow> {
    const id = newId("evt");
    const ts = nowIso(input.now);
    await this.db
      .prepare(
        `INSERT INTO dispatch_events (
          event_id, request_id, requested_task_size, requested_hardware,
          owner_agent, owner_thread_id, task_title, allow_paid_fallback,
          attempted_path_json, overflow_reason, final_account_id,
          final_account_label, final_instance_id, final_hardware_type,
          outcome, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.request_id,
        input.requested_task_size,
        input.requested_hardware,
        input.owner_agent,
        input.owner_thread_id ?? null,
        input.task_title ?? null,
        input.allow_paid_fallback ? 1 : 0,
        JSON.stringify(input.attempted_path),
        input.overflow_reason ?? null,
        input.final_account_id ?? null,
        input.final_account_label ?? null,
        input.final_instance_id ?? null,
        input.final_hardware_type ?? null,
        input.outcome,
        input.error_message ?? null,
        ts,
      )
      .run();

    const row = await this.db
      .prepare(`SELECT * FROM dispatch_events WHERE event_id = ?`)
      .bind(id)
      .first<DispatchEventRow>();
    return row!;
  }

  async listDispatchEvents(limit = 50): Promise<DispatchEventRow[]> {
    const res = await this.db
      .prepare(`SELECT * FROM dispatch_events ORDER BY created_at DESC LIMIT ?`)
      .bind(Math.min(Math.max(limit, 1), 200))
      .all<DispatchEventRow>();
    return res.results ?? [];
  }

  async recordCcuSnapshot(input: {
    account_id: string;
    account_label: string;
    tier: AccountTier;
    ccu_balance: number;
    active_cpu_count: number;
    active_gpu_count: number;
    orphaned_count: number;
    now?: Date;
  }): Promise<CcuSnapshotRow> {
    const id = newId("snap");
    const ts = nowIso(input.now);
    await this.db
      .prepare(
        `INSERT INTO ccu_snapshots (
          snapshot_id, account_id, account_label, tier, ccu_balance,
          active_cpu_count, active_gpu_count, orphaned_count, sampled_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.account_id,
        input.account_label,
        input.tier,
        input.ccu_balance,
        input.active_cpu_count,
        input.active_gpu_count,
        input.orphaned_count,
        ts,
      )
      .run();

    const row = await this.db
      .prepare(`SELECT * FROM ccu_snapshots WHERE snapshot_id = ?`)
      .bind(id)
      .first<CcuSnapshotRow>();
    return row!;
  }

  async listCcuSnapshots(limit = 100): Promise<CcuSnapshotRow[]> {
    const res = await this.db
      .prepare(`SELECT * FROM ccu_snapshots ORDER BY sampled_at DESC LIMIT ?`)
      .bind(Math.min(Math.max(limit, 1), 500))
      .all<CcuSnapshotRow>();
    return res.results ?? [];
  }

  async getSettings(defaultCooldownFromEnv = 10): Promise<PoolSettings> {
    const res = await this.db
      .prepare(`SELECT setting_key, setting_value FROM pool_settings`)
      .all<{ setting_key: string; setting_value: string }>();
    const map = new Map<string, string>();
    for (const row of res.results ?? []) {
      map.set(row.setting_key, row.setting_value);
    }
    return {
      small_task_allow_paid_fallback:
        (map.get("small_task_allow_paid_fallback") ?? "false") === "true",
      idle_warning_minutes: Number(map.get("idle_warning_minutes") ?? "120") || 120,
      orphan_auto_reap_paid_gpu_minutes:
        Number(map.get("orphan_auto_reap_paid_gpu_minutes") ?? "0") || 0,
      default_cooldown_minutes:
        Number(map.get("default_cooldown_minutes") ?? String(defaultCooldownFromEnv)) ||
        defaultCooldownFromEnv,
    };
  }

  async updateSettings(
    patch: Partial<PoolSettings>,
    now = new Date(),
  ): Promise<PoolSettings> {
    const ts = nowIso(now);
    const entries: Array<[string, string]> = [];
    if (patch.small_task_allow_paid_fallback !== undefined) {
      entries.push([
        "small_task_allow_paid_fallback",
        patch.small_task_allow_paid_fallback ? "true" : "false",
      ]);
    }
    if (patch.idle_warning_minutes !== undefined) {
      entries.push(["idle_warning_minutes", String(Math.max(5, Math.floor(patch.idle_warning_minutes)))]);
    }
    if (patch.orphan_auto_reap_paid_gpu_minutes !== undefined) {
      entries.push([
        "orphan_auto_reap_paid_gpu_minutes",
        String(Math.max(0, Math.floor(patch.orphan_auto_reap_paid_gpu_minutes))),
      ]);
    }
    if (patch.default_cooldown_minutes !== undefined) {
      entries.push([
        "default_cooldown_minutes",
        String(Math.max(1, Math.floor(patch.default_cooldown_minutes))),
      ]);
    }

    for (const [k, v] of entries) {
      await this.db
        .prepare(
          `INSERT INTO pool_settings (setting_key, setting_value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at`,
        )
        .bind(k, v, ts)
        .run();
    }

    return this.getSettings();
  }

  async createOAuthSession(
    input: {
      session_id?: string;
      flow_mode: "web_callback" | "colab_public_code";
      tier: AccountTier;
      label?: string | null;
      max_cpu_slots: number;
      max_gpu_slots: number;
      ccu_reserve_floor: number;
      priority: number;
      quota_project?: string | null;
      pkce_verifier?: string | null;
      redirect_uri: string;
      client_id: string;
      ttl_minutes?: number;
    },
    now = new Date(),
  ): Promise<OAuthSessionRow> {
    const id = input.session_id ?? newId("oauth");
    const createdAt = nowIso(now);
    const expiresAt = new Date(
      now.getTime() + (input.ttl_minutes ?? 15) * 60_000,
    ).toISOString();

    await this.db
      .prepare(
        `INSERT INTO oauth_sessions (
          session_id, flow_mode, status, tier, label,
          max_cpu_slots, max_gpu_slots, ccu_reserve_floor, priority, quota_project,
          pkce_verifier, redirect_uri, client_id,
          created_at, expires_at
        ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.flow_mode,
        input.tier,
        input.label ?? null,
        input.max_cpu_slots,
        input.max_gpu_slots,
        input.ccu_reserve_floor,
        input.priority,
        input.quota_project ?? null,
        input.pkce_verifier ?? null,
        input.redirect_uri,
        input.client_id,
        createdAt,
        expiresAt,
      )
      .run();

    return (await this.getOAuthSession(id))!;
  }

  async getOAuthSession(sessionId: string): Promise<OAuthSessionRow | null> {
    const row = await this.db
      .prepare(`SELECT * FROM oauth_sessions WHERE session_id = ?`)
      .bind(sessionId)
      .first<OAuthSessionRow>();
    return row ?? null;
  }

  async completeOAuthSession(
    sessionId: string,
    result: {
      status: "completed" | "failed" | "expired";
      imported_account_id?: string | null;
      imported_email?: string | null;
      imported_label?: string | null;
      vault_key_version?: string | null;
      error_message?: string | null;
    },
    now = new Date(),
  ): Promise<OAuthSessionRow | null> {
    await this.db
      .prepare(
        `UPDATE oauth_sessions
         SET status = ?,
             imported_account_id = COALESCE(?, imported_account_id),
             imported_email = COALESCE(?, imported_email),
             imported_label = COALESCE(?, imported_label),
             vault_key_version = COALESCE(?, vault_key_version),
             error_message = ?,
             pkce_verifier = NULL,
             completed_at = ?
         WHERE session_id = ?`,
      )
      .bind(
        result.status,
        result.imported_account_id ?? null,
        result.imported_email ?? null,
        result.imported_label ?? null,
        result.vault_key_version ?? null,
        result.error_message ?? null,
        nowIso(now),
        sessionId,
      )
      .run();
    return this.getOAuthSession(sessionId);
  }

  // ---- Rclone Drives, Grants & Access Audit Logs ----

  async listDrives(opts?: {
    onlyEnabled?: boolean;
    accountId?: string;
    accessMode?: DriveAccessMode;
    purpose?: DrivePurpose;
  }): Promise<RcloneDriveRow[]> {
    const wheres: string[] = [];
    const values: unknown[] = [];
    if (opts?.onlyEnabled) wheres.push("enabled = 1");
    if (opts?.accountId) {
      wheres.push("account_id = ?");
      values.push(opts.accountId);
    }
    if (opts?.accessMode) {
      wheres.push("access_mode = ?");
      values.push(opts.accessMode);
    }
    if (opts?.purpose) {
      wheres.push("purpose = ?");
      values.push(opts.purpose);
    }
    const whereClause = wheres.length > 0 ? `WHERE ${wheres.join(" AND ")}` : "";
    const stmt = this.db.prepare(
      `SELECT * FROM rclone_drives ${whereClause} ORDER BY priority ASC, created_at ASC`,
    );
    const res =
      values.length > 0
        ? await stmt.bind(...values).all<RcloneDriveRow>()
        : await stmt.all<RcloneDriveRow>();
    return res.results ?? [];
  }

  async getDriveById(driveId: string): Promise<RcloneDriveRow | null> {
    const row = await this.db
      .prepare(`SELECT * FROM rclone_drives WHERE drive_id = ?`)
      .bind(driveId)
      .first<RcloneDriveRow>();
    return row ?? null;
  }

  async getDriveByName(name: string): Promise<RcloneDriveRow | null> {
    const row = await this.db
      .prepare(`SELECT * FROM rclone_drives WHERE lower(name) = lower(?)`)
      .bind(name)
      .first<RcloneDriveRow>();
    return row ?? null;
  }

  async upsertDrive(
    input: {
      drive_id?: string;
      name: string;
      label: string;
      remote_type: string;
      account_id?: string | null;
      account_email?: string | null;
      access_mode?: DriveAccessMode;
      purpose?: DrivePurpose;
      base_path?: string | null;
      notes?: string;
      encrypted_rclone_config: string;
      config_keys: string[];
      priority?: number;
      enabled?: boolean;
    },
    now = new Date(),
  ): Promise<RcloneDriveRow> {
    const existing =
      (input.drive_id ? await this.getDriveById(input.drive_id) : null) ??
      (await this.getDriveByName(input.name));
    const ts = nowIso(now);

    if (existing) {
      await this.db
        .prepare(
          `UPDATE rclone_drives
           SET name = ?, label = ?, remote_type = ?,
               account_id = ?, account_email = ?,
               access_mode = ?, purpose = ?, base_path = ?, notes = ?,
               encrypted_rclone_config = ?, config_keys_json = ?,
               priority = ?, enabled = ?, updated_at = ?
           WHERE drive_id = ?`,
        )
        .bind(
          input.name,
          input.label,
          input.remote_type,
          input.account_id === undefined ? existing.account_id : input.account_id,
          input.account_email === undefined ? existing.account_email : input.account_email,
          input.access_mode ?? existing.access_mode,
          input.purpose ?? existing.purpose,
          input.base_path === undefined ? existing.base_path : input.base_path,
          input.notes === undefined ? existing.notes : input.notes,
          input.encrypted_rclone_config,
          JSON.stringify(input.config_keys),
          input.priority ?? existing.priority,
          input.enabled === undefined ? existing.enabled : input.enabled ? 1 : 0,
          ts,
          existing.drive_id,
        )
        .run();
      return (await this.getDriveById(existing.drive_id))!;
    }

    const driveId = input.drive_id ?? newId("drv");
    await this.db
      .prepare(
        `INSERT INTO rclone_drives (
          drive_id, name, label, remote_type, account_id, account_email,
          access_mode, purpose, base_path, notes,
          encrypted_rclone_config, config_keys_json, priority, enabled,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        driveId,
        input.name,
        input.label,
        input.remote_type,
        input.account_id ?? null,
        input.account_email ?? null,
        input.access_mode ?? "ro",
        input.purpose ?? "general",
        input.base_path ?? null,
        input.notes ?? "",
        input.encrypted_rclone_config,
        JSON.stringify(input.config_keys),
        input.priority ?? 100,
        input.enabled === false ? 0 : 1,
        ts,
        ts,
      )
      .run();
    return (await this.getDriveById(driveId))!;
  }

  async updateDrive(
    driveId: string,
    patch: Partial<{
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
      config_keys: string[];
      priority: number;
      enabled: boolean;
    }>,
    now = new Date(),
  ): Promise<RcloneDriveRow | null> {
    const existing = await this.getDriveById(driveId);
    if (!existing) return null;

    const sets: string[] = [];
    const values: unknown[] = [];
    const add = (col: string, val: unknown) => {
      sets.push(`${col} = ?`);
      values.push(val);
    };

    if (patch.name !== undefined) add("name", patch.name);
    if (patch.label !== undefined) add("label", patch.label);
    if (patch.remote_type !== undefined) add("remote_type", patch.remote_type);
    if (patch.account_id !== undefined) add("account_id", patch.account_id);
    if (patch.account_email !== undefined) add("account_email", patch.account_email);
    if (patch.access_mode !== undefined) add("access_mode", patch.access_mode);
    if (patch.purpose !== undefined) add("purpose", patch.purpose);
    if (patch.base_path !== undefined) add("base_path", patch.base_path);
    if (patch.notes !== undefined) add("notes", patch.notes);
    if (patch.encrypted_rclone_config !== undefined) {
      add("encrypted_rclone_config", patch.encrypted_rclone_config);
    }
    if (patch.config_keys !== undefined) {
      add("config_keys_json", JSON.stringify(patch.config_keys));
    }
    if (patch.priority !== undefined) add("priority", patch.priority);
    if (patch.enabled !== undefined) add("enabled", patch.enabled ? 1 : 0);

    if (sets.length === 0) return existing;
    add("updated_at", nowIso(now));
    values.push(driveId);

    await this.db
      .prepare(`UPDATE rclone_drives SET ${sets.join(", ")} WHERE drive_id = ?`)
      .bind(...values)
      .run();
    return this.getDriveById(driveId);
  }

  async deleteDrive(driveId: string): Promise<boolean> {
    const res = await this.db
      .prepare(`DELETE FROM rclone_drives WHERE drive_id = ?`)
      .bind(driveId)
      .run();
    return (res.meta?.changes ?? 0) > 0;
  }

  async createDriveGrant(
    input: {
      grant_id?: string;
      drive_id: string;
      drive_name: string;
      instance_id?: string | null;
      agent: string;
      thread_id?: string | null;
      operation: DriveOperation;
      effective_mode: DriveAccessMode;
      target_subpath?: string | null;
      purpose_note?: string | null;
      ttl_minutes?: number;
    },
    now = new Date(),
  ): Promise<DriveGrantRow> {
    const id = input.grant_id ?? newId("dgr");
    const createdAt = nowIso(now);
    const expiresAt = new Date(
      now.getTime() + (input.ttl_minutes ?? 10) * 60_000,
    ).toISOString();

    await this.db
      .prepare(
        `INSERT INTO drive_grants (
          grant_id, drive_id, drive_name, instance_id, agent, thread_id,
          operation, effective_mode, target_subpath, purpose_note,
          created_at, expires_at, redeemed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .bind(
        id,
        input.drive_id,
        input.drive_name,
        input.instance_id ?? null,
        input.agent,
        input.thread_id ?? null,
        input.operation,
        input.effective_mode,
        input.target_subpath ?? null,
        input.purpose_note ?? null,
        createdAt,
        expiresAt,
      )
      .run();

    return (await this.getDriveGrant(id))!;
  }

  async getDriveGrant(grantId: string): Promise<DriveGrantRow | null> {
    const row = await this.db
      .prepare(`SELECT * FROM drive_grants WHERE grant_id = ?`)
      .bind(grantId)
      .first<DriveGrantRow>();
    return row ?? null;
  }

  async markDriveGrantRedeemed(grantId: string, now = new Date()): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE drive_grants SET redeemed_at = ? WHERE grant_id = ? AND redeemed_at IS NULL`,
      )
      .bind(nowIso(now), grantId)
      .run();
    return (res.meta?.changes ?? 0) > 0;
  }

  async recordDriveAccessLog(
    input: {
      drive_id: string;
      drive_name: string;
      instance_id?: string | null;
      agent: string;
      thread_id?: string | null;
      operation: DriveOperation;
      requested_mode: DriveAccessMode;
      target_subpath?: string | null;
      purpose_note?: string | null;
      decision: "allowed" | "denied";
      deny_reason?: string | null;
    },
    now = new Date(),
  ): Promise<DriveAccessLogRow> {
    const id = newId("dlg");
    const ts = nowIso(now);
    await this.db
      .prepare(
        `INSERT INTO drive_access_logs (
          log_id, drive_id, drive_name, instance_id, agent, thread_id,
          operation, requested_mode, target_subpath, purpose_note,
          decision, deny_reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.drive_id,
        input.drive_name,
        input.instance_id ?? null,
        input.agent,
        input.thread_id ?? null,
        input.operation,
        input.requested_mode,
        input.target_subpath ?? null,
        input.purpose_note ?? null,
        input.decision,
        input.deny_reason ?? null,
        ts,
      )
      .run();

    const row = await this.db
      .prepare(`SELECT * FROM drive_access_logs WHERE log_id = ?`)
      .bind(id)
      .first<DriveAccessLogRow>();
    return row!;
  }

  async listDriveAccessLogs(limit = 50, driveId?: string): Promise<DriveAccessLogRow[]> {
    const capped = Math.min(Math.max(limit, 1), 200);
    if (driveId) {
      const res = await this.db
        .prepare(
          `SELECT * FROM drive_access_logs WHERE drive_id = ? ORDER BY created_at DESC LIMIT ?`,
        )
        .bind(driveId, capped)
        .all<DriveAccessLogRow>();
      return res.results ?? [];
    }
    const res = await this.db
      .prepare(`SELECT * FROM drive_access_logs ORDER BY created_at DESC LIMIT ?`)
      .bind(capped)
      .all<DriveAccessLogRow>();
    return res.results ?? [];
  }

  // ---- Drive OAuth Sessions (Chrome copy-link auto-onboarding for Rclone Google Drive) ----

  async createDriveOAuthSession(
    input: {
      session_id?: string;
      flow_mode: "web_callback" | "gcloud_sdk_code" | "rclone_loopback";
      access_mode: DriveAccessMode;
      strict_ro_scope: boolean;
      purpose: DrivePurpose;
      remote_name?: string | null;
      label?: string | null;
      account_id?: string | null;
      base_path?: string | null;
      notes?: string;
      quota_project?: string | null;
      priority: number;
      pkce_verifier?: string | null;
      redirect_uri: string;
      client_id: string;
      ttl_minutes?: number;
    },
    now = new Date(),
  ): Promise<DriveOAuthSessionRow> {
    const id = input.session_id ?? newId("doauth");
    const createdAt = nowIso(now);
    const expiresAt = new Date(
      now.getTime() + (input.ttl_minutes ?? 15) * 60_000,
    ).toISOString();

    await this.db
      .prepare(
        `INSERT INTO drive_oauth_sessions (
          session_id, flow_mode, status, access_mode, strict_ro_scope, purpose,
          remote_name, label, account_id, base_path, notes, quota_project, priority,
          pkce_verifier, redirect_uri, client_id, created_at, expires_at
        ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.flow_mode,
        input.access_mode,
        input.strict_ro_scope ? 1 : 0,
        input.purpose,
        input.remote_name ?? null,
        input.label ?? null,
        input.account_id ?? null,
        input.base_path ?? null,
        input.notes ?? "",
        input.quota_project ?? null,
        input.priority,
        input.pkce_verifier ?? null,
        input.redirect_uri,
        input.client_id,
        createdAt,
        expiresAt,
      )
      .run();

    return (await this.getDriveOAuthSession(id))!;
  }

  async getDriveOAuthSession(sessionId: string): Promise<DriveOAuthSessionRow | null> {
    const row = await this.db
      .prepare(`SELECT * FROM drive_oauth_sessions WHERE session_id = ?`)
      .bind(sessionId)
      .first<DriveOAuthSessionRow>();
    return row ?? null;
  }

  async completeDriveOAuthSession(
    sessionId: string,
    result: {
      status: "completed" | "failed" | "expired";
      imported_drive_id?: string | null;
      imported_drive_name?: string | null;
      imported_email?: string | null;
      imported_label?: string | null;
      vault_key_version?: string | null;
      error_message?: string | null;
    },
    now = new Date(),
  ): Promise<DriveOAuthSessionRow | null> {
    await this.db
      .prepare(
        `UPDATE drive_oauth_sessions
         SET status = ?,
             imported_drive_id = COALESCE(?, imported_drive_id),
             imported_drive_name = COALESCE(?, imported_drive_name),
             imported_email = COALESCE(?, imported_email),
             imported_label = COALESCE(?, imported_label),
             vault_key_version = COALESCE(?, vault_key_version),
             error_message = ?,
             pkce_verifier = NULL,
             completed_at = ?
         WHERE session_id = ?`,
      )
      .bind(
        result.status,
        result.imported_drive_id ?? null,
        result.imported_drive_name ?? null,
        result.imported_email ?? null,
        result.imported_label ?? null,
        result.vault_key_version ?? null,
        result.error_message ?? null,
        nowIso(now),
        sessionId,
      )
      .run();
    return this.getDriveOAuthSession(sessionId);
  }
}
