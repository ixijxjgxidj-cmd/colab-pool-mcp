import { encryptCredentials, encryptSecretObject } from "../crypto/vault.js";
import type { PoolStore } from "../db/store.js";
import type { MockColabProvider } from "../providers/mock.js";
import {
  isActiveLedgerState,
  isGpuOrTpuHardware,
  toPublicAccount,
  toPublicDrive,
  type ColabInstanceRow,
  type Env,
  type PublicAccountView,
  type PublicRcloneDriveView,
  type StoredRcloneConfig,
} from "../types.js";

export interface PoolOverview {
  provider_mode: "real" | "mock";
  summary: {
    total_accounts: number;
    free_accounts: number;
    paid_accounts: number;
    total_ccu_balance: number;
    active_cpu_instances: number;
    active_gpu_instances: number;
    idle_warning_instances: number;
    orphaned_instances: number;
    total_drives: number;
    ro_drives: number;
    rw_drives: number;
  };
  settings: Awaited<ReturnType<PoolStore["getSettings"]>>;
  orphans: Array<ColabInstanceRow & { account_label: string; account_email: string; account_tier: string }>;
  accounts: Array<
    PublicAccountView & {
      instances: ColabInstanceRow[];
      drives: PublicRcloneDriveView[];
    }
  >;
  drives: PublicRcloneDriveView[];
}

export async function buildPoolOverview(
  store: PoolStore,
  providerMode: "real" | "mock",
  nowMs = Date.now(),
): Promise<PoolOverview> {
  const [accounts, instances, settings, driveRows] = await Promise.all([
    store.listAccounts(false),
    store.listInstances(false),
    store.getSettings(),
    store.listDrives({ onlyEnabled: false }),
  ]);

  const byAccount = new Map<string, ColabInstanceRow[]>();
  for (const inst of instances) {
    const arr = byAccount.get(inst.account_id) ?? [];
    arr.push(inst);
    byAccount.set(inst.account_id, arr);
  }

  let freeAccounts = 0;
  let paidAccounts = 0;
  let totalCcu = 0;
  let activeCpuTotal = 0;
  let activeGpuTotal = 0;
  let idleWarningTotal = 0;
  let orphanedTotal = 0;

  const accountMap = new Map(accounts.map((a) => [a.account_id, a]));
  const orphans: PoolOverview["orphans"] = [];

  let roDrives = 0;
  let rwDrives = 0;
  const drivesByAccount = new Map<string, PublicRcloneDriveView[]>();
  const publicDrives: PublicRcloneDriveView[] = driveRows.map((d) => {
    if (d.access_mode === "rw") rwDrives += 1;
    else roDrives += 1;
    const linked = d.account_id ? accountMap.get(d.account_id) ?? null : null;
    const pubDrive = toPublicDrive(
      d,
      linked ? { email: linked.email, label: linked.label } : null,
    );
    if (d.account_id) {
      const list = drivesByAccount.get(d.account_id) ?? [];
      list.push(pubDrive);
      drivesByAccount.set(d.account_id, list);
    }
    return pubDrive;
  });

  const accountViews = accounts.map((acct) => {
    if (acct.tier === "free") freeAccounts += 1;
    else paidAccounts += 1;
    totalCcu += acct.ccu_balance;

    const list = byAccount.get(acct.account_id) ?? [];
    let activeCpu = 0;
    let activeGpu = 0;
    let orphaned = 0;

    for (const inst of list) {
      if (inst.state === "orphaned") {
        orphaned += 1;
        orphanedTotal += 1;
        if (isGpuOrTpuHardware(inst.hardware_type)) {
          activeGpu += 1;
          activeGpuTotal += 1;
        } else {
          activeCpu += 1;
          activeCpuTotal += 1;
        }
        orphans.push({
          ...inst,
          account_label: acct.label,
          account_email: acct.email,
          account_tier: acct.tier,
        });
      } else if (isActiveLedgerState(inst.state)) {
        if (inst.state === "idle_warning") idleWarningTotal += 1;
        if (isGpuOrTpuHardware(inst.hardware_type)) {
          activeGpu += 1;
          activeGpuTotal += 1;
        } else {
          activeCpu += 1;
          activeCpuTotal += 1;
        }
      }
    }

    const pub = toPublicAccount(
      acct,
      { activeCpu, activeGpu, orphaned },
      nowMs,
    );
    return {
      ...pub,
      instances: list,
      drives: drivesByAccount.get(acct.account_id) ?? [],
    };
  });

  // Sort orphans: paid GPU first for visibility
  orphans.sort((a, b) => {
    const score = (x: PoolOverview["orphans"][number]) =>
      (x.account_tier === "paid" ? 10 : 0) + (isGpuOrTpuHardware(x.hardware_type) ? 5 : 0);
    return score(b) - score(a);
  });

  return {
    provider_mode: providerMode,
    summary: {
      total_accounts: accounts.length,
      free_accounts: freeAccounts,
      paid_accounts: paidAccounts,
      total_ccu_balance: Number(totalCcu.toFixed(2)),
      active_cpu_instances: activeCpuTotal,
      active_gpu_instances: activeGpuTotal,
      idle_warning_instances: idleWarningTotal,
      orphaned_instances: orphanedTotal,
      total_drives: publicDrives.length,
      ro_drives: roDrives,
      rw_drives: rwDrives,
    },
    settings,
    orphans,
    accounts: accountViews,
    drives: publicDrives,
  };
}

