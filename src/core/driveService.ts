import { decryptSecretObject, encryptSecretObject } from "../crypto/vault.js";
import type { PoolStore } from "../db/store.js";
import {
  newId,
  toPublicDrive,
  type DriveAccessMode,
  type DriveOperation,
  type DrivePurpose,
  type Env,
  type PublicRcloneDriveView,
  type RcloneDriveRow,
  type StoredRcloneConfig,
} from "../types.js";
import { assertInstanceOwnership, HttpError } from "./guards.js";
import {
  buildDriveExecutionPlan,
  describeConfigKeys,
  normalizeDriveOperation,
  parseRcloneIni,
  renderRcloneIniForGrant,
  requiredModeForOperation,
  resolveRemotePath,
  sanitizeRemoteName,
  sanitizeSubpath,
  type DriveExecutionPlan,
} from "./rclone.js";

const VALID_PURPOSES = new Set<DrivePurpose>(["archive", "transit", "dataset", "general"]);

export function normalizeDriveAccessMode(raw?: unknown, fallback: DriveAccessMode = "ro"): DriveAccessMode {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const v = String(raw).trim().toLowerCase();
  if (v === "ro" || v === "read" || v === "readonly" || v === "read_only") return "ro";
  if (v === "rw" || v === "readwrite" || v === "read_write" || v === "write") return "rw";
  throw new HttpError(400, `Invalid access_mode "${raw}": expected "ro" or "rw"`, "INVALID_ACCESS_MODE");
}

export function normalizeDrivePurpose(raw?: unknown, fallback: DrivePurpose = "general"): DrivePurpose {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const v = String(raw).trim().toLowerCase() as DrivePurpose;
  if (VALID_PURPOSES.has(v)) return v;
  throw new HttpError(
    400,
    `Invalid purpose "${raw}": expected one of archive, transit, dataset, general`,
    "INVALID_DRIVE_PURPOSE",
  );
}

export class RcloneDriveService {
  constructor(
    private readonly store: PoolStore,
    private readonly env: Env,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  async listPublicDrives(opts?: {
    onlyEnabled?: boolean;
    accountId?: string;
    accessMode?: DriveAccessMode;
    purpose?: DrivePurpose;
  }): Promise<PublicRcloneDriveView[]> {
    const [drives, accounts] = await Promise.all([
      this.store.listDrives(opts),
      this.store.listAccounts(false),
    ]);
    const accountMap = new Map(accounts.map((a) => [a.account_id, a]));
    return drives.map((d) => {
      const linked = d.account_id ? accountMap.get(d.account_id) ?? null : null;
      return toPublicDrive(d, linked ? { email: linked.email, label: linked.label } : null);
    });
  }

  /** Import one or multiple remotes from a pasted rclone.conf INI text. */
  async importFromIni(input: {
    rclone_conf_ini: string;
    access_mode?: DriveAccessMode;
    purpose?: DrivePurpose;
    account_id?: string | null;
    account_email?: string | null;
    base_path?: string | null;
    notes?: string;
    label_prefix?: string;
    label_override?: string;
    priority?: number;
    enabled?: boolean;
  }): Promise<PublicRcloneDriveView[]> {
    const sections = parseRcloneIni(input.rclone_conf_ini);
    const linkedAccount = input.account_id
      ? await this.store.getAccountById(input.account_id)
      : input.account_email
        ? await this.store.getAccountByEmail(input.account_email)
        : null;

    if (input.account_id && !linkedAccount) {
      throw new HttpError(404, `Linked account ${input.account_id} not found`, "ACCOUNT_NOT_FOUND");
    }

    const basePath = sanitizeSubpath(input.base_path) || null;
    const savedList: PublicRcloneDriveView[] = [];
    const now = this.nowFn();

    for (let idx = 0; idx < sections.length; idx++) {
      const sec = sections[idx];
      const existing = await this.store.getDriveByName(sec.name);
      const driveId = existing?.drive_id ?? newId("drv");

      const encrypted = await encryptSecretObject<StoredRcloneConfig>(
        {
          remote_type: sec.remote_type,
          config: sec.config,
        },
        this.env.VAULT_MASTER_KEY,
        `drive:${driveId}`,
      );

      const label =
        sections.length === 1 && input.label_override?.trim()
          ? input.label_override.trim()
          : input.label_prefix?.trim()
            ? `${input.label_prefix.trim()} · ${sec.name}`
            : existing?.label ?? sec.name;

      const row = await this.store.upsertDrive(
        {
          drive_id: driveId,
          name: sec.name,
          label,
          remote_type: sec.remote_type,
          account_id: linkedAccount?.account_id ?? null,
          account_email: input.account_email?.trim() || linkedAccount?.email || null,
          access_mode: input.access_mode ?? "ro",
          purpose: input.purpose ?? "general",
          base_path: basePath,
          notes: input.notes ?? "",
          encrypted_rclone_config: encrypted,
          config_keys: sec.public_keys,
          priority: (input.priority ?? 100) + idx,
          enabled: input.enabled ?? true,
        },
        now,
      );

      savedList.push(
        toPublicDrive(
          row,
          linkedAccount ? { email: linkedAccount.email, label: linkedAccount.label } : null,
        ),
      );
    }

    return savedList;
  }

  /** Upsert a single drive from structured config object or INI. */
  async upsertDrive(input: {
    drive_id?: string;
    name: string;
    label?: string;
    remote_type?: string;
    rclone_conf_ini?: string;
    rclone_config?: Record<string, string>;
    access_mode?: DriveAccessMode;
    purpose?: DrivePurpose;
    account_id?: string | null;
    account_email?: string | null;
    base_path?: string | null;
    notes?: string;
    priority?: number;
    enabled?: boolean;
  }): Promise<PublicRcloneDriveView> {
    if (input.rclone_conf_ini && input.rclone_conf_ini.trim()) {
      const imported = await this.importFromIni({
        rclone_conf_ini: input.rclone_conf_ini,
        access_mode: input.access_mode,
        purpose: input.purpose,
        account_id: input.account_id,
        account_email: input.account_email,
        base_path: input.base_path,
        notes: input.notes,
        label_override: input.label,
        priority: input.priority,
        enabled: input.enabled,
      });
      return imported[0];
    }

    const name = sanitizeRemoteName(input.name);
    const configObj: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.rclone_config ?? {})) {
      if (v !== undefined && v !== null) configObj[k.trim()] = String(v);
    }
    const remoteType = (input.remote_type?.trim() || configObj.type || "").trim();
    if (!remoteType) {
      throw new HttpError(400, "remote_type (or rclone_config.type) is required", "INVALID_INPUT");
    }
    configObj.type = remoteType;

