---
name: colab-pool-management
description: Operate the shared multi-account Google Colab compute pool and Rclone Drive Hub via `colab-pool-mcp` (`https://<your-worker-subdomain>.workers.dev/mcp`). Use whenever you need Google Colab CPU/GPU/TPU runtimes (cpu, highmem_cpu, t4, l4, a100, h100, tpu_v5e1, tpu_v6e1), need to inspect Colab account CCU balances/slots/cooldowns/orphans, run Python or Bash directly via Colab Runtime API (`colab_exec`) or transfer files (`colab_files`) with zero `colab-cli`, mount/backup/archive/transit data via the Rclone Drive Hub (`colab_list_drives` -> `colab_drive_request` -> `colab_drive_exec`), send heartbeats, reconcile the pool, or release runtimes with read-back verification and automatic CCU sync.
---

# Colab Pool Management (`colab-pool-mcp` 使用规则与 SOP)

`colab-pool-mcp` 是面向多账号 Google Colab 的云端控制面与纯 API 执行网关（Cloudflare Workers + D1 + AES-256-GCM Vault + Rclone Drive Hub），把多个 Free / Paid Google Colab 账号与 Rclone 网盘统一抽象成一个可观测、防冲突、防假释放扣费的共享算力池。

- **MCP 端点**：`https://<your-worker-subdomain>.workers.dev/mcp`（Streamable HTTP / JSON-RPC 2.0）
- **Web 控制台**：`https://<your-worker-subdomain>.workers.dev/`
- **鉴权分级**：
  - 普通 Agent 使用 `Bearer <MCP_API_KEY>`（允许日常查询、认领、执行、文件、心跳、网盘申请与执行、释放、对账）
  - 管理员操作使用 `Bearer <ADMIN_TOKEN>`（独占 `colab_manage_account`、`colab_force_terminate`、`colab_manage_drive`）

---

## 一、铁律红线（必须严格遵守）

1. **纯 API 直连，严禁混用 `colab-cli` / PowerShell**：
   - 认领实例后，**所有代码执行必须走 `colab_exec`**，**所有小文件上传/读取/列目录必须走 `colab_files`**，**所有网盘挂载/备份/拉取/中转必须走 `colab_drive_request` + `colab_drive_exec`**。
   - **禁止**在认领池内实例后调用本地 `colab-cli`、SSH 跳板或本地 PowerShell 拼装凭据，更**禁止**调用交互式阻塞命令（`colab repl`、`colab auth`、`colab drivemount`）。
2. **绝不泄露明文凭据（Zero Plaintext Secrets）**：
   - 账号 OAuth 凭据与 Rclone 配置均以 v2 HKDF 按实体隔离并经 AES-256-GCM 加密存储在 Vault 中。
   - 严禁在对话、日志或本地脚本中打印、请求或持久化 `refresh_token`、`access_token`、`client_secret`、`rclone.conf` 明文密钥。
3. **强制 Ownership Guard（归属校验）**：
   - `colab_exec`、`colab_files`、`colab_drive_exec`、`colab_heartbeat`、`colab_get_connection`、`colab_release` 均校验 `agent === owner_agent`，跨 Agent 调用会直接返回 `403 OWNERSHIP_MISMATCH`。
   - **同一个任务全程必须保持相同的 `agent` 标识**（例如固定 `"claude-code"` 或带子任务后缀的稳定名称），绝不操作他人的 `instance_id`；发现无主 `orphaned` 实例时不要尝试普通释放，须报告管理员用 `colab_force_terminate` 处置。
4. **先备份后释放、释放必验 `verified_removed: true`**：
   - `/content` 为临时盘，实例释放或被 Colab 回收后数据立刻丢失；**任何有效产出必须在 `colab_release` 之前通过 Rclone 网盘或 `colab_files` 落盘保存**。
   - `colab_release` 会调用 `unassign` 并**强制回读** `assignments` 验证 `endpoint_id` 彻底消失；若返回 `verified_removed: false`（实例停留在 `releasing`），必须重试 `colab_release` 或上报管理员执行 `colab_force_terminate`，防止“假释放、真扣 CCU”。
