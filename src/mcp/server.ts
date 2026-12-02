import {
  normalizeDriveAccessMode,
  normalizeDrivePurpose,
  type RcloneDriveService,
} from "../core/driveService.js";
import { HttpError } from "../core/guards.js";
import { buildPoolOverview } from "../core/poolView.js";
import type { ColabReconciler } from "../core/reconciler.js";
import type { ColabScheduler } from "../core/scheduler.js";
import { encryptCredentials, sanitizeErrorMessage } from "../crypto/vault.js";
import type { PoolStore } from "../db/store.js";
import type { ColabProvider } from "../providers/types.js";
import { toPublicAccount, newId, type AccountTier, type AuthProviderType, type Env } from "../types.js";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "colab_get_pool",
    description:
      "获取全池 Google Colab 多账号摘要、每个账号的实时 CCU 余额/CPU与GPU槽位/冷却状态/Token健康度，以及每台活跃或孤儿实例正被哪个 Agent 用于什么任务。",
    inputSchema: {
      type: "object",
      properties: {
        include_dispatch_events: {
          type: "boolean",
          description: "是否附带最近 10 条调度溢出记录（默认 false）",
        },
      },
    },
  },
  {
    name: "colab_claim",
    description:
      "从 Colab 多账号池智能申请并认领一台运行实例。支持小/大任务分级路由（小任务优先 Free，大任务/GPU/High-RAM 直达 Paid 并遵守 CCU 底线）、单号填满自动溢出、HTTP 400 自动冷却切号、HTTP 503 同 notebook_hash 幂等恢复。绝不返回永久明文 refresh_token。",
    inputSchema: {
      type: "object",
      required: ["agent", "task_title"],
      properties: {
        agent: { type: "string", description: "当前 Agent 标识，如 claude-code / codex / antigravity" },
        thread_id: { type: "string", description: "可选：会话/线程 ID" },
        task_title: { type: "string", description: "任务简要描述" },
        task_size: {
          type: "string",
          enum: ["small", "large"],
          description: "任务分级：small（默认，优先 Free 池）或 large（直达 Paid 池）",
        },
        hardware_type: {
          type: "string",
          enum: ["cpu", "highmem_cpu", "t4", "l4", "a100", "h100", "tpu_v5e1", "tpu_v6e1"],
          description: "目标硬件规格（默认 cpu）",
        },
        high_ram: { type: "boolean", description: "是否需要 High-RAM（会直达 Paid 池）" },
        allow_paid_fallback: {
          type: "boolean",
          description: "小任务在 Free 池满载时是否允许溢出到 Paid 的 Standard CPU（严禁升级为 GPU）；不传则继承全局设置",
        },
        session_name: { type: "string", description: "可选：自定义 colab session 名称" },
        task_progress: { type: "string", description: "可选：初始进度说明" },
      },
    },
  },
  {
    name: "colab_heartbeat",
    description:
      "上报实例活跃心跳与最新任务进度（无固定到期强杀，靠心跳防止 idle_warning）。受 Ownership Guard 保护，仅归属 Agent 可调用。",
    inputSchema: {
      type: "object",
      required: ["instance_id", "agent"],
      properties: {
        instance_id: { type: "string", description: "实例 ID（来自 colab_claim）" },
        agent: { type: "string", description: "当前 Agent 标识（必须与 owner_agent 一致）" },
        task_progress: { type: "string", description: "最新进度描述，如 Epoch 3/10 loss=0.21" },
      },
    },
  },
  {
    name: "colab_release",
    description:
      "校验实例归属后，调用底层 Colab unassign 释放算力，并强制回读该账号 assignments 确认 endpoint_id 已彻底消失才标记 terminated（防止假释放真扣费）；确认释放后自动查询一次该账号实时 CCU 余额并更新账本与记录。",
    inputSchema: {
      type: "object",
      required: ["instance_id", "agent"],
      properties: {
        instance_id: { type: "string", description: "实例 ID" },
        agent: { type: "string", description: "当前 Agent 标识（必须与 owner_agent 一致）" },
        note: { type: "string", description: "可选：任务结束说明或产出路径" },
      },
    },
  },
  {
    name: "colab_get_connection",
    description:
      "校验实例归属后返回该实例的直连 Colab API 调用指南（推荐通过 colab_exec / colab_files / colab_drive_exec 直接操作，无需安装或调用 colab-cli）。绝不包含任何明文 refresh_token/access_token/client_secret。",
    inputSchema: {
      type: "object",
      required: ["instance_id", "agent"],
      properties: {
        instance_id: { type: "string", description: "实例 ID" },
        agent: { type: "string", description: "当前 Agent 标识（必须与 owner_agent 一致）" },
      },
    },
  },
  {
    name: "colab_exec",
    description:
      "【纯 API 直连执行，无需 colab-cli】在已认领的 Colab 实例上直接通过 Google Colab Runtime Jupyter API 执行 Python 代码或 Bash 命令，自动刷新心跳并返回 stdout/stderr/outputs。受 Ownership Guard 保护。",
    inputSchema: {
      type: "object",
      required: ["instance_id", "agent", "code"],
      properties: {
        instance_id: { type: "string", description: "已认领的实例 ID（来自 colab_claim）" },
        agent: { type: "string", description: "当前 Agent 标识（必须与 owner_agent 一致）" },
        code: { type: "string", description: "要执行的 Python 代码或 Bash 脚本" },
        language: {
          type: "string",
          enum: ["python", "bash"],
          description: "执行语言：python（默认，直接跑在持久化 Jupyter Kernel）或 bash",
        },
        timeout_seconds: {
          type: "number",
          description: "单次执行超时秒数（默认 60，最大 180）",
        },
      },
    },
  },
  {
    name: "colab_files",
    description:
      "【纯 API 文件管理，无需 colab-cli】直接通过 Colab Runtime Contents API 列出目录、读取/下载文件或上传/写入文件到 Colab VM（如 /content/...）。受 Ownership Guard 保护。",
    inputSchema: {
      type: "object",
      required: ["instance_id", "agent", "action"],
      properties: {
        instance_id: { type: "string", description: "实例 ID" },
        agent: { type: "string", description: "当前 Agent 标识（必须与 owner_agent 一致）" },
        action: {
          type: "string",
          enum: ["list", "read", "write"],
          description: "文件操作：list（列目录）、read（读文件）、write（写/上传文件）",
        },
        path: {
          type: "string",
          description: "Colab VM 路径（list 默认 /content；read/write 必填如 /content/train.py）",
        },
        content: {
          type: "string",
          description: "write 时写入的内容（utf8 文本或 base64）",
        },
        encoding: {
          type: "string",
          enum: ["utf8", "base64"],
          description: "write 内容编码，默认 utf8",
        },
      },
    },
  },
  {
    name: "colab_drive_exec",
    description:
      "【纯 API 零点击 Rclone 网盘挂载/备份/中转，无需本地 PowerShell 或 colab-cli】服务端自动兑换 colab_drive_request 签发的单次 grant_id，通过 Colab Runtime API 将加密隔离的临时 rclone.conf 直接下发到 Colab VM 执行挂载/备份/拉取并清理临时凭据，绝不在聊天或 MCP 返回任何网盘明文密钥。",
    inputSchema: {
      type: "object",
      required: ["instance_id", "agent", "grant_id"],
      properties: {
        instance_id: { type: "string", description: "目标 Colab 实例 ID" },
        agent: { type: "string", description: "当前 Agent 标识（必须同时匹配实例归属与 grant 归属）" },
        grant_id: { type: "string", description: "来自 colab_drive_request 的单次 grant_id" },
        local_path: { type: "string", description: "可选：覆盖 Colab VM 本地源/目标路径" },
        mount_point: { type: "string", description: "可选：覆盖挂载路径（默认 /content/drives/<drive_name>）" },
      },
    },
  },
  {
    name: "colab_reconcile",
    description:
      "立即触发全池或单账号与 Google Colab 后端的实例对账（将后端已消失实例标为 terminated、外部未登记实例标为 orphaned、超时无心跳转 idle_warning）。默认不主动轮询 CCU（CCU 仅在每次实例释放后自动查询更新）；如需手动强刷 CCU 可传 refresh_ccu=true。",
    inputSchema: {
      type: "object",
      properties: {
        account_id: { type: "string", description: "可选：仅对账指定 account_id；省略则对账全池启用账号" },
        refresh_ccu: {
          type: "boolean",
          description: "可选：是否手动顺带刷新一次 CCU 余额（默认 false，CCU 仅在实例释放后自动更新）",
        },
      },
    },
  },
  {
    name: "colab_manage_account",
    description:
      "管理池内账号配额/优先级/启停/清除冷却期，或更新全局策略（如小任务付费溢出开关、idle_warning 阈值）。导入凭据仅写入 AES-256-GCM 安全仓且永不回显明文。",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: ["upsert_account", "update_account", "clear_cooldown", "update_settings"],
        },
        account_id: { type: "string" },
        email: { type: "string" },
        label: { type: "string" },
        tier: { type: "string", enum: ["free", "paid"] },
        auth_provider: { type: "string", enum: ["colab_oauth", "gcloud_adc"] },
        quota_project: { type: "string" },
        max_cpu_slots: { type: "number" },
        max_gpu_slots: { type: "number" },
        ccu_balance: { type: "number" },
        ccu_reserve_floor: { type: "number" },
        priority: { type: "number" },
        enabled: { type: "boolean" },
        credentials: {
          type: "object",
          description: "仅 upsert_account 时用于加密入库，永不在响应返回",
          properties: {
            refresh_token: { type: "string" },
            client_id: { type: "string" },
            client_secret: { type: "string" },
            token_uri: { type: "string" },
            quota_project_id: { type: "string" },
          },
        },
        small_task_allow_paid_fallback: { type: "boolean" },
        idle_warning_minutes: { type: "number" },
        orphan_auto_reap_paid_gpu_minutes: { type: "number" },
        default_cooldown_minutes: { type: "number" },
      },
    },
  },
  {
    name: "colab_adopt_instance",
    description:
      "【需管理员 ADMIN_TOKEN】将 Reconciler 发现的外部未登记实例（orphaned）认领登记到指定 Agent 名下并转为 active 活跃实例（不再显示为无主/外部未登记）。",
    inputSchema: {
      type: "object",
      required: ["instance_id", "owner_agent"],
      properties: {
        instance_id: { type: "string", description: "要认领登记的实例 ID" },
        owner_agent: { type: "string", description: "归属 Agent / 使用者名称" },
        task_title: { type: "string", description: "可选：任务名称" },
        task_progress: { type: "string", description: "可选：任务进度说明" },
        owner_thread_id: { type: "string", description: "可选：会话/线程 ID" },
      },
    },
  },
  {
    name: "colab_force_terminate",
    description:
      "管理员强制销毁无主孤儿机（orphaned）或僵尸实例，调用底层 unassign 并回读确认 endpoint_id 彻底消失。",
    inputSchema: {
      type: "object",
      required: ["instance_id"],
      properties: {
        instance_id: { type: "string", description: "要强杀释放的实例 ID" },
        reason: { type: "string", description: "强制销毁原因" },
      },
    },
  },
  {
    name: "colab_list_drives",
    description:
      "列出所有已导入的 Rclone 网盘（支持按只读 ro / 可读写 rw、用途 archive/transit/dataset/general 或关联 Colab 账号筛选），返回网盘名称、权限模式、用途、默认根目录、备注与关联账号。绝不返回任何明文网盘密钥或 token。",
    inputSchema: {
      type: "object",
      properties: {
        access_mode: {
          type: "string",
          enum: ["ro", "rw"],
          description: "按权限筛选：ro（只读）或 rw（可读写）",
        },
        purpose: {
          type: "string",
          enum: ["archive", "transit", "dataset", "general"],
          description: "按用途筛选：archive（备份归档）、transit（数据中转）、dataset（数据集）、general（通用）",
        },
        account_id: {
          type: "string",
          description: "可选：仅查看关联到指定 Colab account_id 的网盘",
        },
        only_enabled: {
          type: "boolean",
          description: "是否仅列出启用的网盘（默认 true）",
        },
      },
    },
  },
  {
    name: "colab_drive_request",
    description:
      "【Colab 备份归档与数据中转强制网关】申请通过 Rclone 网盘执行读取、挂载、备份归档或数据中转操作。自动强制校验网盘 RO/RW 权限（ro 网盘写操作直接 403 拒绝）、校验 Colab 实例归属并写入审计日志，返回单次有效的隔离 grant_id 与可执行 rclone 命令模板（绝不在 MCP 输出明文 token）。",
    inputSchema: {
      type: "object",
      required: ["agent", "operation"],
      properties: {
        agent: { type: "string", description: "当前 Agent 标识" },
        operation: {
          type: "string",
          enum: [
            "read",
            "write",
            "mount_ro",
            "mount_rw",
            "backup_archive",
            "transit_upload",
            "transit_download",
          ],
          description:
            "操作类型：read / mount_ro / transit_download 只需 ro；write / mount_rw / backup_archive / transit_upload 必须目标网盘为 rw",
        },
        drive_id: { type: "string", description: "可选：指定目标网盘 drive_id" },
        drive_name: { type: "string", description: "可选：指定目标网盘 rclone remote 名称" },
        purpose: {
          type: "string",
          enum: ["archive", "transit", "dataset", "general"],
          description: "未指定具体网盘时，按用途自动匹配最高优先级可用网盘",
        },
        account_id: { type: "string", description: "可选：优先匹配关联到该 Colab 账号的网盘" },
        instance_id: { type: "string", description: "可选：关联的已认领 Colab 实例 ID（将校验 Ownership Guard）" },
        thread_id: { type: "string", description: "可选：会话/线程 ID" },
        target_subpath: { type: "string", description: "可选：目标网盘内的相对子目录（禁止 .. 路径穿越）" },
        local_path: { type: "string", description: "可选：Colab VM 本地源/目标路径（默认 /content/work_artifacts）" },
        mount_point: { type: "string", description: "可选：挂载点路径（默认 /content/drives/<drive_name>）" },
        purpose_note: { type: "string", description: "可选：本次备份归档或中转的数据说明（写入审计日志）" },
      },
    },
  },
  {
    name: "colab_manage_drive",
    description:
      "【需管理员 ADMIN_TOKEN】导入、更新或删除 Rclone 网盘配置（可修改 ro/rw 权限、备注 notes、用途、关联账号与启停状态）。严禁普通 MCP_API_KEY 越权将只读网盘提权为可读写。",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: ["import_ini", "upsert_drive", "update_drive", "delete_drive"],
        },
        drive_id: { type: "string" },
        name: { type: "string" },
        label: { type: "string" },
        remote_type: { type: "string" },
        rclone_conf_ini: {
          type: "string",
          description: "标准 rclone.conf INI 文本（支持单个或多个 [remote] 段；加密入库且永不回显）",
        },
        rclone_config: {
          type: "object",
          description: "结构化 rclone 配置键值对（加密入库且永不回显）",
        },
        access_mode: { type: "string", enum: ["ro", "rw"] },
        purpose: { type: "string", enum: ["archive", "transit", "dataset", "general"] },
        account_id: { type: "string" },
        account_email: { type: "string" },
        base_path: { type: "string" },
        notes: { type: "string", description: "网盘用途/注意事项备注" },
        priority: { type: "number" },
        enabled: { type: "boolean" },
      },
    },
  },
];

