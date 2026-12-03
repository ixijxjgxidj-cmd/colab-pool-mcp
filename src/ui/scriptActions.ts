export const DASHBOARD_SCRIPT_ACTIONS = String.raw`
    // Viewport-clamped Top-Layer floating tooltip for all .tip-trigger buttons
    const floatingTooltipEl = document.getElementById("floatingTooltip");
    let activeTipTrigger = null;
    let tipPinnedByClick = false;

    function hideFloatingTooltip() {
      activeTipTrigger = null;
      tipPinnedByClick = false;
      if (!floatingTooltipEl) return;
      floatingTooltipEl.classList.remove("open");
      try {
        if (typeof floatingTooltipEl.hidePopover === "function" && floatingTooltipEl.matches(":popover-open")) {
          floatingTooltipEl.hidePopover();
        }
      } catch {
        // ignore
      }
    }

    function showFloatingTooltip(trigger, pinned) {
      if (!floatingTooltipEl || !trigger) return;
      const text = trigger.getAttribute("data-tip");
      if (!text) return;
      activeTipTrigger = trigger;
      tipPinnedByClick = !!pinned;
      floatingTooltipEl.textContent = text;
      floatingTooltipEl.style.left = "-9999px";
      floatingTooltipEl.style.top = "-9999px";
      try {
        if (typeof floatingTooltipEl.showPopover === "function") {
          if (floatingTooltipEl.matches(":popover-open")) floatingTooltipEl.hidePopover();
          floatingTooltipEl.showPopover();
        }
      } catch {
        // fallback below
      }
      floatingTooltipEl.classList.add("open");

      const rect = trigger.getBoundingClientRect();
      const tipRect = floatingTooltipEl.getBoundingClientRect();
      const margin = 12;
      let left = rect.left + rect.width / 2 - tipRect.width / 2;
      left = Math.max(margin, Math.min(left, window.innerWidth - tipRect.width - margin));
      let top = rect.top - tipRect.height - 8;
      if (top < margin) {
        top = rect.bottom + 8;
      }
      if (top + tipRect.height > window.innerHeight - margin) {
        top = Math.max(margin, window.innerHeight - tipRect.height - margin);
      }
      floatingTooltipEl.style.left = Math.round(left) + "px";
      floatingTooltipEl.style.top = Math.round(top) + "px";
    }

    document.addEventListener("pointerenter", (ev) => {
      if (ev.pointerType === "touch") return;
      const trg = ev.target && ev.target.closest ? ev.target.closest(".tip-trigger") : null;
      if (trg) showFloatingTooltip(trg, tipPinnedByClick && activeTipTrigger === trg);
    }, true);

    document.addEventListener("pointerleave", (ev) => {
      const trg = ev.target && ev.target.closest ? ev.target.closest(".tip-trigger") : null;
      if (trg && trg === activeTipTrigger && !tipPinnedByClick) hideFloatingTooltip();
    }, true);

    document.addEventListener("focusin", (ev) => {
      const trg = ev.target && ev.target.closest ? ev.target.closest(".tip-trigger") : null;
      if (trg) showFloatingTooltip(trg, tipPinnedByClick && activeTipTrigger === trg);
    });

    document.addEventListener("focusout", (ev) => {
      const trg = ev.target && ev.target.closest ? ev.target.closest(".tip-trigger") : null;
      if (trg && trg === activeTipTrigger && !tipPinnedByClick) hideFloatingTooltip();
    });

    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && activeTipTrigger) {
        hideFloatingTooltip();
      }
    });

    window.addEventListener("scroll", () => {
      if (activeTipTrigger) hideFloatingTooltip();
    }, true);

    window.addEventListener("resize", () => {
      if (activeTipTrigger) hideFloatingTooltip();
    });

    // Delegated click handler for dynamically rendered actions, copy buttons, & tap tooltips
    document.addEventListener("click", (ev) => {
      const target = ev.target;
      if (!target || !target.closest) return;

      const tipBtn = target.closest(".tip-trigger");
      if (tipBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        if (tipPinnedByClick && activeTipTrigger === tipBtn) {
          hideFloatingTooltip();
        } else {
          showFloatingTooltip(tipBtn, true);
        }
        return;
      } else if (activeTipTrigger) {
        hideFloatingTooltip();
      }

      const copyBtn = target.closest("[data-copy]");
      if (copyBtn) {
        window.copyText(
          copyBtn.getAttribute("data-copy") || "",
          copyBtn.getAttribute("data-copy-label") || "",
        );
        return;
      }

      const actBtn = target.closest("[data-action]");
      if (!actBtn) return;
      const action = actBtn.getAttribute("data-action");
      const id = actBtn.getAttribute("data-id") || "";
      if (action === "adopt") {
        window.adoptInstance(id);
      } else if (action === "force-kill") {
        window.forceKill(id);
      } else if (action === "edit-account") {
        window.openEdit(id);
      } else if (action === "edit-drive") {
        window.openEditDrive(id);
      } else if (action === "toggle-drive-mode") {
        window.toggleDriveMode(id, actBtn.getAttribute("data-mode") || "rw");
      } else if (action === "delete-drive") {
        window.deleteDrive(id, actBtn.getAttribute("data-label") || "");
      } else if (action === "reset-filters") {
        window.resetLaneFilters();
      }
    });

    // Keyboard Arrow / Home / End navigation for all role="tablist" containers
    function bindTablistKeyboard(selector, onSelect) {
      document.querySelectorAll(selector).forEach((tablist) => {
        tablist.addEventListener("keydown", (ev) => {
          const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
          const idx = tabs.indexOf(document.activeElement);
          if (idx < 0 || !tabs.length) return;
          let nextIdx = -1;
          if (ev.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
          else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
          else if (ev.key === "Home") nextIdx = 0;
          else if (ev.key === "End") nextIdx = tabs.length - 1;
          if (nextIdx >= 0) {
            ev.preventDefault();
            onSelect(tabs[nextIdx]);
            tabs[nextIdx].focus();
          }
        });
      });
    }

    window.adoptInstance = async function(instanceId) {
      const ownerAgent = prompt("输入归属 Agent 或使用者名称：");
      if (!ownerAgent || !ownerAgent.trim()) return;
      const taskTitle = prompt("任务说明（选填）：") || "";
      try {
        await apiFetch("/api/instances/" + encodeURIComponent(instanceId) + "/adopt", {
          method: "POST",
          body: JSON.stringify({
            owner_agent: ownerAgent.trim(),
            task_title: taskTitle.trim() || undefined,
          }),
        });
        toast("已登记归属为 " + ownerAgent.trim());
        await loadAll();
      } catch (err) {
        toast("认领失败：" + err.message);
      }
    };

    window.forceKill = async function(instanceId) {
      if (!confirm("确认强制释放实例 " + instanceId + "？")) return;
      try {
        const res = await apiFetch("/api/instances/" + encodeURIComponent(instanceId) + "/force-terminate", {
          method: "POST",
          body: JSON.stringify({ reason: "dashboard_force_terminate" }),
        });
        toast(res.verified_removed ? "已释放实例并回收槽位" : ("警告：" + (res.warning || "释放未确认")));
        await loadAll();
      } catch (err) {
        toast("释放失败：" + err.message);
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

    // Auth login & disconnect
    function submitLogin() {
      const inp = document.getElementById("tokenInput");
      const v = inp ? inp.value.trim() : "";
      if (!v) {
        setLoginError("请输入管理员 Token");
        if (inp) inp.focus();
        return;
      }
      setLoginError("");
      loadAll({ candidateToken: v, fromLogin: true });
    }

    const loginForm = document.getElementById("loginForm");
    if (loginForm) {
      loginForm.addEventListener("submit", (ev) => {
        ev.preventDefault();
        submitLogin();
      });
    }

    const toggleTokenVisBtn = document.getElementById("toggleTokenVisBtn");
    if (toggleTokenVisBtn) {
      toggleTokenVisBtn.onclick = () => {
        const inp = document.getElementById("tokenInput");
        if (!inp) return;
        const show = inp.type === "password";
        inp.type = show ? "text" : "password";
        toggleTokenVisBtn.textContent = show ? "隐藏" : "显示";
      };
    }

    const disconnectBtn = document.getElementById("disconnectBtn");
    if (disconnectBtn) {
      disconnectBtn.onclick = () => {
        loadSeq += 1;
        localStorage.removeItem(TOKEN_KEY);
        stopAutoRefresh();
        resetAccountOauthState({ clearBatch: true });
        resetDriveOauthState({ clearBatch: true });
        closeAllModals();
        currentData = null;
        activeLaneFilter = "all";
        laneSearchQuery = "";
        const searchInp = document.getElementById("laneSearchInput");
        if (searchInp) searchInp.value = "";
        document.querySelectorAll(".filter-chip[data-lane-filter]").forEach((b) => {
          const isAll = b.getAttribute("data-lane-filter") === "all";
          b.classList.toggle("active", isAll);
          b.setAttribute("aria-pressed", isAll ? "true" : "false");
        });
        const tokInp = document.getElementById("tokenInput");
        if (tokInp) {
          tokInp.value = "";
          tokInp.type = "password";
        }
        if (toggleTokenVisBtn) toggleTokenVisBtn.textContent = "显示";
        setLoginError("");
        setAuthState("unauthenticated");
        if (tokInp) tokInp.focus();
        toast("已断开连接");
      };
    }

    // Main 3-tab & Audit 3-sub-tab switching
    document.querySelectorAll(".main-tab[data-main-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setActiveMainTab(btn.getAttribute("data-main-tab") || "accounts");
      });
    });
    bindTablistKeyboard(".main-tabs[role='tablist']", (tabEl) => {
      setActiveMainTab(tabEl.getAttribute("data-main-tab") || "accounts");
    });

    document.querySelectorAll(".sub-tab[data-audit-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setActiveAuditTab(btn.getAttribute("data-audit-tab") || "drive-logs");
      });
    });
    bindTablistKeyboard(".sub-tabs[role='tablist']", (tabEl) => {
      setActiveAuditTab(tabEl.getAttribute("data-audit-tab") || "drive-logs");
    });

    // Lane filters
    document.querySelectorAll(".filter-chip[data-lane-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeLaneFilter = btn.getAttribute("data-lane-filter") || "all";
        document.querySelectorAll(".filter-chip[data-lane-filter]").forEach((b) => {
          const isActive = b === btn;
          b.classList.toggle("active", isActive);
          b.setAttribute("aria-pressed", isActive ? "true" : "false");
        });
        if (currentData) renderLanes(currentData.accounts || []);
      });
    });

    const laneSearchInput = document.getElementById("laneSearchInput");
    if (laneSearchInput) {
      laneSearchInput.addEventListener("input", (ev) => {
        laneSearchQuery = ev.target.value.trim();
        if (currentData) renderLanes(currentData.accounts || []);
      });
    }

    const refreshBtn = document.getElementById("refreshBtn");
    if (refreshBtn) refreshBtn.onclick = () => loadAll();

    const reconcileBtn = document.getElementById("reconcileBtn");
    if (reconcileBtn) {
      reconcileBtn.onclick = async () => {
        if (!requireTokenOrPrompt("立即对账")) return;
        try {
          const rep = await apiFetch("/api/reconcile", { method: "POST", body: "{}" });
          toast("对账完成：检查 " + rep.accounts_checked + " 个账号，发现 " + rep.total_discovered_orphans + " 个外部实例");
          await loadAll();
        } catch (err) {
          toast("对账失败：" + err.message);
        }
      };
    }

    const paidFallbackToggle = document.getElementById("paidFallbackToggle");
    if (paidFallbackToggle) {
      paidFallbackToggle.onchange = async (ev) => {
        if (!requireTokenOrPrompt("更新付费溢出开关")) {
          ev.target.checked = !ev.target.checked;
          return;
        }
        try {
          await apiFetch("/api/settings", {
            method: "PATCH",
            body: JSON.stringify({ small_task_allow_paid_fallback: ev.target.checked }),
          });
          toast("付费溢出开关已更新");
          await loadAll();
        } catch (err) {
          toast("更新失败：" + err.message);
          ev.target.checked = !ev.target.checked;
        }
      };
    }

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
        toast("已保存");
        await loadAll();
      } catch (err) {
        toast("保存失败：" + err.message);
      }
    };

    document.getElementById("clearCooldownModalBtn").onclick = async () => {
      const id = document.getElementById("editAccountId").value;
      try {
        await apiFetch("/api/accounts/" + encodeURIComponent(id) + "/clear-cooldown", { method: "POST" });
        document.getElementById("editModal").close();
        toast("冷却已清除");
        await loadAll();
      } catch (err) {
        toast("清除失败：" + err.message);
      }
    };

    // Account import modal tabs & OAuth lifecycle
    let currentHealth = null;
    let activeOauthSessionId = null;
    let oauthFlowGen = 0;
    let oauthPollTimer = null;
    let oauthPollInFlight = false;
    const importedThisBatch = [];

    function stopOauthPolling() {
      if (oauthPollTimer) {
        clearInterval(oauthPollTimer);
        oauthPollTimer = null;
      }
      oauthPollInFlight = false;
    }

    function resetAccountOauthState(opts = {}) {
      oauthFlowGen += 1;
      stopOauthPolling();
      activeOauthSessionId = null;
      const linkBox = document.getElementById("oauthLinkBox");
      if (linkBox) linkBox.style.display = "none";
      const codeStep = document.getElementById("oauthCodeStep");
      if (codeStep) codeStep.style.display = "none";
      const urlOut = document.getElementById("oauthUrlOutput");
      if (urlOut) urlOut.value = "";
      const codeInp = document.getElementById("oauthCodeInput");
      if (codeInp) codeInp.value = "";
      const pollPill = document.getElementById("oauthPollStatus");
      if (pollPill) {
        pollPill.textContent = "等待授权";
        pollPill.className = "pill warn wrap";
      }
      const genBtn = document.getElementById("oauthGenerateBtn");
      if (genBtn) genBtn.disabled = false;
      const subBtn = document.getElementById("submitOauthCodeBtn");
      if (subBtn) subBtn.disabled = false;
      if (opts.clearBatch) {
        importedThisBatch.length = 0;
        renderImportedBatchLog();
      }
      updateOauthStep2Text();
    }

    function updateOauthStep2Text() {
      const step2 = document.getElementById("oauthStep2");
      if (!step2) return;
      const flowSel = document.getElementById("oauthFlowSelect");
      const chosen = flowSel ? flowSel.value : "";
      const isAuto =
        chosen === "web_callback" ||
        (!chosen && !!currentHealth?.oauth_web_enabled);
      step2.textContent = isAuto
        ? "浏览器授权成功后自动完成导入"
        : "粘贴授权码完成导入";
    }

    function setAccountImportTab(tab) {
      document.querySelectorAll(".modal-tab[data-account-import-tab]").forEach((btn) => {
        const isActive = btn.getAttribute("data-account-import-tab") === tab;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", isActive ? "true" : "false");
        btn.setAttribute("tabindex", isActive ? "0" : "-1");
      });
      const oauthPane = document.getElementById("addAccountOauthPane");
      const manualPane = document.getElementById("addAccountManualPane");
      if (oauthPane) oauthPane.hidden = tab !== "oauth";
      if (manualPane) manualPane.hidden = tab !== "manual";
    }

    document.querySelectorAll(".modal-tab[data-account-import-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setAccountImportTab(btn.getAttribute("data-account-import-tab") || "oauth");
      });
    });
    bindTablistKeyboard("#addModal .modal-tabs[role='tablist']", (tabEl) => {
      setAccountImportTab(tabEl.getAttribute("data-account-import-tab") || "oauth");
    });

    const addModalEl = document.getElementById("addModal");
    if (addModalEl) {
      addModalEl.addEventListener("close", () => {
        resetAccountOauthState();
        hideFloatingTooltip();
      });
    }

    window.closeImportModal = function() {
      document.getElementById("addModal").close();
    };

    const copyCliAccountCmdBtn = document.getElementById("copyCliAccountCmdBtn");
    if (copyCliAccountCmdBtn) {
      copyCliAccountCmdBtn.onclick = () => {
        const codeEl = document.getElementById("cliAccountCmd");
        if (codeEl) window.copyText(codeEl.textContent.trim(), "CLI 命令");
      };
    }

    function renderImportedBatchLog() {
      const box = document.getElementById("oauthImportedLog");
      if (!box) return;
      if (!importedThisBatch.length) {
        box.style.display = "none";
        box.innerHTML = "";
        return;
      }
      box.style.display = "block";
      box.innerHTML =
        '<div style="font-weight:600;margin-bottom:4px;color:var(--green);">本次已导入：</div>' +
        importedThisBatch
          .map(
            (item) =>
              '<div style="padding:5px 9px;margin-top:4px;border-radius:6px;background:var(--bg-subtle);border:1px solid var(--border-subtle);">' +
              "✓ <strong>" + esc(item.label) + "</strong> (" + esc(item.email) + ") " +
              '<span class="pill ' + (item.tier === "paid" ? "paid" : "free") + '">' + (item.tier === "paid" ? "Paid" : "Free") + "</span>" +
              "</div>",
          )
          .join("");
    }

    function updateOauthModeIndicator(health) {
      currentHealth = health;
      const colabBadge = document.getElementById("oauthModeBadge");
      if (colabBadge) {
        if (health.oauth_web_enabled) {
          colabBadge.textContent = "自动回调";
          colabBadge.className = "pill healthy";
        } else if (health.oauth_public_code_enabled) {
          colabBadge.textContent = "授权码模式";
          colabBadge.className = "pill healthy";
        } else {
          colabBadge.textContent = "未配置 OAuth";
          colabBadge.className = "pill danger";
        }
      }
      const driveBadge = document.getElementById("driveOauthModeBadge");
      if (driveBadge) {
        if (health.drive_oauth_web_enabled) {
          driveBadge.textContent = "自动回调";
          driveBadge.className = "pill healthy";
        } else if (health.drive_oauth_gcloud_enabled) {
          driveBadge.textContent = "授权码模式";
          driveBadge.className = "pill healthy";
        } else if (health.drive_oauth_rclone_enabled) {
          driveBadge.textContent = "Rclone 模式";
          driveBadge.className = "pill healthy";
        } else {
          driveBadge.textContent = "未配置 OAuth";
          driveBadge.className = "pill danger";
        }
      }
      updateOauthStep2Text();
      updateDriveOauthStep2Text();
    }

    document.getElementById("oauthFlowSelect").onchange = () => {
      updateOauthStep2Text();
    };

    document.getElementById("oauthTier").onchange = (ev) => {
      const isPaid = ev.target.value === "paid";
      document.getElementById("oauthMaxCpu").value = isPaid ? 4 : 2;
      document.getElementById("oauthMaxGpu").value = isPaid ? 2 : 1;
      document.getElementById("oauthFloor").value = isPaid ? 10 : 0;
    };

    document.getElementById("addAccountBtn").onclick = () => {
      if (!requireTokenOrPrompt("导入账号")) return;
      if (currentHealth) updateOauthModeIndicator(currentHealth);
      resetAccountOauthState();
      setAccountImportTab("oauth");
      const adv = document.getElementById("accountOauthAdv");
      if (adv) adv.open = false;
      document.getElementById("addModal").showModal();
    };

    // Drive import modal tabs, segmented RO/RW, & OAuth lifecycle
    let activeDriveImportTab = "oauth";
    let activeDriveOauthSessionId = null;
    let driveOauthFlowGen = 0;
    let driveOauthPollTimer = null;
    let driveOauthPollInFlight = false;
    let editDriveOriginalAccountId = "";
    const importedDrivesThisBatch = [];

    function stopDriveOauthPolling() {
      if (driveOauthPollTimer) {
        clearInterval(driveOauthPollTimer);
        driveOauthPollTimer = null;
      }
      driveOauthPollInFlight = false;
    }

    function resetDriveOauthState(opts = {}) {
      driveOauthFlowGen += 1;
      stopDriveOauthPolling();
      activeDriveOauthSessionId = null;
      const linkBox = document.getElementById("driveOauthLinkBox");
      if (linkBox) linkBox.style.display = "none";
      const codeStep = document.getElementById("driveOauthCodeStep");
      if (codeStep) codeStep.style.display = "none";
      const urlOut = document.getElementById("driveOauthUrlOutput");
      if (urlOut) urlOut.value = "";
      const codeInp = document.getElementById("driveOauthCodeInput");
      if (codeInp) codeInp.value = "";
      const pollPill = document.getElementById("driveOauthPollStatus");
      if (pollPill) {
        pollPill.textContent = "等待授权";
        pollPill.className = "pill warn wrap";
      }
      const genBtn = document.getElementById("driveOauthGenerateBtn");
      if (genBtn) genBtn.disabled = false;
      const subBtn = document.getElementById("submitDriveOauthCodeBtn");
      if (subBtn) subBtn.disabled = false;
      if (opts.clearBatch) {
        importedDrivesThisBatch.length = 0;
        renderImportedDrivesBatchLog();
      }
      updateDriveOauthStep2Text();
    }

    function updateDriveOauthStep2Text() {
      const step2 = document.getElementById("driveOauthStep2");
      if (!step2) return;
      const flowSel = document.getElementById("driveOauthFlowSelect");
      const chosen = flowSel ? flowSel.value : "";
      const isAuto =
        chosen === "web_callback" ||
        (!chosen && !!currentHealth?.drive_oauth_web_enabled);
      step2.textContent = isAuto
        ? "浏览器授权成功后自动完成导入"
        : "粘贴授权码完成导入";
    }

    const addDriveModalEl = document.getElementById("addDriveModal");
    if (addDriveModalEl) {
      addDriveModalEl.addEventListener("close", () => {
        resetDriveOauthState();
        hideFloatingTooltip();
      });
    }

    const editModalEl = document.getElementById("editModal");
    if (editModalEl) {
      editModalEl.addEventListener("close", hideFloatingTooltip);
    }
    const editDriveModalEl = document.getElementById("editDriveModal");
    if (editDriveModalEl) {
      editDriveModalEl.addEventListener("close", hideFloatingTooltip);
    }

    window.closeDriveImportModal = function() {
      document.getElementById("addDriveModal").close();
    };

    function setDriveImportTab(tab) {
      activeDriveImportTab = tab;
      document.querySelectorAll(".modal-tab[data-drive-import-tab]").forEach((btn) => {
        const isActive = btn.getAttribute("data-drive-import-tab") === tab;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", isActive ? "true" : "false");
        btn.setAttribute("tabindex", isActive ? "0" : "-1");
      });
      const oauthPane = document.getElementById("driveOauthPane");
      const manualPane = document.getElementById("driveManualPane");
      const manualActions = document.getElementById("driveManualActions");
      if (oauthPane) oauthPane.hidden = tab !== "oauth";
      if (manualPane) manualPane.hidden = tab !== "manual";
      if (manualActions) manualActions.hidden = tab !== "manual";
      document.querySelectorAll("#driveAdvConfig [data-drive-tab-only='oauth']").forEach((el) => {
        el.hidden = tab !== "oauth";
      });
      updateStrictRoVisibility();
      updateAuthRcloneCommand();
    }

    document.querySelectorAll(".modal-tab[data-drive-import-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setDriveImportTab(btn.getAttribute("data-drive-import-tab") || "oauth");
      });
    });
    bindTablistKeyboard("#addDriveModal .modal-tabs[role='tablist']", (tabEl) => {
      setDriveImportTab(tabEl.getAttribute("data-drive-import-tab") || "oauth");
    });

    function syncDriveAccessModeButtons(mode) {
      const hidden = document.getElementById("driveOauthAccessMode");
      if (hidden) hidden.value = mode;
      document.querySelectorAll(".segmented-btn[data-drive-mode]").forEach((btn) => {
        const isActive = btn.getAttribute("data-drive-mode") === mode;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      });
      updateStrictRoVisibility();
      updateAuthRcloneCommand();
    }

    document.querySelectorAll(".segmented-btn[data-drive-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        syncDriveAccessModeButtons(btn.getAttribute("data-drive-mode") || "rw");
      });
    });

    function syncEditDriveAccessModeButtons(mode) {
      const hidden = document.getElementById("editDrvAccessMode");
      if (hidden) hidden.value = mode;
      document.querySelectorAll(".segmented-btn[data-edit-drive-mode]").forEach((btn) => {
        const isActive = btn.getAttribute("data-edit-drive-mode") === mode;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      });
    }

    document.querySelectorAll(".segmented-btn[data-edit-drive-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        syncEditDriveAccessModeButtons(btn.getAttribute("data-edit-drive-mode") || "rw");
      });
    });

    function renderImportedDrivesBatchLog() {
      const box = document.getElementById("driveOauthImportedLog");
      if (!box) return;
      if (!importedDrivesThisBatch.length) {
        box.style.display = "none";
        box.innerHTML = "";
        return;
      }
      box.style.display = "block";
      box.innerHTML =
        '<div style="font-weight:600;margin-bottom:4px;color:var(--green);">本次已导入：</div>' +
        importedDrivesThisBatch
          .map(
            (item) =>
              '<div style="padding:5px 9px;margin-top:4px;border-radius:6px;background:var(--bg-subtle);border:1px solid var(--border-subtle);">' +
              "✓ <strong>" + esc(item.label) + "</strong> (<code>" + esc(item.name) + "</code> · " + esc(item.email || "-") + ") " +
              '<span class="pill ' + (item.access_mode === "rw" ? "rw" : "ro") + '">' +
              (item.access_mode === "rw" ? "RW" : "RO") +
              "</span>" +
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
      "driveOauthStrictRoScope", "driveOauthPurpose",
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
      window.copyText(document.getElementById("authRcloneCmdOutput").value, "CLI 命令");
    };

    function updateStrictRoVisibility() {
      const wrap = document.getElementById("driveOauthStrictRoWrap");
      const mode = document.getElementById("driveOauthAccessMode").value;
      const selectedFlow =
        document.getElementById("driveOauthFlowSelect").value || currentHealth?.drive_oauth_default_mode;
      const supportsStrictRo =
        activeDriveImportTab === "manual" || selectedFlow !== "gcloud_sdk_code";
      const show = mode === "ro" && supportsStrictRo;
      if (wrap) wrap.style.display = show ? "flex" : "none";
      if (!show) {
        document.getElementById("driveOauthStrictRoScope").checked = false;
      }
    }

    document.getElementById("driveOauthFlowSelect").onchange = () => {
      updateStrictRoVisibility();
      updateDriveOauthStep2Text();
      updateAuthRcloneCommand();
    };

    function openAddDriveModal() {
      if (!requireTokenOrPrompt("导入网盘")) return;
      if (currentHealth) updateOauthModeIndicator(currentHealth);
      resetDriveOauthState();
      populateAccountSelect("driveOauthAccountId", "", "自动匹配 / 不绑定");
      setDriveImportTab("oauth");
      const adv = document.getElementById("driveAdvConfig");
      if (adv) adv.open = false;
      syncDriveAccessModeButtons(document.getElementById("driveOauthAccessMode").value || "rw");
      document.getElementById("addDriveModal").showModal();
    }

    document.getElementById("addDriveBtn").onclick = openAddDriveModal;

    document.getElementById("driveOauthGenerateBtn").onclick = async () => {
      const genBtn = document.getElementById("driveOauthGenerateBtn");
      const myGen = ++driveOauthFlowGen;
      stopDriveOauthPolling();
      if (genBtn) genBtn.disabled = true;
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
            priority: Number(document.getElementById("driveOauthPriority").value || 100),
            notes: document.getElementById("driveOauthNotes").value.trim(),
            flow_mode: document.getElementById("driveOauthFlowSelect").value || undefined,
          }),
        });
        if (myGen !== driveOauthFlowGen || authState !== "authenticated") return;
        activeDriveOauthSessionId = res.session_id;
        const linkBox = document.getElementById("driveOauthLinkBox");
        const urlOut = document.getElementById("driveOauthUrlOutput");
        const pollPill = document.getElementById("driveOauthPollStatus");
        const codeStep = document.getElementById("driveOauthCodeStep");
        const step2 = document.getElementById("driveOauthStep2");

        linkBox.style.display = "block";
        urlOut.value = res.authorize_url;
        document.getElementById("driveOauthCodeInput").value = "";
        if (step2) {
          step2.textContent = res.auto_callback
            ? "浏览器授权成功后自动完成导入"
            : "粘贴授权码完成导入";
        }

        if (res.auto_callback) {
          codeStep.style.display = "none";
          pollPill.textContent = "等待授权回调...";
          pollPill.className = "pill warn wrap";
          const sessionId = res.session_id;
          driveOauthPollTimer = setInterval(async () => {
            if (myGen !== driveOauthFlowGen || activeDriveOauthSessionId !== sessionId || driveOauthPollInFlight) return;
            driveOauthPollInFlight = true;
            try {
              const st = await apiFetch("/api/oauth/drive/sessions/" + encodeURIComponent(sessionId));
              if (myGen !== driveOauthFlowGen || activeDriveOauthSessionId !== sessionId) return;
              if (st.status === "completed") {
                stopDriveOauthPolling();
                activeDriveOauthSessionId = null;
                pollPill.textContent = "✓ 已导入：" + st.imported_drive_name;
                pollPill.className = "pill healthy wrap";
                importedDrivesThisBatch.push({
                  name: st.imported_drive_name,
                  label: st.imported_label,
                  email: st.imported_email,
                  access_mode: st.access_mode,
                });
                renderImportedDrivesBatchLog();
                toast("已导入网盘 " + st.imported_drive_name);
                await loadAll();
              } else if (st.status === "failed" || st.status === "expired") {
                stopDriveOauthPolling();
                activeDriveOauthSessionId = null;
                pollPill.textContent = "授权失败：" + (st.error_message || st.status);
                pollPill.className = "pill danger wrap";
              }
            } catch {
              // ignore transient poll errors
            } finally {
              driveOauthPollInFlight = false;
            }
          }, 2000);
        } else {
          codeStep.style.display = "block";
          pollPill.textContent = "等待粘贴授权码";
          pollPill.className = "pill warn wrap";
        }
        toast("授权链接已生成");
      } catch (err) {
        if (myGen === driveOauthFlowGen) {
          toast("生成授权链接失败：" + err.message);
        }
      } finally {
        if (genBtn && myGen === driveOauthFlowGen) genBtn.disabled = false;
      }
    };

    document.getElementById("copyDriveOauthUrlBtn").onclick = () => {
      window.copyText(document.getElementById("driveOauthUrlOutput").value, "授权链接");
    };
    document.getElementById("openDriveOauthUrlBtn").onclick = () => {
      const val = document.getElementById("driveOauthUrlOutput").value;
      if (val) window.open(val, "_blank", "noopener,noreferrer");
    };
    document.getElementById("nextDriveOauthBtn").onclick = () => {
      resetDriveOauthState();
      document.getElementById("driveOauthLabel").value = "";
      document.getElementById("driveOauthRemoteName").value = "";
      toast("已重置，可继续导入");
    };

    document.getElementById("submitDriveOauthCodeBtn").onclick = async () => {
      const subBtn = document.getElementById("submitDriveOauthCodeBtn");
      if (!activeDriveOauthSessionId) {
        toast("请先生成授权链接");
        return;
      }
      const code = document.getElementById("driveOauthCodeInput").value.trim();
      if (!code) {
        toast("请粘贴授权码");
        return;
      }
      const myGen = driveOauthFlowGen;
      const sessionId = activeDriveOauthSessionId;
      const pollPill = document.getElementById("driveOauthPollStatus");
      pollPill.textContent = "正在导入...";
      pollPill.className = "pill warn wrap";
      if (subBtn) subBtn.disabled = true;
      try {
        const res = await apiFetch(
          "/api/oauth/drive/sessions/" + encodeURIComponent(sessionId) + "/exchange",
          { method: "POST", body: JSON.stringify({ code }) },
        );
        if (myGen !== driveOauthFlowGen) return;
        activeDriveOauthSessionId = null;
        const drv = res.drive;
        pollPill.textContent = "✓ 已导入：" + drv.name;
        pollPill.className = "pill healthy wrap";
        document.getElementById("driveOauthCodeInput").value = "";
        importedDrivesThisBatch.push({
          name: drv.name,
          label: drv.label,
          email: drv.account_email,
          access_mode: drv.access_mode,
        });
        renderImportedDrivesBatchLog();
        toast("已导入网盘 " + drv.label);
        await loadAll();
      } catch (err) {
        if (myGen === driveOauthFlowGen) {
          pollPill.textContent = "导入失败：" + err.message;
          pollPill.className = "pill danger wrap";
          toast("导入失败：" + err.message);
        }
      } finally {
        if (subBtn && myGen === driveOauthFlowGen) subBtn.disabled = false;
      }
    };

    window.openEditDrive = function(driveId) {
      const drv = (currentData?.drives || []).find((d) => d.drive_id === driveId);
      if (!drv) return;
      editDriveOriginalAccountId = drv.account_id || "";
      document.getElementById("editDriveId").value = drv.drive_id;
      document.getElementById("editDrvLabel").value = drv.label;
      syncEditDriveAccessModeButtons(drv.access_mode || "rw");
      document.getElementById("editDrvPurpose").value = drv.purpose;
      populateAccountSelect("editDrvAccountId", editDriveOriginalAccountId, "不绑定");
      document.getElementById("editDrvBasePath").value = drv.base_path || "";
      document.getElementById("editDrvPriority").value = drv.priority;
      document.getElementById("editDrvNotes").value = drv.notes || "";
      document.getElementById("editDrvIni").value = "";
      document.getElementById("editDrvEnabled").checked = !!drv.enabled;
      const adv = document.getElementById("editDriveAdv");
      if (adv) adv.open = false;
      document.getElementById("editDriveModal").showModal();
    };

    window.toggleDriveMode = async function(driveId, nextMode) {
      try {
        await apiFetch("/api/drives/" + encodeURIComponent(driveId), {
          method: "PATCH",
          body: JSON.stringify({ access_mode: nextMode }),
        });
        toast("权限已切换为 " + nextMode.toUpperCase());
        await loadAll();
      } catch (err) {
        toast("切换失败：" + err.message);
      }
    };

    window.deleteDrive = async function(driveId, label) {
      if (!confirm("确认删除网盘「" + label + "」？")) return;
      try {
        await apiFetch("/api/drives/" + encodeURIComponent(driveId), { method: "DELETE" });
        toast("网盘已删除");
        await loadAll();
      } catch (err) {
        toast("删除失败：" + err.message);
      }
    };

    document.getElementById("addDriveForm").onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        const res = await apiFetch("/api/drives", {
          method: "POST",
          body: JSON.stringify({
            rclone_conf_ini: document.getElementById("drvIniInput").value,
            access_mode: document.getElementById("driveOauthAccessMode").value,
            purpose: document.getElementById("driveOauthPurpose").value,
            account_id: document.getElementById("driveOauthAccountId").value || null,
            label: document.getElementById("driveOauthLabel").value.trim() || undefined,
            base_path: document.getElementById("driveOauthBasePath").value.trim() || null,
            priority: Number(document.getElementById("driveOauthPriority").value || 100),
            notes: document.getElementById("driveOauthNotes").value.trim(),
          }),
        });
        document.getElementById("drvIniInput").value = "";
        document.getElementById("driveOauthLabel").value = "";
        document.getElementById("driveOauthNotes").value = "";
        document.getElementById("addDriveModal").close();
        toast("已导入 " + (res.imported_count || 1) + " 个网盘");
        await loadAll();
      } catch (err) {
        toast("导入失败：" + err.message);
      }
    };

    document.getElementById("editDriveForm").onsubmit = async (ev) => {
      ev.preventDefault();
      const driveId = document.getElementById("editDriveId").value;
      const newIni = document.getElementById("editDrvIni").value.trim();
      const nextAccountId = document.getElementById("editDrvAccountId").value || "";
      const body = {
        label: document.getElementById("editDrvLabel").value.trim(),
        access_mode: document.getElementById("editDrvAccessMode").value,
        purpose: document.getElementById("editDrvPurpose").value,
        base_path: document.getElementById("editDrvBasePath").value.trim() || null,
        priority: Number(document.getElementById("editDrvPriority").value),
        notes: document.getElementById("editDrvNotes").value,
        enabled: document.getElementById("editDrvEnabled").checked,
      };
      if (nextAccountId !== editDriveOriginalAccountId) {
        body.account_id = nextAccountId || null;
      }
      if (newIni) body.rclone_conf_ini = newIni;
      try {
        await apiFetch("/api/drives/" + encodeURIComponent(driveId), {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        document.getElementById("editDriveModal").close();
        toast("已保存");
        await loadAll();
      } catch (err) {
        toast("保存失败：" + err.message);
      }
    };

    document.getElementById("oauthGenerateBtn").onclick = async () => {
      const genBtn = document.getElementById("oauthGenerateBtn");
      const myGen = ++oauthFlowGen;
      stopOauthPolling();
      if (genBtn) genBtn.disabled = true;
      try {
        const res = await apiFetch("/api/oauth/google/start", {
          method: "POST",
          body: JSON.stringify({
            tier: document.getElementById("oauthTier").value,
            label: document.getElementById("oauthLabel").value.trim(),
            max_cpu_slots: Number(document.getElementById("oauthMaxCpu").value || 2),
            max_gpu_slots: Number(document.getElementById("oauthMaxGpu").value || 1),
            ccu_reserve_floor: Number(document.getElementById("oauthFloor").value || 0),
            quota_project: document.getElementById("oauthQuotaProject").value.trim() || null,
            flow_mode: document.getElementById("oauthFlowSelect").value || undefined,
          }),
        });
        if (myGen !== oauthFlowGen || authState !== "authenticated") return;
        activeOauthSessionId = res.session_id;
        const linkBox = document.getElementById("oauthLinkBox");
        const urlOut = document.getElementById("oauthUrlOutput");
        const pollPill = document.getElementById("oauthPollStatus");
        const codeStep = document.getElementById("oauthCodeStep");
        const step2 = document.getElementById("oauthStep2");

        linkBox.style.display = "block";
        urlOut.value = res.authorize_url;
        document.getElementById("oauthCodeInput").value = "";
        if (step2) {
          step2.textContent = res.auto_callback
            ? "浏览器授权成功后自动完成导入"
            : "粘贴授权码完成导入";
        }

        if (res.auto_callback) {
          codeStep.style.display = "none";
          pollPill.textContent = "等待授权回调...";
          pollPill.className = "pill warn wrap";
          const sessionId = res.session_id;
          oauthPollTimer = setInterval(async () => {
            if (myGen !== oauthFlowGen || activeOauthSessionId !== sessionId || oauthPollInFlight) return;
            oauthPollInFlight = true;
            try {
              const st = await apiFetch("/api/oauth/google/sessions/" + encodeURIComponent(sessionId));
              if (myGen !== oauthFlowGen || activeOauthSessionId !== sessionId) return;
              if (st.status === "completed") {
                stopOauthPolling();
                activeOauthSessionId = null;
                pollPill.textContent = "✓ 已导入：" + st.imported_email;
                pollPill.className = "pill healthy wrap";
                await loadAll();
                if (myGen !== oauthFlowGen) return;
                const matched = (currentData?.accounts || []).find(
                  (a) => a.email === st.imported_email,
                );
                importedThisBatch.push({
                  email: st.imported_email,
                  label: st.imported_label,
                  tier: matched ? matched.tier : document.getElementById("oauthTier").value,
                });
                renderImportedBatchLog();
                toast("已导入账号 " + st.imported_email);
              } else if (st.status === "failed" || st.status === "expired") {
                stopOauthPolling();
                activeOauthSessionId = null;
                pollPill.textContent = "授权失败：" + (st.error_message || st.status);
                pollPill.className = "pill danger wrap";
              }
            } catch {
              // ignore transient poll errors
            } finally {
              oauthPollInFlight = false;
            }
          }, 2000);
        } else {
          codeStep.style.display = "block";
          pollPill.textContent = "等待粘贴授权码";
          pollPill.className = "pill warn wrap";
        }
        toast("授权链接已生成");
      } catch (err) {
        if (myGen === oauthFlowGen) {
          toast("生成授权链接失败：" + err.message);
        }
      } finally {
        if (genBtn && myGen === oauthFlowGen) genBtn.disabled = false;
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
      resetAccountOauthState();
      document.getElementById("oauthLabel").value = "";
      toast("已重置，可继续导入");
    };

    document.getElementById("submitOauthCodeBtn").onclick = async () => {
      const subBtn = document.getElementById("submitOauthCodeBtn");
      if (!activeOauthSessionId) {
        toast("请先生成授权链接");
        return;
      }
      const code = document.getElementById("oauthCodeInput").value.trim();
      if (!code) {
        toast("请粘贴授权码");
        return;
      }
      const myGen = oauthFlowGen;
      const sessionId = activeOauthSessionId;
      const pollPill = document.getElementById("oauthPollStatus");
      pollPill.textContent = "正在导入...";
      pollPill.className = "pill warn wrap";
      if (subBtn) subBtn.disabled = true;
      try {
        const res = await apiFetch(
          "/api/oauth/google/sessions/" + encodeURIComponent(sessionId) + "/exchange",
          { method: "POST", body: JSON.stringify({ code }) },
        );
        if (myGen !== oauthFlowGen) return;
        activeOauthSessionId = null;
        const acct = res.account;
        pollPill.textContent = "✓ 已导入：" + acct.email;
        pollPill.className = "pill healthy wrap";
        document.getElementById("oauthCodeInput").value = "";
        importedThisBatch.push({
          email: acct.email,
          label: acct.label,
          tier: acct.tier,
        });
        renderImportedBatchLog();
        toast("已导入账号 " + acct.email);
        await loadAll();
      } catch (err) {
        if (myGen === oauthFlowGen) {
          pollPill.textContent = "导入失败：" + err.message;
          pollPill.className = "pill danger wrap";
          toast("导入失败：" + err.message);
        }
      } finally {
        if (subBtn && myGen === oauthFlowGen) subBtn.disabled = false;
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
        toast("账号已导入");
        await loadAll();
      } catch (err) {
        toast("导入失败：" + err.message);
      }
    };

    // Theme switching
    function syncThemeButtonLabel(theme) {
      const btn = document.getElementById("themeBtn");
      if (btn) {
        btn.textContent = theme === "dark" ? "☀ 暖纸" : "☾ 夜印";
      }
    }

    document.getElementById("themeBtn").onclick = () => {
      const html = document.documentElement;
      const next = html.getAttribute("data-theme") === "dark" ? "light" : "dark";
      html.setAttribute("data-theme", next);
      localStorage.setItem(THEME_KEY, next);
      syncThemeButtonLabel(next);
    };

    // Boot
    const savedTheme = localStorage.getItem(THEME_KEY) || "light";
    document.documentElement.setAttribute("data-theme", savedTheme);
    syncThemeButtonLabel(savedTheme);
    setActiveMainTab("accounts");
    setActiveAuditTab("drive-logs");
    const savedTok = getToken();
    const tokInp = document.getElementById("tokenInput");
    if (tokInp) tokInp.value = savedTok;
    loadAll();
`;