5. **异常兜底释放（Always Release on Error）**：
   - 只要成功调用了 `colab_claim` 拿到 `instance_id`，无论中间脚本报错、超时还是任务提前中止，**结束前必须调用 `colab_release`**，绝不留下挂起实例持续消耗 CCU。
6. **网盘最小权限与只读硬拦截（RO/RW Guard）**：
   - 任何读写/挂载/备份/中转网盘前，先用 `colab_list_drives` 核查目标网盘的 `access_mode`（`ro` / `rw`）、`purpose`、`base_path` 与管理员 `notes`。
   - 对 `ro` 网盘申请 `write` / `mount_rw` / `backup_archive` / `transit_upload` 会被服务端 `403 DRIVE_READ_ONLY` 硬拒绝并记录拒绝审计日志；不要尝试绕过或试图用普通 Key 提权。
   - 路径参数 `target_subpath` 禁止包含 `.` 或 `..` 路径穿越段，本地路径禁止换行符或控制字符。
7. **禁止频繁轮询 CCU**：
   - 系统默认禁用周期性 CCU 轮询；**每次 `colab_release` 确认释放后会自动查询一次 `ccu-info` 并刷新余额与账本**。
   - 调用 `colab_reconcile` 时默认不传 `refresh_ccu`（默认为 `false`），仅在明确怀疑余额严重失准时才手动传 `refresh_ccu: true`。

---

## 二、标准 5 步闭环 SOP（每次使用 Colab 必走）

### Step 1：先查池状态（`colab_get_pool`）
```yaml
colab_get_pool {
  include_dispatch_events: false  # 排查调度溢出原因时可设为 true（附带最近 10 条记录）
}
```
检查要点：
- Free / Paid 账号在线数、`token_health`（跳过 `error`）、`ccu_balance` vs `ccu_reserve_floor`
- 各账号 CPU / GPU 槽位占用（`active_cpu_count / max_cpu_slots`、`active_gpu_count / max_gpu_slots`）与冷却状态（`cpu_in_cooldown` / `gpu_in_cooldown`）
- 是否存在 `orphans`（尤其 Paid GPU 孤儿机）或 `idle_warning` 实例
- 当前已挂载/登记的 `drives`（含关联账号、`ro/rw` 权限与备注）

---

### Step 2：按分级规则认领实例（`colab_claim`）

#### 自动路由与溢出规则（必须理解以正确传参）
| 任务类型 | 触发条件 | 路由路径与硬约束 |
|---|---|---|
| **小任务（Small）** | `task_size: "small"`（默认）且 `hardware_type: "cpu"` 且 `high_ram: false` | 优先 **Free 池**；**单号填满优先**（先填满单个账号的 `max_cpu_slots` 再溢出到下一个 Free 账号）。仅当 `allow_paid_fallback: true`（或全局设置开启）且 Free 池耗尽时才溢出到 Paid 账号，且**硬约束锁定为 Standard `cpu`，绝不自动升级为 GPU**。 |
| **大任务 / 加速器 / 大内存** | `task_size: "large"`，或 `high_ram: true`，或 `hardware_type` 为 `highmem_cpu` / `t4` / `l4` / `a100` / `h100` / `tpu_v5e1` / `tpu_v6e1` | **直达 Paid 池**，跳过所有 `ccu_balance < ccu_reserve_floor`（低于保底 CCU 底线）的账号，同样遵循单号槽位填满与优先级顺序。 |