export interface McpContext {
  store: PoolStore;
  scheduler: ColabScheduler;
  reconciler: ColabReconciler;
  driveService: RcloneDriveService;
  provider: ColabProvider;
  env: Env;
  isAdmin: boolean;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function jsonRpcResult(id: string | number | null | undefined, result: unknown) {
  return {
    jsonrpc: "2.0",
    id: id ?? null,
    result,
  };
}

function jsonRpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
  data?: unknown,
) {
  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

export async function executeMcpTool(
  name: string,
  args: Record<string, unknown>,
  ctx: McpContext,
): Promise<{ content: Array<{ type: "text"; text: string }>; structuredContent?: unknown; isError?: boolean }> {
  try {
    let data: unknown;
    switch (name) {
      case "colab_get_pool": {
        const overview = await buildPoolOverview(ctx.store, ctx.provider.mode);
        if (args.include_dispatch_events) {
          const events = await ctx.store.listDispatchEvents(10);
          data = { ...overview, recent_dispatch_events: events };
        } else {
          data = overview;
        }
        break;
      }

      case "colab_claim": {
        const res = await ctx.scheduler.claim({
          agent: String(args.agent ?? ""),
          thread_id: args.thread_id ? String(args.thread_id) : undefined,
          task_title: String(args.task_title ?? ""),
          task_size: args.task_size === "large" ? "large" : "small",
          hardware_type: args.hardware_type ? String(args.hardware_type) : undefined,
          high_ram: args.high_ram === true,
          allow_paid_fallback:
            typeof args.allow_paid_fallback === "boolean"
              ? args.allow_paid_fallback
              : undefined,
          session_name: args.session_name ? String(args.session_name) : undefined,
          task_progress: args.task_progress ? String(args.task_progress) : undefined,
        });
        data = {
          instance_id: res.instance.instance_id,
          account_id: res.account_id,
          account_label: res.account_label,
          account_email: res.account_email,
          account_tier: res.account_tier,
          endpoint_id: res.instance.endpoint_id,
          hardware_type: res.instance.hardware_type,
          session_name: res.instance.session_name,
          state: res.instance.state,
          owner_agent: res.instance.owner_agent,
          owner_thread_id: res.instance.owner_thread_id,
          overflow_reason: res.overflow_reason,
          attempted_path: res.attempted_path,
          connection: res.connection,
        };
        break;
      }

      case "colab_heartbeat": {
        const updated = await ctx.scheduler.heartbeat({
          instance_id: String(args.instance_id ?? ""),
          agent: String(args.agent ?? ""),
          task_progress: args.task_progress ? String(args.task_progress) : undefined,
        });
        data = updated;
        break;
      }

      case "colab_release": {
        const res = await ctx.scheduler.release({
          instance_id: String(args.instance_id ?? ""),
          agent: String(args.agent ?? ""),
          note: args.note ? String(args.note) : undefined,
        });
        data = res;
        break;
      }

      case "colab_get_connection": {
        const guide = await ctx.scheduler.getConnection({
          instance_id: String(args.instance_id ?? ""),
          agent: String(args.agent ?? ""),
        });
        data = guide;
        break;
      }

      case "colab_exec": {
        data = await ctx.scheduler.execCode({
          instance_id: String(args.instance_id ?? ""),
          agent: String(args.agent ?? ""),
          code: String(args.code ?? ""),
          language: args.language === "bash" ? "bash" : "python",
          timeout_seconds:
            typeof args.timeout_seconds === "number" ? args.timeout_seconds : undefined,
        });
        break;
      }

      case "colab_files": {
        const action = String(args.action ?? "list");
        const instanceId = String(args.instance_id ?? "");
        const agent = String(args.agent ?? "");
        const remotePath = args.path ? String(args.path) : undefined;
        if (action === "list") {
          data = await ctx.scheduler.listFiles({
            instance_id: instanceId,
            agent,
            remote_path: remotePath,
          });
        } else if (action === "read") {
          data = await ctx.scheduler.readFile({
            instance_id: instanceId,
            agent,
            remote_path: remotePath ?? "",
          });
        } else if (action === "write") {
          data = await ctx.scheduler.writeFile({
            instance_id: instanceId,
            agent,
            remote_path: remotePath ?? "",
            content: String(args.content ?? ""),
            encoding: args.encoding === "base64" ? "base64" : "utf8",
          });
        } else {
          throw new HttpError(400, `Unsupported colab_files action: ${action}`, "INVALID_INPUT");
        }
        break;
      }

      case "colab_drive_exec": {
        const instanceId = String(args.instance_id ?? "");
        const agent = String(args.agent ?? "");
        const grantId = String(args.grant_id ?? "").trim();
        if (!grantId) {
          throw new HttpError(400, "grant_id is required", "INVALID_INPUT");
        }
        // Validate instance existence, active state, and ownership BEFORE consuming the single-use grant
        await ctx.scheduler.assertOwnedActiveInstance(instanceId, agent, "drive_exec");
        const redeemed = await ctx.driveService.redeemGrant({
          grant_id: grantId,
          agent,
        });
        data = await ctx.scheduler.executeDriveGrantOnInstance({
          instance_id: instanceId,
          agent,
          grant_id: grantId,
          rclone_conf_ini: redeemed.rclone_conf_ini,
          drive_name: redeemed.drive_name,
          operation: redeemed.operation,
          effective_mode: redeemed.effective_mode,
          resolved_remote_path: redeemed.resolved_remote_path,
          local_path: typeof args.local_path === "string" ? args.local_path : undefined,
          mount_point: typeof args.mount_point === "string" ? args.mount_point : undefined,
        });
        break;
      }

      case "colab_reconcile": {
        const report = await ctx.reconciler.reconcile(
          args.account_id ? String(args.account_id) : undefined,
          { refreshCcu: args.refresh_ccu === true },
        );
        data = report;
        break;
      }

      case "colab_manage_account": {
        if (!ctx.isAdmin) {
          throw new HttpError(
            403,
            "colab_manage_account requires ADMIN_TOKEN; non-admin MCP_API_KEY cannot alter accounts or global pool settings",
            "ADMIN_REQUIRED",
          );
        }
        const action = String(args.action ?? "");
        if (action === "update_settings") {
          data = await ctx.store.updateSettings({
            small_task_allow_paid_fallback:
              typeof args.small_task_allow_paid_fallback === "boolean"
                ? args.small_task_allow_paid_fallback
                : undefined,
            idle_warning_minutes:
              typeof args.idle_warning_minutes === "number"
                ? args.idle_warning_minutes
                : undefined,
            orphan_auto_reap_paid_gpu_minutes:
              typeof args.orphan_auto_reap_paid_gpu_minutes === "number"
                ? args.orphan_auto_reap_paid_gpu_minutes
                : undefined,
            default_cooldown_minutes:
              typeof args.default_cooldown_minutes === "number"
                ? args.default_cooldown_minutes
                : undefined,
          });
        } else if (action === "clear_cooldown") {
          const accountId = String(args.account_id ?? "");
          if (!accountId) throw new HttpError(400, "account_id is required");
          const updated = await ctx.store.updateAccount(accountId, {
            cpu_cooldown_until: null,
            gpu_cooldown_until: null,
            last_error: null,
          });
          if (!updated) throw new HttpError(404, `Account ${accountId} not found`);
          data = toPublicAccount(updated, { activeCpu: 0, activeGpu: 0, orphaned: 0 });
        } else if (action === "update_account") {
          const accountId = String(args.account_id ?? "");
          if (!accountId) throw new HttpError(400, "account_id is required");
          const updated = await ctx.store.updateAccount(accountId, {
            label: typeof args.label === "string" ? args.label : undefined,
            tier:
              args.tier === "free" || args.tier === "paid"
                ? (args.tier as AccountTier)
                : undefined,
            quota_project:
              typeof args.quota_project === "string" ? args.quota_project : undefined,
            max_cpu_slots:
              typeof args.max_cpu_slots === "number" ? args.max_cpu_slots : undefined,
            max_gpu_slots:
              typeof args.max_gpu_slots === "number" ? args.max_gpu_slots : undefined,
            ccu_balance:
              typeof args.ccu_balance === "number" ? args.ccu_balance : undefined,
            ccu_reserve_floor:
              typeof args.ccu_reserve_floor === "number"
                ? args.ccu_reserve_floor
                : undefined,
            priority: typeof args.priority === "number" ? args.priority : undefined,
            enabled: typeof args.enabled === "boolean" ? args.enabled : undefined,
          });
          if (!updated) throw new HttpError(404, `Account ${accountId} not found`);
          data = toPublicAccount(updated, { activeCpu: 0, activeGpu: 0, orphaned: 0 });
        } else if (action === "upsert_account") {
          const email = String(args.email ?? "").trim();
          const label = String(args.label ?? email.split("@")[0] ?? "").trim();
          const tier: AccountTier = args.tier === "paid" ? "paid" : "free";
          const authProvider: AuthProviderType =
            args.auth_provider === "gcloud_adc" ? "gcloud_adc" : "colab_oauth";
          const credsRaw = (args.credentials ?? {}) as Record<string, unknown>;
          const refreshToken = String(credsRaw.refresh_token ?? "").trim();
          if (!email || !refreshToken) {
            throw new HttpError(
              400,
              "email and credentials.refresh_token are required for upsert_account",
            );
          }
          const existingById =
            typeof args.account_id === "string"
              ? await ctx.store.getAccountById(args.account_id)
              : null;
          const existingByEmail = existingById ?? (await ctx.store.getAccountByEmail(email));
          const resolvedAccountId = existingByEmail?.account_id ??
            (typeof args.account_id === "string" && args.account_id.trim()
              ? args.account_id.trim()
              : newId("acct"));

          const encrypted = await encryptCredentials(
            {
              provider: authProvider,
              refresh_token: refreshToken,
              client_id: credsRaw.client_id ? String(credsRaw.client_id) : undefined,
              client_secret: credsRaw.client_secret
                ? String(credsRaw.client_secret)
                : undefined,
              token_uri: credsRaw.token_uri ? String(credsRaw.token_uri) : undefined,
              quota_project_id:
                credsRaw.quota_project_id
                  ? String(credsRaw.quota_project_id)
                  : typeof args.quota_project === "string"
                    ? args.quota_project
                    : undefined,
              email,
            },
            ctx.env.VAULT_MASTER_KEY,
            resolvedAccountId,
          );
          const saved = await ctx.store.upsertAccount({
            account_id: resolvedAccountId,
            email,
            label,
            tier,
            auth_provider: authProvider,
            encrypted_credentials: encrypted,
            quota_project:
              typeof args.quota_project === "string" ? args.quota_project : null,
            max_cpu_slots:
              typeof args.max_cpu_slots === "number" ? args.max_cpu_slots : undefined,
            max_gpu_slots:
              typeof args.max_gpu_slots === "number" ? args.max_gpu_slots : undefined,
            ccu_balance:
              typeof args.ccu_balance === "number" ? args.ccu_balance : undefined,
            ccu_reserve_floor:
              typeof args.ccu_reserve_floor === "number"
                ? args.ccu_reserve_floor
                : undefined,
            priority: typeof args.priority === "number" ? args.priority : undefined,
            enabled: typeof args.enabled === "boolean" ? args.enabled : undefined,
          });
          data = toPublicAccount(saved, { activeCpu: 0, activeGpu: 0, orphaned: 0 });
        } else {
          throw new HttpError(400, `Unsupported action: ${action}`);
        }
        break;
      }

      case "colab_adopt_instance": {
        if (!ctx.isAdmin) {
          throw new HttpError(
            403,
            "colab_adopt_instance requires ADMIN_TOKEN; non-admin MCP_API_KEY cannot adopt external instances",
            "ADMIN_REQUIRED",
          );
        }
        data = await ctx.scheduler.adoptOrphan({
          instance_id: String(args.instance_id ?? ""),
          owner_agent: String(args.owner_agent ?? ""),
          task_title: args.task_title ? String(args.task_title) : undefined,
          task_progress: args.task_progress ? String(args.task_progress) : undefined,
          owner_thread_id:
            args.owner_thread_id !== undefined
              ? args.owner_thread_id
                ? String(args.owner_thread_id)
                : null
              : undefined,
        });
        break;
      }

      case "colab_force_terminate": {
        if (!ctx.isAdmin) {
          throw new HttpError(
            403,
            "colab_force_terminate requires ADMIN_TOKEN; non-admin MCP_API_KEY cannot force-terminate instances",
            "ADMIN_REQUIRED",
          );
        }
        const res = await ctx.scheduler.forceTerminate({
          instance_id: String(args.instance_id ?? ""),
          reason: args.reason ? String(args.reason) : undefined,
        });
        data = res;
        break;
      }

      case "colab_list_drives": {
        const drives = await ctx.driveService.listPublicDrives({
          onlyEnabled: args.only_enabled === undefined ? true : Boolean(args.only_enabled),
          accountId: typeof args.account_id === "string" ? args.account_id : undefined,
          accessMode: args.access_mode ? normalizeDriveAccessMode(args.access_mode) : undefined,
          purpose: args.purpose ? normalizeDrivePurpose(args.purpose) : undefined,
        });
        data = { total: drives.length, drives };
        break;
      }

      case "colab_drive_request": {
        data = await ctx.driveService.requestDriveAccess({
          agent: String(args.agent ?? ""),
          operation: String(args.operation ?? "read"),
          drive_id: typeof args.drive_id === "string" ? args.drive_id : undefined,
          drive_name: typeof args.drive_name === "string" ? args.drive_name : undefined,
          purpose: args.purpose ? normalizeDrivePurpose(args.purpose) : undefined,
          account_id: typeof args.account_id === "string" ? args.account_id : undefined,
          instance_id: typeof args.instance_id === "string" ? args.instance_id : undefined,
          thread_id: typeof args.thread_id === "string" ? args.thread_id : undefined,
          target_subpath: typeof args.target_subpath === "string" ? args.target_subpath : undefined,
          local_path: typeof args.local_path === "string" ? args.local_path : undefined,
          mount_point: typeof args.mount_point === "string" ? args.mount_point : undefined,
          purpose_note: typeof args.purpose_note === "string" ? args.purpose_note : undefined,
          isAdmin: ctx.isAdmin,
        });
        break;
      }

      case "colab_manage_drive": {
        if (!ctx.isAdmin) {
          throw new HttpError(
            403,
            "Forbidden: ADMIN_TOKEN is required to import, modify (ro/rw), or delete Rclone drives",
            "ADMIN_REQUIRED",
          );
        }
        const action = String(args.action ?? "");
        if (action === "import_ini") {
          const ini = String(args.rclone_conf_ini ?? "");
          const imported = await ctx.driveService.importFromIni({
            rclone_conf_ini: ini,
            access_mode: normalizeDriveAccessMode(args.access_mode, "ro"),
            purpose: normalizeDrivePurpose(args.purpose, "general"),
            account_id: typeof args.account_id === "string" ? args.account_id : null,
            account_email: typeof args.account_email === "string" ? args.account_email : null,
            base_path: typeof args.base_path === "string" ? args.base_path : null,
            notes: typeof args.notes === "string" ? args.notes : "",
            label_override: typeof args.label === "string" ? args.label : undefined,
            priority: typeof args.priority === "number" ? args.priority : 100,
            enabled: typeof args.enabled === "boolean" ? args.enabled : true,
          });
          data = { imported_count: imported.length, drives: imported };
        } else if (action === "upsert_drive") {
          const saved = await ctx.driveService.upsertDrive({
            drive_id: typeof args.drive_id === "string" ? args.drive_id : undefined,
            name: String(args.name ?? ""),
            label: typeof args.label === "string" ? args.label : undefined,
            remote_type: typeof args.remote_type === "string" ? args.remote_type : undefined,
            rclone_conf_ini:
              typeof args.rclone_conf_ini === "string" ? args.rclone_conf_ini : undefined,
            rclone_config:
              args.rclone_config && typeof args.rclone_config === "object"
                ? (args.rclone_config as Record<string, string>)
                : undefined,
            access_mode: normalizeDriveAccessMode(args.access_mode, "ro"),
            purpose: normalizeDrivePurpose(args.purpose, "general"),
            account_id: typeof args.account_id === "string" ? args.account_id : null,
            account_email: typeof args.account_email === "string" ? args.account_email : null,
            base_path: typeof args.base_path === "string" ? args.base_path : null,
            notes: typeof args.notes === "string" ? args.notes : "",
            priority: typeof args.priority === "number" ? args.priority : 100,
            enabled: typeof args.enabled === "boolean" ? args.enabled : true,
          });
          data = { drive: saved };
        } else if (action === "update_drive") {
          const driveId = String(args.drive_id ?? "");
          if (!driveId) throw new HttpError(400, "drive_id is required", "INVALID_INPUT");
          const updated = await ctx.driveService.updateDrive(driveId, {
            label: typeof args.label === "string" ? args.label : undefined,
            access_mode:
              args.access_mode !== undefined
                ? normalizeDriveAccessMode(args.access_mode)
                : undefined,
            purpose:
              args.purpose !== undefined
                ? normalizeDrivePurpose(args.purpose)
                : undefined,
            account_id:
              args.account_id === null
                ? null
                : typeof args.account_id === "string"
                  ? args.account_id
                  : undefined,
            account_email:
              args.account_email === null
                ? null
                : typeof args.account_email === "string"
                  ? args.account_email
                  : undefined,
            base_path:
              args.base_path === null
                ? null
                : typeof args.base_path === "string"
                  ? args.base_path
                  : undefined,
            notes: typeof args.notes === "string" ? args.notes : undefined,
            priority: typeof args.priority === "number" ? args.priority : undefined,
            enabled: typeof args.enabled === "boolean" ? args.enabled : undefined,
            rclone_conf_ini:
              typeof args.rclone_conf_ini === "string" ? args.rclone_conf_ini : undefined,
            rclone_config:
              args.rclone_config && typeof args.rclone_config === "object"
                ? (args.rclone_config as Record<string, string>)
                : undefined,
          });
          data = { drive: updated };
        } else if (action === "delete_drive") {
          const driveId = String(args.drive_id ?? "");
          if (!driveId) throw new HttpError(400, "drive_id is required", "INVALID_INPUT");
          const deleted = await ctx.store.deleteDrive(driveId);
          if (!deleted) throw new HttpError(404, `Drive ${driveId} not found`, "DRIVE_NOT_FOUND");
          data = { deleted: true, drive_id: driveId };
        } else {
          throw new HttpError(400, `Unsupported action: ${action}`, "INVALID_INPUT");
        }
        break;
      }

      default:
        throw new HttpError(404, `Unknown MCP tool: ${name}`, "UNKNOWN_TOOL");
    }

    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
      structuredContent: data,
    };
  } catch (err) {
    const httpErr = err instanceof HttpError ? err : null;
    const payload = {
      error: sanitizeErrorMessage(err),
      status: httpErr?.status ?? 500,
      code: httpErr?.code ?? "INTERNAL_ERROR",
      ...(httpErr?.details ? { details: httpErr.details } : {}),
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    };
  }
}

