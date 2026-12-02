export const DASHBOARD_SCRIPT_ACTIONS = String.raw`
    window.adoptInstance = async function(instanceId) {
      const ownerAgent = prompt("请输入该外部运行中实例的归属 Agent / 使用者名称（例如 codex / manual-web / claude-code）：");
      if (!ownerAgent || !ownerAgent.trim()) return;
      const taskTitle = prompt("可选：填写任务说明（留空则自动生成）：") || "";
      try {
        await apiFetch("/api/instances/" + encodeURIComponent(instanceId) + "/adopt", {
          method: "POST",
          body: JSON.stringify({
            owner_agent: ownerAgent.trim(),
            task_title: taskTitle.trim() || undefined,
          }),
        });
        toast("已登记归属为 " + ownerAgent.trim() + " 并转为活跃实例");
        await loadAll();
      } catch (err) {
        toast("认领登记失败: " + err.message);
      }
    };

    window.forceKill = async function(instanceId) {
      if (!confirm("确认强制销毁实例 " + instanceId + " 并回读确认释放？")) return;
      try {
        const res = await apiFetch("/api/instances/" + encodeURIComponent(instanceId) + "/force-terminate", {
          method: "POST",
          body: JSON.stringify({ reason: "dashboard_force_terminate" }),
        });
        toast(res.verified_removed ? "已确认销毁并释放槽位" : ("警告: " + (res.warning || "释放未确认")));
        await loadAll();
      } catch (err) {
        toast("强杀失败: " + err.message);
      }
    };

    window.openEdit = function(accountId) {
      const acct = (currentData?.accounts || []).find((a) => a.account_id === accountId);
      if (!acct) return;
      document.getElementById("editAccountId").value = acct.account_id;
      document.getElementById("editLabel").value = acct.label;
      document.getElementById("editMaxCpu").value = acct.max_cpu_slots;
      document.getElementById("editMaxGpu").value = acct.max_gpu_slots;
      document.getElementById("editFloor").value = acct.ccu_reserve_floor;
      document.getElementById("editPriority").value = acct.priority;
      document.getElementById("editEnabled").checked = !!acct.enabled;
      document.getElementById("editModal").showModal();
    };

    function connectWithTokenInput() {
      const v = document.getElementById("tokenInput").value.trim();
      localStorage.setItem(TOKEN_KEY, v);
      loadAll();
    }

    document.getElementById("saveTokenBtn").onclick = connectWithTokenInput;
    document.getElementById("tokenInput").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        connectWithTokenInput();
      }
    });
    document.getElementById("toggleTokenVisBtn").onclick = () => {
      const inp = document.getElementById("tokenInput");
      const btn = document.getElementById("toggleTokenVisBtn");
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      btn.textContent = show ? "隐藏" : "显隐";
    };

    document.querySelectorAll(".filter-chip[data-lane-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeLaneFilter = btn.getAttribute("data-lane-filter") || "all";
        document.querySelectorAll(".filter-chip[data-lane-filter]").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        if (currentData) renderLanes(currentData.accounts || []);
      });
    });

    document.getElementById("laneSearchInput").addEventListener("input", (ev) => {
      laneSearchQuery = ev.target.value.trim();
      if (currentData) renderLanes(currentData.accounts || []);
    });

    document.getElementById("refreshBtn").onclick = loadAll;
    document.getElementById("reconcileBtn").onclick = async () => {
      if (!requireTokenOrPrompt("立即对账")) return;
      try {
        const rep = await apiFetch("/api/reconcile", { method: "POST", body: "{}" });
        toast("对账完成: 检查 " + rep.accounts_checked + " 个账号，发现孤儿 " + rep.total_discovered_orphans);
        await loadAll();
      } catch (err) {
        toast("对账失败: " + err.message);
      }
    };

    document.getElementById("paidFallbackToggle").onchange = async (ev) => {
      if (!requireTokenOrPrompt("更新付费溢出策略")) {
        ev.target.checked = !ev.target.checked;
        return;
      }
      try {
        await apiFetch("/api/settings", {
          method: "PATCH",
          body: JSON.stringify({ small_task_allow_paid_fallback: ev.target.checked }),
        });
        toast("已更新全局小任务付费溢出策略");
        await loadAll();
      } catch (err) {
        toast("更新策略失败: " + err.message);
        ev.target.checked = !ev.target.checked;
      }
    };

    document.getElementById("editForm").onsubmit = async (ev) => {
      ev.preventDefault();
      const id = document.getElementById("editAccountId").value;
      try {
        await apiFetch("/api/accounts/" + encodeURIComponent(id), {
          method: "PATCH",
          body: JSON.stringify({
            label: document.getElementById("editLabel").value.trim(),
            max_cpu_slots: Number(document.getElementById("editMaxCpu").value),
            max_gpu_slots: Number(document.getElementById("editMaxGpu").value),
            ccu_reserve_floor: Number(document.getElementById("editFloor").value),
            priority: Number(document.getElementById("editPriority").value),
            enabled: document.getElementById("editEnabled").checked,
          }),
        });
        document.getElementById("editModal").close();
        toast("账号配额已保存");
        await loadAll();
      } catch (err) {
        toast("保存失败: " + err.message);
      }
    };

    document.getElementById("clearCooldownModalBtn").onclick = async () => {
      const id = document.getElementById("editAccountId").value;
      try {
        await apiFetch("/api/accounts/" + encodeURIComponent(id) + "/clear-cooldown", { method: "POST" });
        document.getElementById("editModal").close();
        toast("冷却期已清除");
        await loadAll();
      } catch (err) {
        toast("清除失败: " + err.message);
      }
    };

    let currentHealth = null;
    let activeOauthSessionId = null;
    let oauthPollTimer = null;
    const importedThisBatch = [];

    function stopOauthPolling() {
      if (oauthPollTimer) {
        clearInterval(oauthPollTimer);
        oauthPollTimer = null;
      }
    }

    window.closeImportModal = function() {
      stopOauthPolling();
      document.getElementById("addModal").close();
    };

    function renderImportedBatchLog() {
      const box = document.getElementById("oauthImportedLog");
      if (!importedThisBatch.length) {
        box.style.display = "none";
        return;
      }
      box.style.display = "block";
      box.innerHTML =
        '<div style="font-weight:600;margin-bottom:4px;color:var(--green);">本次已导入的独立隔离账号：</div>' +
        importedThisBatch
          .map(
            (item) =>
              '<div style="padding:5px 9px;margin-top:4px;border-radius:4px;background:var(--bg-elev);border:1px solid var(--border-strong);">' +
              "✓ <strong>" + esc(item.label) + "</strong> (" + esc(item.email) + ") · " +
              '<span class="pill ' + (item.tier === "paid" ? "paid" : "free") + '">' + esc(item.tier.toUpperCase()) + "</span> " +
              '<span class="pill">' + esc(item.vault || "v2-hkdf-isolated") + "</span>" +
              "</div>",
          )
          .join("");
    }

    function updateOauthModeIndicator(health) {
      currentHealth = health;
      const colabBadge = document.getElementById("oauthModeBadge");
      if (colabBadge) {
        if (health.oauth_web_enabled) {
          colabBadge.textContent = "全自动回调就绪";
          colabBadge.className = "pill healthy";
        } else if (health.oauth_public_code_enabled) {
          colabBadge.textContent = "官方授权码模式就绪";
          colabBadge.className = "pill healthy";
        } else {
          colabBadge.textContent = "未配置 OAuth Secret";
          colabBadge.className = "pill danger";
        }
      }
      const driveBadge = document.getElementById("driveOauthModeBadge");
      if (driveBadge) {
        if (health.drive_oauth_web_enabled) {
          driveBadge.textContent = "网页全自动回调就绪（免 PowerShell）";
          driveBadge.className = "pill healthy";
        } else if (health.drive_oauth_gcloud_enabled) {
          driveBadge.textContent = "Google Cloud SDK 授权链接就绪（免 PowerShell）";
          driveBadge.className = "pill healthy";
        } else if (health.drive_oauth_rclone_enabled) {
          driveBadge.textContent = "Rclone 专用 OAuth 就绪";
          driveBadge.className = "pill healthy";
        } else {
          driveBadge.textContent = "未配置 Drive OAuth Secret";
          driveBadge.className = "pill danger";
        }
      }
    }

    document.getElementById("oauthTier").onchange = (ev) => {
      const isPaid = ev.target.value === "paid";
      document.getElementById("oauthMaxCpu").value = isPaid ? 4 : 2;
      document.getElementById("oauthMaxGpu").value = isPaid ? 2 : 1;
      document.getElementById("oauthFloor").value = isPaid ? 10 : 0;
    };

    document.getElementById("addAccountBtn").onclick = () => {
      if (!requireTokenOrPrompt("导入 Google 账号")) return;
      if (currentHealth) updateOauthModeIndicator(currentHealth);
      document.getElementById("addModal").showModal();
    };

    let activeDriveOauthSessionId = null;
    let driveOauthPollTimer = null;
    const importedDrivesThisBatch = [];

    function stopDriveOauthPolling() {
      if (driveOauthPollTimer) {
        clearInterval(driveOauthPollTimer);
        driveOauthPollTimer = null;
      }
    }

    window.closeDriveImportModal = function() {
      stopDriveOauthPolling();
      document.getElementById("addDriveModal").close();
    };

    function renderImportedDrivesBatchLog() {
      const box = document.getElementById("driveOauthImportedLog");
      if (!importedDrivesThisBatch.length) {
        box.style.display = "none";
        return;
      }
      box.style.display = "block";
      box.innerHTML =
        '<div style="font-weight:600;margin-bottom:4px;color:var(--green);">本次已导入的独立隔离 Rclone 网盘：</div>' +
        importedDrivesThisBatch
          .map(
            (item) =>
              '<div style="padding:5px 9px;margin-top:4px;border-radius:4px;background:var(--bg-elev);border:1px solid var(--border-strong);">' +
              "✓ <strong>" + esc(item.label) + "</strong> (<code>" + esc(item.name) + "</code> · " + esc(item.email || "-") + ") · " +
              '<span class="pill ' + (item.access_mode === "rw" ? "healthy" : "warn") + '">' +
              (item.access_mode === "rw" ? "可读写 RW" : "只读 RO") +
              "</span> " +
              '<span class="pill">' + esc(item.vault || "v2-hkdf-isolated") + "</span>" +
              "</div>",
          )
          .join("");
    }

    function quotePsArg(v) {
      return '"' + String(v).replace(/"/g, '\\"') + '"';
    }

    function updateAuthRcloneCommand() {
      const out = document.getElementById("authRcloneCmdOutput");
      if (!out) return;
      const mode = document.getElementById("driveOauthAccessMode").value;
      const strictRo = document.getElementById("driveOauthStrictRoScope").checked;
      const purpose = document.getElementById("driveOauthPurpose").value;
      const accountId = document.getElementById("driveOauthAccountId").value;
      const label = document.getElementById("driveOauthLabel").value.trim();
      const remoteName = document.getElementById("driveOauthRemoteName").value.trim();
      const basePath = document.getElementById("driveOauthBasePath").value.trim();
      const quotaProject = document.getElementById("driveOauthQuotaProject").value.trim();
      const priority = document.getElementById("driveOauthPriority").value.trim();
      const notes = document.getElementById("driveOauthNotes").value.trim();

      const parts = [
        "python",
        "cli/colab_pool_cli.py",
        "--prod",
        "auth-rclone",
        "--access-mode",
        mode,
        "--purpose",
        purpose,
      ];
      if (mode === "ro" && strictRo) parts.push("--strict-ro-scope");
      if (accountId) parts.push("--account-id", accountId);
      if (label) parts.push("--label", quotePsArg(label));
      if (remoteName) parts.push("--name", remoteName);
      if (basePath) parts.push("--base-path", quotePsArg(basePath));
      if (quotaProject) parts.push("--quota-project", quotaProject);
      if (priority && priority !== "100") parts.push("--priority", priority);
      if (notes) parts.push("--notes", quotePsArg(notes));
      out.value = parts.join(" ");
    }

    for (const fid of [
      "driveOauthAccessMode", "driveOauthStrictRoScope", "driveOauthPurpose",
      "driveOauthAccountId", "driveOauthLabel", "driveOauthRemoteName",
      "driveOauthBasePath", "driveOauthQuotaProject", "driveOauthPriority", "driveOauthNotes",
    ]) {
      const el = document.getElementById(fid);
      if (el) {
        el.addEventListener("input", updateAuthRcloneCommand);
        el.addEventListener("change", updateAuthRcloneCommand);
      }
    }

    document.getElementById("copyAuthRcloneCmdBtn").onclick = () => {
      updateAuthRcloneCommand();
      window.copyText(document.getElementById("authRcloneCmdOutput").value, "rclone 授权命令");
    };

    function updateStrictRoVisibility() {
      const wrap = document.getElementById("driveOauthStrictRoWrap");
      const mode = document.getElementById("driveOauthAccessMode").value;
      const selectedFlow =
        document.getElementById("driveOauthFlowSelect").value || currentHealth?.drive_oauth_default_mode;
      const supportsStrictRo = selectedFlow !== "gcloud_sdk_code";
      if (wrap) wrap.style.display = mode === "ro" && supportsStrictRo ? "flex" : "none";
      if (mode !== "ro" || !supportsStrictRo) {
        document.getElementById("driveOauthStrictRoScope").checked = false;
      }
    }

    document.getElementById("driveOauthAccessMode").onchange = () => {
      updateStrictRoVisibility();
      updateAuthRcloneCommand();
    };
    document.getElementById("driveOauthFlowSelect").onchange = () => {
      updateStrictRoVisibility();
    };

    function openAddDriveModal() {
      if (!requireTokenOrPrompt("导入 Rclone 网盘")) return;
      if (currentHealth) updateOauthModeIndicator(currentHealth);
      populateAccountSelect("drvAccountId", "");
      const sel = document.getElementById("driveOauthAccountId");
      if (sel) {
        const accounts = currentData?.accounts || [];
        sel.innerHTML =
          '<option value="">自动按授权邮箱匹配（或独立网盘）</option>' +
          accounts
            .map(
              (a) =>
                '<option value="' + esc(a.account_id) + '">' +
                esc(a.label) + " (" + esc(a.email) + " · " + esc(a.tier.toUpperCase()) + ")" +
                "</option>",
            )
            .join("");
      }
      updateStrictRoVisibility();
      updateAuthRcloneCommand();
      document.getElementById("addDriveModal").showModal();
    }
    document.getElementById("addDriveBtn").onclick = openAddDriveModal;
    document.getElementById("addDriveInlineBtn").onclick = openAddDriveModal;

    document.getElementById("driveOauthGenerateBtn").onclick = async () => {
      stopDriveOauthPolling();
      try {
        const res = await apiFetch("/api/oauth/drive/start", {
          method: "POST",
          body: JSON.stringify({
            access_mode: document.getElementById("driveOauthAccessMode").value,
            strict_ro_scope: document.getElementById("driveOauthStrictRoScope").checked,
            purpose: document.getElementById("driveOauthPurpose").value,
            account_id: document.getElementById("driveOauthAccountId").value || null,
            label: document.getElementById("driveOauthLabel").value.trim(),
            remote_name: document.getElementById("driveOauthRemoteName").value.trim() || undefined,
            base_path: document.getElementById("driveOauthBasePath").value.trim() || null,
            quota_project: document.getElementById("driveOauthQuotaProject").value.trim() || null,
            priority: Number(document.getElementById("driveOauthPriority").value),
            notes: document.getElementById("driveOauthNotes").value.trim(),
            flow_mode: document.getElementById("driveOauthFlowSelect").value || undefined,
          }),
        });
        activeDriveOauthSessionId = res.session_id;
        const linkBox = document.getElementById("driveOauthLinkBox");
        const urlOut = document.getElementById("driveOauthUrlOutput");
        const pollPill = document.getElementById("driveOauthPollStatus");
        const codeStep = document.getElementById("driveOauthCodeStep");

        linkBox.style.display = "block";
        urlOut.value = res.authorize_url;
        document.getElementById("driveOauthCodeInput").value = "";

        if (res.auto_callback) {
          codeStep.style.display = "none";
          pollPill.textContent = "等待 Chrome 完成网盘授权（自动监听回调中...）";
          pollPill.className = "pill warn";
          driveOauthPollTimer = setInterval(async () => {
            if (!activeDriveOauthSessionId) return;
            try {
              const st = await apiFetch("/api/oauth/drive/sessions/" + encodeURIComponent(activeDriveOauthSessionId));
              if (st.status === "completed") {
                stopDriveOauthPolling();
                pollPill.textContent = "✓ Rclone 网盘已自动加密入库：" + st.imported_drive_name;
                pollPill.className = "pill healthy";
                importedDrivesThisBatch.push({
                  name: st.imported_drive_name,
                  label: st.imported_label,
                  email: st.imported_email,
                  access_mode: st.access_mode,
                  vault: st.vault_key_version,
                });
                renderImportedDrivesBatchLog();
                toast("Rclone 网盘 " + st.imported_drive_name + " 已自动加密导入");
                await loadAll();
              } else if (st.status === "failed" || st.status === "expired") {
                stopDriveOauthPolling();
                pollPill.textContent = "授权失败：" + (st.error_message || st.status);
                pollPill.className = "pill danger";
              }
            } catch {
              // ignore transient poll errors
            }
          }, 2000);
        } else {
          codeStep.style.display = "block";
          pollPill.textContent = "请复制到 Chrome 授权并粘贴授权码";
          pollPill.className = "pill warn";
        }
        toast("网盘授权链接已生成，请复制到 Chrome 完成授权");
      } catch (err) {
        toast("生成网盘授权链接失败: " + err.message);
      }
    };

    document.getElementById("copyDriveOauthUrlBtn").onclick = () => {
      window.copyText(document.getElementById("driveOauthUrlOutput").value, "网盘授权链接");
    };
    document.getElementById("openDriveOauthUrlBtn").onclick = () => {
      const val = document.getElementById("driveOauthUrlOutput").value;
      if (val) window.open(val, "_blank", "noopener,noreferrer");
    };
    document.getElementById("nextDriveOauthBtn").onclick = () => {
      stopDriveOauthPolling();
      activeDriveOauthSessionId = null;
      document.getElementById("driveOauthLabel").value = "";
      document.getElementById("driveOauthRemoteName").value = "";
      document.getElementById("driveOauthCodeInput").value = "";
      document.getElementById("driveOauthLinkBox").style.display = "none";
      toast("已重置，请配置下一个网盘并点击「生成本次网盘授权链接」");
    };

    document.getElementById("submitDriveOauthCodeBtn").onclick = async () => {
      if (!activeDriveOauthSessionId) {
        toast("请先生成网盘授权链接");
        return;
      }
      const code = document.getElementById("driveOauthCodeInput").value.trim();
      if (!code) {
        toast("请粘贴 Google 页面显示的授权码");
        return;
      }
      const pollPill = document.getElementById("driveOauthPollStatus");
      pollPill.textContent = "正在交换密钥并生成加密 Rclone 配置...";
      pollPill.className = "pill warn";
      try {
        const res = await apiFetch(
          "/api/oauth/drive/sessions/" + encodeURIComponent(activeDriveOauthSessionId) + "/exchange",
          { method: "POST", body: JSON.stringify({ code }) },
        );
        const drv = res.drive;
        pollPill.textContent = "✓ Rclone 网盘已独立加密入库：" + drv.name;
        pollPill.className = "pill healthy";
        document.getElementById("driveOauthCodeInput").value = "";
        importedDrivesThisBatch.push({
          name: drv.name,
          label: drv.label,
          email: drv.account_email,
          access_mode: drv.access_mode,
          vault: res.vault_isolation,
        });
        renderImportedDrivesBatchLog();
        toast("网盘 " + drv.label + " 已自动导入（独立密钥 " + res.vault_isolation + "）");
        await loadAll();
      } catch (err) {
        pollPill.textContent = "导入失败：" + err.message;
        pollPill.className = "pill danger";
        toast("交换网盘授权码失败: " + err.message);
      }
    };

    window.openEditDrive = function(driveId) {
      const drv = (currentData?.drives || []).find((d) => d.drive_id === driveId);
      if (!drv) return;
      document.getElementById("editDriveId").value = drv.drive_id;
      document.getElementById("editDrvLabel").value = drv.label;
      document.getElementById("editDrvAccessMode").value = drv.access_mode;
      document.getElementById("editDrvPurpose").value = drv.purpose;
      populateAccountSelect("editDrvAccountId", drv.account_id || "");
      document.getElementById("editDrvBasePath").value = drv.base_path || "";
      document.getElementById("editDrvPriority").value = drv.priority;
      document.getElementById("editDrvNotes").value = drv.notes || "";
      document.getElementById("editDrvIni").value = "";
      document.getElementById("editDrvEnabled").checked = !!drv.enabled;
      document.getElementById("editDriveModal").showModal();
    };

    window.toggleDriveMode = async function(driveId, nextMode) {
      try {
        await apiFetch("/api/drives/" + encodeURIComponent(driveId), {
          method: "PATCH",
          body: JSON.stringify({ access_mode: nextMode }),
        });
        toast("已切换网盘权限为 " + (nextMode === "rw" ? "可读写 (RW)" : "只读 (RO)"));
        await loadAll();
      } catch (err) {
        toast("切换权限失败: " + err.message);
      }
    };

    window.deleteDrive = async function(driveId, label) {
      if (!confirm("确认删除 Rclone 网盘「" + label + "」及其加密凭据？")) return;
      try {
        await apiFetch("/api/drives/" + encodeURIComponent(driveId), { method: "DELETE" });
        toast("网盘已删除");
        await loadAll();
      } catch (err) {
        toast("删除失败: " + err.message);
      }
    };

    document.getElementById("addDriveForm").onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        const res = await apiFetch("/api/drives", {
          method: "POST",
          body: JSON.stringify({
            rclone_conf_ini: document.getElementById("drvIniInput").value,
            access_mode: document.getElementById("drvAccessMode").value,
            purpose: document.getElementById("drvPurpose").value,
            account_id: document.getElementById("drvAccountId").value || null,
            label: document.getElementById("drvLabel").value.trim() || undefined,
            base_path: document.getElementById("drvBasePath").value.trim() || null,
            priority: Number(document.getElementById("drvPriority").value),
            notes: document.getElementById("drvNotes").value.trim(),
          }),
        });
        document.getElementById("drvIniInput").value = "";
        document.getElementById("drvLabel").value = "";
        document.getElementById("drvNotes").value = "";
        document.getElementById("addDriveModal").close();
        toast("已加密导入 " + (res.imported_count || 1) + " 个 Rclone 网盘");
        await loadAll();
      } catch (err) {
        toast("导入网盘失败: " + err.message);
      }
    };

    document.getElementById("editDriveForm").onsubmit = async (ev) => {
      ev.preventDefault();
      const driveId = document.getElementById("editDriveId").value;
      const newIni = document.getElementById("editDrvIni").value.trim();
      const body = {
        label: document.getElementById("editDrvLabel").value.trim(),
        access_mode: document.getElementById("editDrvAccessMode").value,
        purpose: document.getElementById("editDrvPurpose").value,
        account_id: document.getElementById("editDrvAccountId").value || null,
        base_path: document.getElementById("editDrvBasePath").value.trim() || null,
        priority: Number(document.getElementById("editDrvPriority").value),
        notes: document.getElementById("editDrvNotes").value,
        enabled: document.getElementById("editDrvEnabled").checked,
      };
      if (newIni) body.rclone_conf_ini = newIni;
      try {
        await apiFetch("/api/drives/" + encodeURIComponent(driveId), {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        document.getElementById("editDriveModal").close();
        toast("网盘权限与备注已保存");
        await loadAll();
      } catch (err) {
        toast("保存失败: " + err.message);
      }
    };

    document.getElementById("oauthGenerateBtn").onclick = async () => {
      stopOauthPolling();
      try {
        const res = await apiFetch("/api/oauth/google/start", {
          method: "POST",
          body: JSON.stringify({
            tier: document.getElementById("oauthTier").value,
            label: document.getElementById("oauthLabel").value.trim(),
            max_cpu_slots: Number(document.getElementById("oauthMaxCpu").value),
            max_gpu_slots: Number(document.getElementById("oauthMaxGpu").value),
            ccu_reserve_floor: Number(document.getElementById("oauthFloor").value),
            quota_project: document.getElementById("oauthQuotaProject").value.trim() || null,
            flow_mode: document.getElementById("oauthFlowSelect").value || undefined,
          }),
        });
        activeOauthSessionId = res.session_id;
        const linkBox = document.getElementById("oauthLinkBox");
        const urlOut = document.getElementById("oauthUrlOutput");
        const pollPill = document.getElementById("oauthPollStatus");
        const codeStep = document.getElementById("oauthCodeStep");

        linkBox.style.display = "block";
        urlOut.value = res.authorize_url;
        document.getElementById("oauthCodeInput").value = "";

        if (res.auto_callback) {
          codeStep.style.display = "none";
          pollPill.textContent = "等待 Chrome 完成授权（自动监听回调中...）";
          pollPill.className = "pill warn";
          oauthPollTimer = setInterval(async () => {
            if (!activeOauthSessionId) return;
            try {
              const st = await apiFetch("/api/oauth/google/sessions/" + encodeURIComponent(activeOauthSessionId));
              if (st.status === "completed") {
                stopOauthPolling();
                pollPill.textContent = "✓ 密钥已自动独立加密入库：" + st.imported_email;
                pollPill.className = "pill healthy";
                importedThisBatch.push({
                  email: st.imported_email,
                  label: st.imported_label,
                  tier: document.getElementById("oauthTier").value,
                  vault: st.vault_key_version,
                });
                renderImportedBatchLog();
                toast("账号 " + st.imported_email + " 密钥已自动导入并独立隔离保存");
                await loadAll();
              } else if (st.status === "failed" || st.status === "expired") {
                stopOauthPolling();
                pollPill.textContent = "授权失败：" + (st.error_message || st.status);
                pollPill.className = "pill danger";
              }
            } catch {
              // ignore transient poll errors
            }
          }, 2000);
        } else {
          codeStep.style.display = "block";
          pollPill.textContent = "请复制到 Chrome 授权并粘贴授权码";
          pollPill.className = "pill warn";
        }
        toast("授权链接已生成，请复制到 Chrome 完成授权");
      } catch (err) {
        toast("生成授权链接失败: " + err.message);
      }
    };

    document.getElementById("copyOauthUrlBtn").onclick = () => {
      window.copyText(document.getElementById("oauthUrlOutput").value, "授权链接");
    };
    document.getElementById("openOauthUrlBtn").onclick = () => {
      const val = document.getElementById("oauthUrlOutput").value;
      if (val) window.open(val, "_blank", "noopener,noreferrer");
    };
    document.getElementById("nextAccountOauthBtn").onclick = () => {
      stopOauthPolling();
      activeOauthSessionId = null;
      document.getElementById("oauthLabel").value = "";
      document.getElementById("oauthCodeInput").value = "";
      document.getElementById("oauthLinkBox").style.display = "none";
      toast("已重置，请配置下一账号并点击「生成本次授权链接」");
    };

    document.getElementById("submitOauthCodeBtn").onclick = async () => {
      if (!activeOauthSessionId) {
        toast("请先生成授权链接");
        return;
      }
      const code = document.getElementById("oauthCodeInput").value.trim();
      if (!code) {
        toast("请粘贴 Google 页面显示的授权码");
        return;
      }
      const pollPill = document.getElementById("oauthPollStatus");
      pollPill.textContent = "正在交换密钥并加密写入独立隔离仓...";
      pollPill.className = "pill warn";
      try {
        const res = await apiFetch(
          "/api/oauth/google/sessions/" + encodeURIComponent(activeOauthSessionId) + "/exchange",
          { method: "POST", body: JSON.stringify({ code }) },
        );
        const acct = res.account;
        pollPill.textContent = "✓ 密钥已独立加密入库：" + acct.email;
        pollPill.className = "pill healthy";
        document.getElementById("oauthCodeInput").value = "";
        importedThisBatch.push({
          email: acct.email,
          label: acct.label,
          tier: acct.tier,
          vault: res.vault_isolation,
        });
        renderImportedBatchLog();
        toast("账号 " + acct.email + " 已自动导入（独立密钥 " + res.vault_isolation + "）");
        await loadAll();
      } catch (err) {
        pollPill.textContent = "导入失败：" + err.message;
        pollPill.className = "pill danger";
        toast("交换授权码失败: " + err.message);
      }
    };

    document.getElementById("addForm").onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        await apiFetch("/api/accounts", {
          method: "POST",
          body: JSON.stringify({
            email: document.getElementById("addEmail").value.trim(),
            label: document.getElementById("addLabel").value.trim(),
            tier: document.getElementById("addTier").value,
            auth_provider: document.getElementById("addProvider").value,
            max_cpu_slots: Number(document.getElementById("addMaxCpu").value),
            max_gpu_slots: Number(document.getElementById("addMaxGpu").value),
            credentials: {
              refresh_token: document.getElementById("addRefreshToken").value.trim(),
            },
          }),
        });
        document.getElementById("addRefreshToken").value = "";
        document.getElementById("addModal").close();
        toast("账号已加密入库");
        await loadAll();
      } catch (err) {
        toast("导入失败: " + err.message);
      }
    };

    function syncThemeButtonLabel(theme) {
      const btn = document.getElementById("themeBtn");
      if (btn) {
        btn.textContent = theme === "dark" ? "☀ 暖纸印本" : "☾ 夜印暗色";
      }
    }

    document.getElementById("themeBtn").onclick = () => {
      const html = document.documentElement;
      const next = html.getAttribute("data-theme") === "dark" ? "light" : "dark";
      html.setAttribute("data-theme", next);
      localStorage.setItem(THEME_KEY, next);
      syncThemeButtonLabel(next);
    };

    const savedTheme = localStorage.getItem(THEME_KEY) || "light";
    document.documentElement.setAttribute("data-theme", savedTheme);
    syncThemeButtonLabel(savedTheme);
    document.getElementById("tokenInput").value = getToken();
    loadAll();
    setInterval(() => {
      if (getToken()) loadAll();
    }, 15000);
`;