    const linkedAccount = input.account_id
      ? await this.store.getAccountById(input.account_id)
      : input.account_email
        ? await this.store.getAccountByEmail(input.account_email)
        : null;
    if (input.account_id && !linkedAccount) {
      throw new HttpError(404, `Linked account ${input.account_id} not found`, "ACCOUNT_NOT_FOUND");
    }

    const existing =
      (input.drive_id ? await this.store.getDriveById(input.drive_id) : null) ??
      (await this.store.getDriveByName(name));
    const driveId = existing?.drive_id ?? (input.drive_id?.trim() || newId("drv"));

    const encrypted = await encryptSecretObject<StoredRcloneConfig>(
      { remote_type: remoteType, config: configObj },
      this.env.VAULT_MASTER_KEY,
      `drive:${driveId}`,
    );

    const saved = await this.store.upsertDrive(
      {
        drive_id: driveId,
        name,
        label: input.label?.trim() || existing?.label || name,
        remote_type: remoteType,
        account_id: linkedAccount?.account_id ?? null,
        account_email: input.account_email?.trim() || linkedAccount?.email || null,
        access_mode: input.access_mode ?? existing?.access_mode ?? "ro",
        purpose: input.purpose ?? existing?.purpose ?? "general",
        base_path:
          input.base_path === undefined ? existing?.base_path ?? null : sanitizeSubpath(input.base_path) || null,
        notes: input.notes === undefined ? existing?.notes ?? "" : input.notes,
        encrypted_rclone_config: encrypted,
        config_keys: describeConfigKeys(configObj),
        priority: input.priority ?? existing?.priority ?? 100,
        enabled: input.enabled ?? true,
      },
      this.nowFn(),
    );