#### 自动故障转移机制（无需手动重试切号）
- **HTTP 400 / 配额不足**：自动给该账号对应资源（CPU 或 GPU）写入冷却期（默认 `10` 分钟），无缝尝试池中下一个账号。
- **HTTP 503 / 隐式建机**：等待短暂退避后，使用同一次请求的 **`notebook_hash` 幂等回查** `listAssignments`；若后端已隐式建机则直接接管（避免重复建机扣费），确认未建机则给该账号加 3 分钟短冷却并切下一个账号。
- **HTTP 401 / 认证失效**：自动标记 `token_health = "error"` 并切下一个账号。
- **全池耗尽**：返回 `409 POOL_EXHAUSTED` 与完整的 `attempted_path` 供排查。

#### 调用示例
```yaml
# 示例 A：轻量脚本 / 预处理（走 Free 池 CPU）
colab_claim {
  agent: "claude-code",
  thread_id: "<session-or-thread-id>",
  task_title: "Preprocess dataset shards on CPU",
  task_size: "small",
  hardware_type: "cpu"
}

# 示例 B：GPU 训练 / 推理（直达 Paid 池并受 CCU 底线保护）
colab_claim {
  agent: "claude-code",
  thread_id: "<session-or-thread-id>",
  task_title: "Fine-tune LoRA on L4",
  task_size: "large",
  hardware_type: "l4",
  session_name: "demo-l4",            # 可选
  task_progress: "initializing"       # 可选
}
```
认领成功后，立即记下返回的 `instance_id`、`account_label`、`endpoint_id` 与 `hardware_type`（后续所有操作都依赖 `instance_id` + 同一个 `agent`）。

---

### Step 3：纯 API 执行代码、管理文件与上报心跳（`colab_exec` + `colab_files` + `colab_heartbeat`）

#### 3.1 直接执行代码（`colab_exec`）
- `language: "python"`（默认）：运行在**持久化 Jupyter Kernel** 中，变量、已导入模块和内存状态在同实例多次调用间持续保留。
- `language: "bash"`：在 Colab VM 上执行 `bash -lc` 脚本，适合 `nvidia-smi`、`pip install`、后台任务管理等。
- `timeout_seconds`：单次调用默认 `60` 秒，**最大 `180` 秒**。
  - **长耗时任务规范（> 2 分钟的训练/下载/评测）**：不要让单次 `colab_exec` 死等超过 180 秒！应通过 `language: "bash"` 用 `nohup ... > /content/run.log 2>&1 & echo $!` 启动后台进程，再分次调用 `colab_exec` 检查进程存活与 `tail -n 50 /content/run.log` 并更新 `colab_heartbeat`。
- 每次 `colab_exec` 成功都会**自动刷新 `last_heartbeat_at`**（若原状态为 `idle_warning` 会自动恢复为 `active`）。

```yaml
# 检查 GPU 与磁盘
colab_exec {
  instance_id: "<instance_id>",
  agent: "claude-code",
  language: "bash",
  code: "nvidia-smi && df -h /content"
}

# 在持久化 Python Kernel 中执行
colab_exec {
  instance_id: "<instance_id>",
  agent: "claude-code",
  language: "python",
  code: "import torch; print(torch.__version__, torch.cuda.is_available())",
  timeout_seconds: 120
}
```

#### 3.2 直接读写小文件（`colab_files`）
适合上传训练脚本、配置文件、读取小型指标 JSON/日志或列目录（大数据集、模型权重、压缩包请走 Step 4 的 Rclone Drive Hub）：
```yaml
# 列出目录（path 默认 /content）
colab_files {
  instance_id: "<instance_id>",
  agent: "claude-code",
  action: "list",
  path: "/content"
}

# 写入/上传脚本或文本（二进制文件传 encoding: "base64"）
colab_files {
  instance_id: "<instance_id>",
  agent: "claude-code",
  action: "write",
  path: "/content/train.py",
  content: "print('training started')",
  encoding: "utf8"
}

# 读取/下载小文件
colab_files {
  instance_id: "<instance_id>",
  agent: "claude-code",
  action: "read",
  path: "/content/metrics.json"
}
```