let demoSeeded = false;

/** Seed realistic demo data when ENABLE_DEMO_SEED=true and database has no accounts yet. */
export async function ensureDemoSeeded(
  store: PoolStore,
  mockProvider: MockColabProvider,
  env: Env,
): Promise<boolean> {
  if ((env.ENABLE_DEMO_SEED ?? "false").toLowerCase() !== "true") {
    return false;
  }
  if (demoSeeded) return false;

  const existing = await store.listAccounts(false);
  if (existing.length > 0) {
    // Re-hydrate in-memory mock provider state after Worker isolate cold start so Mock mode remains consistent with D1
    const activeInstances = await store.listInstances(false);
    for (const acct of existing) {
      const acctInstances = activeInstances.filter((i) => i.account_id === acct.account_id);
      mockProvider.setAccountState(acct.account_id, {
        ccu_balance: acct.ccu_balance,
        eligible_gpus: acct.tier === "paid" ? ["T4", "L4", "A100", "H100"] : ["T4"],
        assignments: acctInstances.map((inst) => ({
          endpoint_id: inst.endpoint_id,
          notebook_hash: inst.notebook_hash,
          hardware_type: inst.hardware_type,
          cpu_model: inst.cpu_model,
          accelerator: inst.accelerator,
          created_at: inst.claimed_at,
        })),
      });
    }
    demoSeeded = true;
    return false;
  }

  const demoAccounts = [
    {
      account_id: "acct_demo_free_1",
      email: "free-worker-01@example.com",
      label: "Free-01",
      tier: "free" as const,
      max_cpu_slots: 2,
      max_gpu_slots: 1,
      ccu_balance: 0,
      ccu_reserve_floor: 0,
      priority: 10,
      quota_project: null,
    },
    {
      account_id: "acct_demo_free_2",
      email: "free-worker-02@example.com",
      label: "Free-02",
      tier: "free" as const,
      max_cpu_slots: 2,
      max_gpu_slots: 1,
      ccu_balance: 0,
      ccu_reserve_floor: 0,
      priority: 20,
      quota_project: null,
    },
    {
      account_id: "acct_demo_paid_1",
      email: "pro-gpu-01@example.com",
      label: "Paid-Pro-01",
      tier: "paid" as const,
      max_cpu_slots: 4,
      max_gpu_slots: 2,
      ccu_balance: 142.5,
      ccu_reserve_floor: 15,
      priority: 10,
      quota_project: "demo-colab-quota-01",
    },
    {
      account_id: "acct_demo_paid_2",
      email: "pro-gpu-02@example.com",
      label: "Paid-Pro-02",
      tier: "paid" as const,
      max_cpu_slots: 4,
      max_gpu_slots: 2,
      ccu_balance: 9.2,
      ccu_reserve_floor: 15,
      priority: 20,
      quota_project: "demo-colab-quota-02",
    },
  ];

  for (const acct of demoAccounts) {
    const encrypted = await encryptCredentials(
      {
        provider: "colab_oauth",
        refresh_token: `mock-demo-refresh-${acct.account_id}`,
        client_id: "mock-demo-client-id.apps.googleusercontent.com",
        email: acct.email,
      },
      env.VAULT_MASTER_KEY,
      acct.account_id,
    );

    await store.upsertAccount({
      account_id: acct.account_id,
      email: acct.email,
      label: acct.label,
      tier: acct.tier,
      auth_provider: "colab_oauth",
      encrypted_credentials: encrypted,
      quota_project: acct.quota_project,
      max_cpu_slots: acct.max_cpu_slots,
      max_gpu_slots: acct.max_gpu_slots,
      ccu_balance: acct.ccu_balance,
      ccu_reserve_floor: acct.ccu_reserve_floor,
      priority: acct.priority,
      enabled: true,
    });

    mockProvider.setAccountState(acct.account_id, {
      ccu_balance: acct.ccu_balance,
      eligible_gpus: acct.tier === "paid" ? ["T4", "L4", "A100", "H100"] : ["T4"],
      assignments: [],
    });
  }

  // Seed one active CPU task on Free-01, one active L4 task on Paid-Pro-01, and one orphan T4 on Paid-Pro-01
  const now = new Date();
  mockProvider.injectExternalAssignment("acct_demo_free_1", {
    endpoint_id: "m-s-demo-cpu-01",
    notebook_hash: "demo_nbh_cpu_01",
    hardware_type: "cpu",
    cpu_model: "Intel Xeon 2 vCPU / 12.7GB RAM",
    accelerator: null,
  });
  await store.createInstance(
    {
      instance_id: "inst_demo_cpu_01",
      account_id: "acct_demo_free_1",
      endpoint_id: "m-s-demo-cpu-01",
      session_name: "preprocess-batch",
      notebook_hash: "demo_nbh_cpu_01",
      hardware_type: "cpu",
      cpu_model: "Intel Xeon 2 vCPU / 12.7GB RAM",
      accelerator: null,
      state: "active",
      owner_agent: "claude-code",
      owner_thread_id: "thr_data_prep",
      task_title: "Dataset tokenization & shard cleaning",
      task_progress: "Shard 4/10 completed (42%)",
    },
    now,
  );

  mockProvider.injectExternalAssignment("acct_demo_paid_1", {
    endpoint_id: "m-s-demo-l4-01",
    notebook_hash: "demo_nbh_l4_01",
    hardware_type: "l4",
    cpu_model: "Intel Xeon 8 vCPU / 53GB RAM",
    accelerator: "NVIDIA L4",
  });
  await store.createInstance(
    {
      instance_id: "inst_demo_l4_01",
      account_id: "acct_demo_paid_1",
      endpoint_id: "m-s-demo-l4-01",
      session_name: "eval-l4-run",
      notebook_hash: "demo_nbh_l4_01",
      hardware_type: "l4",
      cpu_model: "Intel Xeon 8 vCPU / 53GB RAM",
      accelerator: "NVIDIA L4",
      state: "active",
      owner_agent: "codex-runner",
      owner_thread_id: "thr_eval_09",
      task_title: "LoRA checkpoint validation sweep",
      task_progress: "Epoch 3/5 • val_loss=0.214",
    },
    now,
  );

  mockProvider.injectExternalAssignment("acct_demo_paid_1", {
    endpoint_id: "m-s-demo-orphan-t4",
    notebook_hash: "ext_manual_nbh_99",
    hardware_type: "t4",
    cpu_model: "Intel Xeon 2 vCPU / 12.7GB RAM",
    accelerator: "NVIDIA T4",
  });
  await store.createInstance(
    {
      instance_id: "inst_demo_orphan_t4",
      account_id: "acct_demo_paid_1",
      endpoint_id: "m-s-demo-orphan-t4",
      session_name: "orphan-m-s-demo-o",
      notebook_hash: "ext_manual_nbh_99",
      hardware_type: "t4",
      cpu_model: "Intel Xeon 2 vCPU / 12.7GB RAM",
      accelerator: "NVIDIA T4",
      state: "orphaned",
      owner_agent: null,
      owner_thread_id: null,
      task_title: "Unregistered external Colab runtime (ORPHAN)",
      task_progress: "Detected by Reconciler — verify or force_terminate",
    },
    now,
  );

  await store.recordCcuSnapshot({
    account_id: "acct_demo_paid_1",
    account_label: "Paid-Pro-01",
    tier: "paid",
    ccu_balance: 142.5,
    active_cpu_count: 0,
    active_gpu_count: 1,
    orphaned_count: 1,
    now,
  });

  // Seed two demo Rclone drives (one RW archive drive linked to Paid-Pro-01, one RO dataset drive linked to Free-01)
  const demoDrives: Array<{
    drive_id: string;
    name: string;
    label: string;
    remote_type: string;
    account_id: string;
    account_email: string;
    access_mode: "ro" | "rw";
    purpose: "archive" | "transit" | "dataset" | "general";
    base_path: string;
    notes: string;
    priority: number;
  }> = [
    {
      drive_id: "drv_demo_archive_rw",
      name: "gdrive_archive_main",
      label: "主备份归档盘 (Paid-Pro-01)",
      remote_type: "drive",
      account_id: "acct_demo_paid_1",
      account_email: "pro-gpu-01@example.com",
      access_mode: "rw",
      purpose: "archive",
      base_path: "Research-Backups/colab-pool",
      notes: "正式实验压缩包与汇总 JSON 归档专用，可读写，上传后须做 SHA-256 核验。",
      priority: 10,
    },
    {
      drive_id: "drv_demo_dataset_ro",
      name: "gdrive_datasets_ro",
      label: "冻结原始数据集盘 (Free-01)",
      remote_type: "drive",
      account_id: "acct_demo_free_1",
      account_email: "free-worker-01@example.com",
      access_mode: "ro",
      purpose: "dataset",
      base_path: "Frozen-Datasets",
      notes: "只读保护！严禁覆盖或写入原始分片，仅允许 Colab 拉取或只读挂载。",
      priority: 20,
    },
  ];

  for (const drv of demoDrives) {
    const enc = await encryptSecretObject<StoredRcloneConfig>(
      {
        remote_type: drv.remote_type,
        config: {
          type: drv.remote_type,
          scope: drv.access_mode === "ro" ? "drive.readonly" : "drive",
          token: `{"access_token":"mock-demo-access-${drv.drive_id}","token_type":"Bearer"}`,
        },
      },
      env.VAULT_MASTER_KEY,
      `drive:${drv.drive_id}`,
    );
    await store.upsertDrive(
      {
        drive_id: drv.drive_id,
        name: drv.name,
        label: drv.label,
        remote_type: drv.remote_type,
        account_id: drv.account_id,
        account_email: drv.account_email,
        access_mode: drv.access_mode,
        purpose: drv.purpose,
        base_path: drv.base_path,
        notes: drv.notes,
        encrypted_rclone_config: enc,
        config_keys: ["type", "scope", "token (encrypted)"],
        priority: drv.priority,
        enabled: true,
      },
      now,
    );
  }

  demoSeeded = true;
  return true;
}
