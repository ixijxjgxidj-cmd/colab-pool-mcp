export const DASHBOARD_MARKUP = `
  <header>
    <div class="brand">
      <div class="brand-mark" aria-hidden="true"></div>
      <div class="brand-title-group">
        <span class="brand-eyebrow">RISO CONTROL EDITION · CLUSTER DISPATCH</span>
        <h1>Colab Pool MCP</h1>
      </div>
      <span id="providerBadge" class="pill">loading...</span>
    </div>
    <div class="controls">
      <button id="themeBtn" title="切换暖纸印本 / 夜印暗色主题">纸本 / 夜印</button>
      <button id="addDriveBtn" class="secondary-cobalt">+ 导入 Rclone 网盘</button>
      <button id="addAccountBtn" class="primary">+ 导入 Google 账号</button>
      <button id="reconcileBtn">立即对账</button>
      <button id="refreshBtn">刷新</button>
    </div>
  </header>

  <main>
    <section class="hero-specimen">
      <div>
        <div class="specimen-badge"><i></i><span>MULTI-ACCOUNT COMPUTE &amp; RCLONE HUB</span></div>
        <h2 class="hero-title">多账号算力池与网盘统一调度台</h2>
        <p class="hero-sub">
          基于 HKDF-SHA256 独立子密钥隔离保管每个 Google Colab 账号与 Rclone 网盘凭据；支持槽位调度、溢出保护、孤儿实例对账及读写权限审计。
        </p>
      </div>

      <div class="auth-bar">
        <div class="auth-bar-top">
          <span class="auth-bar-label">PRESS PASS · ADMIN_TOKEN / MCP_API_KEY</span>
          <span id="authStatus" class="pill">未认证</span>
        </div>
        <div class="auth-bar-controls">
          <input id="tokenInput" type="password" placeholder="粘贴 ADMIN_TOKEN 解锁编辑、对账与强杀（仅存本地浏览器）" />
          <button type="button" id="toggleTokenVisBtn" class="sm" title="显示或隐藏令牌">显隐</button>
          <button type="button" id="saveTokenBtn" class="primary sm">连接</button>
        </div>
      </div>
    </section>

    <div id="orphanBanner" class="orphan-banner">
      <h2>⚠ 发现未在 MCP 登记的外部运行中 Colab 实例（已计入对应账号 CPU/GPU 槽位）</h2>
      <div id="orphanList"></div>
    </div>

    <section class="kpi-grid">
      <div class="kpi">
        <div>
          <div class="kpi-index"><span>PLATE 01</span><span>ACCOUNTS</span></div>
          <div class="kpi-label">总账号数 (Free / Paid)</div>
          <div id="kpiAccounts" class="kpi-value">-</div>
        </div>
        <div id="kpiAccountsSub" class="kpi-sub">-</div>
      </div>
      <div class="kpi cobalt-strip">
        <div>
          <div class="kpi-index"><span>PLATE 02</span><span>COMPUTE UNITS</span></div>
          <div class="kpi-label">总剩余 CCU 余额</div>
          <div id="kpiCcu" class="kpi-value cobalt">-</div>
        </div>
        <div class="kpi-sub">每次任务释放后自动查账结算更新</div>
      </div>
      <div class="kpi teal-strip">
        <div>
          <div class="kpi-index"><span>PLATE 03</span><span>ACTIVE SLOTS</span></div>
          <div class="kpi-label">运行中 CPU / GPU</div>
          <div id="kpiInstances" class="kpi-value coral">-</div>
        </div>
        <div id="kpiInstancesSub" class="kpi-sub">-</div>
      </div>
      <div class="kpi cobalt-strip">
        <div>
          <div class="kpi-index"><span>PLATE 04</span><span>RCLONE HUB</span></div>
          <div class="kpi-label">Rclone 网盘 (RO / RW)</div>
          <div id="kpiDrives" class="kpi-value">-</div>
        </div>
        <div id="kpiDrivesSub" class="kpi-sub">所有 Colab 备份与中转统一经 MCP 鉴权</div>
      </div>
      <div class="kpi">
        <div>
          <div class="kpi-index"><span>PLATE 05</span><span>OVERFLOW POLICY</span></div>
          <div class="kpi-label">全局小任务付费溢出</div>
          <div class="switch-wrap">
            <input id="paidFallbackToggle" type="checkbox" />
            <label for="paidFallbackToggle" id="paidFallbackLabel">已关闭（Free 满载即报错）</label>
          </div>
        </div>
        <div class="kpi-sub">仅允许溢出至 Paid Standard CPU，严禁升级 GPU</div>
      </div>
    </section>

    <div class="section-head">
      <div class="section-title-wrap">
        <span class="section-num">SECTION 01</span>
        <h2>按 Google 账号分组泳道</h2>
        <span id="lastUpdated" style="font-family:var(--font-mono);font-size:11.5px;color:var(--muted);"></span>
      </div>
      <div class="filter-bar">
        <button type="button" class="filter-chip active" data-lane-filter="all">全部</button>
        <button type="button" class="filter-chip" data-lane-filter="paid">Paid</button>
        <button type="button" class="filter-chip" data-lane-filter="free">Free</button>
        <button type="button" class="filter-chip" data-lane-filter="active">运行中</button>
        <button type="button" class="filter-chip" data-lane-filter="alert">冷却/异常</button>
        <input id="laneSearchInput" class="search-input" type="search" placeholder="筛选账号 / 邮箱 / Agent / 任务..." />
      </div>
    </div>
    <section id="lanesGrid" class="lanes"></section>

    <div class="section-head">
      <div class="section-title-wrap">
        <span class="section-num">SECTION 02</span>
        <h2>Rclone 网盘池（备份归档 / 数据中转统一网关）</h2>
      </div>
      <button id="addDriveInlineBtn" class="secondary-cobalt sm">+ 导入 Rclone 网盘</button>
    </div>
    <section id="drivesGrid" class="drives-grid"></section>

    <div class="section-head">
      <div class="section-title-wrap">
        <span class="section-num">SECTION 03</span>
        <h2>安全审计与调度结算账本</h2>
      </div>
    </div>

    <section class="panel">
      <div class="panel-head">
        <h3>Rclone 网盘访问与备份/中转审计日志 (drive_access_logs)</h3>
        <span id="driveLogsCount" class="pill">0 条</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>时间</th>
            <th>Agent / 实例</th>
            <th>网盘</th>
            <th>操作 / 模式</th>
            <th>权限裁决</th>
            <th>子路径与用途说明</th>
          </tr>
        </thead>
        <tbody id="driveLogsBody"></tbody>
      </table>
    </section>

    <section class="two-col">
      <div class="panel">
        <div class="panel-head">
          <h3>最近调度与溢出日志 (dispatch_events)</h3>
          <span id="eventsCount" class="pill">0 条</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>Agent / 任务</th>
              <th>请求规格</th>
              <th>选号与溢出路径</th>
              <th>落点</th>
            </tr>
          </thead>
          <tbody id="eventsBody"></tbody>
        </table>
      </div>
      <div class="panel">
        <div class="panel-head">
          <h3>释放后 CCU 结算记录 (ccu_snapshots)</h3>
          <span id="snapshotsCount" class="pill">0 条</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>结算时间</th>
              <th>账号</th>
              <th>最新 CCU 余额</th>
              <th>CPU / GPU / 孤儿</th>
            </tr>
          </thead>
          <tbody id="snapshotsBody"></tbody>
        </table>
      </div>
    </section>

    <footer class="colophon">
      <span>COLAB POOL MCP · HALFTONE RISOGRAPH EDITION</span>
      <span>HKDF-SHA256 PER-ENTITY VAULT v2 · ZERO PLAINTEXT EXPOSURE</span>
    </footer>
  </main>

  <!-- Edit Account Modal -->
  <dialog id="editModal">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px;">
      <h3 style="margin:0;">编辑账号配额与策略</h3>
      <button type="button" class="sm" onclick="document.getElementById('editModal').close()">关闭</button>
    </div>
    <form id="editForm">
      <input type="hidden" id="editAccountId" />
      <div class="form-grid">
        <div class="form-field full">
          <label>标签 (label)</label>
          <input id="editLabel" required />
        </div>
        <div class="form-field">
          <label>CPU 槽位上限</label>
          <input id="editMaxCpu" type="number" min="0" required />
        </div>
        <div class="form-field">
          <label>GPU 槽位上限</label>
          <input id="editMaxGpu" type="number" min="0" required />
        </div>
        <div class="form-field">
          <label>CCU 保护底线 (floor)</label>
          <input id="editFloor" type="number" step="0.1" min="0" required />
        </div>
        <div class="form-field">
          <label>调度优先级 (越小越优先)</label>
          <input id="editPriority" type="number" required />
        </div>
        <div class="form-field full">
          <label style="flex-direction:row;align-items:center;gap:8px;display:flex;cursor:pointer;">
            <input id="editEnabled" type="checkbox" /> 启用该账号参与调度
          </label>
        </div>
      </div>
      <div class="modal-actions">
        <button type="button" id="clearCooldownModalBtn">清除冷却</button>
        <button type="button" onclick="document.getElementById('editModal').close()">取消</button>
        <button type="submit" class="primary">保存更改</button>
      </div>
    </form>
  </dialog>

  <!-- Add Account / Multi-Account OAuth Import Modal -->
  <dialog id="addModal" style="width:min(650px,95vw);">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
      <h3 style="margin:0;">导入 Google Colab 账号（多账号独立加密隔离）</h3>
      <button type="button" class="sm" onclick="closeImportModal()">关闭</button>
    </div>
    <p style="font-size:12.5px;color:var(--muted);margin:6px 0 12px;">
      每个账号均使用基于 <code>account_id</code> + 随机盐的 <strong>HKDF-SHA256 独立派生 AES-256-GCM 子密钥（v2）</strong> 单独加密存储，账号间密钥完全密码学隔离，绝不明文返回。
    </p>

    <div class="oauth-sheet">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <div style="font-weight:700;font-size:14px;">Google 授权链接导入（复制到 Chrome 多开/无痕窗口）</div>
        <span id="oauthModeBadge" class="pill">检测中...</span>
      </div>
      <div class="form-grid" style="margin-top:6px;">
        <div class="form-field">
          <label>账号层级（授权后若检测到 CCU 会自动识别 Paid）</label>
          <select id="oauthTier">
            <option value="free">Free（免费池）</option>
            <option value="paid">Paid（付费 Pro/Pro+ 池）</option>
          </select>
        </div>
        <div class="form-field">
          <label>自定义标签（可留空，自动取邮箱前缀）</label>
          <input id="oauthLabel" placeholder="例如 Free-01 / Paid-A100" />
        </div>
        <div class="form-field">
          <label>CPU 槽位上限</label>
          <input id="oauthMaxCpu" type="number" value="2" min="0" />
        </div>
        <div class="form-field">
          <label>GPU 槽位上限</label>
          <input id="oauthMaxGpu" type="number" value="1" min="0" />
        </div>
        <div class="form-field">
          <label>CCU 保护底线（Paid 生效）</label>
          <input id="oauthFloor" type="number" step="0.5" value="0" min="0" />
        </div>
        <div class="form-field">
          <label>GCP Quota Project（可选）</label>
          <input id="oauthQuotaProject" placeholder="例如 my-colab-quota-proj" />
        </div>
      </div>

      <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;align-items:center;">
        <button type="button" id="oauthGenerateBtn" class="primary">生成本次授权链接</button>
        <select id="oauthFlowSelect" style="padding:7px 10px;border-radius:4px;border:1.5px solid var(--border-strong);background:var(--bg-elev);color:var(--text);font-size:12.5px;">
          <option value="">自动选择最佳模式</option>
          <option value="web_callback">全自动回调（Chrome 授权完直接自动入库）</option>
          <option value="colab_public_code">Colab 官方授权码模式（无需自建 GCP Client）</option>
        </select>
      </div>

      <div id="oauthLinkBox" class="oauth-link-box">
        <div style="font-size:12.5px;font-weight:600;margin-bottom:6px;">
          第 1 步：复制下面链接到 Chrome（不同 Google 账号建议使用对应的 Chrome Profile 或无痕窗口打开）
        </div>
        <textarea id="oauthUrlOutput" readonly rows="3" style="width:100%;font-family:var(--font-mono);font-size:12px;padding:8px;border-radius:4px;border:1px solid var(--border-strong);background:var(--bg);color:var(--cobalt);resize:vertical;"></textarea>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" id="copyOauthUrlBtn" class="primary sm">复制授权链接</button>
          <button type="button" id="openOauthUrlBtn" class="sm">新标签页打开</button>
          <button type="button" id="nextAccountOauthBtn" class="sm">导入下一个账号</button>
          <span id="oauthPollStatus" class="pill warn">等待 Chrome 完成授权...</span>
        </div>

        <div id="oauthCodeStep" style="display:none;margin-top:12px;padding-top:10px;border-top:1px dashed var(--border-strong);">
          <div style="font-size:12.5px;font-weight:600;margin-bottom:6px;">
            第 2 步：在 Chrome 点「允许」后，将页面显示的授权码粘贴到下方（自动交换全部密钥并独立加密保存）
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input id="oauthCodeInput" placeholder="粘贴 Google 返回的授权码（或完整回调 URL）" style="flex:1;min-width:220px;padding:7px 10px;border-radius:4px;border:1.5px solid var(--border-strong);background:var(--bg);color:var(--text);" />
            <button type="button" id="submitOauthCodeBtn" class="primary sm">提交并自动导入密钥</button>
          </div>
        </div>
      </div>

      <div id="oauthImportedLog" style="display:none;margin-top:10px;font-size:12.5px;"></div>
    </div>

    <details class="adv-box">
      <summary style="cursor:pointer;font-weight:600;font-size:13px;">高级方式：本地 CLI 批量导入 / 手动录入 Token</summary>
      <div style="margin-top:10px;">
        <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">本地 CLI 导入已有 colab-cli / gcloud ADC 文件：</div>
        <code style="display:block;white-space:pre-wrap;background:var(--bg-subtle);padding:8px;border:1px solid var(--border);border-radius:4px;margin-bottom:12px;">python cli/colab_pool_cli.py import-account --file ~/.config/colab-cli/credentials.json --tier paid --label Paid-01 --max-cpu 4 --max-gpu 2</code>
        <form id="addForm">
          <div class="form-grid">
            <div class="form-field">
              <label>邮箱</label>
              <input id="addEmail" type="email" required placeholder="user@gmail.com" />
            </div>
            <div class="form-field">
              <label>标签</label>
              <input id="addLabel" required placeholder="Free-03 / Paid-02" />
            </div>
            <div class="form-field">
              <label>层级</label>
              <select id="addTier"><option value="free">Free</option><option value="paid">Paid</option></select>
            </div>
            <div class="form-field">
              <label>认证源</label>
              <select id="addProvider"><option value="colab_oauth">colab_oauth</option><option value="gcloud_adc">gcloud_adc</option></select>
            </div>
            <div class="form-field">
              <label>CPU 上限</label>
              <input id="addMaxCpu" type="number" value="2" min="0" />
            </div>
            <div class="form-field">
              <label>GPU 上限</label>
              <input id="addMaxGpu" type="number" value="1" min="0" />
            </div>
            <div class="form-field full">
              <label>OAuth Refresh Token（仅加密入库，永不回显）</label>
              <input id="addRefreshToken" type="password" required placeholder="1//..." />
            </div>
          </div>
          <div class="modal-actions">
            <button type="submit" class="primary sm">加密导入</button>
          </div>
        </form>
      </div>
    </details>
  </dialog>

  <!-- Add Rclone Drive Modal -->
  <dialog id="addDriveModal" style="width:min(690px,95vw);">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
      <h3 style="margin:0;">导入 Rclone 网盘（多网盘独立加密隔离）</h3>
      <button type="button" class="sm" onclick="closeDriveImportModal()">关闭</button>
    </div>
    <p style="font-size:12.5px;color:var(--muted);margin:6px 0 12px;">
      每个网盘均按 <code>drive:&lt;drive_id&gt;</code> 使用 <strong>HKDF-SHA256 独立派生 AES-256-GCM 子密钥（v2）</strong> 单独加密存储。所有 Colab 备份归档与数据中转统一经 MCP <code>colab_drive_request</code> 校验 <strong>只读 (RO) / 可读写 (RW)</strong> 权限。
    </p>

    <div class="oauth-sheet">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <div style="font-weight:700;font-size:14px;">Google Drive (Rclone) 授权链接导入（复制到 Chrome 多开/无痕窗口）</div>
        <span id="driveOauthModeBadge" class="pill">检测中...</span>
      </div>
      <div class="form-grid" style="margin-top:6px;">
        <div class="form-field">
          <label>读写权限（access_mode）</label>
          <select id="driveOauthAccessMode">
            <option value="rw">可读写 (RW) — 允许备份归档与数据中转</option>
            <option value="ro">只读 (RO) — 禁止写入/备份，防误删</option>
          </select>
        </div>
        <div class="form-field">
          <label>默认用途（purpose）</label>
          <select id="driveOauthPurpose">
            <option value="archive">备份归档 (archive)</option>
            <option value="transit">数据中转 (transit)</option>
            <option value="dataset">数据集存储 (dataset)</option>
            <option value="general">通用 (general)</option>
          </select>
        </div>
        <div class="form-field">
          <label>关联 Colab 账号（留空自动按授权邮箱匹配）</label>
          <select id="driveOauthAccountId"><option value="">自动按授权邮箱匹配（或独立网盘）</option></select>
        </div>
        <div class="form-field">
          <label>显示名称（可留空，自动取邮箱前缀）</label>
          <input id="driveOauthLabel" placeholder="例如 主归档盘 (archive-main)" />
        </div>
        <div class="form-field">
          <label>Rclone Remote 名称（可留空，自动生成）</label>
          <input id="driveOauthRemoteName" placeholder="例如 gdrive_archive_main" />
        </div>
        <div class="form-field">
          <label>默认远程根目录（base_path，可选）</label>
          <input id="driveOauthBasePath" placeholder="例如 Research-Backups/my-project" />
        </div>
        <div class="form-field">
          <label>GCP Quota Project（可选）</label>
          <input id="driveOauthQuotaProject" placeholder="例如 my-gcp-quota-project" />
        </div>
        <div class="form-field">
          <label>调度优先级（越小越优先）</label>
          <input id="driveOauthPriority" type="number" value="100" />
        </div>
        <div class="form-field full">
          <label>备注（notes — Agent 调用 MCP 时可直接看到，指导何时用该网盘）</label>
          <textarea id="driveOauthNotes" rows="2" placeholder="例如：仅存放正式实验验收归档包与 manifest.json；或：高速临时中转盘"></textarea>
        </div>
        <div class="form-field full" id="driveOauthStrictRoWrap" style="display:none;">
          <label style="flex-direction:row;align-items:center;gap:6px;display:flex;cursor:pointer;">
            <input id="driveOauthStrictRoScope" type="checkbox" />
            同时在 Google OAuth Scope 层锁死只读 (<code>drive.readonly</code>)（勾选后后续改为 RW 需重新授权）
          </label>
        </div>
      </div>

      <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;align-items:center;">
        <button type="button" id="driveOauthGenerateBtn" class="primary">生成本次网盘授权链接（复制到 Chrome 登录）</button>
        <select id="driveOauthFlowSelect" style="padding:7px 10px;border-radius:4px;border:1.5px solid var(--border-strong);background:var(--bg-elev);color:var(--text);font-size:12.5px;">
          <option value="">自动选择最佳模式（无需 PowerShell）</option>
          <option value="gcloud_sdk_code">Google Cloud SDK 授权链接模式（免 PowerShell）</option>
          <option value="web_callback">全自动回调（配置 GOOGLE_OAUTH_CLIENT 后零粘贴）</option>
          <option value="rclone_loopback">Rclone 专用环回（RCLONE_OAUTH_CLIENT）</option>
        </select>
      </div>

      <div id="driveOauthLinkBox" class="oauth-link-box">
        <div style="font-size:12.5px;font-weight:600;margin-bottom:6px;">
          第 1 步：复制下面链接到 Chrome（不同 Google 账号建议使用对应的 Chrome Profile 或无痕窗口打开，无需 PowerShell）
        </div>
        <textarea id="driveOauthUrlOutput" readonly rows="3" style="width:100%;font-family:var(--font-mono);font-size:12px;padding:8px;border-radius:4px;border:1px solid var(--border-strong);background:var(--bg);color:var(--cobalt);resize:vertical;"></textarea>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" id="copyDriveOauthUrlBtn" class="primary sm">复制网盘授权链接</button>
          <button type="button" id="openDriveOauthUrlBtn" class="sm">新标签页打开</button>
          <button type="button" id="nextDriveOauthBtn" class="sm">导入下一个网盘</button>
          <span id="driveOauthPollStatus" class="pill warn">等待 Chrome 完成授权...</span>
        </div>

        <div id="driveOauthCodeStep" style="display:none;margin-top:12px;padding-top:10px;border-top:1px dashed var(--border-strong);">
          <div style="font-size:12.5px;font-weight:600;margin-bottom:6px;">
            第 2 步：在 Chrome 点「允许」后，将页面显示的授权码粘贴到下方（自动交换全部密钥、生成 rclone 配置并独立加密保存）
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input id="driveOauthCodeInput" placeholder="粘贴 Google 返回的授权码（或完整回调 URL）" style="flex:1;min-width:220px;padding:7px 10px;border-radius:4px;border:1.5px solid var(--border-strong);background:var(--bg);color:var(--text);" />
            <button type="button" id="submitDriveOauthCodeBtn" class="primary sm">提交并自动导入网盘</button>
          </div>
        </div>
      </div>

      <div id="driveOauthImportedLog" style="display:none;margin-top:10px;font-size:12.5px;"></div>
    </div>

    <details class="adv-box">
      <summary style="cursor:pointer;font-weight:600;font-size:13px;">高级方式：粘贴 rclone.conf 批量导入（S3 / R2 / OneDrive / WebDAV / 多网盘）或本地 CLI</summary>
      <div style="margin-top:10px;">
        <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">（可选）本地命令行一键 rclone 授权命令：</div>
        <div style="display:flex;gap:8px;margin-bottom:10px;align-items:center;">
          <textarea id="authRcloneCmdOutput" readonly rows="2" style="flex:1;font-family:var(--font-mono);font-size:11.5px;padding:6px;border-radius:4px;border:1px solid var(--border-strong);background:var(--bg-subtle);color:var(--muted);resize:vertical;"></textarea>
          <button type="button" id="copyAuthRcloneCmdBtn" class="sm">复制命令</button>
        </div>
        <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">或导入已有 rclone.conf：</div>
        <code style="display:block;white-space:pre-wrap;background:var(--bg-subtle);padding:8px;border:1px solid var(--border);border-radius:4px;margin-bottom:12px;">python cli/colab_pool_cli.py import-rclone --file ~/.config/rclone/rclone.conf --access-mode rw --purpose archive --notes "主归档盘"</code>
        <form id="addDriveForm">
          <div class="form-grid">
            <div class="form-field">
              <label>读写权限（access_mode）</label>
              <select id="drvAccessMode">
                <option value="ro">只读 (RO) — 禁止写入/备份，防误删</option>
                <option value="rw">可读写 (RW) — 允许备份归档与数据中转</option>
              </select>
            </div>
            <div class="form-field">
              <label>默认用途（purpose）</label>
              <select id="drvPurpose">
                <option value="archive">备份归档 (archive)</option>
                <option value="transit">数据中转 (transit)</option>
                <option value="dataset">数据集存储 (dataset)</option>
                <option value="general">通用 (general)</option>
              </select>
            </div>
            <div class="form-field">
              <label>关联 Colab 账号（可选）</label>
              <select id="drvAccountId"><option value="">不绑定特定账号（独立外部网盘）</option></select>
            </div>
            <div class="form-field">
              <label>自定义显示名称（单网盘生效，可留空）</label>
              <input id="drvLabel" placeholder="例如 R2 中转盘" />
            </div>
            <div class="form-field">
              <label>默认远程根目录（base_path，可选）</label>
              <input id="drvBasePath" placeholder="例如 Research-Backups/my-project" />
            </div>
            <div class="form-field">
              <label>优先级（越小越优先）</label>
              <input id="drvPriority" type="number" value="100" />
            </div>
            <div class="form-field full">
              <label>备注（notes）</label>
              <textarea id="drvNotes" rows="2" placeholder="例如：仅放正式归档包 / 临时中转盘"></textarea>
            </div>
            <div class="form-field full">
              <label>粘贴 rclone.conf 内容（支持多个 [remote] 段批量导入，绝不明文回显）</label>
              <textarea id="drvIniInput" rows="6" required style="font-family:var(--font-mono);font-size:12px;" placeholder="[s3_transit]&#10;type = s3&#10;provider = Cloudflare&#10;access_key_id = ...&#10;secret_access_key = ..."></textarea>
            </div>
          </div>
          <div class="modal-actions">
            <button type="submit" class="primary sm">加密导入 rclone.conf</button>
          </div>
        </form>
      </div>
    </details>
  </dialog>

  <!-- Edit Rclone Drive Modal -->
  <dialog id="editDriveModal" style="width:min(610px,95vw);">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px;">
      <h3 style="margin:0;">编辑 Rclone 网盘权限与备注</h3>
      <button type="button" class="sm" onclick="document.getElementById('editDriveModal').close()">关闭</button>
    </div>
    <form id="editDriveForm">
      <input type="hidden" id="editDriveId" />
      <div class="form-grid">
        <div class="form-field">
          <label>显示名称 (label)</label>
          <input id="editDrvLabel" required />
        </div>
        <div class="form-field">
          <label>读写权限 (RO / RW)</label>
          <select id="editDrvAccessMode">
            <option value="ro">只读 (RO)</option>
            <option value="rw">可读写 (RW)</option>
          </select>
        </div>
        <div class="form-field">
          <label>用途 (purpose)</label>
          <select id="editDrvPurpose">
            <option value="archive">备份归档 (archive)</option>
            <option value="transit">数据中转 (transit)</option>
            <option value="dataset">数据集存储 (dataset)</option>
            <option value="general">通用 (general)</option>
          </select>
        </div>
        <div class="form-field">
          <label>关联 Colab 账号</label>
          <select id="editDrvAccountId"><option value="">不绑定特定账号</option></select>
        </div>
        <div class="form-field">
          <label>默认远程根目录 (base_path)</label>
          <input id="editDrvBasePath" placeholder="留空表示网盘根目录" />
        </div>
        <div class="form-field">
          <label>调度优先级</label>
          <input id="editDrvPriority" type="number" required />
        </div>
        <div class="form-field full">
          <label>备注 (notes)</label>
          <textarea id="editDrvNotes" rows="3" placeholder="填写该网盘的归档/中转说明与注意事项"></textarea>
        </div>
        <div class="form-field full">
          <label>更新 rclone.conf 凭据（可选，留空保持原加密配置不变）</label>
          <textarea id="editDrvIni" rows="4" style="font-family:var(--font-mono);font-size:12px;" placeholder="如需轮换 token/密钥，粘贴新的 [remote] 配置块"></textarea>
        </div>
        <div class="form-field full">
          <label style="flex-direction:row;align-items:center;gap:8px;display:flex;cursor:pointer;">
            <input id="editDrvEnabled" type="checkbox" /> 启用该网盘（禁用后 MCP 拒绝访问）
          </label>
        </div>
      </div>
      <div class="modal-actions">
        <button type="button" onclick="document.getElementById('editDriveModal').close()">取消</button>
        <button type="submit" class="primary">保存网盘设置</button>
      </div>
    </form>
  </dialog>

  <div id="toast" class="toast"></div>
`;
