export const DASHBOARD_SCRIPT_RENDER = String.raw`
    const TOKEN_KEY = "colab_pool_admin_token";
    const THEME_KEY = "colab_pool_theme";
    let currentData = null;
    let authState = "unauthenticated";
    let activeMainTab = "accounts";
    let activeAuditTab = "drive-logs";
    let activeLaneFilter = "all";
    let laneSearchQuery = "";
    let loadSeq = 0;
    let refreshTimer = null;
    let toastTimer = null;

    function getToken() {
      return localStorage.getItem(TOKEN_KEY) || "";
    }

    function closeAllModals() {
      for (const id of ["editModal", "addModal", "addDriveModal", "editDriveModal"]) {
        const dlg = document.getElementById(id);
        if (dlg && dlg.open) dlg.close();
      }
      if (typeof hideFloatingTooltip === "function") hideFloatingTooltip();
    }

    function setAuthState(nextState) {
      authState = nextState;
      document.body.setAttribute(
        "data-auth",
        nextState === "authenticated" ? "authenticated" : "unauthenticated",
      );
      const submitBtn = document.getElementById("saveTokenBtn");
      if (submitBtn) {
        submitBtn.disabled = nextState === "connecting";
        submitBtn.textContent = nextState === "connecting" ? "连接中..." : "连接控制台";
      }
    }

    function setLoginError(msg) {
      const el = document.getElementById("loginError");
      if (!el) return;
      el.textContent = msg || "";
    }

    function startAutoRefresh() {
      if (refreshTimer) return;
      refreshTimer = setInterval(() => {
        if (authState === "authenticated" && getToken()) {
          loadAll();
        }
      }, 15000);
    }

    function stopAutoRefresh() {
      if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = null;
      }
    }

    function toast(msg) {
      const el = document.getElementById("toast");
      if (!el) return;
      el.textContent = msg;
      try {
        if (typeof el.showPopover === "function") {
          if (el.matches(":popover-open")) el.hidePopover();
          el.showPopover();
        }
      } catch {
        // fallback below
      }
      el.classList.add("visible");
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        el.classList.remove("visible");
        try {
          if (typeof el.hidePopover === "function" && el.matches(":popover-open")) {
            el.hidePopover();
          }
        } catch {
          // ignore
        }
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
        toast("已复制" + (label ? " " + label : ""));
      } catch {
        const container = document.querySelector("dialog[open]") || document.body;
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        container.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        container.removeChild(ta);
        toast("已复制" + (label ? " " + label : ""));
      }
    };

    async function apiFetch(path, opts = {}) {
      const headers = new Headers(opts.headers || {});
      const token = opts.tokenOverride !== undefined ? opts.tokenOverride : getToken();
      if (token) headers.set("Authorization", "Bearer " + token);
      if (opts.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      const fetchOpts = { ...opts, headers };
      delete fetchOpts.tokenOverride;
      const res = await fetch(path, fetchOpts);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error(json.error || ("HTTP " + res.status));
        err.status = res.status;
        throw err;
      }
      return json;
    }

    function setActiveMainTab(tab) {
      activeMainTab = tab;
      document.querySelectorAll(".main-tab[data-main-tab]").forEach((btn) => {
        const isActive = btn.getAttribute("data-main-tab") === tab;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", isActive ? "true" : "false");
        btn.setAttribute("tabindex", isActive ? "0" : "-1");
      });
      const panels = {
        accounts: "tabPanelAccounts",
        drives: "tabPanelDrives",
        audit: "tabPanelAudit",
      };
      for (const [k, id] of Object.entries(panels)) {
        const el = document.getElementById(id);
        if (el) el.hidden = k !== tab;
      }
    }

    function setActiveAuditTab(sub) {
      activeAuditTab = sub;
      document.querySelectorAll(".sub-tab[data-audit-tab]").forEach((btn) => {
        const isActive = btn.getAttribute("data-audit-tab") === sub;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", isActive ? "true" : "false");
        btn.setAttribute("tabindex", isActive ? "0" : "-1");
      });
      const panes = {
        "drive-logs": "auditPaneDriveLogs",
        "dispatch-events": "auditPaneDispatchEvents",
        "ccu-snapshots": "auditPaneCcuSnapshots",
      };
      for (const [k, id] of Object.entries(panes)) {
        const el = document.getElementById(id);
        if (el) el.hidden = k !== sub;
      }
    }

    async function loadAll(opts = {}) {
      const mySeq = ++loadSeq;
      const candidateToken = opts.candidateToken !== undefined ? opts.candidateToken : getToken();
      const fromLogin = !!opts.fromLogin;

      let healthOk = false;
      let health = {};
      try {
        const healthRes = await fetch("/api/health");
        if (healthRes.ok) {
          health = await healthRes.json().catch(() => ({}));
          healthOk = true;
        }
      } catch {
        healthOk = false;
      }
      if (mySeq !== loadSeq) return;
      updateOauthModeIndicator(health);
      const badge = document.getElementById("providerBadge");
      if (badge) {
        if (!healthOk) {
          badge.textContent = "连接异常";
          badge.className = "pill danger";
        } else {
          const isMock = health.provider_mode === "mock";
          badge.textContent = isMock ? "演示模式" : "正式环境";
          badge.className = "pill " + (isMock ? "warn" : "healthy");
        }
      }

      if (!candidateToken) {
        stopAutoRefresh();
        currentData = null;
        setAuthState("unauthenticated");
        return;
      }

      if (authState !== "authenticated") {
        setAuthState("connecting");
      }

      try {
        const fetchArg = { tokenOverride: candidateToken };
        const [pool, eventsRes, snapsRes, driveLogsRes] = await Promise.all([
          apiFetch("/api/pool", fetchArg),
          apiFetch("/api/dispatch-events?limit=20", fetchArg),
          apiFetch("/api/ccu-snapshots?limit=25", fetchArg),
          apiFetch("/api/drive-logs?limit=25", fetchArg),
        ]);
        if (mySeq !== loadSeq) return;

        localStorage.setItem(TOKEN_KEY, candidateToken);
        currentData = pool;
        setLoginError("");
        setAuthState("authenticated");
        startAutoRefresh();

        renderPool(pool);
        renderDrives(pool.drives || []);
        const driveLogs = driveLogsRes.logs || [];
        const events = eventsRes.events || [];
        const snapshots = snapsRes.snapshots || [];
        renderDriveLogs(driveLogs);
        renderEvents(events);
        renderSnapshots(snapshots);

        const tabAuditCount = document.getElementById("tabAuditCount");
        if (tabAuditCount) {
          tabAuditCount.textContent = String(driveLogs.length + events.length + snapshots.length);
        }
        const updatedEl = document.getElementById("lastUpdated");
        if (updatedEl) {
          updatedEl.textContent = "更新于 " + new Date().toLocaleTimeString();
        }
      } catch (err) {
        if (mySeq !== loadSeq) return;
        const isAuthErr = err.status === 401 || err.status === 403;
        if (isAuthErr || authState !== "authenticated") {
          stopAutoRefresh();
          if (typeof resetAccountOauthState === "function") {
            resetAccountOauthState({ clearBatch: true });
          }
          if (typeof resetDriveOauthState === "function") {
            resetDriveOauthState({ clearBatch: true });
          }
          closeAllModals();
          if (isAuthErr) localStorage.removeItem(TOKEN_KEY);
          currentData = null;
          setAuthState("unauthenticated");
          const msg = isAuthErr
            ? "令牌无效或权限不足，请检查后重试"
            : ("连接失败：" + err.message);
          setLoginError(msg);
          if (fromLogin) {
            const inp = document.getElementById("tokenInput");
            if (inp) inp.focus();
          }
        } else {
          toast("刷新失败：" + err.message);
        }
      }
    }

    function requireTokenOrPrompt(actionLabel) {
      if (authState === "authenticated" && getToken()) return true;
      setAuthState("unauthenticated");
      const inp = document.getElementById("tokenInput");
      if (inp) inp.focus();
      toast("请先输入管理员 Token 连接，再执行" + actionLabel);
      return false;
    }

    function populateAccountSelect(selectId, selectedAccountId, emptyLabel) {
      const sel = document.getElementById(selectId);
      if (!sel) return;
      const accounts = currentData?.accounts || [];
      sel.innerHTML =
        '<option value="">' + esc(emptyLabel || "不绑定（独立网盘）") + "</option>" +
        accounts
          .map(
            (a) =>
              '<option value="' + esc(a.account_id) + '">' +
              esc(a.label) + " (" + esc(a.email) + " · " + esc(a.tier === "paid" ? "Paid" : "Free") + ")" +
              "</option>",
          )
          .join("");
      sel.value = selectedAccountId || "";
    }

    function purposeLabel(p) {
      return { archive: "归档", transit: "中转", dataset: "数据集", general: "通用" }[p] || p;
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
        const isAll = btn.getAttribute("data-lane-filter") === "all";
        btn.classList.toggle("active", isAll);
        btn.setAttribute("aria-pressed", isAll ? "true" : "false");
      });
      if (currentData) renderLanes(currentData.accounts || []);
    };

    function renderPool(pool) {
      const s = pool.summary;
      document.getElementById("kpiAccounts").textContent = s.total_accounts;
      document.getElementById("kpiAccountsSub").textContent =
        "Free " + s.free_accounts + " · Paid " + s.paid_accounts;
      document.getElementById("kpiCcu").textContent = Number(s.total_ccu_balance || 0).toFixed(2);
      document.getElementById("kpiInstances").textContent =
        s.active_cpu_instances + " CPU / " + s.active_gpu_instances + " GPU";
      document.getElementById("kpiInstancesSub").textContent =
        "空闲告警 " + s.idle_warning_instances + " · 外部实例 " + s.orphaned_instances;
      document.getElementById("kpiDrives").textContent = s.total_drives ?? 0;
      document.getElementById("kpiDrivesSub").textContent =
        "RO " + (s.ro_drives ?? 0) + " · RW " + (s.rw_drives ?? 0);

      const tabAccountsCount = document.getElementById("tabAccountsCount");
      if (tabAccountsCount) tabAccountsCount.textContent = String((pool.accounts || []).length);
      const tabDrivesCount = document.getElementById("tabDrivesCount");
      if (tabDrivesCount) tabDrivesCount.textContent = String((pool.drives || []).length);

      const cb = document.getElementById("paidFallbackToggle");
      if (cb) cb.checked = !!pool.settings.small_task_allow_paid_fallback;

      const banner = document.getElementById("orphanBanner");
      const orphanList = document.getElementById("orphanList");
      if (pool.orphans && pool.orphans.length > 0) {
        banner.hidden = false;
        orphanList.innerHTML = pool.orphans
          .map(
            (o) =>
              '<div class="orphan-row">' +
              "<div>" +
              "<strong>" + esc(o.account_label) + "</strong> (" + esc(o.account_email) + ") · " +
              '<button type="button" class="copy-code" title="点击复制 Endpoint ID" data-copy="' + esc(o.endpoint_id) + '" data-copy-label="Endpoint ID"><code>' + esc(o.endpoint_id) + "</code></button> · " +
              '<span class="pill danger">' + esc(o.hardware_type.toUpperCase()) + "</span>" +
              '<span style="color:var(--muted);margin-left:6px;">' + relTime(o.claimed_at) + "</span>" +
              "</div>" +
              '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              '<button type="button" class="sm" data-action="adopt" data-id="' + esc(o.instance_id) + '">认领归属</button>' +
              '<button type="button" class="danger sm" data-action="force-kill" data-id="' + esc(o.instance_id) + '">强制释放</button>' +
              "</div>" +
              "</div>",
          )
          .join("");
      } else {
        banner.hidden = true;
        orphanList.innerHTML = "";
      }

      renderLanes(pool.accounts || []);
    }

    function renderLanes(accounts) {
      const lanes = document.getElementById("lanesGrid");
      if (!lanes) return;
      if (!accounts.length) {
        lanes.innerHTML =
          '<div class="empty-slot" style="grid-column:1/-1;">暂无账号，点击右上角「+ 导入账号」添加。</div>';
        return;
      }

      const filtered = accounts.filter(matchesLaneFilter);
      if (!filtered.length) {
        lanes.innerHTML =
          '<div class="empty-slot" style="grid-column:1/-1;">无匹配账号 · ' +
          '<button type="button" class="sm" style="margin-left:6px;" data-action="reset-filters">重置筛选</button></div>';
        return;
      }

      lanes.innerHTML = filtered
        .map((a) => {
          const tierBadge =
            a.tier === "paid"
              ? '<span class="pill paid">Paid</span>'
              : '<span class="pill free">Free</span>';
          const statusBadges = [
            a.token_health !== "healthy"
              ? '<span class="pill danger">Token 异常</span>'
              : "",
            a.vault_isolation && a.vault_isolation !== "v2-hkdf-isolated"
              ? '<span class="pill warn">旧版密钥</span>'
              : "",
            !a.enabled ? '<span class="pill danger">已停用</span>' : "",
            a.cpu_in_cooldown ? '<span class="pill warn">CPU 冷却</span>' : "",
            a.gpu_in_cooldown ? '<span class="pill warn">GPU 冷却</span>' : "",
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
                    '<button type="button" class="copy-code" style="margin-left:6px;" title="点击复制 Endpoint ID" data-copy="' + esc(inst.endpoint_id) + '" data-copy-label="Endpoint ID"><code>' + esc(inst.endpoint_id) + "</code></button>" +
                    "</div>" +
                    '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
                    (inst.state === "orphaned"
                      ? '<button type="button" class="sm" data-action="adopt" data-id="' + esc(inst.instance_id) + '">认领归属</button>'
                      : "") +
                    '<button type="button" class="danger sm" data-action="force-kill" data-id="' + esc(inst.instance_id) + '">强制释放</button>' +
                    "</div>" +
                    "</div>" +
                    '<div class="inst-meta">' +
                    "<span><strong>" + esc(inst.owner_agent || "外部实例") + "</strong></span>" +
                    (inst.owner_thread_id ? "<span><code>" + esc(inst.owner_thread_id) + "</code></span>" : "") +
                    "<span>运行 " + relTime(inst.claimed_at) + "</span>" +
                    "<span>心跳 " + relTime(inst.last_heartbeat_at) + "</span>" +
                    "</div>" +
                    '<div class="inst-task">' + esc(inst.task_title || "-") + "</div>" +
                    (inst.task_progress ? '<div class="inst-prog">' + esc(inst.task_progress) + "</div>" : "") +
                    "</div>"
                  );
                })
                .join("")
            : '<div class="empty-slot">空闲</div>';

          const linkedDrivesHtml =
            a.drives && a.drives.length
              ? '<div class="lane-drives">' +
                '<div class="lane-drives-head">关联网盘</div>' +
                a.drives
                  .map(
                    (d) =>
                      '<div class="lane-drive-chip">' +
                      "<div>" +
                      '<span class="pill ' + (d.access_mode === "rw" ? "rw" : "ro") + '">' +
                      (d.access_mode === "rw" ? "RW" : "RO") +
                      "</span>" +
                      '<strong style="margin-left:6px;">' + esc(d.label) + "</strong>" +
                      '<button type="button" class="copy-code" style="margin-left:6px;" title="点击复制 Remote 名称" data-copy="' + esc(d.name + ":") + '" data-copy-label="Remote"><code>' + esc(d.name) + ":</code></button>" +
                      (d.notes ? '<div style="color:var(--muted);margin-top:2px;">' + esc(d.notes) + "</div>" : "") +
                      "</div>" +
                      '<button type="button" class="sm" data-action="edit-drive" data-id="' + esc(d.drive_id) + '">编辑</button>' +
                      "</div>",
                  )
                  .join("") +
                "</div>"
              : "";

          const laneCls = "lane" + (a.enabled ? "" : " disabled");

          return (
            '<article class="' + laneCls + '">' +
            '<div class="lane-top">' +
            '<div class="lane-top-info">' +
            '<div class="lane-title">' + esc(a.label) + " " + tierBadge + (statusBadges ? " " + statusBadges : "") + "</div>" +
            '<div class="lane-email">' + esc(a.email) + " · #" + a.priority + "</div>" +
            "</div>" +
            '<div class="lane-top-actions">' +
            '<button type="button" class="sm" data-action="edit-account" data-id="' + esc(a.account_id) + '">编辑</button>' +
            "</div>" +
            "</div>" +
            '<div class="lane-metrics">' +
            "<div>" +
            '<div class="metric-k">CCU / 底线</div>' +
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
          '<div class="empty-slot" style="grid-column:1/-1;">暂无网盘，点击右上角「+ 导入网盘」添加。</div>';
        return;
      }
      grid.innerHTML = drives
        .map((d) => {
          const modeBadge =
            d.access_mode === "rw"
              ? '<span class="pill rw">RW</span>'
              : '<span class="pill ro">RO</span>';
          const purposeBadge = '<span class="pill paid">' + esc(purposeLabel(d.purpose)) + "</span>";
          const statusBadge = d.enabled ? "" : '<span class="pill danger">已禁用</span>';
          const linked = d.account_label
            ? esc(d.account_label) + (d.account_email ? " (" + esc(d.account_email) + ")" : "")
            : d.account_email
              ? esc(d.account_email)
              : "独立网盘";
          const nextMode = d.access_mode === "rw" ? "ro" : "rw";
          const toggleLabel = d.access_mode === "rw" ? "切为 RO" : "切为 RW";
          const remoteRaw = d.name + ":" + (d.base_path || "");
          const cardCls = "drive-card" + (d.enabled ? "" : " disabled");

          return (
            '<article class="' + cardCls + '">' +
            '<div class="lane-top">' +
            '<div class="lane-top-info">' +
            '<div class="lane-title">' + esc(d.label) + " " + modeBadge + " " + purposeBadge + ' <span class="pill">' + esc(d.remote_type) + "</span>" + (statusBadge ? " " + statusBadge : "") + "</div>" +
            '<div class="lane-email"><button type="button" class="copy-code" title="点击复制路径" data-copy="' + esc(remoteRaw) + '" data-copy-label="远程路径"><code>' + esc(remoteRaw) + "</code></button> · #" + d.priority + "</div>" +
            "</div>" +
            '<div class="lane-top-actions">' +
            '<button type="button" class="sm" data-action="toggle-drive-mode" data-id="' + esc(d.drive_id) + '" data-mode="' + nextMode + '">' + toggleLabel + "</button>" +
            '<button type="button" class="sm" data-action="edit-drive" data-id="' + esc(d.drive_id) + '">编辑</button>' +
            '<button type="button" class="danger sm" data-action="delete-drive" data-id="' + esc(d.drive_id) + '" data-label="' + esc(d.label) + '">删除</button>' +
            "</div>" +
            "</div>" +
            '<div class="drive-meta-row">关联：<strong>' + linked + "</strong></div>" +
            '<div class="drive-notes' + (d.notes ? "" : " empty") + '">' +
            (d.notes ? esc(d.notes) : "暂无备注") +
            "</div>" +
            "</article>"
          );
        })
        .join("");
    }

    function renderDriveLogs(logs) {
      const countEl = document.getElementById("driveLogsCount");
      if (countEl) countEl.textContent = String(logs.length);
      const tb = document.getElementById("driveLogsBody");
      if (!tb) return;
      if (!logs.length) {
        tb.innerHTML =
          '<tr><td colspan="6" style="color:var(--muted);text-align:center;">暂无网盘审计记录</td></tr>';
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
            "<td><code>" + esc(l.operation) + '</code> <span class="pill ' + (l.requested_mode === "rw" ? "rw" : "ro") + '">' + esc(l.requested_mode.toUpperCase()) + "</span></td>" +
            "<td>" +
            (l.decision === "allowed"
              ? '<span class="pill healthy">允许</span>'
              : '<span class="pill danger" title="' + esc(l.deny_reason || "拒绝") + '">拒绝</span>') +
            "</td>" +
            "<td><code>" + esc(l.target_subpath || "/") + '</code><div style="color:var(--muted)">' + esc(l.purpose_note || "") + "</div></td>" +
            "</tr>",
        )
        .join("");
    }

    function renderEvents(events) {
      const countEl = document.getElementById("eventsCount");
      if (countEl) countEl.textContent = String(events.length);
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
              : '<span class="pill danger">失败</span>') +
            "</td>" +
            "</tr>"
          );
        })
        .join("");
    }

    function renderSnapshots(snaps) {
      const countEl = document.getElementById("snapshotsCount");
      if (countEl) countEl.textContent = String(snaps.length);
      const tb = document.getElementById("snapshotsBody");
      if (!tb) return;
      if (!snaps.length) {
        tb.innerHTML =
          '<tr><td colspan="4" style="color:var(--muted);text-align:center;">暂无 CCU 结算记录</td></tr>';
        return;
      }
      tb.innerHTML = snaps
        .map(
          (s) =>
            "<tr>" +
            "<td>" + relTime(s.sampled_at) + "</td>" +
            "<td><strong>" + esc(s.account_label) + '</strong> <span class="pill ' + esc(s.tier) + '">' + (s.tier === "paid" ? "Paid" : "Free") + "</span></td>" +
            "<td><strong>" + Number(s.ccu_balance).toFixed(2) + "</strong></td>" +
            "<td>" + s.active_cpu_count + " / " + s.active_gpu_count + " / " + s.orphaned_count + "</td>" +
            "</tr>",
        )
        .join("");
    }
`;