#### 3.3 周期性心跳与进度上报（`colab_heartbeat`）
- 本系统**没有固定租期强杀定时器**，但后台每 2 分钟运行的 Reconciler 会把超过 `idle_warning_minutes` 无心跳的 `active` 实例标为 `idle_warning`。
- 长时间运行任务期间，建议**每 15–30 分钟**主动上报一次进度（或在轮询后台日志时顺手调用）：
```yaml
colab_heartbeat {
  instance_id: "<instance_id>",
  agent: "claude-code",
  task_progress: "Epoch 4/10 · val_loss=0.184 · ckpt saved to /content/out"
}
```

---

### Step 4：网盘挂载、数据拉取、备份归档与中转（Rclone Drive Hub 三步流）

所有涉及 Colab 云盘挂载、读取数据集、实验归档、跨节点数据中转的操作，**严格按以下三步顺序执行**：

#### 4.1 查可用网盘与权限备注（`colab_list_drives`）
```yaml
colab_list_drives {
  purpose: "archive",     # 可选：archive | transit | dataset | general
  access_mode: "rw",      # 可选：ro | rw
  only_enabled: true      # 默认 true
}
```
重点查看返回中的 `drive_id`、`name`、`access_mode`（`ro`/`rw`）、`purpose`、`base_path`、`linked_account_email` 和管理员写入的 **`notes`**。

#### 4.2 申请单次隔离授权（`colab_drive_request`）
操作类型与最低权限要求：
- **仅需 `ro`（只读也可执行；对 `rw` 网盘也按最小权限降级为 `effective_mode: "ro"`）**：
  - `read`（从网盘复制文件到 Colab VM）
  - `mount_ro`（以 `--read-only --vfs-cache-mode full` 挂载到 VM）
  - `transit_download`（从中转盘拉取数据到 VM）
- **必须目标网盘为 `rw`（对 `ro` 网盘直接返回 `403 DRIVE_READ_ONLY`）**：
  - `write`（从 Colab VM 复制文件到网盘）
  - `mount_rw`（以 `--vfs-cache-mode writes` 读写挂载到 VM）
  - `backup_archive`（将实验产出归档备份到网盘）
  - `transit_upload`（将产物上传到中转盘）

> **Grant 生命周期**：每次 `colab_drive_request` 签发的 `grant_id` **单次有效、TTL 10 分钟**，且严格绑定 `agent` 与权限；若超时未兑换（`410 GRANT_EXPIRED`）或已兑换过（`409 GRANT_ALREADY_REDEEMED`），重新申请一个新的 `grant_id` 即可。

```yaml
colab_drive_request {
  agent: "claude-code",
  instance_id: "<instance_id>",       # 强烈建议传入，联动校验 Ownership Guard 与审计追踪
  drive_name: "gdrive_archive_main",  # 可传 drive_id / drive_name，或不传按 purpose 自动选最优盘
  operation: "backup_archive",
  target_subpath: "demo-run/run01",   # 禁止 .. 或 .
  local_path: "/content/out",         # 默认 /content/work_artifacts
  purpose_note: "Archive experiment checkpoints and eval report"
}
```

#### 4.3 服务端直连 VM 执行（`colab_drive_exec`）
Worker 会先预检实例存在、活跃且归属正确（避免白白消耗单次 grant），再在服务端兑换 `grant_id`，通过 Colab Runtime API 将 `0600` 临时 `rclone.conf` 写入 `/tmp`、自动补装 `rclone`（挂载时补装 `fuse3`）、执行传输或挂载，并在非挂载操作结束时通过 `trap` 立即销毁临时配置：
```yaml
colab_drive_exec {
  instance_id: "<instance_id>",
  agent: "claude-code",
  grant_id: "<grant_id>",
  local_path: "/content/out"          # 可选覆盖；mount 时可传 mount_point（默认 /content/drives/<drive_name>）
}
```
> 注意：`colab_drive_exec` 单次执行超时为 120 秒。若要传输超大文件（GB 级）超过 120 秒，优先用 `mount_ro` / `mount_rw` 挂载后，通过后台 `colab_exec`（`nohup cp/rsync ... &`）配合日志轮询完成。

