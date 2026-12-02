import { sanitizeErrorMessage } from "../crypto/vault.js";
import type { PoolStore } from "../db/store.js";
import { toProviderAccountContext } from "../providers/factory.js";
import { ColabApiError, type ColabProvider } from "../providers/types.js";
import {
  isActiveLedgerState,
  isGpuOrTpuHardware,
  nowIso,
  type ColabAccountRow,
  type Env,
} from "../types.js";

export interface ReconcileAccountSummary {
  account_id: string;
  account_label: string;
  ccu_balance: number;
  remote_assignments: number;
  terminated_missing: string[];
  discovered_orphans: string[];
  flagged_idle_warning: string[];
  auto_reaped_orphans: string[];
  error?: string;
}

export interface ReconcileReport {
  reconciled_at: string;
  accounts_checked: number;
  total_terminated_missing: number;
  total_discovered_orphans: number;
  total_flagged_idle_warning: number;
  total_auto_reaped_orphans: number;
  accounts: ReconcileAccountSummary[];
}

export class ColabReconciler {
  constructor(
    private readonly store: PoolStore,
    private readonly provider: ColabProvider,
    private readonly env: Env,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  async reconcile(
    accountId?: string,
    opts?: { refreshCcu?: boolean },
  ): Promise<ReconcileReport> {
    const now = this.nowFn();
    const nowMs = now.getTime();
    const settings = await this.store.getSettings(
      Number(this.env.DEFAULT_COOLDOWN_MINUTES ?? "10") || 10,
    );
    const shouldRefreshCcu = opts?.refreshCcu === true;

    const accounts: ColabAccountRow[] = accountId
      ? [await this.store.getAccountById(accountId)].filter(
          (a): a is ColabAccountRow => a !== null,
        )
      : await this.store.listAccounts(true);

    const summaries: ReconcileAccountSummary[] = [];

    for (const account of accounts) {
      const summary: ReconcileAccountSummary = {
        account_id: account.account_id,
        account_label: account.label,
        ccu_balance: account.ccu_balance,
        remote_assignments: 0,
        terminated_missing: [],
        discovered_orphans: [],
        flagged_idle_warning: [],
        auto_reaped_orphans: [],
      };

      try {
        const providerCtx = await toProviderAccountContext(
          account,
          this.env.VAULT_MASTER_KEY,
        );

        // No active/periodic CCU polling by default: CCU is updated automatically after instance release
        const remoteAssignments = await this.provider.listAssignments(providerCtx);
        let latestCcuBalance = account.ccu_balance;
        if (shouldRefreshCcu) {
          const ccuInfo = await this.provider.getCcuInfo(providerCtx);
          latestCcuBalance = ccuInfo.ccu_balance;
        }

        summary.ccu_balance = latestCcuBalance;
        summary.remote_assignments = remoteAssignments.length;

        // Clear expired cooldowns automatically
        const cpuCdExpired =
          account.cpu_cooldown_until && Date.parse(account.cpu_cooldown_until) <= nowMs;
        const gpuCdExpired =
          account.gpu_cooldown_until && Date.parse(account.gpu_cooldown_until) <= nowMs;

        await this.store.updateAccount(
          account.account_id,
          {
            ...(shouldRefreshCcu ? { ccu_balance: latestCcuBalance } : {}),
            token_health: "healthy",
            last_error: null,
            ...(cpuCdExpired ? { cpu_cooldown_until: null } : {}),
            ...(gpuCdExpired ? { gpu_cooldown_until: null } : {}),
          },
          now,
        );

        const localInstances = await this.store.listNonTerminatedInstancesByAccount(
          account.account_id,
        );
        const remoteByEndpoint = new Map(
          remoteAssignments.map((r) => [r.endpoint_id, r]),
        );
        const localByEndpoint = new Map(
          localInstances.map((l) => [l.endpoint_id, l]),
        );

        // 1. Ledger active/orphaned/releasing/idle_warning instances that vanished on Colab backend -> terminated
        for (const inst of localInstances) {
          if (!remoteByEndpoint.has(inst.endpoint_id)) {
            await this.store.updateInstance(inst.instance_id, {
              state: "terminated",
              released_at: nowIso(now),
              task_progress: `${inst.task_progress ?? ""} [reconciler: vanished on backend]`.trim(),
            });
            summary.terminated_missing.push(inst.instance_id);
            continue;
          }

          // 2. Active instances silent beyond idle_warning_minutes -> idle_warning (never auto-kill active jobs)
          if (inst.state === "active") {
            const lastHbMs = Date.parse(inst.last_heartbeat_at);
            const silentMinutes = (nowMs - lastHbMs) / 60_000;
            if (silentMinutes >= settings.idle_warning_minutes) {
              await this.store.updateInstance(inst.instance_id, {
                state: "idle_warning",
              });
              summary.flagged_idle_warning.push(inst.instance_id);
            }
          }

          // 3. Optional auto-reap for long-lived paid GPU orphans when policy > 0
          if (
            inst.state === "orphaned" &&
            account.tier === "paid" &&
            isGpuOrTpuHardware(inst.hardware_type) &&
            settings.orphan_auto_reap_paid_gpu_minutes > 0
          ) {
            const ageMin = (nowMs - Date.parse(inst.claimed_at)) / 60_000;
            if (ageMin >= settings.orphan_auto_reap_paid_gpu_minutes) {
              await this.provider.unassign(providerCtx, inst.endpoint_id);
              const verify = await this.provider.listAssignments(providerCtx);
              if (!verify.some((a) => a.endpoint_id === inst.endpoint_id)) {
                await this.store.updateInstance(inst.instance_id, {
                  state: "terminated",
                  released_at: nowIso(now),
                  task_progress: "auto-reaped paid GPU orphan",
                });
                summary.auto_reaped_orphans.push(inst.instance_id);
              }
            }
          }
        }

        // 4. Remote assignments missing from ledger -> record as external/unregistered (orphaned)
        for (const remote of remoteAssignments) {
          if (!localByEndpoint.has(remote.endpoint_id)) {
            const orphan = await this.store.createInstance(
              {
                account_id: account.account_id,
                endpoint_id: remote.endpoint_id,
                session_name: `external-${remote.endpoint_id.slice(0, 10)}`,
                notebook_hash: remote.notebook_hash || `ext-${remote.endpoint_id}`,
                hardware_type: remote.hardware_type,
                cpu_model: remote.cpu_model ?? null,
                accelerator: remote.accelerator ?? null,
                state: "orphaned",
                owner_agent: null,
                owner_thread_id: null,
                task_title: "External / Unregistered Colab runtime (not claimed via MCP)",
                task_progress: "Detected by Reconciler — claim/adopt or verify before force_terminate",
                claimed_at: remote.created_at ?? nowIso(now),
                last_heartbeat_at: nowIso(now),
              },
              now,
            );
            summary.discovered_orphans.push(orphan.instance_id);
          }
        }

        // 5. Only record a CCU snapshot when explicitly requested (periodic polling disabled; CCU updates on instance release)
        if (shouldRefreshCcu) {
          const postInstances = await this.store.listNonTerminatedInstancesByAccount(
            account.account_id,
          );
          let activeCpu = 0;
          let activeGpu = 0;
          let orphaned = 0;
          for (const inst of postInstances) {
            if (inst.state === "orphaned") {
              orphaned += 1;
              if (isGpuOrTpuHardware(inst.hardware_type)) activeGpu += 1;
              else activeCpu += 1;
            } else if (isActiveLedgerState(inst.state)) {
              if (isGpuOrTpuHardware(inst.hardware_type)) activeGpu += 1;
              else activeCpu += 1;
            }
          }

          await this.store.recordCcuSnapshot({
            account_id: account.account_id,
            account_label: account.label,
            tier: account.tier,
            ccu_balance: latestCcuBalance,
            active_cpu_count: activeCpu,
            active_gpu_count: activeGpu,
            orphaned_count: orphaned,
            now,
          });
        }
      } catch (err) {
        const safeMsg = sanitizeErrorMessage(err);
        summary.error = safeMsg;
        const isAuthErr = err instanceof ColabApiError && err.code === "AUTH_FAILED";
        await this.store.updateAccount(
          account.account_id,
          {
            token_health: isAuthErr ? "error" : "expiring",
            last_error: safeMsg,
          },
          now,
        );
      }

      summaries.push(summary);
    }

    return {
      reconciled_at: nowIso(now),
      accounts_checked: summaries.length,
      total_terminated_missing: summaries.reduce(
        (acc, s) => acc + s.terminated_missing.length,
        0,
      ),
      total_discovered_orphans: summaries.reduce(
        (acc, s) => acc + s.discovered_orphans.length,
        0,
      ),
      total_flagged_idle_warning: summaries.reduce(
        (acc, s) => acc + s.flagged_idle_warning.length,
        0,
      ),
      total_auto_reaped_orphans: summaries.reduce(
        (acc, s) => acc + s.auto_reaped_orphans.length,
        0,
      ),
      accounts: summaries,
    };
  }
}
