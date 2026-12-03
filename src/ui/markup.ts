export const DASHBOARD_MARKUP = `
  <header>
    <div class="brand">
      <div class="brand-mark" aria-hidden="true"></div>
      <h1>Colab Pool</h1>
      <span id="providerBadge" class="pill">连接中</span>
    </div>
    <div class="controls">
      <div id="connStatusWrap" class="conn-pill auth-only">
        <span class="status-dot" aria-hidden="true"></span>
        <span>已连接</span>
        <button type="button" id="disconnectBtn" class="conn-disconnect">断开</button>
      </div>
      <button type="button" id="reconcileBtn" class="auth-only">立即对账</button>
      <button type="button" id="refreshBtn" class="auth-only">刷新</button>
      <button type="button" id="themeBtn" class="btn-ghost" title="切换暖纸 / 夜印主题">☾ 夜印</button>
    </div>
  </header>

  <main>
    <!-- Unauthenticated Centered Login Gate -->
    <section id="authGate" class="auth-gate" aria-label="管理员登录">
      <div class="login-card">
        <div class="login-head">
          <div class="brand-mark" aria-hidden="true"></div>
          <h2>Colab Pool 控制台</h2>
          <p>输入管理员令牌以查看算力状态与管理网盘</p>
        </div>
        <form id="loginForm" class="login-form">
          <div class="login-input-row">
            <input id="tokenInput" type="password" autocomplete="off" aria-label="管理员 Token" placeholder="粘贴管理员 Token" />
            <button type="button" id="toggleTokenVisBtn" class="sm" title="显示或隐藏令牌">显示</button>
          </div>
          <div id="loginError" class="login-error" role="alert" aria-live="assertive"></div>
          <button type="submit" id="saveTokenBtn" class="primary login-submit">连接控制台</button>
        </form>
        <p class="login-hint">令牌仅保存在当前浏览器本地</p>
      </div>
    </section>

    <!-- Authenticated Console Workspace -->
    <div id="consoleWorkspace">
      <div id="orphanBanner" class="orphan-banner" role="alert" aria-live="polite" hidden>
        <div class="orphan-banner-head">
          <span>⚠ 发现外部运行中实例</span>
          <button type="button" class="tip-trigger" aria-label="外部运行中实例说明" data-tip="未在 MCP 登记但在 Colab 运行的外部实例，已计入对应账号 CPU/GPU 槽位，可认领归属或强制释放。"><span class="tip-dot" aria-hidden="true">?</span></button>
        </div>
        <div id="orphanList"></div>
      </div>

      <!-- Compact 4-Cell KPI Strip -->
      <section class="kpi-strip" aria-label="算力概览">
        <div class="kpi-cell">
          <div class="kpi-label">总账号</div>
          <div id="kpiAccounts" class="kpi-value">-</div>
          <div id="kpiAccountsSub" class="kpi-meta">-</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">
            <span>总 CCU</span>
            <button type="button" class="tip-trigger" aria-label="CCU 结算说明" data-tip="所有 Paid 账号剩余算力点总和，每次任务释放后自动结算更新。"><span class="tip-dot" aria-hidden="true">?</span></button>
          </div>
          <div id="kpiCcu" class="kpi-value cobalt">-</div>
          <div id="kpiCcuSub" class="kpi-meta">Paid 可用余额</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">运行中槽位</div>
          <div id="kpiInstances" class="kpi-value coral">-</div>
          <div id="kpiInstancesSub" class="kpi-meta">-</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">网盘数</div>
          <div id="kpiDrives" class="kpi-value">-</div>
          <div id="kpiDrivesSub" class="kpi-meta">-</div>
        </div>
      </section>

      <!-- Main 3-Tab Navigation -->
      <div class="main-tabs-bar">
        <nav class="main-tabs" role="tablist" aria-label="主功能分页">
          <button type="button" id="mainTabAccounts" class="main-tab active" role="tab" aria-selected="true" aria-controls="tabPanelAccounts" tabindex="0" data-main-tab="accounts">
            <span>算力账号</span>
            <span id="tabAccountsCount" class="tab-count">0</span>
          </button>
          <button type="button" id="mainTabDrives" class="main-tab" role="tab" aria-selected="false" aria-controls="tabPanelDrives" tabindex="-1" data-main-tab="drives">
            <span>Rclone 网盘</span>
            <span id="tabDrivesCount" class="tab-count">0</span>
          </button>
          <button type="button" id="mainTabAudit" class="main-tab" role="tab" aria-selected="false" aria-controls="tabPanelAudit" tabindex="-1" data-main-tab="audit">
            <span>审计日志</span>
            <span id="tabAuditCount" class="tab-count">0</span>
          </button>
        </nav>
        <span id="lastUpdated" class="last-updated"></span>
      </div>

      <!-- Tab 1: Accounts -->
      <section id="tabPanelAccounts" class="tab-panel" role="tabpanel" aria-labelledby="mainTabAccounts">
        <div class="tab-toolbar">
          <div class="filter-bar" role="group" aria-label="账号筛选">
            <button type="button" class="filter-chip active" aria-pressed="true" data-lane-filter="all">全部</button>
            <button type="button" class="filter-chip" aria-pressed="false" data-lane-filter="paid">Paid</button>
            <button type="button" class="filter-chip" aria-pressed="false" data-lane-filter="free">Free</button>
            <button type="button" class="filter-chip" aria-pressed="false" data-lane-filter="active">运行中</button>
            <button type="button" class="filter-chip" aria-pressed="false" data-lane-filter="alert">冷却/异常</button>
            <input id="laneSearchInput" class="search-input" type="search" aria-label="搜索账号、邮箱或任务" placeholder="搜索账号、邮箱或任务..." />
          </div>
          <div class="toolbar-right">
            <div class="overflow-switch">
              <label for="paidFallbackToggle">
                <input id="paidFallbackToggle" class="toggle-input" type="checkbox" />
                <span>付费溢出</span>
              </label>
              <button type="button" class="tip-trigger" aria-label="付费溢出说明" data-tip="开启后，Free 池满载时允许小任务溢出至 Paid 标准 CPU，严禁升级 GPU；关闭则直接报错。"><span class="tip-dot" aria-hidden="true">?</span></button>
            </div>
            <button type="button" id="addAccountBtn" class="primary">+ 导入账号</button>
          </div>
        </div>
        <div id="lanesGrid" class="lanes"></div>
      </section>

      <!-- Tab 2: Rclone Drives -->
      <section id="tabPanelDrives" class="tab-panel" role="tabpanel" aria-labelledby="mainTabDrives" hidden>
        <div class="tab-toolbar">
          <span style="font-size:13px;color:var(--muted);">集中管理备份归档、数据中转与只读数据集网盘</span>
          <div class="toolbar-right">
            <button type="button" id="addDriveBtn" class="primary">+ 导入网盘</button>
          </div>
        </div>
        <div id="drivesGrid" class="drives-grid"></div>
      </section>

      <!-- Tab 3: Audit Logs (with 3 sub-tabs) -->
      <section id="tabPanelAudit" class="tab-panel" role="tabpanel" aria-labelledby="mainTabAudit" hidden>
        <div class="sub-tabs" role="tablist" aria-label="审计日志分类">
          <button type="button" id="auditTabDriveLogs" class="sub-tab active" role="tab" aria-selected="true" aria-controls="auditPaneDriveLogs" tabindex="0" data-audit-tab="drive-logs">
            <span>网盘审计</span>
            <span id="driveLogsCount" class="tab-count">0</span>
          </button>
          <button type="button" id="auditTabDispatchEvents" class="sub-tab" role="tab" aria-selected="false" aria-controls="auditPaneDispatchEvents" tabindex="-1" data-audit-tab="dispatch-events">
            <span>调度与溢出</span>
            <span id="eventsCount" class="tab-count">0</span>
          </button>
          <button type="button" id="auditTabCcuSnapshots" class="sub-tab" role="tab" aria-selected="false" aria-controls="auditPaneCcuSnapshots" tabindex="-1" data-audit-tab="ccu-snapshots">
            <span>CCU 结算</span>
            <span id="snapshotsCount" class="tab-count">0</span>
          </button>
        </div>

        <div id="auditPaneDriveLogs" class="audit-panel" role="tabpanel" aria-labelledby="auditTabDriveLogs">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>Agent / 实例</th>
                <th>网盘</th>
                <th>操作 / 权限</th>
                <th>结果</th>
                <th>路径与说明</th>
              </tr>
            </thead>
            <tbody id="driveLogsBody"></tbody>
          </table>
        </div>

        <div id="auditPaneDispatchEvents" class="audit-panel" role="tabpanel" aria-labelledby="auditTabDispatchEvents" hidden>
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>Agent / 任务</th>
                <th>请求规格</th>
                <th>调度路径</th>
                <th>落点</th>
              </tr>
            </thead>
            <tbody id="eventsBody"></tbody>
          </table>
        </div>

        <div id="auditPaneCcuSnapshots" class="audit-panel" role="tabpanel" aria-labelledby="auditTabCcuSnapshots" hidden>
          <table>
            <thead>
              <tr>
                <th>结算时间</th>
                <th>账号</th>
                <th>CCU 余额</th>
                <th>CPU / GPU / 外部</th>
              </tr>
            </thead>
            <tbody id="snapshotsBody"></tbody>
          </table>
        </div>
      </section>

      <footer class="colophon">
        <span class="vault-mark">
          <span>🔒 凭据独立加密存储</span>
          <button type="button" class="tip-trigger" aria-label="加密存储详情" data-tip="每个账号与网盘均基于实体 ID 与随机盐通过 HKDF-SHA256 派生独立 AES-256-GCM 子密钥（v2）隔离加密，永不明文回显。"><span class="tip-dot" aria-hidden="true">?</span></button>
        </span>
      </footer>
    </div>
  </main>

  <!-- Edit Account Modal -->
  <dialog id="editModal" aria-labelledby="editModalTitle">
    <div class="modal-head">
      <h3 id="editModalTitle">编辑账号</h3>
      <button type="button" class="sm btn-ghost" onclick="document.getElementById('editModal').close()">关闭</button>
    </div>
    <form id="editForm">
      <input type="hidden" id="editAccountId" />
      <div class="form-grid">
        <div class="form-field full">
          <label for="editLabel">标签</label>
          <input id="editLabel" required />
        </div>
        <div class="form-field">
          <label for="editMaxCpu">CPU 上限</label>
          <input id="editMaxCpu" type="number" min="0" required />
        </div>
        <div class="form-field">
          <label for="editMaxGpu">GPU 上限</label>
          <input id="editMaxGpu" type="number" min="0" required />
        </div>
        <div class="form-field">
          <div class="field-label-row">
            <label for="editFloor">CCU 底线</label>
            <button type="button" class="tip-trigger" aria-label="CCU 底线说明" data-tip="仅 Paid 账号生效。余额低于该底线时暂停调度新任务。"><span class="tip-dot" aria-hidden="true">?</span></button>
          </div>
          <input id="editFloor" type="number" step="0.01" min="0" required />
        </div>
        <div class="form-field">
          <div class="field-label-row">
            <label for="editPriority">优先级</label>
            <button type="button" class="tip-trigger" aria-label="优先级说明" data-tip="数字越小越优先被调度。"><span class="tip-dot" aria-hidden="true">?</span></button>
          </div>
          <input id="editPriority" type="number" required />
        </div>
        <div class="form-field full">
          <div class="checkbox-row">
            <label><input id="editEnabled" type="checkbox" /> 启用调度</label>
          </div>
        </div>
      </div>
      <div class="modal-actions">
        <button type="button" id="clearCooldownModalBtn">清除冷却</button>
        <button type="button" onclick="document.getElementById('editModal').close()">取消</button>
        <button type="submit" class="primary">保存</button>
      </div>
    </form>
  </dialog>

  <!-- Add Account Modal (Inner Tabs + Progressive Disclosure) -->
  <dialog id="addModal" aria-labelledby="addModalTitle">
    <div class="modal-head">
      <h3 id="addModalTitle">导入账号</h3>
      <button type="button" class="sm btn-ghost" onclick="closeImportModal()">关闭</button>
    </div>

    <div class="modal-tabs" role="tablist" aria-label="账号导入方式">
      <button type="button" id="acctImportTabOauth" class="modal-tab active" role="tab" aria-selected="true" aria-controls="addAccountOauthPane" tabindex="0" data-account-import-tab="oauth">网页授权</button>
      <button type="button" id="acctImportTabManual" class="modal-tab" role="tab" aria-selected="false" aria-controls="addAccountManualPane" tabindex="-1" data-account-import-tab="manual">CLI / 手动导入</button>
    </div>

    <!-- Account Tab 1: Web OAuth -->
    <div id="addAccountOauthPane" class="modal-tab-panel" role="tabpanel" aria-labelledby="acctImportTabOauth">
      <div class="step-list-wrap">
        <ol class="step-list">
          <li>复制链接并在目标账号的浏览器中授权</li>
          <li id="oauthStep2">粘贴授权码完成导入</li>
        </ol>
        <button type="button" class="tip-trigger" aria-label="多账号提示" data-tip="导入不同 Google 账号时，建议用对应 Chrome Profile 或无痕窗口打开链接；授权后若有 CCU 余额会自动识别为 Paid。"><span class="tip-dot" aria-hidden="true">?</span></button>
      </div>

      <div class="oauth-action-row">
        <button type="button" id="oauthGenerateBtn" class="primary">生成授权链接</button>
        <span id="oauthModeBadge" class="pill">检测中</span>
      </div>

      <div id="oauthLinkBox" class="oauth-link-box">
        <textarea id="oauthUrlOutput" class="oauth-url-out" aria-label="授权链接" readonly rows="3"></textarea>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" id="copyOauthUrlBtn" class="primary sm">复制链接</button>
          <button type="button" id="openOauthUrlBtn" class="sm">打开链接</button>
          <button type="button" id="nextAccountOauthBtn" class="sm">继续导入</button>
          <span id="oauthPollStatus" class="pill warn wrap">等待授权</span>
        </div>

        <div id="oauthCodeStep" class="oauth-code-step">
          <label for="oauthCodeInput" style="font-size:12.5px;font-weight:600;display:block;">粘贴授权码</label>
          <div class="oauth-code-row">
            <input id="oauthCodeInput" placeholder="粘贴授权码或完整回调 URL" />
            <button type="button" id="submitOauthCodeBtn" class="primary sm">完成导入</button>
          </div>
        </div>
      </div>

      <div id="oauthImportedLog" style="display:none;margin-top:10px;font-size:12.5px;"></div>

      <details id="accountOauthAdv" class="adv-config">
        <summary>高级配置</summary>
        <div class="adv-config-body">
          <div class="form-grid">
            <div class="form-field">
              <div class="field-label-row">
                <label for="oauthTier">账号层级</label>
                <button type="button" class="tip-trigger" aria-label="账号层级说明" data-tip="授权后若检测到 CCU 余额会自动识别为 Paid。"><span class="tip-dot" aria-hidden="true">?</span></button>
              </div>
              <select id="oauthTier">
                <option value="free">Free</option>
                <option value="paid">Paid</option>
              </select>
            </div>
            <div class="form-field">
              <label for="oauthLabel">标签</label>
              <input id="oauthLabel" placeholder="留空自动取邮箱前缀" />
            </div>
            <div class="form-field">
              <label for="oauthMaxCpu">CPU 上限</label>
              <input id="oauthMaxCpu" type="number" value="2" min="0" />
            </div>
            <div class="form-field">
              <label for="oauthMaxGpu">GPU 上限</label>
              <input id="oauthMaxGpu" type="number" value="1" min="0" />
            </div>
            <div class="form-field">
              <div class="field-label-row">
                <label for="oauthFloor">CCU 底线</label>
                <button type="button" class="tip-trigger" aria-label="CCU 底线说明" data-tip="仅 Paid 账号生效，低于底线时暂停调度。"><span class="tip-dot" aria-hidden="true">?</span></button>
              </div>
              <input id="oauthFloor" type="number" step="0.01" value="0" min="0" />
            </div>
            <div class="form-field">
              <label for="oauthQuotaProject">GCP 配额项目</label>
              <input id="oauthQuotaProject" placeholder="选填" />
            </div>
            <div class="form-field full">
              <div class="field-label-row">
                <label for="oauthFlowSelect">授权模式</label>
                <button type="button" class="tip-trigger" aria-label="授权模式说明" data-tip="自动选择按服务端配置挑最优流程；自动回调授权后直接入库，官方授权码无需自建 GCP Client。"><span class="tip-dot" aria-hidden="true">?</span></button>
              </div>
              <select id="oauthFlowSelect">
                <option value="">自动选择</option>
                <option value="web_callback">自动回调</option>
                <option value="colab_public_code">官方授权码</option>
              </select>
            </div>
          </div>
        </div>
      </details>
    </div>

    <!-- Account Tab 2: CLI / Manual Token -->
    <div id="addAccountManualPane" class="modal-tab-panel" role="tabpanel" aria-labelledby="acctImportTabManual" hidden>
      <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">本地 CLI 导入</div>
      <div class="cli-box">
        <code id="cliAccountCmd" class="cli-code">python cli/colab_pool_cli.py import-account --file ~/.config/colab-cli/credentials.json --tier paid --label Paid-01 --max-cpu 4 --max-gpu 2</code>
        <button type="button" id="copyCliAccountCmdBtn" class="sm">复制</button>
      </div>
      <form id="addForm">
        <div class="form-grid">
          <div class="form-field">
            <label for="addEmail">邮箱</label>
            <input id="addEmail" type="email" required placeholder="user@gmail.com" />
          </div>
          <div class="form-field">
            <label for="addLabel">标签</label>
            <input id="addLabel" required placeholder="Free-01" />
          </div>
          <div class="form-field">
            <label for="addTier">层级</label>
            <select id="addTier">
              <option value="free">Free</option>
              <option value="paid">Paid</option>
            </select>
          </div>
          <div class="form-field">
            <label for="addProvider">认证源</label>
            <select id="addProvider">
              <option value="colab_oauth">Colab OAuth</option>
              <option value="gcloud_adc">gcloud ADC</option>
            </select>
          </div>
          <div class="form-field">
            <label for="addMaxCpu">CPU 上限</label>
            <input id="addMaxCpu" type="number" value="2" min="0" />
          </div>
          <div class="form-field">
            <label for="addMaxGpu">GPU 上限</label>
            <input id="addMaxGpu" type="number" value="1" min="0" />
          </div>
          <div class="form-field full">
            <label for="addRefreshToken">Refresh Token</label>
            <input id="addRefreshToken" type="password" required placeholder="1//..." />
          </div>
        </div>
        <div class="modal-actions">
          <button type="submit" class="primary">导入账号</button>
        </div>
      </form>
    </div>
  </dialog>

  <!-- Add Rclone Drive Modal (Single Shared Config + Inner Tabs + Progressive Disclosure) -->
  <dialog id="addDriveModal" aria-labelledby="addDriveModalTitle">
    <div class="modal-head">
      <h3 id="addDriveModalTitle">导入网盘</h3>
      <button type="button" class="sm btn-ghost" onclick="closeDriveImportModal()">关闭</button>
    </div>

    <div class="modal-tabs" role="tablist" aria-label="网盘导入方式">
      <button type="button" id="driveImportTabOauth" class="modal-tab active" role="tab" aria-selected="true" aria-controls="driveOauthPane" tabindex="0" data-drive-import-tab="oauth">网页授权</button>
      <button type="button" id="driveImportTabManual" class="modal-tab" role="tab" aria-selected="false" aria-controls="driveManualPane" tabindex="-1" data-drive-import-tab="manual">CLI / 手动导入</button>
    </div>

    <!-- Shared Core Fields (Only 3 items visible by default) -->
    <div class="form-grid" style="margin-bottom:12px;">
      <div class="form-field">
        <div class="field-label-row">
          <span>读写权限</span>
          <button type="button" class="tip-trigger" aria-label="读写权限说明" data-tip="RO 只读禁止写入与备份，防误删；RW 可读写允许备份归档与数据中转。"><span class="tip-dot" aria-hidden="true">?</span></button>
        </div>
        <input type="hidden" id="driveOauthAccessMode" value="rw" />
        <div class="segmented" role="group" aria-label="读写权限">
          <button type="button" class="segmented-btn" data-drive-mode="ro" data-mode="ro" aria-pressed="false">RO 只读</button>
          <button type="button" class="segmented-btn active" data-drive-mode="rw" data-mode="rw" aria-pressed="true">RW 可读写</button>
        </div>
      </div>
      <div class="form-field">
        <label for="driveOauthPurpose">用途</label>
        <select id="driveOauthPurpose">
          <option value="archive">备份归档</option>
          <option value="transit">数据中转</option>
          <option value="dataset">数据集</option>
          <option value="general">通用</option>
        </select>
      </div>
      <div class="form-field full">
        <div class="field-label-row">
          <label for="driveOauthNotes">备注</label>
          <button type="button" class="tip-trigger" aria-label="备注说明" data-tip="Agent 通过 MCP 选择网盘时可见，用于说明何时选用该网盘。"><span class="tip-dot" aria-hidden="true">?</span></button>
        </div>
        <textarea id="driveOauthNotes" rows="2" placeholder="例如：正式实验归档盘 / 临时中转盘"></textarea>
      </div>
    </div>

    <!-- Drive Tab 1: Web OAuth -->
    <div id="driveOauthPane" class="modal-tab-panel" role="tabpanel" aria-labelledby="driveImportTabOauth">
      <div class="step-list-wrap">
        <ol class="step-list">
          <li>复制链接并在目标账号的浏览器中授权</li>
          <li id="driveOauthStep2">粘贴授权码完成导入</li>
        </ol>
        <button type="button" class="tip-trigger" aria-label="网盘多账号提示" data-tip="不同 Google 账号建议使用对应 Chrome Profile 或无痕窗口打开链接，无需本地 PowerShell。"><span class="tip-dot" aria-hidden="true">?</span></button>
      </div>

      <div class="oauth-action-row">
        <button type="button" id="driveOauthGenerateBtn" class="primary">生成授权链接</button>
        <span id="driveOauthModeBadge" class="pill">检测中</span>
      </div>

      <div id="driveOauthLinkBox" class="oauth-link-box">
        <textarea id="driveOauthUrlOutput" class="oauth-url-out" aria-label="网盘授权链接" readonly rows="3"></textarea>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" id="copyDriveOauthUrlBtn" class="primary sm">复制链接</button>
          <button type="button" id="openDriveOauthUrlBtn" class="sm">打开链接</button>
          <button type="button" id="nextDriveOauthBtn" class="sm">继续导入</button>
          <span id="driveOauthPollStatus" class="pill warn wrap">等待授权</span>
        </div>

        <div id="driveOauthCodeStep" class="oauth-code-step">
          <label for="driveOauthCodeInput" style="font-size:12.5px;font-weight:600;display:block;">粘贴授权码</label>
          <div class="oauth-code-row">
            <input id="driveOauthCodeInput" placeholder="粘贴授权码或完整回调 URL" />
            <button type="button" id="submitDriveOauthCodeBtn" class="primary sm">完成导入</button>
          </div>
        </div>
      </div>

      <div id="driveOauthImportedLog" style="display:none;margin-top:10px;font-size:12.5px;"></div>
    </div>

    <!-- Drive Tab 2: CLI / Manual rclone.conf -->
    <div id="driveManualPane" class="modal-tab-panel" role="tabpanel" aria-labelledby="driveImportTabManual" hidden>
      <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">本地 CLI 授权命令</div>
      <div class="cli-box">
        <textarea id="authRcloneCmdOutput" aria-label="本地 CLI 授权命令" readonly rows="2"></textarea>
        <button type="button" id="copyAuthRcloneCmdBtn" class="sm">复制</button>
      </div>
      <form id="addDriveForm">
        <div class="form-field">
          <div class="field-label-row">
            <label for="drvIniInput">rclone.conf 内容</label>
            <button type="button" class="tip-trigger" aria-label="rclone 配置说明" data-tip="支持 S3、R2、OneDrive、WebDAV 等后端，可一次粘贴多个 [remote] 段批量导入。"><span class="tip-dot" aria-hidden="true">?</span></button>
          </div>
          <textarea id="drvIniInput" rows="5" required style="font-family:var(--font-mono);font-size:12px;" placeholder="[s3_transit]&#10;type = s3&#10;provider = Cloudflare&#10;access_key_id = ...&#10;secret_access_key = ..."></textarea>
        </div>
      </form>
    </div>

    <!-- Shared Collapsible Advanced Config -->
    <details id="driveAdvConfig" class="adv-config">
      <summary>高级配置</summary>
      <div class="adv-config-body">
        <div class="form-grid">
          <div class="form-field">
            <label for="driveOauthAccountId">关联账号</label>
            <select id="driveOauthAccountId"><option value="">自动匹配 / 不绑定</option></select>
          </div>
          <div class="form-field">
            <label for="driveOauthLabel">显示名称</label>
            <input id="driveOauthLabel" placeholder="留空自动生成" />
          </div>
          <div class="form-field">
            <label for="driveOauthRemoteName">Remote 名称</label>
            <input id="driveOauthRemoteName" placeholder="留空自动生成" />
          </div>
          <div class="form-field">
            <label for="driveOauthBasePath">默认根目录</label>
            <input id="driveOauthBasePath" placeholder="选填，如 Research-Backups" />
          </div>
          <div class="form-field">
            <label for="driveOauthQuotaProject">GCP 配额项目</label>
            <input id="driveOauthQuotaProject" placeholder="选填" />
          </div>
          <div class="form-field">
            <div class="field-label-row">
              <label for="driveOauthPriority">优先级</label>
              <button type="button" class="tip-trigger" aria-label="优先级说明" data-tip="数字越小越优先被调度，默认 100。"><span class="tip-dot" aria-hidden="true">?</span></button>
            </div>
            <input id="driveOauthPriority" type="number" value="100" />
          </div>
          <div class="form-field full" data-drive-tab-only="oauth">
            <div class="field-label-row">
              <label for="driveOauthFlowSelect">授权模式</label>
              <button type="button" class="tip-trigger" aria-label="网盘授权模式说明" data-tip="自动选择无需 PowerShell；自动回调需服务端配置 Google OAuth Client，Rclone 环回需配置 Rclone Client。"><span class="tip-dot" aria-hidden="true">?</span></button>
            </div>
            <select id="driveOauthFlowSelect">
              <option value="">自动选择</option>
              <option value="gcloud_sdk_code">SDK 授权码</option>
              <option value="web_callback">自动回调</option>
              <option value="rclone_loopback">Rclone 环回</option>
            </select>
          </div>
          <div class="form-field full" id="driveOauthStrictRoWrap" style="display:none;">
            <div class="checkbox-row">
              <label><input id="driveOauthStrictRoScope" type="checkbox" /> 锁死只读权限</label>
              <button type="button" class="tip-trigger" aria-label="锁死只读说明" data-tip="在 Google OAuth Scope 层锁定 drive.readonly；勾选后若后续改为 RW 需重新授权。"><span class="tip-dot" aria-hidden="true">?</span></button>
            </div>
          </div>
        </div>
      </div>
    </details>

    <div id="driveManualActions" class="modal-actions" hidden>
      <button type="submit" form="addDriveForm" class="primary">导入配置</button>
    </div>
  </dialog>

  <!-- Edit Rclone Drive Modal -->
  <dialog id="editDriveModal" aria-labelledby="editDriveModalTitle">
    <div class="modal-head">
      <h3 id="editDriveModalTitle">编辑网盘</h3>
      <button type="button" class="sm btn-ghost" onclick="document.getElementById('editDriveModal').close()">关闭</button>
    </div>
    <form id="editDriveForm">
      <input type="hidden" id="editDriveId" />
      <div class="form-grid">
        <div class="form-field">
          <label for="editDrvLabel">显示名称</label>
          <input id="editDrvLabel" required />
        </div>
        <div class="form-field">
          <span>读写权限</span>
          <input type="hidden" id="editDrvAccessMode" value="rw" />
          <div class="segmented" role="group" aria-label="编辑读写权限">
            <button type="button" class="segmented-btn" data-edit-drive-mode="ro" data-mode="ro" aria-pressed="false">RO 只读</button>
            <button type="button" class="segmented-btn active" data-edit-drive-mode="rw" data-mode="rw" aria-pressed="true">RW 可读写</button>
          </div>
        </div>
        <div class="form-field">
          <label for="editDrvPurpose">用途</label>
          <select id="editDrvPurpose">
            <option value="archive">备份归档</option>
            <option value="transit">数据中转</option>
            <option value="dataset">数据集</option>
            <option value="general">通用</option>
          </select>
        </div>
        <div class="form-field">
          <label for="editDrvAccountId">关联账号</label>
          <select id="editDrvAccountId"><option value="">不绑定</option></select>
        </div>
        <div class="form-field">
          <label for="editDrvBasePath">默认根目录</label>
          <input id="editDrvBasePath" placeholder="留空表示根目录" />
        </div>
        <div class="form-field">
          <div class="field-label-row">
            <label for="editDrvPriority">优先级</label>
            <button type="button" class="tip-trigger" aria-label="优先级说明" data-tip="数字越小越优先被调度。"><span class="tip-dot" aria-hidden="true">?</span></button>
          </div>
          <input id="editDrvPriority" type="number" required />
        </div>
        <div class="form-field full">
          <label for="editDrvNotes">备注</label>
          <textarea id="editDrvNotes" rows="2" placeholder="填写归档或中转用途说明"></textarea>
        </div>
        <div class="form-field full">
          <div class="checkbox-row">
            <label><input id="editDrvEnabled" type="checkbox" /> 启用网盘</label>
            <button type="button" class="tip-trigger" aria-label="启用网盘说明" data-tip="取消勾选后 MCP 将拒绝该网盘的所有访问请求。"><span class="tip-dot" aria-hidden="true">?</span></button>
          </div>
        </div>
      </div>

      <details id="editDriveAdv" class="adv-config">
        <summary>轮换凭据</summary>
        <div class="adv-config-body">
          <div class="form-field">
            <div class="field-label-row">
              <label for="editDrvIni">新 rclone.conf 配置</label>
              <button type="button" class="tip-trigger" aria-label="凭据轮换说明" data-tip="选填。粘贴新的 [remote] 配置块以覆盖原凭据；留空则保持不变。"><span class="tip-dot" aria-hidden="true">?</span></button>
            </div>
            <textarea id="editDrvIni" rows="4" style="font-family:var(--font-mono);font-size:12px;" placeholder="留空保持原配置不变"></textarea>
          </div>
        </div>
      </details>

      <div class="modal-actions">
        <button type="button" onclick="document.getElementById('editDriveModal').close()">取消</button>
        <button type="submit" class="primary">保存</button>
      </div>
    </form>
  </dialog>

  <div id="floatingTooltip" class="floating-tooltip" popover="manual" role="tooltip"></div>
  <div id="toast" class="toast" popover="manual" role="status" aria-live="polite"></div>
`;