---

### Step 5：释放实例、回读确认与自动更新 CCU（`colab_release`）
```yaml
colab_release {
  instance_id: "<instance_id>",
  agent: "claude-code",
  note: "Finished LoRA run; outputs archived to gdrive_archive_main:demo-run/run01"
}
```
释放后必须检查返回字段：
- `verified_removed: true` → 实例已从 Google Colab 后端彻底消失，状态转为 `terminated`，且系统已自动拉取并更新该账号最新 `ccu_balance`（`ccu_updated: true`）。
- `verified_removed: false` → 实例保留在 `releasing` 状态并附带 `warning`；**必须立即重试 `colab_release`**，若仍失败则上报用户/管理员使用 `colab_force_terminate` 强杀。

---

## 三、全量 15 个 MCP 工具速查表

| 层级 | 工具名 | 权限要求 | 核心用途与关键参数 |
|---|---|---|---|
| **池观测与对账** | `colab_get_pool` | `MCP_API_KEY` | 查看全池账号、CCU/槽位/冷却/健康度、活跃与孤儿实例、网盘列表；可选 `include_dispatch_events: true` |
| **池观测与对账** | `colab_reconcile` | `MCP_API_KEY` | 立即对账（后端消失→`terminated`、外部未登记→`orphaned`、静默超时→`idle_warning`）；可选 `account_id`、`refresh_ccu`（默认 `false`） |
| **算力生命周期** | `colab_claim` | `MCP_API_KEY` | 智能分级申请实例（`agent`, `task_title` 必填；可选 `task_size`, `hardware_type`, `high_ram`, `allow_paid_fallback`, `thread_id`, `session_name`, `task_progress`） |
| **算力生命周期** | `colab_heartbeat` | Owner Agent (`403`) | 上报进度与保活，消除 `idle_warning`（`instance_id`, `agent`, `task_progress?`） |
| **算力生命周期** | `colab_release` | Owner Agent (`403`) | `unassign` + 强制回读验证 + 释放后自动刷新 CCU（`instance_id`, `agent`, `note?`） |
| **算力生命周期** | `colab_get_connection` | Owner Agent (`403`) | 获取直连 API 端点与工作流说明（零明文凭据；仅作排错/参考） |
| **纯 API 执行面** | `colab_exec` | Owner Agent (`403`) | 直连 Runtime API 执行 `python`（持久 Kernel）或 `bash`（`timeout_seconds` 默认 60 / 最大 180），自动刷心跳 |
| **纯 API 执行面** | `colab_files` | Owner Agent (`403`) | 直连 Contents API 执行 `list` / `read` / `write`（支持 `utf8` / `base64`） |
| **Rclone 网盘中心** | `colab_list_drives` | `MCP_API_KEY` | 列出网盘及 `ro/rw`、用途、根目录、备注、关联账号（可选 `access_mode`, `purpose`, `account_id`, `only_enabled`） |
| **Rclone 网盘中心** | `colab_drive_request` | `MCP_API_KEY` + Owner 校验 | 网盘操作强制网关：校验 `ro/rw` 与归属、写审计日志、签发 10 分钟单次 `grant_id` |
| **Rclone 网盘中心** | `colab_drive_exec` | Owner Agent + Grant 归属 | 服务端兑换 `grant_id` 并在 Colab VM 上零点击执行挂载/读写/归档，自动清理临时凭据 |
| **管理员独占** | `colab_manage_account` | **`ADMIN_TOKEN` (`403`)** | `upsert_account` / `update_account` / `clear_cooldown` / `update_settings`（如全局 `small_task_allow_paid_fallback`、`idle_warning_minutes`、`orphan_auto_reap_paid_gpu_minutes`、`default_cooldown_minutes`） |
| **管理员独占** | `colab_adopt_instance` | **`ADMIN_TOKEN` (`403`)** | 认领纳管外部无主 `orphaned` 实例，赋予 `owner_agent` 与任务说明并转为 `active` |
| **管理员独占** | `colab_force_terminate` | **`ADMIN_TOKEN` (`403`)** | 强杀无主 `orphaned` 或卡在 `releasing` 的僵尸实例，并执行回读验证 |
| **管理员独占** | `colab_manage_drive` | **`ADMIN_TOKEN` (`403`)** | `import_ini` / `upsert_drive` / `update_drive` / `delete_drive`（修改 `ro`/`rw`、`notes`、`purpose`、关联账号等） |