    return toPublicDrive(
      saved,
      linkedAccount ? { email: linkedAccount.email, label: linkedAccount.label } : null,
    );
  }

  /** Update drive metadata, RO/RW policy, notes, linked account, or optionally rotate rclone config. */
  async updateDrive(
    driveId: string,
    patch: {
      label?: string;
      access_mode?: DriveAccessMode;
      purpose?: DrivePurpose;
      account_id?: string | null;
      account_email?: string | null;
      base_path?: string | null;
      notes?: string;
      priority?: number;
      enabled?: boolean;
      rclone_conf_ini?: string;
      rclone_config?: Record<string, string>;
    },
  ): Promise<PublicRcloneDriveView> {
    const existing = await this.store.getDriveById(driveId);
    if (!existing) {
      throw new HttpError(404, `Drive ${driveId} not found`, "DRIVE_NOT_FOUND");
    }

    let linkedAccount =
      patch.account_id === undefined
        ? existing.account_id
          ? await this.store.getAccountById(existing.account_id)
          : null
        : patch.account_id === null || patch.account_id === ""
          ? null
          : await this.store.getAccountById(patch.account_id);

    if (patch.account_id && !linkedAccount) {
      throw new HttpError(404, `Linked account ${patch.account_id} not found`, "ACCOUNT_NOT_FOUND");
    }

    let encryptedConfig: string | undefined;
    let configKeys: string[] | undefined;
    let remoteType: string | undefined;

    if (patch.rclone_conf_ini && patch.rclone_conf_ini.trim()) {
      const parsed = parseRcloneIni(patch.rclone_conf_ini);
      const sec = parsed[0];
      remoteType = sec.remote_type;
      configKeys = sec.public_keys;
      encryptedConfig = await encryptSecretObject<StoredRcloneConfig>(
        { remote_type: sec.remote_type, config: sec.config },
        this.env.VAULT_MASTER_KEY,
        `drive:${driveId}`,
      );
    } else if (patch.rclone_config && Object.keys(patch.rclone_config).length > 0) {
      const configObj: Record<string, string> = {};
      for (const [k, v] of Object.entries(patch.rclone_config)) {
        if (v !== undefined && v !== null) configObj[k.trim()] = String(v);
      }
      remoteType = configObj.type || existing.remote_type;
      configObj.type = remoteType;
      configKeys = describeConfigKeys(configObj);
      encryptedConfig = await encryptSecretObject<StoredRcloneConfig>(
        { remote_type: remoteType, config: configObj },
        this.env.VAULT_MASTER_KEY,
        `drive:${driveId}`,
      );
    }

    const updated = await this.store.updateDrive(
      driveId,
      {
        label: patch.label?.trim() || undefined,
        remote_type: remoteType,
        access_mode: patch.access_mode,
        purpose: patch.purpose,
        account_id:
          patch.account_id === undefined
            ? undefined
            : patch.account_id === null || patch.account_id === ""
              ? null
              : patch.account_id,
        account_email:
          patch.account_email === undefined
            ? patch.account_id === null || patch.account_id === ""
              ? null
              : linkedAccount?.email ?? undefined
            : patch.account_email,
        base_path:
          patch.base_path === undefined
            ? undefined
            : patch.base_path === null
              ? null
              : sanitizeSubpath(patch.base_path) || null,
        notes: patch.notes,
        priority: patch.priority,
        enabled: patch.enabled,
        encrypted_rclone_config: encryptedConfig,
        config_keys: configKeys,
      },
      this.nowFn(),
    );

    if (!updated) {
      throw new HttpError(404, `Drive ${driveId} not found`, "DRIVE_NOT_FOUND");
    }
    return toPublicDrive(
      updated,
      linkedAccount ? { email: linkedAccount.email, label: linkedAccount.label } : null,
    );
  }

  /**
   * Central MCP gateway for any Colab backup/archive/transit/read request.
   * Enforces:
   *  1. Ownership Guard if instance_id is specified;
   *  2. Enabled status;
   *  3. Strict RO/RW enforcement (ro drive hard-rejects write/backup/transit_upload/mount_rw with 403);
   *  4. Audit logging in drive_access_logs (both allowed & denied);
   *  5. Short-lived single-use grant issuance without exposing plaintext secrets in MCP response.
   */
  async requestDriveAccess(input: {
    agent: string;
    operation: string;
    drive_id?: string;
    drive_name?: string;
    purpose?: DrivePurpose;
    account_id?: string;
    instance_id?: string;
    thread_id?: string;
    target_subpath?: string;
    local_path?: string;
    mount_point?: string;
    purpose_note?: string;
    isAdmin?: boolean;
  }): Promise<DriveExecutionPlan> {
    const agent = input.agent.trim();
    if (!agent) {
      throw new HttpError(400, "agent is required for drive access request", "MISSING_AGENT");
    }

    const operation: DriveOperation = normalizeDriveOperation(input.operation);
    const requestedMode = requiredModeForOperation(operation);
    const targetSubpath = sanitizeSubpath(input.target_subpath) || null;
    const now = this.nowFn();

    // Enforce Ownership Guard when tied to a claimed Colab instance
    let resolvedThreadId = input.thread_id?.trim() || null;
    if (input.instance_id && input.instance_id.trim()) {
      const inst = await this.store.getInstanceById(input.instance_id.trim());
      if (!inst) {
        throw new HttpError(404, `Instance ${input.instance_id} not found`, "INSTANCE_NOT_FOUND");
      }
      assertInstanceOwnership(inst, agent, "get_connection", input.isAdmin ?? false);
      if (!resolvedThreadId && inst.owner_thread_id) {
        resolvedThreadId = inst.owner_thread_id;
      }
    }

    // Resolve target drive explicitly or by purpose + required mode
    let drive: RcloneDriveRow | null = null;
    if (input.drive_id?.trim()) {
      drive = await this.store.getDriveById(input.drive_id.trim());
    } else if (input.drive_name?.trim()) {
      drive = await this.store.getDriveByName(input.drive_name.trim());
    } else {
      const candidates = await this.store.listDrives({
        onlyEnabled: true,
        accountId: input.account_id?.trim() || undefined,
        purpose: input.purpose,
        accessMode: requestedMode === "rw" ? "rw" : undefined,
      });
      // For read requests, prefer 'ro' drives first or highest priority enabled drive
      if (candidates.length > 0) {
        drive = candidates[0];
      } else if (input.purpose) {
        // Fallback to 'general' purpose drives matching mode
        const generalCandidates = await this.store.listDrives({
          onlyEnabled: true,
          accountId: input.account_id?.trim() || undefined,
          purpose: "general",
          accessMode: requestedMode === "rw" ? "rw" : undefined,
        });
        drive = generalCandidates[0] ?? null;
      }
    }

    if (!drive) {
      throw new HttpError(
        404,
        `No matching Rclone drive found (drive_id=${input.drive_id ?? "-"}, drive_name=${input.drive_name ?? "-"}, purpose=${input.purpose ?? "-"}, required_mode=${requestedMode})`,
        "DRIVE_NOT_FOUND",
      );
    }

    if (drive.enabled !== 1) {
      await this.store.recordDriveAccessLog(
        {
          drive_id: drive.drive_id,
          drive_name: drive.name,
          instance_id: input.instance_id?.trim() || null,
          agent,
          thread_id: resolvedThreadId,
          operation,
          requested_mode: requestedMode,
          target_subpath: targetSubpath,
          purpose_note: input.purpose_note?.trim() || null,
          decision: "denied",
          deny_reason: "DRIVE_DISABLED",
        },
        now,
      );
      throw new HttpError(403, `Drive "${drive.label}" (${drive.name}) is disabled`, "DRIVE_DISABLED");
    }

    // Hard RO vs RW permission guard
    if (drive.access_mode === "ro" && requestedMode === "rw") {
      const reason = `Drive "${drive.label}" (${drive.name}) is READ-ONLY (ro); operation "${operation}" requires rw permission`;
      await this.store.recordDriveAccessLog(
        {
          drive_id: drive.drive_id,
          drive_name: drive.name,
          instance_id: input.instance_id?.trim() || null,
          agent,
          thread_id: resolvedThreadId,
          operation,
          requested_mode: requestedMode,
          target_subpath: targetSubpath,
          purpose_note: input.purpose_note?.trim() || null,
          decision: "denied",
          deny_reason: "DRIVE_READ_ONLY",
        },
        now,
      );
      throw new HttpError(403, reason, "DRIVE_READ_ONLY", {
        drive_id: drive.drive_id,
        drive_name: drive.name,
        access_mode: drive.access_mode,
        requested_operation: operation,
        requested_mode: requestedMode,
      });
    }

    // Effective mode applies least-privilege: even on an rw drive, read operations get effective_mode="ro"
    const effectiveMode: DriveAccessMode = requestedMode;

    const grant = await this.store.createDriveGrant(
      {
        drive_id: drive.drive_id,
        drive_name: drive.name,
        instance_id: input.instance_id?.trim() || null,
        agent,
        thread_id: resolvedThreadId,
        operation,
        effective_mode: effectiveMode,
        target_subpath: targetSubpath,
        purpose_note: input.purpose_note?.trim() || null,
        ttl_minutes: 10,
      },
      now,
    );

    await this.store.recordDriveAccessLog(
      {
        drive_id: drive.drive_id,
        drive_name: drive.name,
        instance_id: input.instance_id?.trim() || null,
        agent,
        thread_id: resolvedThreadId,
        operation,
        requested_mode: requestedMode,
        target_subpath: targetSubpath,
        purpose_note: input.purpose_note?.trim() || null,
        decision: "allowed",
        deny_reason: null,
      },
      now,
    );

    const linkedAccount = drive.account_id
      ? await this.store.getAccountById(drive.account_id)
      : null;

    return buildDriveExecutionPlan({
      grantId: grant.grant_id,
      expiresAt: grant.expires_at,
      drive,
      linkedAccount,
      agent,
      operation,
      effectiveMode,
      targetSubpath,
      localPath: input.local_path,
      mountPoint: input.mount_point,
    });
  }

  /**
   * Single-use grant redemption used exclusively by local CLI (`colab_pool_cli.py rclone-config`)
   * to write an isolated 0600 rclone.conf without exposing credentials in LLM chat / MCP responses.
   */
  async redeemGrant(input: {
    grant_id: string;
    agent: string;
    isAdmin?: boolean;
  }): Promise<{
    grant_id: string;
    drive_id: string;
    drive_name: string;
    effective_mode: DriveAccessMode;
    operation: DriveOperation;
    resolved_remote_path: string;
    rclone_conf_ini: string;
  }> {
    const grant = await this.store.getDriveGrant(input.grant_id);
    if (!grant) {
      throw new HttpError(404, `Drive grant ${input.grant_id} not found`, "GRANT_NOT_FOUND");
    }
    if (!input.isAdmin && grant.agent !== input.agent.trim()) {
      throw new HttpError(
        403,
        `Grant ${grant.grant_id} belongs to agent "${grant.agent}", not "${input.agent}"`,
        "GRANT_OWNERSHIP_MISMATCH",
      );
    }
    if (grant.redeemed_at) {
      throw new HttpError(
        409,
        `Drive grant ${grant.grant_id} has already been redeemed`,
        "GRANT_ALREADY_REDEEMED",
      );
    }
    const now = this.nowFn();
    if (Date.parse(grant.expires_at) < now.getTime()) {
      throw new HttpError(410, `Drive grant ${grant.grant_id} has expired`, "GRANT_EXPIRED");
    }

    const drive = await this.store.getDriveById(grant.drive_id);
    if (!drive || drive.enabled !== 1) {
      throw new HttpError(403, `Drive ${grant.drive_id} is unavailable or disabled`, "DRIVE_UNAVAILABLE");
    }
    // Re-check RO/RW policy at redemption time in case admin downgraded drive to RO after grant creation
    if (drive.access_mode === "ro" && grant.effective_mode === "rw") {
      throw new HttpError(
        403,
        `Drive "${drive.label}" was downgraded to read-only; rw grant revoked`,
        "DRIVE_READ_ONLY",
      );
    }

    const marked = await this.store.markDriveGrantRedeemed(grant.grant_id, now);
    if (!marked) {
      throw new HttpError(409, `Drive grant ${grant.grant_id} was already redeemed`, "GRANT_ALREADY_REDEEMED");
    }

    const stored = await decryptSecretObject<StoredRcloneConfig>(
      drive.encrypted_rclone_config,
      this.env.VAULT_MASTER_KEY,
      `drive:${drive.drive_id}`,
    );

    const ini = renderRcloneIniForGrant(drive.name, stored, grant.effective_mode);
    const resolvedRemotePath = resolveRemotePath(
      drive.name,
      drive.base_path,
      grant.target_subpath,
    );

    return {
      grant_id: grant.grant_id,
      drive_id: drive.drive_id,
      drive_name: drive.name,
      effective_mode: grant.effective_mode,
      operation: grant.operation,
      resolved_remote_path: resolvedRemotePath,
      rclone_conf_ini: ini,
    };
  }
}
