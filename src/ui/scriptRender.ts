export const DASHBOARD_SCRIPT_RENDER = String.raw`
    const TOKEN_KEY = "colab_pool_admin_token";
    const THEME_KEY = "colab_pool_theme";
    let currentData = null;
    let activeLaneFilter = "all";
    let laneSearchQuery = "";
    let toastTimer = null;

    function getToken() {
      return localStorage.getItem(TOKEN_KEY) || "";
    }

    function toast(msg) {
      const el = document.getElementById("toast");
      if (!el) return;
      el.textContent = msg;
      el.style.display = "block";
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        el.style.display = "none";
      }, 3400);
    }

    function esc(s) {
      return String(s ?? "").replace(/[&<>"']/g, (c) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#39;",
      }[c]));
    }

    function relTime(iso) {
      if (!iso) return "-";
      const sec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
      if (sec < 60) return sec + "s 前";
      const min = Math.floor(sec / 60);
      if (min < 60) return min + "m 前";
      return Math.floor(min / 60) + "h " + (min % 60) + "m 前";
    }

    window.copyText = async function(text, label) {
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        toast("已复制" + (label ? " " + label : "") + ": " + text);
      } catch {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        toast("已复制" + (label ? " " + label : ""));
      }
    };

    async function apiFetch(path, opts = {}) {
      const headers = new Headers(opts.headers || {});
      const token = getToken();
      if (token) headers.set("Authorization", "Bearer " + token);
      if (opts.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      const res = await fetch(path, { ...opts, headers });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || ("HTTP " + res.status));
      return json;
    }

    async function loadAll() {
      const health = await fetch("/api/health").then((r) => r.json()).catch(() => ({}));
      updateOauthModeIndicator(health);
      const badge = document.getElementById("providerBadge");
      if (badge) {
        badge.textContent = health.provider_mode === "mock" ? "MOCK DEMO MODE" : "REAL COLAB API";
        badge.className = "pill " + (health.provider_mode === "mock" ? "warn" : "healthy");
      }

      if (!getToken()) {
        const authEl = document.getElementById("authStatus");
        if (authEl) {
          authEl.textContent = "请输入 Token";
          authEl.className = "pill warn";
        }
        renderUnauthenticatedPlaceholders();
        return;
      }

      try {
        const [pool, eventsRes, snapsRes, driveLogsRes] = await Promise.all([
          apiFetch("/api/pool"),
          apiFetch("/api/dispatch-events?limit=20"),
          apiFetch("/api/ccu-snapshots?limit=25"),
          apiFetch("/api/drive-logs?limit=25"),
        ]);
        currentData = pool;
        const authEl = document.getElementById("authStatus");
        if (authEl) {
          authEl.textContent = "已认证";
          authEl.className = "pill healthy";
        }
        document.querySelector(".auth-bar")?.classList.remove("need-token");
        renderPool(pool);
        renderDrives(pool.drives || []);
        renderDriveLogs(driveLogsRes.logs || []);
        renderEvents(eventsRes.events || []);
        renderSnapshots(snapsRes.snapshots || []);
        const updatedEl = document.getElementById("lastUpdated");
        if (updatedEl) {
          updatedEl.textContent = "最近刷新: " + new Date().toLocaleTimeString();
        }
      } catch (err) {
        const authEl = document.getElementById("authStatus");
        if (authEl) {
          authEl.textContent = "认证失败";
          authEl.className = "pill danger";
        }
        toast("加载失败: " + err.message);
      }
    }

    function renderUnauthenticatedPlaceholders() {
      const lanes = document.getElementById("lanesGrid");
      if (lanes && !currentData) {
        lanes.innerHTML =
          '<div class="empty-slot" style="grid-column:1/-1;">请在上方 <strong>PRESS PASS</strong> 鉴权栏粘贴 <code>ADMIN_TOKEN</code> 并点击「连接」，解锁多账号算力泳道与实时槽位视图。</div>';
      }
      const drives = document.getElementById("drivesGrid");
      if (drives && !currentData) {
        drives.innerHTML =
          '<div class="empty-slot" style="grid-column:1/-1;">连接 <code>ADMIN_TOKEN</code> 后展示加密托管的 Rclone 网盘池与 RO/RW 权限状态。</div>';
      }
    }

    function requireTokenOrPrompt(actionLabel) {
      if (getToken()) return true;
      const bar = document.querySelector(".auth-bar");
      const inp = document.getElementById("tokenInput");
      if (bar) bar.classList.add("need-token");
      if (inp) {
        inp.focus();
        inp.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      toast("请先在顶部鉴权栏粘贴 ADMIN_TOKEN 并点击「连接」，再执行" + actionLabel);
      return false;
    }

    function populateAccountSelect(selectId, selectedAccountId) {
      const sel = document.getElementById(selectId);
      if (!sel) return;
      const accounts = currentData?.accounts || [];
      sel.innerHTML =
        '<option value="">不绑定特定账号（独立外部网盘）</option>' +
        accounts
          .map(
            (a) =>
              '<option value="' + esc(a.account_id) + '">' +
              esc(a.label) + " (" + esc(a.email) + " · " + esc(a.tier.toUpperCase()) + ")" +
              "</option>",
          )
          .join("");
      sel.value = selectedAccountId || "";
    }

    function purposeLabel(p) {
      return { archive: "备份归档", transit: "数据中转", dataset: "数据集", general: "通用" }[p] || p;
    }

    function matchesLaneFilter(a) {
      if (activeLaneFilter === "paid" && a.tier !== "paid") return false;
      if (activeLaneFilter === "free" && a.tier !== "free") return false;
      if (activeLaneFilter === "active") {
        const hasActive =
          (a.instances && a.instances.length > 0) ||
          a.active_cpu_count > 0 ||
          a.active_gpu_count > 0;
        if (!hasActive) return false;
      }
      if (activeLaneFilter === "alert") {
        const hasAlert =
          !a.enabled ||
          a.cpu_in_cooldown ||
          a.gpu_in_cooldown ||
          a.token_health !== "healthy" ||
          (a.instances || []).some((i) => i.state === "orphaned" || i.state === "idle_warning");
        if (!hasAlert) return false;
      }
      if (laneSearchQuery) {
        const q = laneSearchQuery.toLowerCase();
        const hay = [
          a.label,
          a.email,
          a.auth_provider,
          a.tier,
          ...(a.instances || []).flatMap((i) => [
            i.session_name,
            i.endpoint_id,
            i.owner_agent,
            i.task_title,
            i.task_progress,
            i.hardware_type,
          ]),
          ...(a.drives || []).flatMap((d) => [d.label, d.name, d.notes]),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }

    window.resetLaneFilters = function() {
      activeLaneFilter = "all";
      laneSearchQuery = "";
      const inp = document.getElementById("laneSearchInput");
      if (inp) inp.value = "";
      document.querySelectorAll(".filter-chip[data-lane-filter]").forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-lane-filter") === "all");
      });
      if (currentData) renderLanes(currentData.accounts || []);
    };

    function renderPool(pool) {
      const s = pool.summary;
      document.getElementById("kpiAccounts").textContent = s.total_accounts;
      document.getElementById("kpiAccountsSub").textContent =
        "Free: " + s.free_accounts + " · Paid: " + s.paid_accounts;
      document.getElementById("kpiCcu").textContent = Number(s.total_ccu_balance || 0).toFixed(2);
      document.getElementById("kpiInstances").textContent =
        s.active_cpu_instances + " CPU / " + s.active_gpu_instances + " GPU";
      document.getElementById("kpiInstancesSub").textContent =
        "Idle 告警: " + s.idle_warning_instances + " · 外部未登记: " + s.orphaned_instances;
      document.getElementById("kpiDrives").textContent = s.total_drives ?? 0;
      document.getElementById("kpiDrivesSub").textContent =
        "只读 RO: " + (s.ro_drives ?? 0) + " · 可读写 RW: " + (s.rw_drives ?? 0);

      const cb = document.getElementById("paidFallbackToggle");
      cb.checked = !!pool.settings.small_task_allow_paid_fallback;
      document.getElementById("paidFallbackLabel").textContent = cb.checked
        ? "已开启（Free 满载溢出 Paid CPU）"
        : "已关闭（Free 满载即报错）";

      const banner = document.getElementById("orphanBanner");
      const orphanList = document.getElementById("orphanList");
      if (pool.orphans && pool.orphans.length > 0) {
        banner.classList.add("visible");
        orphanList.innerHTML = pool.orphans
          .map(
            (o) =>
              '<div class="orphan-row">' +
              "<div>" +
              "<strong>" + esc(o.account_label) + "</strong> (" + esc(o.account_email) + ") · " +
              '<code class="copy-code" title="点击复制 Endpoint ID" onclick="copyText(\'' + esc(o.endpoint_id) + '\', \'Endpoint ID\')">' + esc(o.endpoint_id) + "</code> · " +
              '<span class="pill danger">' + esc(o.hardware_type.toUpperCase()) + "</span>" +
              '<span style="color:var(--muted);margin-left:6px;">发现于 ' + relTime(o.claimed_at) + "</span>" +
              "</div>" +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              '<button class="sm" onclick="adoptInstance(\'' + esc(o.instance_id) + '\')">认领归属</button>' +
              '<button class="danger sm" onclick="forceKill(\'' + esc(o.instance_id) + '\')">一键强杀释放</button>' +
              "</div>" +
              "</div>",
          )
          .join("");
      } else {
        banner.classList.remove("visible");
        orphanList.innerHTML = "";
      }

      renderLanes(pool.accounts || []);
    }

    function renderLanes(accounts) {
      const lanes = document.getElementById("lanesGrid");
      if (!lanes) return;
      if (!accounts.length) {
        lanes.innerHTML =
          '<div class="empty-slot" style="grid-column:1/-1;">暂无账号，请点击右上角「+ 导入 Google 账号」或使用 CLI 导入。</div>';
        return;
      }

      const filtered = accounts.filter(matchesLaneFilter);
      if (!filtered.length) {
        lanes.innerHTML =
          '<div class="empty-slot" style="grid-column:1/-1;">未找到匹配当前筛选条件的账号泳道 · ' +
          '<button type="button" class="sm" style="margin-left:6px;" onclick="resetLaneFilters()">重置筛选</button></div>';
        return;
      }

      lanes.innerHTML = filtered
        .map((a) => {
          const tierBadge =
            a.tier === "paid"
              ? '<span class="pill paid">PAID</span>'
              : '<span class="pill free">FREE</span>';
          const healthBadge =
            a.token_health === "healthy"
              ? '<span class="pill healthy">Token 正常</span>'
              : '<span class="pill danger">Token ' + esc(a.token_health) + "</span>";
          const vaultBadge =
            a.vault_isolation === "v2-hkdf-isolated"
              ? '<span class="pill" title="基于 account_id + 随机盐的 HKDF-SHA256 独立派生密钥">独立密钥 v2</span>'
              : '<span class="pill warn">兼容密钥 v1</span>';
          const cdBadges = [
            !a.enabled ? '<span class="pill danger">已停用</span>' : "",
            a.cpu_in_cooldown ? '<span class="pill warn">CPU 冷却中</span>' : "",
            a.gpu_in_cooldown ? '<span class="pill warn">GPU 冷却中</span>' : "",
          ]
            .filter(Boolean)
            .join(" ");

          const ccuCap = Math.max(100, Number(a.ccu_balance || 0), Number(a.ccu_reserve_floor || 0) * 2);
          const ccuPct = a.tier === "paid" ? Math.min(100, Math.round((Number(a.ccu_balance || 0) / ccuCap) * 100)) : 0;
          const ccuNearFloor = a.tier === "paid" && Number(a.ccu_balance || 0) <= Number(a.ccu_reserve_floor || 0);
          const cpuPct = a.max_cpu_slots > 0 ? Math.min(100, Math.round((a.active_cpu_count / a.max_cpu_slots) * 100)) : 0;
          const gpuPct = a.max_gpu_slots > 0 ? Math.min(100, Math.round((a.active_gpu_count / a.max_gpu_slots) * 100)) : 0;

          const instHtml = a.instances.length
            ? a.instances
                .map((inst) => {
                  const pillCls =
                    inst.state === "orphaned"
                      ? "danger"
                      : inst.state === "idle_warning"
                        ? "warn"
                        : "healthy";
                  return (
                    '<div class="inst-card ' + esc(inst.state) + '">' +
                    '<div class="inst-head">' +
                    "<div>" +
                    '<span class="pill ' + pillCls + '">' + esc(inst.hardware_type.toUpperCase()) + "</span>" +
                    '<strong style="margin-left:6px;">' + esc(inst.session_name) + "</strong>" +
                    '<code class="copy-code" style="margin-left:6px;color:var(--muted);" title="点击复制 Endpoint ID" onclick="copyText(\'' + esc(inst.endpoint_id) + '\', \'Endpoint ID\')">' + esc(inst.endpoint_id) + "</code>" +
                    "</div>" +
                    '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
                    (inst.state === "orphaned"
                      ? '<button class="sm" onclick="adoptInstance(\'' + esc(inst.instance_id) + '\')">认领归属</button>'
                      : "") +
                    '<button class="danger sm" onclick="forceKill(\'' + esc(inst.instance_id) + '\')">强制释放</button>' +
                    "</div>" +
                    "</div>" +
                    '<div class="inst-meta">' +
                    "<span>Agent: <strong>" + esc(inst.owner_agent || "外部未登记（非 MCP 启动）") + "</strong></span>" +
                    (inst.owner_thread_id ? "<span>Thread: <code>" + esc(inst.owner_thread_id) + "</code></span>" : "") +
                    "<span>已运行: " + relTime(inst.claimed_at) + "</span>" +
                    "<span>心跳: " + relTime(inst.last_heartbeat_at) + "</span>" +
                    "</div>" +
                    '<div class="inst-task">' + esc(inst.task_title || "-") + "</div>" +
                    (inst.task_progress ? '<div class="inst-prog">' + esc(inst.task_progress) + "</div>" : "") +
                    "</div>"
                  );
                })
                .join("")
            : '<div class="empty-slot">当前无运行中实例 · 槽位空闲待命</div>';

          const linkedDrivesHtml =
            a.drives && a.drives.length
              ? '<div class="lane-drives">' +
                '<div style="font-size:11.5px;color:var(--muted);font-weight:600;">关联 Rclone 网盘（经 MCP 鉴权访问）：</div>' +
                a.drives
                  .map(
                    (d) =>
                      '<div class="lane-drive-chip">' +
                      "<div>" +
                      '<span class="pill ' + (d.access_mode === "rw" ? "healthy" : "warn") + '">' +
                      (d.access_mode === "rw" ? "可读写 RW" : "只读 RO") +
                      "</span>" +
                      '<strong style="margin-left:6px;">' + esc(d.label) + "</strong>" +
                      '<code class="copy-code" style="margin-left:6px;color:var(--muted);" title="点击复制 Remote 名称" onclick="copyText(\'' + esc(d.name) + ':\', \'Remote\')">' + esc(d.name) + ":</code>" +
                      (d.notes ? '<div style="color:var(--muted);margin-top:3px;">备注: ' + esc(d.notes) + "</div>" : "") +
                      "</div>" +
                      '<button class="sm" onclick="openEditDrive(\'' + esc(d.drive_id) + '\')">权限/备注</button>' +
                      "</div>",
                  )
                  .join("") +
                "</div>"
              : "";

          const laneCls =
            "lane tier-" + (a.tier === "paid" ? "paid" : "free") + (a.enabled ? "" : " disabled");

          return (
            '<article class="' + laneCls + '">' +
            '<div class="lane-top">' +
            "<div>" +
            '<div class="lane-title">' + esc(a.label) + " " + tierBadge + " " + healthBadge + " " + vaultBadge + (cdBadges ? " " + cdBadges : "") + "</div>" +
            '<div class="lane-email">' + esc(a.email) + " · 优先级 #" + a.priority + " · " + esc(a.auth_provider) + "</div>" +
            "</div>" +
            '<button class="sm" onclick="openEdit(\'' + esc(a.account_id) + '\')">编辑</button>' +
            "</div>" +
            '<div class="lane-metrics">' +
            "<div>" +
            '<div class="metric-k">CCU 余额 / 底线</div>' +
            '<div class="metric-v">' + Number(a.ccu_balance || 0).toFixed(2) + ' <span style="font-size:11px;color:var(--muted)">/ ' + a.ccu_reserve_floor + "</span></div>" +
            '<div class="slot-bar"><div class="slot-bar-fill ' + (ccuNearFloor ? "coral" : "") + '" style="width:' + ccuPct + '%"></div></div>' +
            "</div>" +
            "<div>" +
            '<div class="metric-k">CPU 槽位</div>' +
            '<div class="metric-v">' + a.active_cpu_count + " / " + a.max_cpu_slots + "</div>" +
            '<div class="slot-bar"><div class="slot-bar-fill ' + (cpuPct >= 100 ? "coral" : "teal") + '" style="width:' + cpuPct + '%"></div></div>' +
            "</div>" +
            "<div>" +
            '<div class="metric-k">GPU 槽位</div>' +
            '<div class="metric-v">' + a.active_gpu_count + " / " + a.max_gpu_slots + "</div>" +
            '<div class="slot-bar"><div class="slot-bar-fill ' + (gpuPct >= 100 ? "coral" : "") + '" style="width:' + gpuPct + '%"></div></div>' +
            "</div>" +
            "</div>" +
            '<div class="inst-list">' + instHtml + "</div>" +
            linkedDrivesHtml +
            "</article>"
          );
        })
        .join("");
    }

    function renderDrives(drives) {
      const grid = document.getElementById("drivesGrid");
      if (!grid) return;
      if (!drives.length) {
        grid.innerHTML =
          '<div class="empty-slot" style="grid-column:1/-1;">暂无 Rclone 网盘，请点击「+ 导入 Rclone 网盘」生成 Google Drive 授权链接或粘贴 rclone.conf 批量导入。</div>';
        return;
      }
      grid.innerHTML = drives
        .map((d) => {
          const modeBadge =
            d.access_mode === "rw"
              ? '<span class="pill healthy">可读写 RW</span>'
              : '<span class="pill warn">只读 RO</span>';
          const purposeBadge = '<span class="pill paid">' + esc(purposeLabel(d.purpose)) + "</span>";
          const statusBadge = d.enabled ? "" : '<span class="pill danger">已禁用</span>';
          const linked = d.account_label
            ? esc(d.account_label) + (d.account_email ? " (" + esc(d.account_email) + ")" : "")
            : d.account_email
              ? esc(d.account_email)
              : "独立外部网盘";
          const nextMode = d.access_mode === "rw" ? "ro" : "rw";
          const toggleLabel = d.access_mode === "rw" ? "设为只读 RO" : "设为可读写 RW";
          const remoteRaw = d.name + ":" + (d.base_path || "");
          const cardCls =
            "drive-card" +
            (d.access_mode === "ro" ? " mode-ro" : "") +
            (d.enabled ? "" : " disabled");

          return (
            '<article class="' + cardCls + '">' +
            '<div class="lane-top">' +
            "<div>" +
            '<div class="lane-title">' + esc(d.label) + " " + modeBadge + " " + purposeBadge + ' <span class="pill">' + esc(d.remote_type) + "</span> " + statusBadge + "</div>" +
            '<div class="lane-email">Remote: <code class="copy-code" title="点击复制 Rclone 远程路径" onclick="copyText(\'' + esc(remoteRaw) + '\', \'Rclone 路径\')">' + esc(remoteRaw) + "</code> · 优先级 #" + d.priority + " · 密钥 " + esc(d.vault_isolation) + "</div>" +
            "</div>" +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
            '<button class="sm" onclick="toggleDriveMode(\'' + esc(d.drive_id) + "', '" + nextMode + '\')">' + toggleLabel + "</button>" +
            '<button class="sm" onclick="openEditDrive(\'' + esc(d.drive_id) + '\')">编辑</button>' +
            '<button class="danger sm" onclick="deleteDrive(\'' + esc(d.drive_id) + "', '" + esc(d.label) + '\')">删除</button>' +
            "</div>" +
            "</div>" +
            '<div style="font-size:12px;color:var(--muted);">' +
            "关联账号：<strong>" + linked + "</strong> · 配置字段：<code>" + esc((d.config_keys || []).join(", ")) + "</code>" +
            "</div>" +
            '<div class="drive-notes">' +
            (d.notes
              ? esc(d.notes)
              : '<span style="color:var(--muted);">（暂无备注，点击「编辑」可补充该网盘的备份/中转用途说明）</span>') +
            "</div>" +
            "</article>"
          );
        })
        .join("");
    }

    function renderDriveLogs(logs) {
      const countEl = document.getElementById("driveLogsCount");
      if (countEl) countEl.textContent = logs.length + " 条";
      const tb = document.getElementById("driveLogsBody");
      if (!tb) return;
      if (!logs.length) {
        tb.innerHTML =
          '<tr><td colspan="6" style="color:var(--muted);text-align:center;">暂无网盘访问记录（Colab 通过 MCP colab_drive_request 访问网盘后自动记录）</td></tr>';
        return;
      }
      tb.innerHTML = logs
        .map(
          (l) =>
            "<tr>" +
            "<td>" + relTime(l.created_at) + "</td>" +
            "<td><strong>" + esc(l.agent) + "</strong>" +
            (l.instance_id ? '<div style="color:var(--muted)"><code>' + esc(l.instance_id) + "</code></div>" : "") +
            "</td>" +
            "<td><code>" + esc(l.drive_name) + "</code></td>" +
            "<td><code>" + esc(l.operation) + '</code> <span class="pill ' + (l.requested_mode === "rw" ? "healthy" : "warn") + '">' + esc(l.requested_mode.toUpperCase()) + "</span></td>" +
            "<td>" +
            (l.decision === "allowed"
              ? '<span class="pill healthy">允许</span>'
              : '<span class="pill danger">拒绝: ' + esc(l.deny_reason || "DENIED") + "</span>") +
            "</td>" +
            "<td><code>" + esc(l.target_subpath || "/") + '</code><div style="color:var(--muted)">' + esc(l.purpose_note || "") + "</div></td>" +
            "</tr>",
        )
        .join("");
    }

    function renderEvents(events) {
      const countEl = document.getElementById("eventsCount");
      if (countEl) countEl.textContent = events.length + " 条";
      const tb = document.getElementById("eventsBody");
      if (!tb) return;
      if (!events.length) {
        tb.innerHTML =
          '<tr><td colspan="5" style="color:var(--muted);text-align:center;">暂无调度记录</td></tr>';
        return;
      }
      tb.innerHTML = events
        .map((e) => {
          const pathStr = (e.attempted_path || [])
            .map((p) => p.account_label + "(" + p.result + (p.reason ? ":" + p.reason : "") + ")")
            .join(" → ");
          return (
            "<tr>" +
            "<td>" + relTime(e.created_at) + "</td>" +
            "<td><strong>" + esc(e.owner_agent) + '</strong><div style="color:var(--muted)">' + esc(e.task_title || "") + "</div></td>" +
            "<td>" + esc(e.requested_task_size) + " / <code>" + esc(e.requested_hardware) + "</code></td>" +
            "<td><code>" + esc(pathStr || "-") + "</code></td>" +
            "<td>" +
            (e.outcome === "assigned"
              ? '<span class="pill healthy">' + esc(e.final_account_label) + "</span>"
              : '<span class="pill danger">FAILED</span>') +
            "</td>" +
            "</tr>"
          );
        })
        .join("");
    }

    function renderSnapshots(snaps) {
      const countEl = document.getElementById("snapshotsCount");
      if (countEl) countEl.textContent = snaps.length + " 条";
      const tb = document.getElementById("snapshotsBody");
      if (!tb) return;
      if (!snaps.length) {
        tb.innerHTML =
          '<tr><td colspan="4" style="color:var(--muted);text-align:center;">暂无记录（每次实例释放后自动查询更新一次 CCU）</td></tr>';
        return;
      }
      tb.innerHTML = snaps
        .map(
          (s) =>
            "<tr>" +
            "<td>" + relTime(s.sampled_at) + "</td>" +
            "<td><strong>" + esc(s.account_label) + '</strong> <span class="pill ' + esc(s.tier) + '">' + esc(s.tier.toUpperCase()) + "</span></td>" +
            "<td><strong>" + Number(s.ccu_balance).toFixed(2) + "</strong></td>" +
            "<td>" + s.active_cpu_count + " / " + s.active_gpu_count + " / " + s.orphaned_count + "</td>" +
            "</tr>",
        )
        .join("");
    }
`;
