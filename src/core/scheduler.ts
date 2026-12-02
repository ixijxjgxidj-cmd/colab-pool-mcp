import { sanitizeErrorMessage } from "../crypto/vault.js";
import type { PoolStore } from "../db/store.js";
import { toProviderAccountContext } from "../providers/factory.js";
import { formatColabNotebookHash } from "../providers/real.js";
import {
  ColabApiError,
  type ColabProvider,
  type RuntimeExecResult,
  type RuntimeFileEntry,
  type RuntimeFileReadResult,
} from "../providers/types.js";
import {
  isActiveLedgerState,
  isGpuOrTpuHardware,
  isHighMemHardware,
  newId,
  normalizeHardwareType,
  nowIso,
  type AccountTier,
  type ColabAccountRow,
  type ColabInstanceRow,
  type DispatchAttemptStep,
  type Env,
  type HardwareType,
  type OverflowReason,
  type TaskSize,
} from "../types.js";
import {
  assertInstanceOwnership,
  buildConnectionGuide,
  HttpError,
  type ConnectionGuide,
} from "./guards.js";

export interface ClaimRequest {
  agent: string;
  thread_id?: string;
  task_title: string;
  task_size?: TaskSize;
  hardware_type?: string;
  high_ram?: boolean;
  allow_paid_fallback?: boolean;
  session_name?: string;
  task_progress?: string;
}

export interface ClaimResult {
  instance: ColabInstanceRow;
  account_id: string;
  account_label: string;
  account_email: string;
  account_tier: AccountTier;
  overflow_reason: OverflowReason | string | null;
  attempted_path: DispatchAttemptStep[];
  connection: ConnectionGuide;
}

export interface ReleaseResult {
  instance: ColabInstanceRow;
  verified_removed: boolean;
  ccu_balance?: number;
  ccu_updated?: boolean;
  warning?: string;
}

export interface SchedulerRuntimeOptions {
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  retry503DelayMs?: number;
}

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function generateNotebookHash(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function notebookHashMatches(remoteHash: string, localHash: string): boolean {
  if (!remoteHash || !localHash) return false;
  if (remoteHash === localHash) return true;
  return formatColabNotebookHash(remoteHash) === formatColabNotebookHash(localHash);
}

function validateShellPath(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new HttpError(400, `${fieldName} cannot be empty`, "INVALID_INPUT");
  }
  if (/[\r\n\0]/.test(trimmed)) {
    throw new HttpError(
      400,
      `${fieldName} contains forbidden control characters or newlines`,
      "INVALID_PATH",
    );
  }
  return trimmed;
}

function posixSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function toBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export class ColabScheduler {
  private readonly nowFn: () => Date;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly retry503DelayMs: number;

  constructor(
    private readonly store: PoolStore,
    private readonly provider: ColabProvider,
    private readonly env: Env,
    opts: SchedulerRuntimeOptions = {},
  ) {
    this.nowFn = opts.now ?? (() => new Date());
    this.sleepFn = opts.sleep ?? defaultSleep;
    this.retry503DelayMs =
      opts.retry503DelayMs ??
      Math.max(0, Number(env.HTTP_503_RETRY_DELAY_MS ?? "1500"));
  }

  private async countActiveSlots(accountId: string): Promise<{
    cpu: number;
    gpu: number;
  }> {
    const instances = await this.store.listNonTerminatedInstancesByAccount(accountId);
    let cpu = 0;
    let gpu = 0;
    for (const inst of instances) {
      if (!isActiveLedgerState(inst.state) && inst.state !== "orphaned") continue;
      if (isGpuOrTpuHardware(inst.hardware_type)) {
        gpu += 1;
      } else {
        cpu += 1;
      }
    }
    return { cpu, gpu };
  }

  async claim(req: ClaimRequest): Promise<ClaimResult> {
    if (!req.agent || req.agent.trim() === "") {
      throw new HttpError(400, "agent is required", "INVALID_INPUT");
    }
    if (!req.task_title || req.task_title.trim() === "") {
      throw new HttpError(400, "task_title is required", "INVALID_INPUT");
    }

    const requestId = newId("req");
    const taskSize: TaskSize = req.task_size === "large" ? "large" : "small";
    const requestedHardware = normalizeHardwareType(req.hardware_type, req.high_ram);
    const needsGpu = isGpuOrTpuHardware(requestedHardware);
    const needsHighRam = Boolean(req.high_ram) || isHighMemHardware(requestedHardware);

    const settings = await this.store.getSettings(
      Number(this.env.DEFAULT_COOLDOWN_MINUTES ?? "10") || 10,
    );
    const allowPaidFallback =
      req.allow_paid_fallback !== undefined
        ? req.allow_paid_fallback
        : settings.small_task_allow_paid_fallback;

    const isLargeRoute = taskSize === "large" || needsGpu || needsHighRam;

    // Hard constraint: small task overflow to paid MUST strictly remain Standard CPU (never upgrade to GPU)
    const effectiveHardware: HardwareType = isLargeRoute ? requestedHardware : "cpu";

    const candidateTiers: AccountTier[] = isLargeRoute
      ? ["paid"]
      : allowPaidFallback
        ? ["free", "paid"]
        : ["free"];

    const attemptedPath: DispatchAttemptStep[] = [];
    let primaryOverflowReason: OverflowReason | null = null;
    const recordOverflow = (reason: OverflowReason) => {
      if (!primaryOverflowReason) {
        primaryOverflowReason = reason;
      }
    };

    const sessionName =
      req.session_name?.trim() ||
      `${req.agent.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "agent"}-${newId("s").slice(2, 8)}`;

    for (const tier of candidateTiers) {
      const accounts = await this.store.listAccountsByTier(tier);
      const hardwareForTier: HardwareType =
        !isLargeRoute && tier === "paid" ? "cpu" : effectiveHardware;
      const resourceIsGpu = isGpuOrTpuHardware(hardwareForTier);

      for (const account of accounts) {
        const now = this.nowFn();
        const nowMs = now.getTime();

        if (account.token_health === "error") {
          attemptedPath.push({
            account_id: account.account_id,
            account_label: account.label,
            tier: account.tier,
            result: "skipped",
            reason: "token_error",
            detail: account.last_error ?? "Token health is error",
          });
          recordOverflow("token_error");
          continue;
        }

        // Check cooldown for corresponding resource (CPU or GPU)
        const cooldownUntil = resourceIsGpu
          ? account.gpu_cooldown_until
          : account.cpu_cooldown_until;
        if (cooldownUntil && Date.parse(cooldownUntil) > nowMs) {
          attemptedPath.push({
            account_id: account.account_id,
            account_label: account.label,
            tier: account.tier,
            result: "skipped",
            reason: "cooldown",
            detail: `In ${resourceIsGpu ? "GPU" : "CPU"} cooldown until ${cooldownUntil}`,
          });
          recordOverflow("cooldown");
          continue;
        }

        // Check CCU reserve floor for paid tier
        if (tier === "paid" && account.ccu_balance < account.ccu_reserve_floor) {
          attemptedPath.push({
            account_id: account.account_id,
            account_label: account.label,
            tier: account.tier,
            result: "skipped",
            reason: "ccu_below_floor",
            detail: `ccu_balance=${account.ccu_balance} < floor=${account.ccu_reserve_floor}`,
          });
          recordOverflow("ccu_below_floor");
          continue;
        }

        // Fill-single-account-first slot check
        const slots = await this.countActiveSlots(account.account_id);
        const used = resourceIsGpu ? slots.gpu : slots.cpu;
        const limit = resourceIsGpu ? account.max_gpu_slots : account.max_cpu_slots;
        if (used >= limit) {
          attemptedPath.push({
            account_id: account.account_id,
            account_label: account.label,
            tier: account.tier,
            result: "skipped",
            reason: "slot_full",
            detail: `${resourceIsGpu ? "GPU" : "CPU"} slots full (${used}/${limit})`,
          });
          recordOverflow("slot_full");
          continue;
        }

        // Attempt assignment on this account with idempotent notebook_hash
        const notebookHash = generateNotebookHash();
        const providerCtx = await toProviderAccountContext(
          account,
          this.env.VAULT_MASTER_KEY,
        );

        try {
          const assigned = await this.provider.assign(providerCtx, {
            notebook_hash: notebookHash,
            hardware_type: hardwareForTier,
            session_name: sessionName,
          });

          const instance = await this.store.createInstance(
            {
              account_id: account.account_id,
              endpoint_id: assigned.endpoint_id,
              session_name: sessionName,
              notebook_hash: assigned.notebook_hash,
              hardware_type: hardwareForTier,
              cpu_model: assigned.cpu_model,
              accelerator: assigned.accelerator,
              state: "active",
              owner_agent: req.agent,
              owner_thread_id: req.thread_id ?? null,
              task_title: req.task_title,
              task_progress: req.task_progress ?? "provisioned",
            },
            this.nowFn(),
          );

          attemptedPath.push({
            account_id: account.account_id,
            account_label: account.label,
            tier: account.tier,
            result: "assigned",
            detail: `endpoint=${assigned.endpoint_id} hw=${hardwareForTier}`,
          });

          await this.store.recordDispatchEvent({
            request_id: requestId,
            requested_task_size: taskSize,
            requested_hardware: requestedHardware,
            owner_agent: req.agent,
            owner_thread_id: req.thread_id ?? null,
            task_title: req.task_title,
            allow_paid_fallback: allowPaidFallback,
            attempted_path: attemptedPath,
            overflow_reason: primaryOverflowReason,
            final_account_id: account.account_id,
            final_account_label: account.label,
            final_instance_id: instance.instance_id,
            final_hardware_type: hardwareForTier,
            outcome: "assigned",
            now: this.nowFn(),
          });

          const freshAccount = (await this.store.getAccountById(account.account_id)) ?? account;
          return {
            instance,
            account_id: freshAccount.account_id,
            account_label: freshAccount.label,
            account_email: freshAccount.email,
            account_tier: freshAccount.tier,
            overflow_reason: primaryOverflowReason,
            attempted_path: attemptedPath,
            connection: buildConnectionGuide(instance, freshAccount),
          };
        } catch (err) {
          const safeMsg = sanitizeErrorMessage(err);
          const apiErr = err instanceof ColabApiError ? err : null;

          // Case 1: HTTP 400 / Quota exceeded -> set resource cooldown & seamlessly try next account
          if (apiErr && (apiErr.status === 400 || apiErr.code === "QUOTA_EXCEEDED")) {
            const cdUntil = new Date(
              this.nowFn().getTime() + settings.default_cooldown_minutes * 60_000,
            ).toISOString();
            await this.store.updateAccount(
              account.account_id,
              resourceIsGpu
                ? { gpu_cooldown_until: cdUntil, last_error: safeMsg }
                : { cpu_cooldown_until: cdUntil, last_error: safeMsg },
              this.nowFn(),
            );
            attemptedPath.push({
              account_id: account.account_id,
              account_label: account.label,
              tier: account.tier,
              result: "http_400",
              reason: "http_400",
              detail: `${safeMsg}; cooldown until ${cdUntil}`,
            });
            recordOverflow("http_400");
            continue;
          }

          // Case 2: HTTP 503 -> Idempotent check with SAME notebook_hash before switching account
          if (apiErr && (apiErr.status === 503 || apiErr.code === "SERVICE_UNAVAILABLE")) {
            await this.sleepFn(this.retry503DelayMs);
            let recovered = null;
            try {
              const remoteList = await this.provider.listAssignments(providerCtx);
              recovered =
                remoteList.find((a) => notebookHashMatches(a.notebook_hash, notebookHash)) ??
                null;
            } catch {
              recovered = null;
            }

            if (recovered) {
              const instance = await this.store.createInstance(
                {
                  account_id: account.account_id,
                  endpoint_id: recovered.endpoint_id,
                  session_name: sessionName,
                  notebook_hash: notebookHash,
                  hardware_type: hardwareForTier,
                  cpu_model: recovered.cpu_model ?? null,
                  accelerator: recovered.accelerator ?? null,
                  state: "active",
                  owner_agent: req.agent,
                  owner_thread_id: req.thread_id ?? null,
                  task_title: req.task_title,
                  task_progress: req.task_progress ?? "recovered-after-503",
                },
                this.nowFn(),
              );

              attemptedPath.push({
                account_id: account.account_id,
                account_label: account.label,
                tier: account.tier,
                result: "http_503_recovered",
                reason: "http_503_recovered",
                detail: `Recovered implicitly created endpoint=${recovered.endpoint_id} by notebook_hash=${notebookHash}`,
              });

              await this.store.recordDispatchEvent({
                request_id: requestId,
                requested_task_size: taskSize,
                requested_hardware: requestedHardware,
                owner_agent: req.agent,
                owner_thread_id: req.thread_id ?? null,
                task_title: req.task_title,
                allow_paid_fallback: allowPaidFallback,
                attempted_path: attemptedPath,
                overflow_reason: "http_503_recovered",
                final_account_id: account.account_id,
                final_account_label: account.label,
                final_instance_id: instance.instance_id,
                final_hardware_type: hardwareForTier,
                outcome: "assigned",
                now: this.nowFn(),
              });

              const freshAccount =
                (await this.store.getAccountById(account.account_id)) ?? account;
              return {
                instance,
                account_id: freshAccount.account_id,
                account_label: freshAccount.label,
                account_email: freshAccount.email,
                account_tier: freshAccount.tier,
                overflow_reason: "http_503_recovered",
                attempted_path: attemptedPath,
                connection: buildConnectionGuide(instance, freshAccount),
              };
            }

            // Confirmed NOT created: brief cooldown (3 min) then continue to next account
            const briefCd = new Date(this.nowFn().getTime() + 3 * 60_000).toISOString();
            await this.store.updateAccount(
              account.account_id,
              resourceIsGpu
                ? { gpu_cooldown_until: briefCd, last_error: safeMsg }
                : { cpu_cooldown_until: briefCd, last_error: safeMsg },
              this.nowFn(),
            );
            attemptedPath.push({
              account_id: account.account_id,
              account_label: account.label,
              tier: account.tier,
              result: "http_503_failed",
              reason: "http_503_failed",
              detail: `${safeMsg}; verified no implicit assignment, brief cooldown until ${briefCd}`,
            });
            recordOverflow("http_503_failed");
            continue;
          }

          // Case 3: Auth failure -> mark token_health=error and move to next account
          if (apiErr && (apiErr.status === 401 || apiErr.code === "AUTH_FAILED")) {
            await this.store.updateAccount(
              account.account_id,
              { token_health: "error", last_error: safeMsg },
              this.nowFn(),
            );
            attemptedPath.push({
              account_id: account.account_id,
              account_label: account.label,
              tier: account.tier,
              result: "error",
              reason: "token_error",
              detail: safeMsg,
            });
            recordOverflow("token_error");
            continue;
          }

          // Unexpected error: record and continue trying other accounts
          attemptedPath.push({
            account_id: account.account_id,
            account_label: account.label,
            tier: account.tier,
            result: "error",
            detail: safeMsg,
          });
        }
      }
    }

    // All candidate accounts exhausted
    const errorMessage = !isLargeRoute && !allowPaidFallback
      ? `Free pool exhausted for small task (${requestedHardware}); paid fallback is disabled (allow_paid_fallback=false).`
      : `No eligible Colab account available in tiers [${candidateTiers.join(", ")}] for hardware=${effectiveHardware}.`;

    await this.store.recordDispatchEvent({
      request_id: requestId,
      requested_task_size: taskSize,
      requested_hardware: requestedHardware,
      owner_agent: req.agent,
      owner_thread_id: req.thread_id ?? null,
      task_title: req.task_title,
      allow_paid_fallback: allowPaidFallback,
      attempted_path: attemptedPath,
      overflow_reason: primaryOverflowReason ?? "tier_exhausted",
      outcome: "failed",
      error_message: errorMessage,
      now: this.nowFn(),
    });

    throw new HttpError(409, errorMessage, "POOL_EXHAUSTED", {
      request_id: requestId,
      candidate_tiers: candidateTiers,
      attempted_path: attemptedPath,
    });
  }

  private async syncBalanceOnRelease(
    account: ColabAccountRow,
    providerCtx: Awaited<ReturnType<typeof toProviderAccountContext>>,
  ): Promise<{ updated: boolean; balance: number }> {
    const now = this.nowFn();
    try {
      const info = await this.provider.getCcuInfo(providerCtx);
      await this.store.updateAccount(
        account.account_id,
        { ccu_balance: info.ccu_balance, token_health: "healthy", last_error: null },
        now,
      );

      // Record one post-release CCU ledger entry so dashboard tracks real balance changes after each job
      const remaining = await this.store.listNonTerminatedInstancesByAccount(account.account_id);
      let activeCpu = 0;
      let activeGpu = 0;
      let orphaned = 0;
      for (const item of remaining) {
        if (item.state === "orphaned") {
          orphaned += 1;
          if (isGpuOrTpuHardware(item.hardware_type)) activeGpu += 1;
          else activeCpu += 1;
        } else if (isActiveLedgerState(item.state)) {
          if (isGpuOrTpuHardware(item.hardware_type)) activeGpu += 1;
          else activeCpu += 1;
        }
      }
      await this.store.recordCcuSnapshot({
        account_id: account.account_id,
        account_label: account.label,
        tier: account.tier,
        ccu_balance: info.ccu_balance,
        active_cpu_count: activeCpu,
        active_gpu_count: activeGpu,
        orphaned_count: orphaned,
        now,
      });

      return { updated: true, balance: info.ccu_balance };
    } catch {
      return { updated: false, balance: account.ccu_balance };
    }
  }

  async heartbeat(input: {
    instance_id: string;
    agent: string;
    task_progress?: string;
    isAdmin?: boolean;
  }): Promise<ColabInstanceRow> {
    const inst = await this.store.getInstanceById(input.instance_id);
    if (!inst) {
      throw new HttpError(404, `Instance ${input.instance_id} not found`, "NOT_FOUND");
    }
    assertInstanceOwnership(inst, input.agent, "heartbeat", input.isAdmin);
    if (inst.state === "terminated") {
      throw new HttpError(
        409,
        `Instance ${input.instance_id} is already terminated`,
        "ALREADY_TERMINATED",
      );
    }

    const updated = await this.store.updateInstance(inst.instance_id, {
      last_heartbeat_at: nowIso(this.nowFn()),
      task_progress: input.task_progress ?? inst.task_progress,
      state: inst.state === "idle_warning" ? "active" : inst.state,
    });
    return updated!;
  }

  async getConnection(input: {
    instance_id: string;
    agent: string;
    isAdmin?: boolean;
  }): Promise<ConnectionGuide> {
    const inst = await this.store.getInstanceById(input.instance_id);
    if (!inst) {
      throw new HttpError(404, `Instance ${input.instance_id} not found`, "NOT_FOUND");
    }
    assertInstanceOwnership(inst, input.agent, "get_connection", input.isAdmin);
    if (inst.state === "terminated") {
      throw new HttpError(
        409,
        `Instance ${input.instance_id} is already terminated`,
        "ALREADY_TERMINATED",
      );
    }
    const account = await this.store.getAccountById(inst.account_id);
    if (!account) {
      throw new HttpError(404, `Account ${inst.account_id} not found`, "NOT_FOUND");
    }
    return buildConnectionGuide(inst, account);
  }

  private async resolveOwnedActiveInstance(
    instanceId: string,
    agent: string,
    action: "exec" | "files" | "drive_exec",
    isAdmin = false,
  ): Promise<{ instance: ColabInstanceRow; account: ColabAccountRow }> {
    const inst = await this.store.getInstanceById(instanceId);
    if (!inst) {
      throw new HttpError(404, `Instance ${instanceId} not found`, "NOT_FOUND");
    }
    assertInstanceOwnership(inst, agent, action, isAdmin);
    if (inst.state === "terminated") {
      throw new HttpError(
        409,
        `Instance ${instanceId} is already terminated`,
        "ALREADY_TERMINATED",
      );
    }
    const account = await this.store.getAccountById(inst.account_id);
    if (!account) {
      throw new HttpError(404, `Account ${inst.account_id} not found`, "NOT_FOUND");
    }
    return { instance: inst, account };
  }

  /** Execute Python or Bash code directly via Google Colab Runtime API (no colab-cli). */
  async execCode(input: {
    instance_id: string;
    agent: string;
    code: string;
    language?: "python" | "bash";
    timeout_seconds?: number;
    isAdmin?: boolean;
  }): Promise<RuntimeExecResult & { instance_id: string; endpoint_id: string }> {
    if (!input.code || input.code.trim() === "") {
      throw new HttpError(400, "code is required", "INVALID_INPUT");
    }
    const { instance, account } = await this.resolveOwnedActiveInstance(
      input.instance_id,
      input.agent,
      "exec",
      input.isAdmin,
    );
    const providerCtx = await toProviderAccountContext(
      account,
      this.env.VAULT_MASTER_KEY,
    );
    const res = await this.provider.execCode(providerCtx, {
      endpoint_id: instance.endpoint_id,
      code: input.code,
      language: input.language === "bash" ? "bash" : "python",
      timeout_seconds: input.timeout_seconds,
    });
    // Refresh heartbeat automatically on active API execution
    await this.store.updateInstance(instance.instance_id, {
      last_heartbeat_at: nowIso(this.nowFn()),
      state: instance.state === "idle_warning" ? "active" : instance.state,
    });
    return {
      ...res,
      instance_id: instance.instance_id,
      endpoint_id: instance.endpoint_id,
    };
  }

  /** Write/upload a file directly to a Colab VM via Jupyter Contents API (no colab-cli). */
  async writeFile(input: {
    instance_id: string;
    agent: string;
    remote_path: string;
    content: string;
    encoding?: "utf8" | "base64";
    isAdmin?: boolean;
  }): Promise<{ instance_id: string; path: string; bytes: number }> {
    if (!input.remote_path || input.remote_path.trim() === "") {
      throw new HttpError(400, "remote_path is required", "INVALID_INPUT");
    }
    const { instance, account } = await this.resolveOwnedActiveInstance(
      input.instance_id,
      input.agent,
      "files",
      input.isAdmin,
    );
    const providerCtx = await toProviderAccountContext(
      account,
      this.env.VAULT_MASTER_KEY,
    );
    const res = await this.provider.writeFile(providerCtx, {
      endpoint_id: instance.endpoint_id,
      remote_path: input.remote_path,
      content: input.content ?? "",
      encoding: input.encoding === "base64" ? "base64" : "utf8",
    });
    return { instance_id: instance.instance_id, ...res };
  }

  /** Read/download a file directly from a Colab VM via Jupyter Contents API (no colab-cli). */
  async readFile(input: {
    instance_id: string;
    agent: string;
    remote_path: string;
    isAdmin?: boolean;
  }): Promise<RuntimeFileReadResult & { instance_id: string }> {
    if (!input.remote_path || input.remote_path.trim() === "") {
      throw new HttpError(400, "remote_path is required", "INVALID_INPUT");
    }
    const { instance, account } = await this.resolveOwnedActiveInstance(
      input.instance_id,
      input.agent,
      "files",
      input.isAdmin,
    );
    const providerCtx = await toProviderAccountContext(
      account,
      this.env.VAULT_MASTER_KEY,
    );
    const res = await this.provider.readFile(
      providerCtx,
      instance.endpoint_id,
      input.remote_path,
    );
    return { instance_id: instance.instance_id, ...res };
  }

  /** List files directly on a Colab VM via Jupyter Contents API (no colab-cli). */
  async listFiles(input: {
    instance_id: string;
    agent: string;
    remote_path?: string;
    isAdmin?: boolean;
  }): Promise<{ instance_id: string; path: string; entries: RuntimeFileEntry[] }> {
    const { instance, account } = await this.resolveOwnedActiveInstance(
      input.instance_id,
      input.agent,
      "files",
      input.isAdmin,
    );
    const providerCtx = await toProviderAccountContext(
      account,
      this.env.VAULT_MASTER_KEY,
    );
    const targetPath = input.remote_path?.trim() || "/content";
    const entries = await this.provider.listFiles(
      providerCtx,
      instance.endpoint_id,
      targetPath,
    );
    return { instance_id: instance.instance_id, path: targetPath, entries };
  }

  /** Public pre-flight check so callers can verify instance ownership before consuming a single-use drive grant. */
  async assertOwnedActiveInstance(
    instanceId: string,
    agent: string,
    action: "exec" | "files" | "drive_exec",
    isAdmin = false,
  ): Promise<void> {
    await this.resolveOwnedActiveInstance(instanceId, agent, action, isAdmin);
  }

  /**
   * Zero-CLI / Zero-PowerShell Rclone execution on Colab VM:
   * Redeems a single-use drive grant server-side, writes temp rclone.conf atomically to /tmp
   * with chmod 600 inside the Colab VM (avoiding Jupyter Contents root-dir restrictions),
   * installs rclone if absent, runs mount/copy/sync, and uses `trap` to guarantee cleanup
   * even on failure for non-mount transfers (never exposing credentials in MCP/API output).
   */
  async executeDriveGrantOnInstance(input: {
    instance_id: string;
    agent: string;
    grant_id: string;
    rclone_conf_ini: string;
    drive_name: string;
    operation: string;
    effective_mode: "ro" | "rw";
    resolved_remote_path: string;
    local_path?: string;
    mount_point?: string;
    isAdmin?: boolean;
  }): Promise<RuntimeExecResult & { instance_id: string; mount_point?: string; remote_path: string }> {
    const { instance, account } = await this.resolveOwnedActiveInstance(
      input.instance_id,
      input.agent,
      "drive_exec",
      input.isAdmin,
    );
    const providerCtx = await toProviderAccountContext(
      account,
      this.env.VAULT_MASTER_KEY,
    );

    const safeGrantId = input.grant_id.replace(/[^a-zA-Z0-9_-]/g, "");
    const safeDriveName = input.drive_name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const confPath = `/tmp/colab_pool_rclone_${safeGrantId}.conf`;
    const localPath = validateShellPath(
      input.local_path?.trim() || "/content/work_artifacts",
      "local_path",
    );
    const mountPoint = validateShellPath(
      input.mount_point?.trim() || `/content/drives/${safeDriveName}`,
      "mount_point",
    );
    const remotePath = validateShellPath(input.resolved_remote_path, "resolved_remote_path");
    const isMount = input.operation === "mount_ro" || input.operation === "mount_rw";
    const roFlag = input.effective_mode === "ro" ? " --read-only" : "";
    const mountModeFlags =
      input.effective_mode === "ro"
        ? "--read-only --vfs-cache-mode full"
        : "--vfs-cache-mode writes";

    const confB64 = toBase64Utf8(input.rclone_conf_ini);
    const qConf = posixSingleQuote(confPath);
    const qLocal = posixSingleQuote(localPath);
    const qMount = posixSingleQuote(mountPoint);
    const qRemote = posixSingleQuote(remotePath);
    const qLog = posixSingleQuote(`/tmp/rclone_${safeDriveName}.log`);

    const scriptLines = [
      `set -e`,
      // Atomically materialize temp rclone.conf directly into /tmp with 0600 permissions
      `umask 077`,
      `printf %s ${posixSingleQuote(confB64)} | base64 -d > ${qConf}`,
      `chmod 600 ${qConf}`,
    ];

    if (!isMount) {
      // Guarantee temp credentials are wiped even if rclone copy fails mid-flight
      scriptLines.push(`trap 'rm -f ${qConf}' EXIT`);
    }

    scriptLines.push(
      `which rclone >/dev/null 2>&1 || (curl -fsSL https://rclone.org/install.sh | bash)`,
    );

    if (isMount) {
      scriptLines.push(
        `which fusermount3 >/dev/null 2>&1 || (apt-get update -qq && apt-get install -y -qq fuse3 >/dev/null 2>&1 || true)`,
        `mkdir -p ${qMount}`,
        `nohup rclone --config ${qConf} mount ${qRemote} ${qMount} ${mountModeFlags} --daemon >${qLog} 2>&1 || { cat ${qLog} >&2; exit 1; }`,
        `sleep 2`,
        `ls -la ${qMount} | head -n 20`,
        `printf 'MOUNT_READY:%s\\n' ${qMount}`,
      );
    } else if (
      input.operation === "read" ||
      input.operation === "transit_download"
    ) {
      scriptLines.push(
        `mkdir -p ${qLocal}`,
        `rclone --config ${qConf} copy ${qRemote} ${qLocal} --transfers 8 --checkers 16${roFlag}`,
      );
    } else {
      scriptLines.push(
        `rclone --config ${qConf} copy ${qLocal} ${qRemote} --transfers 8 --checkers 16`,
      );
    }

    const res = await this.provider.execCode(providerCtx, {
      endpoint_id: instance.endpoint_id,
      language: "bash",
      code: scriptLines.join("\n"),
      timeout_seconds: 120,
    });

    await this.store.updateInstance(instance.instance_id, {
      last_heartbeat_at: nowIso(this.nowFn()),
      state: instance.state === "idle_warning" ? "active" : instance.state,
    });

    return {
      ...res,
      instance_id: instance.instance_id,
      remote_path: remotePath,
      ...(isMount ? { mount_point: mountPoint } : {}),
    };
  }

  async release(input: {
    instance_id: string;
    agent: string;
    note?: string;
    isAdmin?: boolean;
  }): Promise<ReleaseResult> {
    const inst = await this.store.getInstanceById(input.instance_id);
    if (!inst) {
      throw new HttpError(404, `Instance ${input.instance_id} not found`, "NOT_FOUND");
    }
    assertInstanceOwnership(inst, input.agent, "release", input.isAdmin);

    if (inst.state === "terminated") {
      return { instance: inst, verified_removed: true };
    }

    return this.executeUnassignWithReadback(inst, input.note);
  }

  async adoptOrphan(input: {
    instance_id: string;
    owner_agent: string;
    task_title?: string;
    task_progress?: string;
    owner_thread_id?: string | null;
    session_name?: string;
  }): Promise<ColabInstanceRow> {
    const ownerAgent = input.owner_agent?.trim();
    if (!ownerAgent) {
      throw new HttpError(400, "owner_agent is required", "INVALID_INPUT");
    }
    const inst = await this.store.getInstanceById(input.instance_id);
    if (!inst) {
      throw new HttpError(404, `Instance ${input.instance_id} not found`, "NOT_FOUND");
    }
    if (inst.state === "terminated") {
      throw new HttpError(
        409,
        `Instance ${input.instance_id} is already terminated`,
        "ALREADY_TERMINATED",
      );
    }
    const updated = await this.store.updateInstance(inst.instance_id, {
      state: "active",
      owner_agent: ownerAgent,
      owner_thread_id:
        input.owner_thread_id !== undefined ? input.owner_thread_id : inst.owner_thread_id,
      task_title: input.task_title?.trim() || inst.task_title || `Adopted by ${ownerAgent}`,
      task_progress:
        input.task_progress?.trim() || `Adopted into ledger by ${ownerAgent}`,
      last_heartbeat_at: nowIso(this.nowFn()),
    });
    return updated!;
  }

  async forceTerminate(input: {
    instance_id: string;
    reason?: string;
  }): Promise<ReleaseResult> {
    const inst = await this.store.getInstanceById(input.instance_id);
    if (!inst) {
      throw new HttpError(404, `Instance ${input.instance_id} not found`, "NOT_FOUND");
    }
    if (inst.state === "terminated") {
      return { instance: inst, verified_removed: true };
    }
    return this.executeUnassignWithReadback(inst, input.reason ?? "admin_force_terminate");
  }

  private async executeUnassignWithReadback(
    inst: ColabInstanceRow,
    note?: string,
  ): Promise<ReleaseResult> {
    const account = await this.store.getAccountById(inst.account_id);
    if (!account) {
      throw new HttpError(404, `Account ${inst.account_id} not found`, "NOT_FOUND");
    }

    await this.store.updateInstance(inst.instance_id, {
      state: "releasing",
      task_progress: note ? `releasing: ${note}` : inst.task_progress,
    });

    const providerCtx = await toProviderAccountContext(
      account,
      this.env.VAULT_MASTER_KEY,
    );

    try {
      await this.provider.unassign(providerCtx, inst.endpoint_id);
    } catch (err) {
      if (!(err instanceof ColabApiError && err.status === 404)) {
        const msg = sanitizeErrorMessage(err);
        const stuck = (await this.store.updateInstance(inst.instance_id, {
          state: "releasing",
          task_progress: `release_failed: ${msg}`,
        }))!;
        return {
          instance: stuck,
          verified_removed: false,
          warning: `Unassign API failed (${msg}); instance kept in releasing state for retry to prevent ghost billing.`,
        };
      }
    }

    // Mandatory read-back verification: confirm endpoint_id disappeared from assignments
    const remoteAssignments = await this.provider.listAssignments(providerCtx);
    const stillPresent = remoteAssignments.some(
      (a) => a.endpoint_id === inst.endpoint_id,
    );

    if (stillPresent) {
      const stuck = (await this.store.updateInstance(inst.instance_id, {
        state: "releasing",
        task_progress: `WARNING: endpoint ${inst.endpoint_id} still present after unassign; retry required`,
      }))!;
      return {
        instance: stuck,
        verified_removed: false,
        warning: `Read-back verification failed: endpoint ${inst.endpoint_id} is still active on Google Colab backend. Kept in releasing state to prevent silent billing.`,
      };
    }

    const terminated = (await this.store.updateInstance(inst.instance_id, {
      state: "terminated",
      released_at: nowIso(this.nowFn()),
      task_progress: note ? `terminated: ${note}` : "terminated",
    }))!;

    // Automatically query and update account CCU balance once after confirmed release
    const ccuSync = await this.syncBalanceOnRelease(account, providerCtx);

    return {
      instance: terminated,
      verified_removed: true,
      ccu_balance: ccuSync.balance,
      ccu_updated: ccuSync.updated,
    };
  }
}