export async function handleMcpRequest(
  request: Request,
  ctx: McpContext,
): Promise<Response> {
  if (request.method === "GET") {
    return new Response(
      JSON.stringify({
        name: "colab-pool-mcp",
        version: "1.0.0",
        transport: "streamable-http",
        endpoint: "/mcp",
        tools: MCP_TOOLS.map((t) => t.name),
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body: JsonRpcRequest;
  try {
    body = (await request.json()) as JsonRpcRequest;
  } catch {
    return new Response(
      JSON.stringify(jsonRpcError(null, -32700, "Parse error: invalid JSON")),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const { id, method, params } = body;

  switch (method) {
    case "initialize": {
      return new Response(
        JSON.stringify(
          jsonRpcResult(id, {
            protocolVersion: "2025-03-26",
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: {
              name: "colab-pool-mcp",
              version: "1.0.0",
            },
          }),
        ),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Mcp-Protocol-Version": "2025-03-26",
          },
        },
      );
    }

    case "notifications/initialized": {
      return new Response(null, { status: 202 });
    }

    case "ping": {
      return new Response(JSON.stringify(jsonRpcResult(id, {})), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    case "tools/list": {
      return new Response(
        JSON.stringify(jsonRpcResult(id, { tools: MCP_TOOLS })),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    case "tools/call": {
      const toolName = String(params?.name ?? "");
      const toolArgs = ((params?.arguments ?? {}) as Record<string, unknown>) ?? {};
      const result = await executeMcpTool(toolName, toolArgs, ctx);
      return new Response(JSON.stringify(jsonRpcResult(id, result)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    default: {
      return new Response(
        JSON.stringify(jsonRpcError(id, -32601, `Method not found: ${method}`)),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
  }
}