---

## 四、常见错误码与处置矩阵

| 错误码 / 状态 | 含义 | 正确应对 |
|---|---|---|
| `401 Unauthorized` | 缺少或无效的 `MCP_API_KEY` / `ADMIN_TOKEN` | 检查 MCP 客户端 `Authorization: Bearer ...` 配置，不要猜测或打印真实密钥 |
| `403 ADMIN_REQUIRED` | 普通 `MCP_API_KEY` 调用了管理员工具（`colab_manage_account` / `colab_force_terminate` / `colab_manage_drive`） | 停止重试，提示用户/管理员通过 Web 面板或 `ADMIN_TOKEN` 操作 |
| `403 OWNERSHIP_MISMATCH` | 当前 `agent` 与实例 `owner_agent` 不一致 | 核对是否拼错 `agent` 名称；若属其他 Agent 实例，禁止越权干预 |
| `403 FORBIDDEN_ORPHAN_INSTANCE` | 目标是无主 `orphaned` 实例 | 普通 Agent 无权释放，通知管理员调用 `colab_force_terminate` |
| `403 DRIVE_READ_ONLY` | 对 `ro` 只读网盘请求了写/归档/读写挂载操作 | 改选 `access_mode: "rw"` 的网盘（用 `colab_list_drives { access_mode: "rw" }` 查找），或改用只读操作 |
| `409 POOL_EXHAUSTED` | 目标层级所有账号满载、冷却、低于 CCU 底线或 Token 异常 | 查看错误 `details.attempted_path`：小任务可考虑 `allow_paid_fallback: true`；GPU 任务可降级规格（如 `a100` → `l4` / `t4`）或待冷却结束 / 联系管理员补号 |
| `409 ALREADY_TERMINATED` | 实例已被释放或被 Colab 后台回收 | 调用 `colab_claim` 重新申请新实例，并从网盘恢复最近检查点 |
| `409 GRANT_ALREADY_REDEEMED` / `410 GRANT_EXPIRED` | `grant_id` 已使用或超过 10 分钟过期 | 重新调用 `colab_drive_request` 获取新的 `grant_id` 再调用 `colab_drive_exec` |
| `colab_release` 返回 `verified_removed: false` | 底层 `unassign` 失败或回读仍见 `endpoint_id` | 立即重试 `colab_release`；连续失败则上报管理员用 `colab_force_terminate` 强杀防扣费 |

---

## 五、协作边界说明

- **Google Colab 多账号算力池任务** → 使用本 Skill（`colab-pool-management`）通过 `colab-pool-mcp` 纯 API 完成从申请、执行、网盘归档到验真释放的完整闭环。
- **独立 SSH GPU 服务器 / 宿主机容器** → 使用各自对应的 SSH / 集群管理工具，不与 Colab 池混用。
- **本地单账号 `colab-cli` 遗留方式** → 使用 `colab-pool-mcp` 认领的实例严禁混用本地 `colab-cli`，避免抢占会话或泄露凭据。
