# `colab-pool-mcp`

> **面向 AI Agent 与多账号 Google Colab 集群的云端算力控制面、纯 API 执行网关、Rclone 多网盘安全中枢与可视化监控平台。**

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%202025--03--26-0F766E)](https://modelcontextprotocol.io/)
[![Zero Runtime Deps](https://img.shields.io/badge/Runtime%20Dependencies-0-1D7A5F)](#项目目录结构)
[![Tests](https://img.shields.io/badge/Vitest%20%2B%20Miniflare-22%20Passed-16A34A)](#本地开发与自动化测试)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

`colab-pool-mcp` 运行在 **Cloudflare Workers + D1 (SQLite) + Cron Triggers** 上，将多个 **Free / Paid Google Colab 账号** 与多类 **Rclone 云盘**（Google Drive / Cloudflare R2 / S3 / OneDrive / WebDAV）统一抽象为一个**可观测、防冲突、防假释放扣费、零明文凭据泄露**的共享算力池。

AI Agent（Claude Code、Cursor、Codex 或任何兼容 MCP Streamable HTTP 的客户端）无需在本机安装 `colab-cli`、无需 SSH 跳板、也无需接触任何明文 OAuth/Rclone 密钥，即可通过标准 **15 个 MCP 工具** 完成从 **智能分级认领实例 → 持久 Jupyter Kernel / Bash 直连执行 → 文件上传下载 → Rclone 网盘只读/读写挂载与归档 → 强制回读验真释放与自动结算 CCU** 的完整闭环。

---

## 目录

- [为什么需要 `colab-pool-mcp`？](#为什么需要-colab-pool-mcp)
- [系统架构与核心数据流](#系统架构与核心数据流)
  - [总体架构图](#总体架构图)
  - [端到端任务闭环时序图](#端到端任务闭环时序图)
- [核心特性深度剖析](#核心特性深度剖析)
  - [1. 智能分级调度与单号填满策略](#1-智能分级调度与单号填满策略)
  - [2. 容错切号与 HTTP 503 幂等恢复](#2-容错切号与-http-503-幂等恢复)
  - [3. 纯 API 直连执行面（零 `colab-cli`）](#3-纯-api-直连执行面零-colab-cli)
  - [4. Rclone 多网盘安全中枢（Drive Hub）](#4-rclone-多网盘安全中枢drive-hub)
  - [5. 后台对账器与防“假释放扣费”机制](#5-后台对账器与防假释放扣费机制)
- [纵深安全架构（Zero Plaintext Secrets）](#纵深安全架构zero-plaintext-secrets)
- [快速开始](#快速开始)
  - [一、5 分钟本地 Mock 演示模式（零账号、零费用）](#一5-分钟本地-mock-演示模式零账号零费用)
  - [二、部署到 Cloudflare Workers + D1 生产环境](#二部署到-cloudflare-workers--d1-生产环境)
  - [三、环境变量与 Wrangler Secrets 完整清单](#三环境变量与-wrangler-secrets-完整清单)
- [账号与网盘接入指南](#账号与网盘接入指南)
  - [接入 Google Colab 账号（3 种方式）](#接入-google-colab-账号3-种方式)
  - [接入 Rclone 网盘（4 种方式）](#接入-rclone-网盘4-种方式)
- [MCP 客户端集成与 Agent Skill 指南](#mcp-客户端集成与-agent-skill-指南)
- [全量 15 个 MCP 工具参考手册](#全量-15-个-mcp-工具参考手册)
- [全量 HTTP REST API 参考手册](#全量-http-rest-api-参考手册)
- [错误码速查与排障矩阵](#错误码速查与排障矩阵)
- [内置 Web 可视化监控控制台](#内置-web-可视化监控控制台)
- [本地零依赖 Python CLI 手册 (`cli/colab_pool_cli.py`)](#本地零依赖-python-cli-手册-clicolab_pool_clipy)
- [D1 数据库架构与迁移演进](#d1-数据库架构与迁移演进)
- [项目目录结构](#项目目录结构)
- [本地开发与自动化测试](#本地开发与自动化测试)
- [常见问题（FAQ）与已知限制](#常见问题faq与已知限制)
- [开源协议](#开源协议)

---

## 为什么需要 `colab-pool-mcp`？

在多 Agent 并发科研、微调、数据处理场景下，直接使用 Google Colab 存在诸多痛点：

| 痛点 | 传统手工 / `colab-cli` 方式 | `colab-pool-mcp` 解决方案 |
|---|---|---|
| **多账号割裂与配额浪费** | 手动切换账号、凭经验挑 GPU，小任务误烧 Paid CCU | **Free / Paid 分级调度 + 单号填满优先 + `ccu_reserve_floor` 底线保护**，小任务默认走 Free 池，溢出 Paid 亦硬锁 Standard CPU |
| **HTTP 400/503 隐式扣费陷阱** | 配额满报错需手动换号；503 超时重试可能后端已隐式建机导致双倍计费 | **HTTP 400 自动冷却切号**；**HTTP 503 同 `notebook_hash` 幂等回查接管**，保证后端严格只创建 1 台实例 |
| **多 Agent 抢占与误杀** | 多个 Agent 共用账号互相断线、误停他人训练 | **强制 Ownership Guard**，所有执行/文件/心跳/释放均校验 `agent === owner_agent`，跨 Agent 直接 `403` |
| **“假释放”持续扣 CCU** | `unassign` 偶发失败或超时，以为关机了却在后台烧空 CCU | **`colab_release` 强制回读验真**（确认 `endpoint_id` 从后端列表彻底消失才转 `terminated`），并自动刷新一次 CCU 余额 |
| **外部孤儿实例难察觉** | 网页端误开或异常遗留的 GPU 实例无人知晓 | **每 2 分钟 Cron 自动对账**，识别 `orphaned` 无主实例，Web 顶部红色置顶告警，支持管理员一键**认领纳管**或**强杀验真** |
| **凭据泄露与网盘误删风险** | 明文 `refresh_token` / `rclone.conf` 散落在脚本和对话中，Agent 误写覆盖原始数据集 | **HKDF-SHA256 按实体隔离 + AES-256-GCM 加密仓**；网盘 **RO/RW 硬拒绝** + 10 分钟单次 `grant_id` + 服务端直连 VM `0600` 注入与 `trap` 自动销毁 |
| **环境依赖与跳板复杂** | 需本机配 `colab-cli`、SSH 跳板、PowerShell 脚本，易卡 TTY 阻塞 | **零运行时依赖 Cloudflare Worker**，直连 Colab Tunnel & Jupyter Runtime WebSocket/Contents API，开箱即用 |

---

## 系统架构与核心数据流

### 总体架构图

```mermaid
flowchart TB
    subgraph Clients["客户端与 AI Agents"]
        A1["AI Agents<br/>(Claude Code / Cursor / Codex)"]
        A2["运维 / 管理员浏览器<br/>(Web Dashboard SPA)"]
        A3["本地 CLI<br/>(cli/colab_pool_cli.py)"]
    end

    subgraph CF["Cloudflare Workers 控制面 (src/index.ts · 零第三方运行时依赖)"]
        direction TB
        AUTH["鉴权中间件 (src/api/auth.ts)<br/>Bearer / X-API-Key / X-Admin-Token<br/>timingSafeEqual 常量时间比对"]
        MCP["Streamable HTTP MCP Server<br/>POST/GET /mcp · 15 个工具"]
        REST["REST API & OAuth2 回调网关<br/>/api/* · PKCE S256"]
        UI["内置 SPA 监控控制台<br/>GET / · 双主题零构建"]

        subgraph Core["核心调度与安全引擎 (src/core/ & src/crypto/)"]
            SCHED["ColabScheduler<br/>分级路由 · 400冷却 · 503幂等 · 回读释放"]
            RECON["ColabReconciler<br/>Cron */2 * * * * 对账 · 孤儿检测 · Idle告警"]
            GUARD["Ownership Guard<br/>归属校验 · 孤儿拦截 · 路径防注入"]
            DRIVE["RcloneDriveService<br/>RO/RW硬网关 · 10m单次Grant · 审计日志"]
            VAULT["Account/Drive Vault<br/>HKDF-SHA256 按实体派生 · AES-256-GCM AAD"]
        end

        PROV["ColabProvider 抽象层<br/>RealColabProvider / MockColabProvider"]
    end

    D1[("Cloudflare D1 (SQLite)<br/>10 张核心表 · 6 份 SQL Migration")]

    subgraph Google["Google Colab & 云盘数据面"]
        TUN["Colab Tunnel API<br/>/tun/m/assign · unassign · assignments · ccu-info"]
        RT["Colab Runtime Proxy<br/>Jupyter Kernel WebSocket & Contents REST API"]
        OAUTH["Google OAuth2 & Drive API<br/>oauth2.googleapis.com · drive/v3/about"]
        CLOUD["Rclone 目标存储<br/>Google Drive / R2 / S3 / OneDrive / WebDAV"]
    end

    A1 -- "MCP JSON-RPC 2.0<br/>Bearer MCP_API_KEY" --> AUTH
    A2 -- "HTTPS + ADMIN_TOKEN" --> UI
    A2 -- "REST API" --> AUTH
    A3 -- "HTTPS + Custom UA" --> AUTH

    AUTH --> MCP
    AUTH --> REST
    MCP --> Core
    REST --> Core
    Core --> D1
    SCHED --> PROV
    RECON --> PROV
    PROV --> TUN
    PROV --> RT
    REST --> OAUTH
    RT -- "服务端注入 0600 临时 rclone.conf<br/>rclone mount / copy + trap 销毁" --> CLOUD
```

### 端到端任务闭环时序图

```mermaid
sequenceDiagram
    autonumber
    participant Agent as AI Agent (MCP Client)
    participant Worker as colab-pool-mcp (Worker + D1)
    participant Colab as Google Colab Tunnel & Runtime
    participant Drive as Rclone Cloud Drive (RO/RW)

    Agent->>Worker: 1. colab_get_pool()
    Worker-->>Agent: 账号槽位 / CCU / 冷却 / 孤儿 / 可用网盘摘要（零明文凭据）

    Agent->>Worker: 2. colab_claim(agent, task_title, hardware_type="l4")
    Worker->>Colab: GET/POST /tun/m/assign (XSRF 双步 + 44字符 nbh)
    Note over Worker,Colab: 若 400 -> 自动冷却并无缝切号<br/>若 503 -> 退避后按同 nbh 幂等回查防重建
    Colab-->>Worker: endpoint_id + runtimeProxyInfo
    Worker-->>Agent: instance_id + direct_api 连接指引

    Agent->>Worker: 3. colab_files(action="write", path="/content/train.py")
    Worker->>Colab: PUT /api/contents/content/train.py (Base64)
    Colab-->>Worker: 201 Created

    Agent->>Worker: 4. colab_exec(language="python" | "bash", code=...)
    Worker->>Colab: WS /api/kernels/{id}/channels (kernel_info探针 -> execute_request)
    Colab-->>Worker: stdout / stderr / outputs (支持二进制+文本帧)
    Worker-->>Agent: 执行结果（自动刷新 last_heartbeat_at）

    Agent->>Worker: 5. colab_drive_request(operation="backup_archive", drive_name=...)
    Note over Worker: 校验 Ownership + RO/RW 权限 + 防路径穿越<br/>写入 drive_access_logs + 签发 10m 单次 grant_id
    Worker-->>Agent: grant_id + 规划路径

    Agent->>Worker: 6. colab_drive_exec(instance_id, grant_id)
    Note over Worker: 预检实例归属后再原子兑换 grant_id<br/>HKDF v2 解密单网盘配置
    Worker->>Colab: Bash (umask 077 + /tmp 0600 conf + trap 清理 + rclone copy)
    Colab->>Drive: 高速并发传输 (--transfers 8 --checkers 16)
    Drive-->>Colab: 归档完成 & 自动销毁临时 conf
    Worker-->>Agent: 归档执行输出（零明文密钥）

    Agent->>Worker: 7. colab_release(instance_id, agent)
    Worker->>Colab: GET/POST /tun/m/unassign/{endpoint}
    Worker->>Colab: 强制回读 GET /tun/m/assignments 确认消失
    Worker->>Colab: GET /tun/m/ccu-info 自动结算最新 CCU 余额
    Worker-->>Agent: verified_removed: true, ccu_updated: true, ccu_balance
```

---

## 核心特性深度剖析

### 1. 智能分级调度与单号填满策略

调度器位于 `src/core/scheduler.ts`，支持 8 种硬件规格（并自动归一化别名）：

| 硬件标识 (`hardware_type`) | 常见输入别名 | 路由目标池 | 占用槽位类型 |
|---|---|---|---|
| `cpu` | `standard_cpu`, `default` | Free 池优先（可选溢出 Paid **锁定 Standard CPU**） | `max_cpu_slots` |
| `highmem_cpu` | `high_ram`, `high_ram_cpu`, `cpu_highmem` | **直达 Paid 池**（受 `ccu_reserve_floor` 保护） | `max_cpu_slots` |
| `t4` | `nvidia_t4` | **直达 Paid 池** | `max_gpu_slots` |
| `l4` | `nvidia_l4` | **直达 Paid 池** | `max_gpu_slots` |
| `a100` | `nvidia_a100` | **直达 Paid 池** | `max_gpu_slots` |
| `h100` | `nvidia_h100` | **直达 Paid 池** | `max_gpu_slots` |
| `tpu_v5e1` | `v5e1`, `v5e-1` | **直达 Paid 池** | `max_gpu_slots` |
| `tpu_v6e1` | `v6e1`, `v6e-1` | **直达 Paid 池** | `max_gpu_slots` |

**核心路由与装箱规则：**
- **小任务路线（`task_size: "small"` 且 `hardware_type: "cpu"` 且 `high_ram: false`）**：
  1. 优先在 `tier = "free"` 中按 `priority ASC, created_at ASC` 排序，采用**单号填满优先（Bin-Packing）**，将一个账号的 `max_cpu_slots` 用满后再溢出至下一个 Free 账号；
  2. 仅当请求显式传入 `allow_paid_fallback: true` 或全局设置 `small_task_allow_paid_fallback = true` 且 Free 池全部不可用时，才溢出至 Paid 池；
  3. **硬锁防烧钱**：小任务溢出至 Paid 池时，代码强制 `hardwareForTier = "cpu"`，**绝不会自动升级为 High-RAM 或 GPU**。
- **大任务 / 加速器路线（`task_size: "large"` 或 `high_ram: true` 或任何 GPU/TPU）**：
  - 直接跳过 Free 池进入 `tier = "paid"`，跳过所有 `ccu_balance < ccu_reserve_floor` 的账号（为高优/紧急实验保底留存 CCU），同样按优先级单号填满。
- **孤儿计入槽位**：`provisioning | active | idle_warning | releasing | orphaned` 全部计入活跃槽位占用，防止调度器在已有孤儿实例的账号上超发。

### 2. 容错切号与 HTTP 503 幂等恢复

每次 `colab_claim` 会按顺序记录完整的 `attempted_path` 到 `dispatch_events` 审计表，并自动处理上游异常：

1. **HTTP 400 / 412 / 429 或 `QUOTA` / `DENYLIST` / `TOO_MANY`（配额耗尽）**：
   - 自动给该账号对应资源维度（`cpu_cooldown_until` 或 `gpu_cooldown_until`）写入冷却期（默认 `10` 分钟，可调 `default_cooldown_minutes`），记录脱敏后的 `last_error`，**在同一次 `colab_claim` 中无缝切到下一个候选账号**。
2. **HTTP 502 / 503 / 504 或响应缺 `endpoint`（隐式建机陷阱）**：
   - 等待 `HTTP_503_RETRY_DELAY_MS`（默认 `1500ms`）后，使用**同一次请求的 44 字符规范化 `notebook_hash` (`nbh`)** 调用 `listAssignments` 幂等回查；
   - 若后端已隐式建机 → **直接接管纳管**（`overflow_reason: "http_503_recovered"`），杜绝重复建机与双倍扣费；
   - 若确认未建机 → 写入 **3 分钟短冷却**并切换至下一账号。
3. **HTTP 401 / 403 OAuth 刷新失败**：
   - 自动将账号标记为 `token_health = "error"` 并切号，不阻塞当前任务。
4. **全池耗尽**：
   - 返回 `409 POOL_EXHAUSTED` 并附带完整的 `details.attempted_path` 决策轨迹供排查。

### 3. 纯 API 直连执行面（零 `colab-cli`）

`RealColabProvider` (`src/providers/real.ts`) 直接实现了完整的 Google Colab 底层协议，**完全不需要本地安装 `colab-cli` 或维护跳板机**：

- **Tunnel API 双步 XSRF 握手**：自动剥离 Google XSSI 前缀 `)]}'`，按 `GET -> 提取 X-Goog-Colab-Token -> POST` 完成 `/tun/m/assign` 与 `/tun/m/unassign`；自动按 `8_4_4_4_12` + `.` 填充构造 44 字符 `nbh`。
- **持久化 Python Jupyter Kernel (`colab_exec`, `language: "python"`)**：
  - 自动复用当前实例活跃的 `python3` Kernel（`execution_state !== "dead"`），多次调用间的变量、已导入库和 GPU 显存上下文持续保留；
  - 通过 Cloudflare Workers 出站 WebSocket 连接 `/api/kernels/{id}/channels`，先循环发送 `kernel_info_request` 探针确认内核就绪再发送 `execute_request`，规避冷启动丢包；
  - 完整解码 Jupyter 文本 JSON 帧、UTF-8 二进制 JSON 帧及 `[uint32_be nbufs][offsets...][json][buffers...]` 标准二进制线协议帧；
  - 严格等待 `execute_reply` **与** `status: idle` 双到达后返回完整 `stdout` / `stderr` / `outputs`。
- **Bash 执行 (`colab_exec`, `language: "bash"`)**：将脚本 Base64 编码后通过 `subprocess.run(["bash", "-lc", ...])` 在 Kernel 中安全执行（避免转义注入），单次最大超时 `180s`（默认 `60s`）。
- **Contents REST API 文件管理 (`colab_files`)**：支持 `/api/contents/` 下的 `list`、`read`（文本/JSON/Base64）、`write`（UTF-8/Base64 上传），适合代码脚本、配置与小型评测 JSON 读写。

### 4. Rclone 多网盘安全中枢（Drive Hub）

面向大数据集读取、实验 Checkpoint 归档与跨节点中转，`src/core/driveService.ts` 与 `src/core/rclone.ts` 构建了四重防护网盘体系：

- **显式权限分级 (`ro` / `rw`) 与最小权限降级**：
  - **只读类操作**（`read` / `mount_ro` / `transit_download`）：`ro` 与 `rw` 网盘均可执行；即使目标是 `rw` 网盘，也会强制降级为 `effective_mode = "ro"` 并附加 `--read-only`；
  - **写入类操作**（`write` / `mount_rw` / `backup_archive` / `transit_upload`）：对 `ro` 网盘直接返回 **`403 DRIVE_READ_ONLY`** 并记录拒绝审计日志（`drive_access_logs`）；普通 `MCP_API_KEY` 无法提权修改网盘属性。
- **单次 10 分钟隔离授权 (`grant_id`)**：
  - `colab_drive_request` 校验权限、路径穿越（禁止 `.` / `..`）与控制字符（禁止 `\r`/`\n`/`\0`），签发 `dgr_*` 单次凭证（TTL 10 分钟）；
  - 兑换时采用数据库原子条件更新 `WHERE grant_id = ? AND redeemed_at IS NULL` 防重放，并**二次复核**网盘是否被管理员临时禁用或从 `rw` 降级为 `ro`。
- **零凭据泄漏的服务端 VM 执行 (`colab_drive_exec`)**：
  - 先预检目标 `instance_id` 存在、活跃且归属当前 `agent`（避免无效调用白白消耗单次 `grant_id`），再在 Worker 服务端兑换 `grant_id`；
  - 通过 Colab Runtime API 在 VM 内以 `umask 077` 写入 `/tmp/colab_pool_rclone_<id>.conf` (`chmod 600`)，缺失时自动安装 `rclone`（挂载时自动安装 `fuse3`）；
  - 非挂载操作安装 `trap 'rm -f <conf>' EXIT`，无论成功或中断均立刻销毁临时凭据；
  - 挂载操作支持 `mount_ro` (`--read-only --vfs-cache-mode full --daemon`) 与 `mount_rw` (`--vfs-cache-mode writes --daemon`)。
- **语义化调度与备注引导**：每个网盘支持 `purpose`（`archive` / `transit` / `dataset` / `general`）、`base_path`、`priority`、关联 Colab 账号和管理员 `notes`，Agent 调 `colab_list_drives` 即可看懂每个网盘的用途约束，甚至只需传 `purpose: "archive"` 自动挑选最高优可用归档盘。

### 5. 后台对账器与防“假释放扣费”机制

- **2 分钟周期 Cron (`*/2 * * * *`)**：`ColabReconciler.reconcile()` 自动遍历已启用账号：
  - 清理已到期的 `cpu_cooldown_until` / `gpu_cooldown_until`；
  - 后端已消失（如 Colab 主动回收）的本地活跃实例自动标记 `terminated`；
  - 超过 `idle_warning_minutes`（默认 `120` 分钟）未收到心跳或执行请求的活跃实例标记 `idle_warning`（不强杀，收到新心跳或 `colab_exec` 自动恢复 `active`）；
  - 后端存在但本地未登记的实例自动入库为 `orphaned` 并在 Web 控制台红色置顶告警；
  - 可选开启 `orphan_auto_reap_paid_gpu_minutes`（默认 `0` 关闭）：若设置 > 0，自动回收超时的 Paid GPU 孤儿机。
- **拒绝频繁轮询 CCU，改为释放结算**：默认 Cron 对账**不**主动轮询 `ccu-info`；每次 `colab_release` 或 `colab_force_terminate` 通过回读确认后端彻底移除后，自动拉取一次真实 `ccu_balance` 更新账号账本并写入 `ccu_snapshots`。如需手动强刷，可传 `refresh_ccu: true`。
- **释放强制回读验真**：`unassign` 后必须再次 `listAssignments` 确认 `endpoint_id` 消失才会标记 `terminated`；若仍残留则保留在 `releasing` 状态并返回 `verified_removed: false` + 告警，彻底消灭“假释放、真烧钱”。

---

## 纵深安全架构（Zero Plaintext Secrets）

| 安全维度 | 实现机制 | 代码位置 |
|---|---|---|
| **按实体隔离加密仓 (Vault v2)** | Web Crypto **HKDF-SHA256** 从 `VAULT_MASTER_KEY` + 每条记录随机 **16B Salt** + 实体域上下文 (`colab-pool-mcp:vault:v2:<context>`) 派生独立 256-bit `AES-GCM` 子密钥；配合随机 **12B IV** 与 **AAD**（账号 `account:<account_id>`，网盘 `context:drive:<drive_id>`）。即使拿到数据库全量密文，把账号 A 的密文换到账号 B 行上也会因派生密钥与 AAD 双重不匹配而解密失败。 | `src/crypto/vault.ts` |
| **双层 RBAC 与防时序攻击** | 区分普通 Agent 密钥 `MCP_API_KEY` 与管理员密钥 `ADMIN_TOKEN`（支持 `Authorization: Bearer`、`X-API-Key`、`X-Admin-Token`）；所有密钥比对走 UTF-8 字节级 `timingSafeEqual` 常量时间比对。 | `src/api/auth.ts`, `src/crypto/vault.ts` |
| **Ownership Guard** | 全部实例级操作校验 `owner_agent === callerAgent`（不匹配 `403 OWNERSHIP_MISMATCH`）；无主孤儿机拒绝普通 Agent 触碰（`403 FORBIDDEN_ORPHAN_INSTANCE`）。 | `src/core/guards.ts` |
| **全链路错误日志脱敏** | `sanitizeErrorMessage()` 在落库与返回前自动擦除 `ya29.*`、`1//*`、`GOCSPX-*`、`colab-runtime-proxy-token=...`、JSON/KV 中的 `refresh_token`/`access_token`/`client_secret`/`secret_access_key`/`password`/`token`，并截断至 500 字符。 | `src/crypto/vault.ts` |
| **OAuth PKCE S256 & 单次防重放** | 所有 Google 账号与 Drive OAuth 均采用 32B 随机 `code_verifier` + `S256` 挑战、15 分钟 Session TTL、回调状态单次消费防重放，完成后立即清空 `pkce_verifier`。 | `src/api/routes.ts` |
| **路径与 Shell 注入防护** | `target_subpath` / `base_path` 拒绝 `.` / `..` 路径穿越段（`400 INVALID_SUBPATH`）；`local_path` / `mount_point` 拒绝 `\r`/`\n`/`\0`（`400 INVALID_PATH`）并全部 POSIX 单引号转义。 | `src/core/rclone.ts`, `src/core/scheduler.ts` |

---

## 快速开始

### 前置条件

- **Node.js** `>= 20`（推荐使用最新 LTS）
- **Cloudflare 账号**（仅上云部署时需要；本地 Mock 演示模式无需 Cloudflare 账号）
- **Python 3.10+**（可选，仅使用本地 CLI `cli/colab_pool_cli.py` 时需要，零第三方包依赖）

---

### 一、5 分钟本地 Mock 演示模式（零账号、零费用）

无需任何真实 Google 账号或 Cloudflare 资源，即可在本地完整体验 Web 监控台、MCP 工具、调度溢出、孤儿告警与 Rclone 网盘中心：

```bash
# 1. 克隆仓库并安装开发依赖
git clone https://github.com/ixijxjgxidj-cmd/colab-pool-mcp.git
cd colab-pool-mcp
npm install

# 2. 复制本地环境变量模板（默认启用 COLAB_PROVIDER=mock 与 ENABLE_DEMO_SEED=true）
cp .dev.vars.example .dev.vars

# 3. 初始化本地 D1 SQLite 数据库（自动应用 migrations/0001..0006）
npm run db:migrate:local

# 4. 启动本地演示服务（http://127.0.0.1:8787）
npm run dev:demo
```

启动后即可体验：
1. **打开 Web 控制台**：浏览器访问 `http://127.0.0.1:8787/`，在顶部认证栏输入 `.dev.vars` 中的 `ADMIN_TOKEN`（默认 `dev-admin-token-change-me`），即可看到预置的 4 个演示账号（2 Free + 2 Paid）、活跃 CPU/L4 实例、1 台红色告警孤儿 T4 与多块 RO/RW 演示网盘；
2. **命令行查看集群状态**：
   ```bash
   python cli/colab_pool_cli.py --url http://127.0.0.1:8787 --token dev-admin-token-change-me status
   python cli/colab_pool_cli.py --url http://127.0.0.1:8787 --token dev-admin-token-change-me drives
   ```
3. **测试 MCP 接口**：
   ```bash
   curl -s -X POST http://127.0.0.1:8787/mcp \
     -H "Authorization: Bearer dev-mcp-api-key-change-me" \
     -H "Content-Type: application/json" \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```

---

### 二、部署到 Cloudflare Workers + D1 生产环境

#### Step 1：登录 Cloudflare 并创建远端 D1 数据库

```bash
npx wrangler login
npx wrangler d1 create colab-pool-db
```

记录输出中的 `database_id`（UUID）。

#### Step 2：配置部署文件（推荐保留 `wrangler.local.toml` 防止敏感 ID 误提交）

`wrangler.toml` 在仓库中保留脱敏占位符；建议复制一份已被 `.gitignore` 忽略的 `wrangler.local.toml` 填入你自己的配置：

```bash
cp wrangler.toml wrangler.local.toml
```

编辑 `wrangler.local.toml`，修改以下两项：

```toml
[[d1_databases]]
binding = "DB"
database_name = "colab-pool-db"
database_id = "<你的真实 D1 database_id>"
migrations_dir = "migrations"

[vars]
COLAB_PROVIDER = "real"
ENABLE_DEMO_SEED = "false"
DEFAULT_COOLDOWN_MINUTES = "10"
HTTP_503_RETRY_DELAY_MS = "1500"
PUBLIC_BASE_URL = "https://colab-pool-mcp.<your-subdomain>.workers.dev"
```

#### Step 3：应用全部远端 D1 数据库迁移（`0001`–`0006`）

```bash
npx wrangler d1 migrations apply colab-pool-db --remote -c wrangler.local.toml
```

#### Step 4：生成高强度生产 Secrets 并写入 Cloudflare（严禁提交至 Git）

```bash
# 生成 3 个高熵随机密钥（示例使用 openssl）
openssl rand -base64 36   # 用作 VAULT_MASTER_KEY（建议 >= 32 字节）
openssl rand -hex 24      # 用作 MCP_API_KEY
openssl rand -hex 24      # 用作 ADMIN_TOKEN

# 写入 Cloudflare Workers Secrets（必填 3 项）
npx wrangler secret put VAULT_MASTER_KEY -c wrangler.local.toml
npx wrangler secret put MCP_API_KEY -c wrangler.local.toml
npx wrangler secret put ADMIN_TOKEN -c wrangler.local.toml
```

*(可选)* 如需在 Web 面板启用「一键复制链接 Chrome OAuth 加号 / 加网盘」，按需继续写入以下 OAuth Client Secrets（详见下文[账号与网盘接入指南](#账号与网盘接入指南)）：

```bash
# 方式 1：自有 Google Cloud OAuth Web Client（全自动回调，账号 & 网盘通用）
npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID -c wrangler.local.toml
npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET -c wrangler.local.toml

# 方式 2：公开桌面/CLI OAuth Client（免回调、复制授权码加 Colab 账号）
npx wrangler secret put COLAB_PUBLIC_OAUTH_CLIENT_ID -c wrangler.local.toml
npx wrangler secret put COLAB_PUBLIC_OAUTH_CLIENT_SECRET -c wrangler.local.toml

# 方式 3：Google Cloud SDK OAuth Client（免 PowerShell、复制授权码加 Google Drive）
npx wrangler secret put GCLOUD_SDK_OAUTH_CLIENT_ID -c wrangler.local.toml
npx wrangler secret put GCLOUD_SDK_OAUTH_CLIENT_SECRET -c wrangler.local.toml

# 方式 4：Rclone 专用环回 OAuth Client（支持 Drive strict_ro_scope）
npx wrangler secret put RCLONE_OAUTH_CLIENT_ID -c wrangler.local.toml
npx wrangler secret put RCLONE_OAUTH_CLIENT_SECRET -c wrangler.local.toml
```

#### Step 5：部署上线并验证健康检查

```bash
npx wrangler deploy -c wrangler.local.toml

# 验证部署状态
curl -s https://colab-pool-mcp.<your-subdomain>.workers.dev/api/health
```

部署完成后，Workers Cron (`*/2 * * * *`) 会自动每 2 分钟执行一次全池对账。

---

### 三、环境变量与 Wrangler Secrets 完整清单

| 变量名 | 类型 | 必填 | 默认值 | 说明 |
|---|---|---|---|---|
| `DB` | D1 Binding | **是** | — | Cloudflare D1 数据库绑定（`colab-pool-db`） |
| `VAULT_MASTER_KEY` | Worker Secret | **是** | — | HKDF-SHA256 / AES-256-GCM 主密钥（至少 16 字符，强烈建议 >= 32 字节随机高熵串） |
| `MCP_API_KEY` | Worker Secret | **是** | — | 普通 AI Agent 调用 `/mcp` 与非管理员 `/api/*` 的 Bearer 密钥 |
| `ADMIN_TOKEN` | Worker Secret | **是** | — | 管理员独占密钥（Web 控制台写操作、增删改账号/网盘、OAuth、认领/强杀孤儿、改全局策略） |
| `COLAB_PROVIDER` | Env Var | 否 | `"real"` | 运行驱动：`real`（真实 Google Colab API）或 `mock`（内置故障注入模拟器） |
| `ENABLE_DEMO_SEED` | Env Var | 否 | `"false"` | 仅在 `mock` 模式下生效；设为 `"true"` 时首次请求自动注入 4 账号 + 孤儿机 + 演示网盘 |
| `PUBLIC_BASE_URL` | Env Var | 否 | 请求 `origin` | Worker 对外访问根地址（用于生成 `web_callback` OAuth 回调地址） |
| `DEFAULT_COOLDOWN_MINUTES` | Env Var | 否 | `"10"` | HTTP 400 配额受限后的默认冷却分钟数（可在 Web 面板 `pool_settings` 动态覆盖） |
| `HTTP_503_RETRY_DELAY_MS` | Env Var | 否 | `"1500"` | HTTP 503 隐式建机回查前的退避等待毫秒数 |
| `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | Optional Secret | 否 | — | 自建 Google OAuth2 Web Client；启用 Colab 账号与 Google Drive 全自动回调授权 |
| `COLAB_PUBLIC_OAUTH_CLIENT_ID` / `_SECRET` | Optional Secret | 否 | — | 启用 Colab 账号 `colab_public_code` 免回调复制授权码模式 |
| `GCLOUD_SDK_OAUTH_CLIENT_ID` / `_SECRET` | Optional Secret | 否 | — | 启用 Google Drive `gcloud_sdk_code` 零 PowerShell 复制授权码模式 |
| `RCLONE_OAUTH_CLIENT_ID` / `_SECRET` | Optional Secret | 否 | — | 启用 Google Drive `rclone_loopback` (`http://127.0.0.1:53682/`) 环回模式 |

---

## 账号与网盘接入指南

### 接入 Google Colab 账号（3 种方式）

1. **方式 A：Web 面板全自动回调 (`web_callback`，推荐)**
   - 在 Google Cloud Console 创建 OAuth 2.0 Web 应用，将授权重定向 URI 配置为：
     `https://<your-worker-subdomain>.workers.dev/api/oauth/google/callback`
   - 写入 `GOOGLE_OAUTH_CLIENT_ID` 与 `GOOGLE_OAUTH_CLIENT_SECRET`；
   - 在 Web 控制台点击「`+ 新增/授权账号`」→ 设置层级/槽位 → 生成链接并在对应 Google 账号的 Chrome Profile / 无痕窗口打开 → 授权后自动回跳并探测 CCU（若余额 > 0 或为 Pro/Pay-as-you-go 自动识别为 `paid`），以 Vault v2 独立密钥加密入库。
2. **方式 B：Web 面板免回调授权码 (`colab_public_code`)**
   - 配置 `COLAB_PUBLIC_OAUTH_CLIENT_ID` / `_SECRET`（Redirect URI: `https://sdk.cloud.google.com/applicationdefaultauthcode.html`）；
   - 复制生成的链接到 Chrome 完成登录授权，将页面展示的授权码粘贴回 Web 面板，服务端自动换取 `refresh_token` 并加密入库。
3. **方式 C：本地 CLI 导入已有凭据 (`import-account`)**
   - 支持直接解析本地 `colab-cli` JSON 或 `gcloud auth application-default login` 生成的 ADC JSON，绝不在终端打印明文密钥：
     ```bash
     python cli/colab_pool_cli.py --url https://<your-worker>.workers.dev --token <ADMIN_TOKEN> \
       import-account --file "/path/to/adc_or_colab_creds.json" \
       --email your-paid@example.com --label Paid-01 --tier paid \
       --max-cpu 4 --max-gpu 2 --ccu-floor 15 --quota-project <your-gcp-project>
     ```

### 接入 Rclone 网盘（4 种方式）

> **重要隔离设计**：Drive OAuth **严禁**回退使用 `COLAB_PUBLIC_OAUTH_CLIENT_ID`，因为 Google 对 Colab CLI 公开客户端屏蔽了完整 `drive` Scope；系统在代码层强制隔离并拦截此类误用。

1. **方式 A：Web 面板 Google Drive `web_callback` 全自动回调**
   - 复用 `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET`（只申请 `drive` 或 `drive.readonly` 最小 Scope，不申请 `cloud-platform`），通过 Drive v3 `/about` 接口自动识别邮箱并关联同邮箱 Colab 账号。
2. **方式 B：Web 面板 `gcloud_sdk_code` 零 PowerShell 授权**
   - 配置 `GCLOUD_SDK_OAUTH_CLIENT_ID` / `_SECRET`（Redirect URI: `https://sdk.cloud.google.com/authcode.html`），复制链接到 Chrome 授权并粘贴回授权码即可完成导入；RO 保护由 MCP/Grant/`rclone --read-only` 多层强保障。
3. **方式 C：Web 面板 `rclone_loopback` 或本地 CLI `auth-rclone`**
   - 配置 `RCLONE_OAUTH_CLIENT_ID` / `_SECRET`（Redirect URI: `http://127.0.0.1:53682/`），或直接运行本地 CLI 调起官方 `rclone authorize drive`（支持 `--strict-ro-scope` 与 `--loop` 连续导入多盘）：
     ```bash
     python cli/colab_pool_cli.py --prod auth-rclone \
       --access-mode rw --purpose archive --base-path "Research-Backups/my-project" \
       --notes "主实验归档盘，保存 checkpoint 与评估报告" --loop
     ```
4. **方式 D：批量粘贴或 CLI 导入任意 `rclone.conf`（支持 S3 / Cloudflare R2 / OneDrive / WebDAV / 多网盘）**
   - 在 Web 面板「`+ 接入/导入 Rclone 网盘`」展开高级区域直接粘贴多 `[remote]` 段 INI，或通过 CLI 导入：
     ```bash
     python cli/colab_pool_cli.py --prod import-rclone \
       --file ~/.config/rclone/rclone.conf \
       --access-mode ro --purpose dataset --base-path "Frozen-Datasets" \
       --notes "冻结原始数据集，只读严禁写入"
     ```

---

## MCP 客户端集成与 Agent Skill 指南

### 1. MCP 客户端配置（Streamable HTTP）

在 Claude Code（`~/.claude.json` 或项目 `.mcp.json`）、Cursor、Codex 或其他支持 Streamable HTTP MCP 的客户端中添加：

```json
{
  "mcpServers": {
    "colab-pool-mcp": {
      "type": "http",
      "url": "https://colab-pool-mcp.<your-subdomain>.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer <MCP_API_KEY>"
      }
    }
  }
}
```

> 安全建议：日常 AI Agent 仅配置 **`MCP_API_KEY`**（最小权限）；管理员维护操作建议通过 Web 控制台或单独的管理员配置使用 `ADMIN_TOKEN`。

### 2. 安装配套 Agent Skill

仓库内置了完整的 Agent 操作规范 [`skills/colab-pool-management/SKILL.md`](skills/colab-pool-management/SKILL.md)，涵盖 **7 条安全红线**、**标准 5 步闭环 SOP**、**15 工具速查表** 与 **错误码处置矩阵**。

将 Skill 复制或软链至 Claude Code 技能目录，并将文档头部的 `<your-worker-subdomain>` 替换为你的 Worker 地址即可：

```bash
cp -r skills/colab-pool-management ~/.claude/skills/colab-pool-management
```

### 3. 长耗时任务与大文件传输最佳实践

- **> 2 分钟训练 / 评测任务**：单次 `colab_exec` 最大超时为 `180s`，请勿死等；使用 `language: "bash"` 以后台守护方式启动，随后分次查看日志并上报进度：
  ```bash
  nohup python /content/train.py > /content/run.log 2>&1 & echo $!
  ```
  每 15–30 分钟调用一次 `colab_heartbeat` 上报进度（或结合 `colab_exec` 轮询 `tail -n 50 /content/run.log`），避免触发 `idle_warning`。
- **GB 级数据集与模型权重传输**：`colab_drive_exec` 单次超时 `120s`；对于 GB 级大文件，优先先用 `colab_drive_request` (`mount_ro` / `mount_rw`) + `colab_drive_exec` 将网盘挂载到 `/content/drives/<name>`，再通过后台 `colab_exec` 执行 `nohup rsync -ah --progress ... &` 完成传输。
- **始终 try/finally 释放**：`/content` 为临时盘，任务结束或报错中止前务必先归档产出，再调用 `colab_release` 并核验 `verified_removed: true`。

---

## 全量 15 个 MCP 工具参考手册

MCP 端点位于 `POST /mcp`（协议版本 `2025-03-26`，`GET /mcp` 返回服务元数据与工具列表）。所有错误均返回标准 MCP `isError: true` 且附带机器可读的 `structuredContent: { error, status, code, details? }`。

### A. 池观测与对账（2 个）

| 工具名 | 鉴权 | 核心参数 | 说明与返回 |
|---|---|---|---|
| **`colab_get_pool`** | `MCP_API_KEY` | `include_dispatch_events?: boolean` (默认 `false`) | 获取全池摘要（Free/Paid 账号数、总 CCU、活跃 CPU/GPU、Idle/孤儿数、RO/RW 网盘数）、全局策略、孤儿列表、各账号泳道详情与已注册网盘；可选附带最近 10 条调度事件。绝不返回任何明文或密文凭据。 |
| **`colab_reconcile`** | `MCP_API_KEY` | `account_id?: string`, `refresh_ccu?: boolean` (默认 `false`) | 立即执行对账：后端消失实例标 `terminated`、外部未登记实例标 `orphaned`、超时静默标 `idle_warning`、清理过期冷却、按策略回收超时 Paid GPU 孤儿。默认不轮询 CCU。 |

### B. 算力生命周期管理（4 个）

| 工具名 | 鉴权 | 核心参数 | 说明与返回 |
|---|---|---|---|
| **`colab_claim`** | `MCP_API_KEY` | **`agent`**, **`task_title`** (必填); `thread_id?`, `task_size?: "small"\|"large"` (默认 `"small"`), `hardware_type?: "cpu"\|"highmem_cpu"\|"t4"\|"l4"\|"a100"\|"h100"\|"tpu_v5e1"\|"tpu_v6e1"` (默认 `"cpu"`), `high_ram?: boolean`, `allow_paid_fallback?: boolean`, `session_name?`, `task_progress?` | 执行分级路由、单号填满、CCU 底线保护、HTTP 400 冷却切号、HTTP 503 幂等恢复；返回 `instance_id`、`account_label`、`endpoint_id`、`attempted_path` 与零凭据 `connection` 指引。 |
| **`colab_heartbeat`** | **Owner (`403`)** | **`instance_id`**, **`agent`** (必填); `task_progress?` | 刷新 `last_heartbeat_at` 并更新进度描述；若处于 `idle_warning` 则自动恢复 `active`。 |
| **`colab_release`** | **Owner (`403`)** | **`instance_id`**, **`agent`** (必填); `note?` | 调用 `unassign` 并**强制回读** `assignments` 验证消失；确认移除后标 `terminated` 并自动拉取更新一次该账号 `ccu_balance`（`verified_removed`, `ccu_updated`, `ccu_balance`）。 |
| **`colab_get_connection`** | **Owner (`403`)** | **`instance_id`**, **`agent`** (必填) | 返回该实例的直连 API 端点、MCP 工作流模板、隔离配置路径模板（零明文凭据）。 |

### C. 纯 API 执行面（2 个）

| 工具名 | 鉴权 | 核心参数 | 说明与返回 |
|---|---|---|---|
| **`colab_exec`** | **Owner (`403`)** | **`instance_id`**, **`agent`**, **`code`** (必填); `language?: "python"\|"bash"` (默认 `"python"`), `timeout_seconds?: number` (默认 `60`, 上限 `180`) | 直连 Colab Runtime Jupyter Kernel WebSocket 执行 Python（持久内核）或 Bash 脚本；自动刷新心跳，返回 `status`, `stdout`, `stderr`, `outputs`, `kernel_id`, `duration_ms`。 |
| **`colab_files`** | **Owner (`403`)** | **`instance_id`**, **`agent`**, **`action`: `"list"\|"read"\|"write"`** (必填); `path?` (`list` 默认 `"/content"`, `read`/`write` 必填), `content?`, `encoding?: "utf8"\|"base64"` (默认 `"utf8"`) | 直连 Jupyter Contents REST API 列出目录、读取或上传文件。 |

### D. Rclone 网盘安全中枢（3 个）

| 工具名 | 鉴权 | 核心参数 | 说明与返回 |
|---|---|---|---|
| **`colab_list_drives`** | `MCP_API_KEY` | `access_mode?: "ro"\|"rw"`, `purpose?: "archive"\|"transit"\|"dataset"\|"general"`, `account_id?`, `only_enabled?: boolean` (默认 `true`) | 列出所有可见网盘及其 `ro`/`rw` 权限、`purpose`、`base_path`、关联账号、`vault_isolation` 与管理员 `notes`。 |
| **`colab_drive_request`** | `MCP_API_KEY` + Owner 校验 | **`agent`**, **`operation`** (`read`\|`write`\|`mount_ro`\|`mount_rw`\|`backup_archive`\|`transit_upload`\|`transit_download`) (必填); `drive_id?`, `drive_name?`, `purpose?`, `account_id?`, `instance_id?`, `thread_id?`, `target_subpath?`, `local_path?` (默认 `"/content/work_artifacts"`), `mount_point?`, `purpose_note?` | 强制执行 RO/RW 权限网关、路径安全检查与审计记录，签发 **10 分钟单次 `grant_id`** 并返回规范化远程路径与 Rclone 命令模板（零明文凭据）。 |
| **`colab_drive_exec`** | **Owner + Grant 归属 (`403`)** | **`instance_id`**, **`agent`**, **`grant_id`** (必填); `local_path?`, `mount_point?` | 预检实例活跃与归属后，在服务端原子兑换 `grant_id`，直接向 Colab VM 注入 `0600` 临时 `rclone.conf` 并执行挂载或并发传输（`--transfers 8 --checkers 16`，非挂载自动 `trap` 销毁配置，超时 `120s`）。 |

### E. 管理员独占工具（4 个 · 必须使用 `ADMIN_TOKEN`）

| 工具名 | 鉴权 | 核心参数 | 说明与返回 |
|---|---|---|---|
| **`colab_manage_account`** | **`ADMIN_TOKEN` (`403`)** | **`action`**: `"upsert_account"\|"update_account"\|"clear_cooldown"\|"update_settings"`; 对应账号配额/凭据或全局策略字段 | 在线纳管账号（v2 HKDF 加密入库）、调整 CPU/GPU 槽位与 `ccu_reserve_floor`、清除冷却期或修改全局策略。 |
| **`colab_adopt_instance`** | **`ADMIN_TOKEN` (`403`)** | **`instance_id`**, **`owner_agent`** (必填); `task_title?`, `task_progress?`, `owner_thread_id?` | 认领纳管外部发现的无主 `orphaned` 实例，赋予归属 Agent 并转为 `active`。 |
| **`colab_force_terminate`** | **`ADMIN_TOKEN` (`403`)** | **`instance_id`** (必填); `reason?` | 绕过 Ownership Guard 强杀孤儿机或卡在 `releasing` 的僵尸实例，强制回读验真并同步 CCU。 |
| **`colab_manage_drive`** | **`ADMIN_TOKEN` (`403`)** | **`action`**: `"import_ini"\|"upsert_drive"\|"update_drive"\|"delete_drive"`; 对应 INI/配置与权限元数据 | 批量或单个加密导入网盘、在线切换 `ro`/`rw`（降级为 `ro` 时未兑换的 `rw` Grant 在兑换瞬间自动失效）、更新 `notes` 或删除网盘。 |

---

## 全量 HTTP REST API 参考手册

所有 `/api/*` JSON 响应均携带 `Cache-Control: no-store` 与脱敏错误包装。

### 1. Web UI、健康探针与 OAuth 回调

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| `GET` | `/`、`/index.html` | 公开 | 返回零构建内置 Web Dashboard SPA 页面 |
| `GET` | `/mcp` | `MCP_API_KEY` | 返回 Streamable HTTP MCP 元数据与 15 个工具名 |
| `POST` | `/mcp` | `MCP_API_KEY` | Streamable HTTP JSON-RPC 2.0 入口（`initialize` / `notifications/initialized` / `ping` / `tools/list` / `tools/call`） |
| `GET` | `/api/health` | 公开 | 服务健康检查、Provider 模式、各类 Account/Drive OAuth 就绪状态与默认模式 |
| `GET` | `/api/oauth/google/callback` | State 校验 | 统一处理 Colab 账号（`oauth_*`）与 Google Drive（`doauth_*`）的 `web_callback` 回调，返回 HTML 凭证回执页 |

### 2. 池观测、对账与全局策略

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| `GET` | `/api/pool` | `MCP_API_KEY` | 获取完整 `PoolOverview`（汇总 KPI、策略、孤儿、账号泳道与网盘） |
| `GET` | `/api/dispatch-events?limit=50` | `MCP_API_KEY` | 查询调度决策与溢出历史（含 `attempted_path` 数组） |
| `GET` | `/api/ccu-snapshots?limit=100` | `MCP_API_KEY` | 查询 CCU 释放结算快照账本 |
| `GET` | `/api/settings` | `MCP_API_KEY` | 查询当前全局策略 `PoolSettings` |
| `PATCH` | `/api/settings` | **`ADMIN_TOKEN`** | 更新 `small_task_allow_paid_fallback`、`idle_warning_minutes`（最小 5）、`orphan_auto_reap_paid_gpu_minutes`（最小 0）、`default_cooldown_minutes`（最小 1） |
| `POST` | `/api/reconcile` | `MCP_API_KEY` | 手动触发对账（可选 Body `{ account_id?, refresh_ccu?: boolean }`） |

### 3. 账号管理

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| `GET` | `/api/accounts` | `MCP_API_KEY` | 列出所有脱敏账号及其关联实例与网盘 |
| `POST` | `/api/accounts` | **`ADMIN_TOKEN`** | 手动加密导入/更新 Colab 账号（v2 HKDF 独立加密） |
| `PATCH` | `/api/accounts/:account_id` | **`ADMIN_TOKEN`** | 修改账号标签、层级、槽位上限、CCU 底线、冷却时间、优先级或启停状态 |
| `DELETE` | `/api/accounts/:account_id` | **`ADMIN_TOKEN`** | 删除账号（外键级联清理实例与快照，网盘关联置空） |
| `POST` | `/api/accounts/:account_id/clear-cooldown` | **`ADMIN_TOKEN`** | 一键清除该账号的 CPU/GPU 冷却与 `last_error` |

### 4. 实例生命周期与直连运行面

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| `POST` | `/api/instances/claim` | `MCP_API_KEY` | 申请新实例（返回 `201 ClaimResult`） |
| `POST` | `/api/instances/:id/heartbeat` | `MCP_API_KEY` + **Owner** | 上报心跳与进度（严格校验 `agent`） |
| `POST` | `/api/instances/:id/release` | `MCP_API_KEY` + **Owner** | 释放实例 + 回读验真 + 自动结算 CCU |
| `GET` | `/api/instances/:id/connection?agent=` | `MCP_API_KEY` + **Owner** | 获取零凭据直连与隔离配置指引（Admin 不传 `agent` 时可查看） |
| `POST` | `/api/instances/:id/exec` | `MCP_API_KEY` + **Owner** | 直连 Jupyter Runtime 执行 Python / Bash（`{ agent?, code, language?, timeout_seconds? }`） |
| `GET` | `/api/instances/:id/files?path=&content=1` | `MCP_API_KEY` + **Owner** | 列出目录（默认）或读取文件内容（`content=1`） |
| `PUT` / `POST` | `/api/instances/:id/files` | `MCP_API_KEY` + **Owner** | 写入/上传文件（`{ agent?, path, content, encoding?: "utf8"\|"base64" }`） |
| `POST` | `/api/instances/:id/drive-exec` | `MCP_API_KEY` + **Owner** | 预检归属 → 兑换 `grant_id` → VM 内执行 Rclone 挂载或传输 |
| `POST` | `/api/instances/:id/adopt` | **`ADMIN_TOKEN`** | 认领孤儿实例转为受管 `active` |
| `POST` | `/api/instances/:id/force-terminate` | **`ADMIN_TOKEN`** | 强杀任意实例并回读验真 |

### 5. Rclone 网盘中心与审计

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| `GET` | `/api/drives` | `MCP_API_KEY` | 列出网盘（支持 `?enabled=true&account_id=&access_mode=ro\|rw&purpose=`） |
| `POST` | `/api/drives` | **`ADMIN_TOKEN`** | 批量导入 `rclone_conf_ini` 或单盘 `upsertDrive`（默认 `access_mode="ro"`） |
| `PATCH` | `/api/drives/:drive_id` | **`ADMIN_TOKEN`** | 更新网盘 `access_mode`、`purpose`、`base_path`、`notes`、关联账号或轮换加密配置 |
| `DELETE` | `/api/drives/:drive_id` | **`ADMIN_TOKEN`** | 删除网盘 |
| `POST` | `/api/drives/request` | `MCP_API_KEY` | 申请网盘访问规划与 10 分钟单次 `grant_id` |
| `POST` | `/api/drives/grants/:grant_id/redeem` | `MCP_API_KEY` + **Grant Owner** | 原子单次兑换 `grant_id` 获取单网盘 INI（供本地 CLI `rclone-config` 使用） |
| `GET` | `/api/drive-logs?limit=50&drive_id=` | `MCP_API_KEY` | 查询网盘放行/拒绝审计日志 |

### 6. OAuth2 授权会话管理（全部需 `ADMIN_TOKEN`）

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/api/oauth/google/start` | 启动 Colab 账号 OAuth 会话（`web_callback` / `colab_public_code`，PKCE S256，15 分钟有效） |
| `GET` | `/api/oauth/google/sessions/:session_id` | 轮询账号 OAuth 会话状态（自动处理过期转换） |
| `POST` | `/api/oauth/google/sessions/:session_id/exchange` | 提交授权码（或完整回调 URL）换取 Token、探测 CCU 并加密入库 |
| `POST` | `/api/oauth/drive/start` | 启动 Google Drive OAuth 会话（`web_callback` / `gcloud_sdk_code` / `rclone_loopback`） |
| `GET` | `/api/oauth/drive/sessions/:session_id` | 轮询 Drive OAuth 会话状态 |
| `POST` | `/api/oauth/drive/sessions/:session_id/exchange` | 提交授权码/环回 URL 换取 Token、通过 Drive API 识别邮箱并加密入库 |

---

## 错误码速查与排障矩阵

| HTTP | 错误码 (`code`) | 触发原因 | 建议处理方式 |
|---|---|---|---|
| `400` | `INVALID_JSON` / `INVALID_INPUT` | JSON 格式非法或缺少必填字段 | 检查请求体与参数类型 |
| `400` | `MISSING_AGENT` | 实例/网盘操作未提供 `agent` 标识 | 传入固定的 `agent` 名称 |
| `400` | `INVALID_SUBPATH` | `target_subpath` 或 `base_path` 含 `.` / `..` 路径穿越段 | 改为规范相对路径（如 `exp01/run01`） |
| `400` | `INVALID_PATH` | `local_path` / `mount_point` 含换行或控制字符 | 移除 `\r`/`\n`/`\0` |
| `400` | `INVALID_RCLONE_INI` | `rclone.conf` 缺少 `[section]` 或 `type = ...` | 检查 INI 格式是否完整 |
| `400` | `MISSING_REFRESH_TOKEN` | Google OAuth 未返回 `refresh_token` | 确保在授权页重新勾选同意（`prompt=consent`） |
| `401` | *(Unauthorized)* | 缺少或无效的 `MCP_API_KEY` / `ADMIN_TOKEN` | 检查 `Authorization: Bearer ...` 请求头 |
| `403` | `ADMIN_REQUIRED` | 使用普通 `MCP_API_KEY` 调用了管理员接口/工具 | 切换 `ADMIN_TOKEN` 或联系管理员操作 |
| `403` | `OWNERSHIP_MISMATCH` | 当前 `agent` 与实例 `owner_agent` 不一致 | 核对 `agent` 名称，禁止干预他人实例 |
| `403` | `FORBIDDEN_ORPHAN_INSTANCE` | 目标为无主 `orphaned` 实例 | 管理员通过 `colab_adopt_instance` 认领或 `colab_force_terminate` 强杀 |
| `403` | `DRIVE_READ_ONLY` | 对 `ro` 只读网盘请求写/归档/读写挂载操作 | 改选 `access_mode: "rw"` 网盘或改用只读操作 |
| `403` | `DRIVE_DISABLED` / `DRIVE_UNAVAILABLE` | 目标网盘已禁用或被删除 | 通过 `colab_list_drives` 选择其他可用网盘 |
| `403` | `GRANT_OWNERSHIP_MISMATCH` | 兑换 `grant_id` 时的 `agent` 与申请者不一致 | 使用申请该 Grant 的同一 `agent` |
| `404` | `NOT_FOUND` / `DRIVE_NOT_FOUND` / `GRANT_NOT_FOUND` / `ACCOUNT_NOT_FOUND` / `INSTANCE_NOT_FOUND` / `UNKNOWN_TOOL` | 指定资源或工具不存在 | 检查 ID 是否拼写正确 |
| `409` | `POOL_EXHAUSTED` | 候选层级全部账号满载、冷却、低于 CCU 底线或 Token 异常 | 查看 `details.attempted_path`；小任务可开启 `allow_paid_fallback`，GPU 可降配或等待冷却 |
| `409` | `ALREADY_TERMINATED` | 实例已被释放或被 Colab 后台回收 | 重新调用 `colab_claim` 并从网盘恢复检查点 |
| `409` | `GRANT_ALREADY_REDEEMED` / `OAUTH_SESSION_CONSUMED` | 单次 Grant 或 OAuth 会话已消费 | 重新发起一次申请 |
| `410` | `GRANT_EXPIRED` / `OAUTH_EXPIRED` | Grant 超过 10 分钟或 OAuth 会话超过 15 分钟 | 重新发起一次申请 |
| `500` | `OAUTH_MISCONFIGURED` / `INTERNAL_ERROR` | 服务端缺少 OAuth Secret 或未捕获异常 | 检查 Worker Secrets 配置与脱敏错误信息 |
| `502` | `OAUTH_EXCHANGE_FAILED` | Google `oauth2.googleapis.com/token` 返回非 2xx | 检查授权码是否过期或重定向 URI 配置是否匹配 |

---

## 内置 Web 可视化监控控制台

访问 Worker 根路径 `https://<your-worker-subdomain>.workers.dev/` 即可打开零构建、单页内联的现代监控面板（`src/ui/`）：

- **双主题切换**：支持 **暖纸印本（Light）** 与 **夜印暗色（Dark）** 两种 Risograph 排版主题，自动持久化至浏览器 `localStorage`。
- **顶部认证条与 15 秒自动刷新**：支持密码掩码输入 `ADMIN_TOKEN` / `MCP_API_KEY`、手动刷新与一键全池对账（`POST /api/reconcile`）。
- **5 大顶部 KPI 卡片**：
  1. 账号池总览（Free / Paid 数量）
  2. 聚合可用 CCU 余额（标注按释放自动结算）
  3. 活跃 CPU / GPU 槽位、Idle 告警数与外部未登记孤儿数
  4. Rclone 网盘数（RO / RW 分布）
  5. 全局开关：是否允许小任务在 Free 耗尽时溢出至 Paid（严格锁定 Standard CPU）
- **红色置顶孤儿告警条**：发现任意无主外部运行时立刻高亮置顶，支持复制 `endpoint_id`、管理员一键**认领归属（Adopt）**或**强制销毁（Force Kill）**。
- **按 Google 账号分组的泳道卡片**：
  - 支持按 `全部 / Paid / Free / 活跃中 / 告警` 快速筛选与关键字实时搜索；
  - 展示 `PAID`/`FREE`、`Token 健康`、`独立密钥 v2`、`CPU/GPU 冷却中` 状态标签，CCU 余额 vs `ccu_reserve_floor` 进度条，CPU/GPU 槽位占用条；
  - 内嵌活跃实例卡片（硬件、Session、归属 Agent、心跳时间、任务进度）与关联 Rclone 网盘快捷标签；
  - 支持在线弹窗编辑账号配额/优先级/保底底线与一键清除冷却。
- **OAuth 一键加号 & Rclone 网盘管理中心**：
  - 支持多账号连续批量生成授权链接、实时轮询自动回调或粘贴授权码、展示批量导入回执；
  - 网盘卡片支持一键切换 `RO ↔ RW`、编辑备注/用途/根目录、轮换配置或删除，并实时生成可直接复制的本地 CLI `auth-rclone` 命令。
- **三大实时审计账本**：`drive_access_logs`（网盘放行与拒绝审计）、`dispatch_events`（调度决策与溢出轨迹）、`ccu_snapshots`（释放后 CCU 结算历史）。

---

## 本地零依赖 Python CLI 手册 (`cli/colab_pool_cli.py`)

`cli/colab_pool_cli.py` 仅使用 Python 3 标准库（**零第三方依赖**），已针对 **Windows UTF-8 控制台编码**、**跨平台剪贴板**（`clip` / `pbcopy` / `xclip`）与 **Cloudflare WAF 自定义 User-Agent** 做好适配，且绝不在终端输出任何明文凭据，生成的本地临时配置文件一律设置 `0600` 权限。

### 全局参数与环境变量

- `--url <URL>`：控制面根地址（或环境变量 `COLAB_POOL_URL`，默认 `http://127.0.0.1:8787`）
- `--token <TOKEN>`：Bearer 密钥（或环境变量 `COLAB_POOL_ADMIN_TOKEN` / `COLAB_POOL_API_KEY`）
- `--prod`：自动从 `$COLAB_POOL_URL` → `wrangler.local.toml` → `wrangler.toml` 读取生产 URL，并从 `.prod.secrets.local` 读取 `ADMIN_TOKEN` / `MCP_API_KEY`
- `NO_COLOR=1`：禁用 ANSI 彩色输出

### 全部 7 个子命令

```bash
# 1. 查看集群状态（账号、CCU、槽位、冷却、孤儿告警与活跃实例树）
python cli/colab_pool_cli.py --prod status

# 2. 加密导入本地 colab-cli 或 gcloud ADC 凭据 JSON（需 ADMIN_TOKEN）
python cli/colab_pool_cli.py --prod import-account \
  --file /path/to/adc.json --email paid@example.com --label Paid-01 \
  --tier paid --max-cpu 4 --max-gpu 2 --ccu-floor 15

# 3. 为指定已认领实例生成零凭据隔离配置文件（可选打印 SSH ProxyCommand）
python cli/colab_pool_cli.py --prod config-for inst_xxxx --agent claude-code --print-ssh

# 4. 列出所有已注册 Rclone 网盘与 RO/RW 权限、备注
python cli/colab_pool_cli.py --prod drives

# 5. 从本地 rclone.conf 批量或按 section 加密导入网盘（需 ADMIN_TOKEN）
python cli/colab_pool_cli.py --prod import-rclone \
  --file ~/.config/rclone/rclone.conf --section gdrive_main \
  --access-mode rw --purpose archive --base-path "Backups" --notes "主归档盘"

# 6. 兑换单次 grant_id 生成 0600 隔离临时 rclone.conf（本地脚本/中转调试用）
python cli/colab_pool_cli.py --prod rclone-config dgr_xxxx --agent claude-code

# 7. 调起官方 rclone authorize drive，复制链接 Chrome 授权并自动静默加密入库（支持 --loop 连续导入）
python cli/colab_pool_cli.py --prod auth-rclone \
  --access-mode ro --strict-ro-scope --purpose dataset --notes "只读原始数据集盘" --loop
```

---

## D1 数据库架构与迁移演进

数据库共包含 **10 张核心表**，由 `migrations/` 下的 **6 份顺序 SQL 迁移脚本**管理：

| 迁移文件 | 演进内容 |
|---|---|
| `0001_initial_schema.sql` | 创建 5 张基础表：`colab_accounts`、`colab_instances`、`dispatch_events`、`ccu_snapshots`、`pool_settings`（并写入 4 项默认策略种子） |
| `0002_oauth_sessions_and_key_isolation.sql` | 新增 `oauth_sessions` 表，支持有状态 PKCE S256 账号 OAuth 授权与 Vault v2 按账号密钥隔离 |
| `0003_rclone_drives.sql` | 新增 Rclone 网盘中心 3 张核心表：`rclone_drives`、`drive_grants`、`drive_access_logs` |
| `0004_drive_oauth_sessions.sql` | 新增 `drive_oauth_sessions` 表，支持 Web 端一键 Google Drive OAuth 导入 |
| `0005_rclone_loopback_oauth.sql` | 升级 `drive_oauth_sessions` 约束，新增 `rclone_loopback` 环回授权模式并彻底解耦 Colab 公开 Client |
| `0006_gcloud_sdk_drive_oauth_and_runtime_api.sql` | 升级 `drive_oauth_sessions` 支持 `web_callback`、`gcloud_sdk_code`、`rclone_loopback` 三模并存 |

### 核心表一览

1. **`colab_accounts`**：Google 账号元数据、层级 (`free`/`paid`)、Vault 密文 (`encrypted_credentials`)、CPU/GPU 槽位上限、CCU 余额与保底底线、分资源冷却截止时间、Token 健康度与调度优先级。
2. **`colab_instances`**：受管与孤儿运行时实例（`provisioning` / `active` / `idle_warning` / `orphaned` / `releasing` / `terminated`）、`endpoint_id`、`notebook_hash`、硬件类型、`owner_agent`、心跳与进度。
3. **`dispatch_events`**：每次 `colab_claim` 的完整路由决策记录（含 `attempted_path_json`、`overflow_reason` 与最终结果）。
4. **`ccu_snapshots`**：实例确认释放后自动结算的 CCU 历史快照账本。
5. **`pool_settings`**：全局动态策略键值对（默认：`small_task_allow_paid_fallback=false`、`idle_warning_minutes=120`、`orphan_auto_reap_paid_gpu_minutes=0`、`default_cooldown_minutes=10`）。
6. **`oauth_sessions`**：Colab 账号 OAuth2 PKCE 会话状态表（15 分钟 TTL，完成后清空 `pkce_verifier`）。
7. **`rclone_drives`**：Rclone 网盘注册表（`access_mode` `ro`/`rw`、`purpose`、`base_path`、`notes`、v2 HKDF 密文 `encrypted_rclone_config`、脱敏键列表 `config_keys_json`）。
8. **`drive_grants`**：10 分钟单次有效网盘访问凭证（原子消费 `redeemed_at` 防重放）。
9. **`drive_access_logs`**：全部网盘访问请求的放行 (`allowed`) 与拒绝 (`denied` + `deny_reason`) 审计日志。
10. **`drive_oauth_sessions`**：Google Drive OAuth2 三模 PKCE 会话状态表。

---

## 项目目录结构

```text
colab-pool-mcp/
├── .dev.vars.example                     # 本地开发环境变量与 OAuth 配置模板
├── .gitignore                            # 严格忽略本地密钥、D1 缓存、wrangler.local.toml 与内部报告
├── LICENSE                               # MIT 开源协议
├── README.md                             # 本项目完整中文文档
├── package.json                          # 零运行时依赖配置与开发/测试/迁移脚本
├── tsconfig.json                         # TypeScript strict ES2022 配置
├── vitest.config.ts                      # Vitest + Miniflare 测试配置
├── wrangler.toml                         # Cloudflare Workers + D1 + 2 分钟 Cron 模板（已脱敏）
├── migrations/
│   ├── 0001_initial_schema.sql           # 5 张核心账本与策略表
│   ├── 0002_oauth_sessions_and_key_isolation.sql
│   ├── 0003_rclone_drives.sql            # Rclone 网盘中心 3 张表
│   ├── 0004_drive_oauth_sessions.sql
│   ├── 0005_rclone_loopback_oauth.sql
│   └── 0006_gcloud_sdk_drive_oauth_and_runtime_api.sql
├── src/
│   ├── index.ts                          # Worker 入口（fetch 路由 + scheduled Cron + Demo Seed）
│   ├── types.ts                          # 全量领域类型、硬件规格归一化与脱敏视图定义
│   ├── crypto/
│   │   └── vault.ts                      # HKDF-SHA256 + AES-256-GCM Vault v2、PKCE、timingSafeEqual、日志脱敏
│   ├── db/
│   │   └── store.ts                      # D1 SQLite 持久化访问层
│   ├── providers/
│   │   ├── types.ts                      # ColabProvider 抽象接口与 ColabApiError
│   │   ├── real.ts                       # 真实 Google OAuth2 + Colab Tunnel XSRF + Jupyter Runtime WS/Contents 实现
│   │   ├── mock.ts                       # 支持 400 / 503 隐式建机 / 静默回收 / 孤儿 / 卡死释放的故障注入模拟器
│   │   └── factory.ts                    # 按 COLAB_PROVIDER 动态切换 real / mock
│   ├── core/
│   │   ├── guards.ts                     # Ownership Guard 与零凭据连接指引生成
│   │   ├── scheduler.ts                  # 分级调度、冷却切号、503 幂等恢复、回读释放在线结算、直连执行编排
│   │   ├── reconciler.ts                 # 后台对账器（消失终止、孤儿发现、Idle 告警、Paid GPU 孤儿回收）
│   │   ├── poolView.ts                   # 池摘要视图聚合与 Mock Demo Seed
│   │   ├── rclone.ts                     # Rclone INI 解析/序列化、路径穿越与命令注入防护
│   │   └── driveService.ts               # Rclone 网盘中心（RO/RW 硬控制、单次 Grant 签发与原子兑换、审计日志）
│   ├── mcp/
│   │   └── server.ts                     # Streamable HTTP MCP 协议栈与全部 15 个工具实现
│   ├── api/
│   │   ├── auth.ts                       # Bearer / Header 鉴权与 RBAC 中间件
│   │   └── routes.ts                     # 全量 REST API 与 Account/Drive 多模 OAuth2 流程
│   └── ui/
│       ├── dashboard.ts                  # SPA 文档组装入口
│       ├── styles.ts                     # 暖纸印本 / 夜印暗色双主题 CSS
│       ├── markup.ts                     # 控制台结构与全部交互弹窗
│       ├── scriptRender.ts               # KPI、泳道、网盘卡片、审计表渲染逻辑
│       ├── scriptActions.ts              # 鉴权、OAuth 轮询、表单提交与 CLI 命令生成
│       └── oauthPage.ts                  # OAuth 回调 HTML 回执页渲染器
├── cli/
│   └── colab_pool_cli.py                 # 零第三方依赖 Python 3 本地运维与授权 CLI
├── skills/
│   └── colab-pool-management/
│       └── SKILL.md                      # 配套 Claude Code / AI Agent 标准化操作 SOP Skill
└── test/
    ├── helpers/harness.ts                # Miniflare D1 + 虚拟时钟 + 故障注入测试脚手架
    ├── acceptance.test.ts                # 8 大端到端核心验收场景
    ├── direct_api_and_drive_oauth.test.ts# 直连 Runtime API、WS 二进制帧、零 PowerShell Drive OAuth 与 QA 回归测试
    ├── oauth_and_isolation.test.ts       # 多账号 OAuth2 流程与 HKDF v2 跨账号防解密隔离测试
    ├── rclone_drives.test.ts             # Rclone 网盘批量导入、RO/RW 硬拒绝、Grant 防重放与 Drive OAuth 测试
    └── security_and_edge.test.ts         # AES-GCM 随机 IV、日志脱敏、释放回读卡死保护与鉴权测试
```

---

## 本地开发与自动化测试

项目使用 **Vitest + Miniflare v4** 在真实本地 D1 SQLite 实例 + 确定性虚拟时钟上执行全链路集成测试，**零外部网络调用、零 CCU 消耗**：

```bash
# TypeScript 严格静态类型检查
npm run typecheck

# 运行全量自动化测试套件（5 个测试文件，22 个测试用例）
npm test

# 监听模式开发测试
npm run test:watch

# 校验本地 Python CLI 语法
python -m py_compile cli/colab_pool_cli.py
```

### 测试覆盖矩阵（22 / 22 Passed）

| 测试文件 | 用例数 | 核心验证点 |
|---|---|---|
| `test/acceptance.test.ts` | 8 | 单号填满溢出、HTTP 400 自动冷却切号、小任务溢出 Paid 严锁 Standard CPU、大任务/GPU 跳过低于 `ccu_reserve_floor` 账号、HTTP 503 同 `notebook_hash` 幂等接管（后端严格 1 实例）、跨 Agent `403` Ownership Guard、Reconciler 孤儿发现/认领/强杀/消失终止/`idle_warning`、端到端 MCP 全生命周期零明文凭据泄露 |
| `test/direct_api_and_drive_oauth.test.ts` | 5 | 直连 Python/Bash 执行与 Contents 文件读写、`colab_drive_request -> colab_drive_exec` 全链路、零 PowerShell `gcloud_sdk_code` Drive OAuth、QA 安全回归（MCP Admin RBAC、预检防消耗 Grant、换行注入拦截、`trap` 清理、44 字符 `nbh`、`workerd` 非绑定 `fetch` 兼容）、释放自动结算 CCU 策略、Jupyter WebSocket 文本/二进制帧解码与 `kernel_info` 探针 |
| `test/oauth_and_isolation.test.ts` | 3 | HKDF-SHA256 跨账号密文隔离（A 密文无法用 B 上下文解密）、Chrome `web_callback` 批量加号与单次 state 防重放、`colab_public_code` 免回调换码导入 |
| `test/rclone_drives.test.ts` | 3 | 多段 `rclone.conf` 批量加密导入与按网盘 HKDF 隔离、RO/RW 硬拒绝与禁止非管理员提权、路径穿越拦截、Grant 跨 Agent/重放拦截、管理员降级为 RO 立即吊销未兑换 RW Grant、`web_callback`/`rclone_loopback` Drive OAuth 与禁止回退 Colab 公开 Client |
| `test/security_and_edge.test.ts` | 3 | AES-256-GCM 随机 IV 加解密与敏感错误脱敏、`unassign` 回读仍存在时保持 `releasing` 告警并支持重试恢复、Bearer 双层鉴权隔离 |

---

## 常见问题（FAQ）与已知限制

1. **Google Colab 非公开 REST API 兼容性**
   - `RealColabProvider` 基于 Google Colab Tunnel API（`/tun/m/user-info`、`/assignments`、`/assign`、`/unassign`、`/ccu-info`）与 Jupyter Runtime Proxy WebSocket/Contents API 实现。由于上游接口无官方公开 SLA，若 Google 调整字段名或握手参数，仅需修改 `src/providers/real.ts` 中的映射逻辑，调度器、账本与 MCP 协议层无需改动。
2. **极高并发下的槽位竞态**
   - 当前 `colab_claim` 按顺序读取 D1 槽位后调用远端 `assign`；若极高并发（毫秒级多 Agent 同抢某账号最后一个槽位）触发远端 HTTP 400，调度器会自动冷却并无缝切号。若需要数百级并发强一致锁，可在账号维度引入 Cloudflare Durable Objects 串行化锁。
3. **为什么要区分 `wrangler.toml` 和 `wrangler.local.toml`？**
   - 开源仓库中的 `wrangler.toml` 仅保留 `YOUR_D1_DATABASE_ID` 与 `<your-subdomain>` 占位符，方便公开分享；你本地部署时复制一份 `wrangler.local.toml`（已被 `.gitignore` 忽略），配合 `npx wrangler deploy -c wrangler.local.toml` 即可避免把个人域名和 D1 UUID 误推上 GitHub。
4. **合规与使用声明**
   - 本项目仅供个人及团队在合法授权范围内管理自有 Google Colab 账号与云盘资源，使用前请务必遵守 Google Colab 与各云存储服务商的服务条款（ToS）。

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
