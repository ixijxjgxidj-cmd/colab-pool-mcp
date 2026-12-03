export const GOOGLE_FONTS_LINK = `<link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Serif+Display:ital@0;1&family=IBM+Plex+Mono:wght@400;500;600&family=Work+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />`;

export const DASHBOARD_STYLES = `
    :root {
      color-scheme: light;
      --bg: #FAF6F0;
      --bg-elev: #FFFDF9;
      --bg-card: #FFFDF9;
      --bg-subtle: #F3EDE3;
      --bg-well: #EAE2D5;
      --text: #1A1614;
      --muted: #665D53;
      --ink: #1A1614;
      --border: #DDD4C7;
      --border-subtle: #EAE2D7;
      --border-strong: #1A1614;
      --accent: #C53B21;
      --accent-strong: #B3321A;
      --accent-ink: #C53B21;
      --cobalt: #2B4C7E;
      --cobalt-soft: rgba(43, 76, 126, 0.10);
      --coral-soft: rgba(197, 59, 33, 0.11);
      --green: #16684F;
      --green-soft: rgba(22, 104, 79, 0.11);
      --amber: #945504;
      --amber-soft: rgba(198, 122, 20, 0.14);
      --red: #BF2A1D;
      --red-bg: rgba(191, 42, 29, 0.08);
      --toggle-thumb: #FFFDF9;
      --offset-cobalt: #2B4C7E;
      --offset-coral: #C53B21;
      --shadow-card: 0 1px 2px rgba(26, 22, 20, 0.05);
      --shadow-popover: 0 10px 28px rgba(26, 22, 20, 0.16);
      --shadow-riso-cta: 2px 2px 0 var(--offset-cobalt);
      --shadow-riso-alert: 3px 3px 0 var(--red);
      --tip-bg: #1A1614;
      --tip-text: #FAF6F0;
      --font-serif: "DM Serif Display", "Songti SC", "Noto Serif SC", "STSong", Georgia, serif;
      --font-sans: "Work Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    [data-theme="dark"] {
      color-scheme: dark;
      --bg: #151311;
      --bg-elev: #1E1B18;
      --bg-card: #211D1A;
      --bg-subtle: #2A2521;
      --bg-well: #342E29;
      --text: #F4EFE6;
      --muted: #ABA094;
      --ink: #EAE0D2;
      --border: #3A332D;
      --border-subtle: #2E2824;
      --border-strong: #C8BCA9;
      --accent: #C94127;
      --accent-strong: #B5351D;
      --accent-ink: #F27359;
      --cobalt: #7FA9E5;
      --cobalt-soft: rgba(127, 169, 229, 0.16);
      --coral-soft: rgba(242, 115, 89, 0.17);
      --green: #3CC29B;
      --green-soft: rgba(60, 194, 155, 0.16);
      --amber: #F2B154;
      --amber-soft: rgba(242, 177, 84, 0.17);
      --red: #F56B5E;
      --red-bg: rgba(245, 107, 94, 0.14);
      --toggle-thumb: #F4EFE6;
      --offset-cobalt: #3B5F99;
      --offset-coral: #B83E28;
      --shadow-card: 0 1px 3px rgba(0, 0, 0, 0.28);
      --shadow-popover: 0 12px 32px rgba(0, 0, 0, 0.56);
      --tip-bg: #F4EFE6;
      --tip-text: #151311;
    }

    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }

    body {
      margin: 0;
      font-family: var(--font-sans);
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.5;
      position: relative;
      min-height: 100vh;
      -webkit-font-smoothing: antialiased;
    }

    /* Subtle archival paper grain */
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 999;
      opacity: 0.03;
      background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    }
    [data-theme="dark"] body::before { opacity: 0.022; }

    /* Auth visibility switching */
    body[data-auth="unauthenticated"] .auth-only { display: none !important; }
    body[data-auth="authenticated"] #authGate { display: none !important; }
    body[data-auth="unauthenticated"] #consoleWorkspace { display: none !important; }

    /* Focus visibility */
    :focus-visible {
      outline: 2px solid var(--cobalt);
      outline-offset: 2px;
    }

    /* Compact sticky top header */
    header {
      position: sticky;
      top: 0;
      z-index: 30;
      min-height: 54px;
      background: var(--bg-elev);
      border-bottom: 1px solid var(--border);
      padding: 8px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .brand-mark {
      position: relative;
      width: 26px;
      height: 26px;
      border: 1px solid var(--border-strong);
      border-radius: 5px;
      background: var(--bg-subtle);
      display: grid;
      place-items: center;
      flex-shrink: 0;
    }
    .brand-mark::before,
    .brand-mark::after {
      content: "";
      position: absolute;
      width: 12px;
      height: 12px;
      border-radius: 50%;
    }
    .brand-mark::before {
      background: var(--accent);
      transform: translate(-2.2px, -1.8px);
      mix-blend-mode: multiply;
    }
    .brand-mark::after {
      background: var(--cobalt);
      transform: translate(2.2px, 1.8px);
      opacity: 0.88;
    }
    [data-theme="dark"] .brand-mark::before {
      mix-blend-mode: normal;
      opacity: 0.9;
    }

    .brand h1 {
      font-family: var(--font-serif);
      font-size: 20px;
      font-weight: 400;
      margin: 0;
      letter-spacing: 0.01em;
      line-height: 1.1;
    }

    .controls {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .conn-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 4px 3px 10px;
      border-radius: 999px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      font-size: 12px;
      color: var(--text);
    }
    .status-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--green);
      box-shadow: 0 0 0 3px var(--green-soft);
      flex-shrink: 0;
    }
    .conn-disconnect {
      border: none;
      background: transparent;
      box-shadow: none;
      color: var(--muted);
      font-size: 12px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 999px;
    }
    .conn-disconnect:hover {
      background: var(--bg-elev);
      color: var(--red);
      transform: none;
      box-shadow: none;
    }

    /* Crisp low-noise pills / badges */
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.02em;
      padding: 2px 7px;
      border-radius: 4px;
      border: 1px solid transparent;
      background: var(--bg-subtle);
      color: var(--muted);
      white-space: nowrap;
    }
    .pill.wrap {
      white-space: normal;
      word-break: break-word;
      max-width: 100%;
    }
    .pill.paid {
      background: var(--cobalt-soft);
      color: var(--cobalt);
    }
    .pill.free,
    .pill.healthy,
    .pill.rw {
      background: var(--green-soft);
      color: var(--green);
    }
    .pill.warn,
    .pill.ro {
      background: var(--amber-soft);
      color: var(--amber);
    }
    .pill.danger {
      background: var(--red-bg);
      color: var(--red);
      border-color: rgba(191, 42, 29, 0.34);
    }

    /* De-noised buttons: quiet default, tactile Risograph accent ONLY on primary CTA */
    button, .btn {
      cursor: pointer;
      font-family: var(--font-sans);
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 13px;
      font-weight: 500;
      border: 1px solid var(--border);
      background: var(--bg-elev);
      color: var(--text);
      box-shadow: none;
      transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.1s ease, box-shadow 0.1s ease;
    }
    button:hover, .btn:hover {
      background: var(--bg-subtle);
      border-color: var(--muted);
    }
    button:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    button.btn-ghost {
      background: transparent;
      border-color: transparent;
      color: var(--muted);
    }
    button.btn-ghost:hover {
      background: var(--bg-subtle);
      border-color: transparent;
      color: var(--text);
    }

    button.primary {
      background: var(--accent);
      border: 1.5px solid var(--border-strong);
      color: #FFFDF9;
      font-weight: 600;
      box-shadow: var(--shadow-riso-cta);
    }
    button.primary:hover:not(:disabled) {
      background: var(--accent-strong);
      border-color: var(--border-strong);
      transform: translate(-1px, -1px);
      box-shadow: 3px 3px 0 var(--offset-cobalt);
    }
    button.primary:active:not(:disabled) {
      transform: translate(1px, 1px);
      box-shadow: 1px 1px 0 var(--offset-cobalt);
    }

    button.danger {
      background: var(--red-bg);
      border-color: rgba(191, 42, 29, 0.42);
      color: var(--red);
      font-weight: 600;
    }
    button.danger:hover:not(:disabled) {
      background: #B8271B;
      border-color: #B8271B;
      color: #FFFDF9;
    }

    button.sm {
      padding: 4px 9px;
      font-size: 12px;
      border-radius: 5px;
    }
    button.sm.primary {
      box-shadow: 1.5px 1.5px 0 var(--offset-cobalt);
    }

    main {
      max-width: 1380px;
      margin: 0 auto;
      padding: 20px 24px 56px;
    }

    /* Centered Unauthenticated Token Login Gate */
    .auth-gate {
      min-height: calc(100vh - 140px);
      display: grid;
      place-items: center;
      padding: 28px 16px;
    }
    .login-card {
      width: min(410px, 100%);
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 30px 26px 26px;
      box-shadow: var(--shadow-card);
      display: flex;
      flex-direction: column;
      gap: 18px;
    }
    .login-head {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 10px;
    }
    .login-head .brand-mark {
      width: 36px;
      height: 36px;
      border-radius: 8px;
    }
    .login-head h2 {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 24px;
      font-weight: 400;
      line-height: 1.2;
    }
    .login-head p {
      margin: 0;
      font-size: 13px;
      color: var(--muted);
    }
    .login-form {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .login-input-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .login-input-row input {
      flex: 1;
      min-width: 0;
      padding: 9px 12px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-mono);
      font-size: 13px;
    }
    .login-input-row input:focus {
      outline: 2px solid transparent;
      border-color: var(--cobalt);
      box-shadow: 0 0 0 2px var(--cobalt-soft);
    }
    .login-submit {
      width: 100%;
      padding: 9px 14px;
      font-size: 14px;
    }
    .login-error {
      font-size: 12.5px;
      color: var(--red);
      background: var(--red-bg);
      border: 1px solid rgba(191, 42, 29, 0.34);
      border-radius: 6px;
      padding: 8px 10px;
    }
    .login-error:empty {
      display: none;
    }
    .login-hint {
      font-size: 11.5px;
      color: var(--muted);
      text-align: center;
      margin: 0;
    }

    /* High-contrast Orphan Alert Banner (reserved strong visual weight) */
    .orphan-banner {
      background: var(--red-bg);
      border: 1.5px solid var(--red);
      border-radius: 8px;
      padding: 12px 16px;
      margin-bottom: 18px;
      box-shadow: var(--shadow-riso-alert);
    }
    .orphan-banner[hidden] { display: none; }
    .orphan-banner-head {
      display: flex;
      align-items: center;
      gap: 6px;
      margin: 0 0 8px;
      font-size: 13.5px;
      font-weight: 700;
      color: var(--red);
    }
    .orphan-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      padding: 8px 12px;
      background: var(--bg-elev);
      border: 1px solid rgba(191, 42, 29, 0.35);
      border-radius: 6px;
      margin-top: 6px;
      font-size: 13px;
    }

    /* Compact 4-cell KPI strip */
    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 8px;
      box-shadow: var(--shadow-card);
      margin-bottom: 20px;
    }
    .kpi-cell {
      padding: 13px 18px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .kpi-cell + .kpi-cell {
      border-left: 1px solid var(--border-subtle);
    }
    .kpi-label {
      font-size: 12px;
      font-weight: 500;
      color: var(--muted);
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .kpi-value {
      font-family: var(--font-serif);
      font-size: 26px;
      line-height: 1.15;
      margin-top: 2px;
      color: var(--text);
      font-variant-numeric: tabular-nums;
      word-break: break-word;
    }
    .kpi-value.cobalt { color: var(--cobalt); }
    .kpi-value.coral { color: var(--accent-ink); }
    .kpi-meta {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }

    /* Main 3-Tab Bar */
    .main-tabs-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 16px;
      flex-wrap: wrap;
    }
    .main-tabs {
      display: flex;
      align-items: center;
      gap: 4px;
      max-width: 100%;
    }
    .main-tab {
      position: relative;
      background: transparent;
      border: none;
      border-radius: 6px 6px 0 0;
      padding: 10px 15px;
      font-size: 14px;
      font-weight: 600;
      color: var(--muted);
      display: inline-flex;
      align-items: center;
      gap: 7px;
      flex-shrink: 0;
    }
    .main-tab:hover {
      color: var(--text);
      background: var(--bg-subtle);
      border-color: transparent;
    }
    .main-tab[aria-selected="true"],
    .main-tab.active {
      color: var(--text);
    }
    .main-tab[aria-selected="true"]::after,
    .main-tab.active::after {
      content: "";
      position: absolute;
      left: 10px;
      right: 10px;
      bottom: -1px;
      height: 2.5px;
      background: var(--accent-ink);
      border-radius: 2px 2px 0 0;
    }
    .tab-count {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--bg-subtle);
      color: var(--muted);
    }
    .main-tab[aria-selected="true"] .tab-count,
    .main-tab.active .tab-count {
      background: var(--coral-soft);
      color: var(--accent-ink);
    }
    .last-updated {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted);
      padding-bottom: 4px;
    }

    .tab-panel[hidden] { display: none; }

    /* Tab toolbars */
    .tab-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 14px;
    }
    .toolbar-right {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin-left: auto;
    }

    /* Filter chips & search */
    .filter-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .filter-chip {
      padding: 5px 10px;
      font-size: 12.5px;
      font-weight: 500;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--muted);
    }
    .filter-chip:hover {
      background: var(--bg-subtle);
      color: var(--text);
    }
    .filter-chip.active {
      background: var(--cobalt-soft);
      color: var(--cobalt);
      border-color: var(--cobalt);
      font-weight: 600;
    }
    .search-input {
      padding: 5px 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text);
      font-size: 12.5px;
      min-width: 195px;
    }
    .search-input:focus {
      outline: 2px solid transparent;
      border-color: var(--cobalt);
      box-shadow: 0 0 0 2px var(--cobalt-soft);
    }

    /* Inline Overflow Switch in Accounts Toolbar */
    .overflow-switch {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 6px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      font-size: 12.5px;
      color: var(--text);
    }
    .overflow-switch label {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      cursor: pointer;
      font-weight: 500;
      user-select: none;
    }
    .toggle-input {
      appearance: none;
      -webkit-appearance: none;
      width: 30px;
      height: 17px;
      border-radius: 999px;
      background: var(--bg-well);
      border: 1px solid var(--border);
      position: relative;
      cursor: pointer;
      transition: background-color 0.15s ease, border-color 0.15s ease;
      flex-shrink: 0;
      margin: 0;
    }
    .toggle-input::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 11px;
      height: 11px;
      border-radius: 50%;
      background: var(--toggle-thumb);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
      transition: transform 0.15s ease;
    }
    .toggle-input:checked {
      background: var(--accent);
      border-color: var(--accent);
    }
    .toggle-input:checked::after {
      transform: translateX(13px);
    }

    /* Account Swimlanes & Drive Cards (de-noised 1px borders + whitespace) */
    .lanes {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(410px, 100%), 1fr));
      gap: 14px;
    }
    .drives-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(380px, 100%), 1fr));
      gap: 14px;
    }
    .lane, .drive-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px;
      box-shadow: var(--shadow-card);
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
      transition: border-color 0.15s ease;
    }
    .lane:hover, .drive-card:hover {
      border-color: var(--muted);
    }
    .lane.disabled, .drive-card.disabled {
      opacity: 0.56;
    }

    .lane-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      flex-wrap: wrap;
    }
    .lane-top-info {
      min-width: 0;
      flex: 1 1 200px;
    }
    .lane-top-actions {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      flex-shrink: 0;
    }
    .lane-title {
      font-weight: 600;
      font-size: 15px;
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .lane-email {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted);
      margin-top: 3px;
      word-break: break-all;
    }

    .lane-metrics {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      padding: 10px 12px;
      border-radius: 6px;
      font-size: 12px;
    }
    .metric-k {
      font-size: 11px;
      color: var(--muted);
    }
    .metric-v {
      font-family: var(--font-mono);
      font-size: 14.5px;
      font-weight: 600;
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }
    .slot-bar {
      height: 4px;
      background: var(--bg-well);
      border-radius: 999px;
      margin-top: 6px;
      overflow: hidden;
    }
    .slot-bar-fill {
      height: 100%;
      background: var(--cobalt);
      border-radius: 999px;
      transition: width 0.25s ease;
    }
    .slot-bar-fill.coral { background: var(--accent-ink); }
    .slot-bar-fill.teal { background: var(--green); }

    .inst-list { display: flex; flex-direction: column; gap: 8px; }
    .inst-card {
      border: 1px solid var(--border);
      border-left: 3px solid var(--green);
      background: var(--bg-elev);
      border-radius: 6px;
      padding: 10px 12px;
      font-size: 12.5px;
      min-width: 0;
    }
    .inst-card.orphaned {
      border-color: rgba(191, 42, 29, 0.45);
      border-left-color: var(--red);
      background: var(--red-bg);
    }
    .inst-card.idle_warning {
      border-color: rgba(198, 122, 20, 0.45);
      border-left-color: var(--amber);
      background: var(--amber-soft);
    }
    .inst-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .inst-meta {
      color: var(--muted);
      font-size: 11.5px;
      margin-top: 5px;
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      font-family: var(--font-mono);
    }
    .inst-task { margin-top: 5px; font-weight: 600; color: var(--text); word-break: break-word; }
    .inst-prog {
      color: var(--cobalt);
      font-family: var(--font-mono);
      font-size: 11.5px;
      margin-top: 3px;
      word-break: break-word;
    }

    .empty-slot {
      font-size: 12.5px;
      color: var(--muted);
      padding: 12px;
      text-align: center;
      border: 1px dashed var(--border);
      border-radius: 6px;
      background: var(--bg-subtle);
    }

    .lane-drives {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding-top: 10px;
      border-top: 1px solid var(--border-subtle);
    }
    .lane-drives-head {
      font-size: 11.5px;
      color: var(--muted);
      font-weight: 500;
    }
    .lane-drive-chip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      padding: 6px 10px;
      border-radius: 6px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-subtle);
      font-size: 12px;
    }

    .drive-meta-row {
      font-size: 12px;
      color: var(--muted);
    }
    .drive-notes {
      font-size: 12.5px;
      color: var(--text);
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      border-left: 2px solid var(--border);
      padding: 8px 10px;
      border-radius: 5px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .drive-notes.empty {
      color: var(--muted);
    }

    button.copy-code {
      display: inline-flex;
      align-items: center;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 400;
      padding: 1px 5px;
      border-radius: 4px;
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      color: var(--muted);
      line-height: 1.35;
      max-width: 100%;
      overflow-wrap: anywhere;
    }
    button.copy-code:hover {
      border-color: var(--cobalt);
      color: var(--cobalt);
      background: var(--bg-elev);
    }

    /* Audit Sub-Tabs & Table */
    .sub-tabs {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 3px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      border-radius: 7px;
      margin-bottom: 14px;
      max-width: 100%;
      flex-wrap: wrap;
    }
    [data-theme="dark"] .sub-tabs {
      background: var(--bg);
    }
    .sub-tab {
      border: 1px solid transparent;
      background: transparent;
      padding: 5px 12px;
      border-radius: 5px;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--muted);
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .sub-tab:hover {
      color: var(--text);
      background: transparent;
      border-color: transparent;
    }
    .sub-tab[aria-selected="true"],
    .sub-tab.active {
      background: var(--bg-card);
      color: var(--text);
      border-color: var(--border-subtle);
      box-shadow: var(--shadow-card);
    }
    [data-theme="dark"] .sub-tab[aria-selected="true"],
    [data-theme="dark"] .sub-tab.active {
      background: var(--bg-subtle);
      border-color: var(--border);
    }

    .audit-panel {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 8px;
      box-shadow: var(--shadow-card);
      overflow-x: auto;
    }
    .audit-panel[hidden] { display: none; }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
      font-variant-numeric: tabular-nums;
    }
    th, td {
      text-align: left;
      padding: 10px 14px;
      border-bottom: 1px solid var(--border-subtle);
      vertical-align: top;
    }
    th {
      font-size: 12px;
      font-weight: 600;
      color: var(--muted);
      background: var(--bg-subtle);
      border-bottom: 1px solid var(--border);
      white-space: nowrap;
    }
    tbody tr:last-child td { border-bottom: none; }
    tbody tr:hover { background: var(--bg-subtle); }

    code {
      font-family: var(--font-mono);
      font-size: 11.5px;
    }

    /* Modals */
    dialog {
      background: var(--bg-elev);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 20px 22px;
      width: min(560px, 94vw);
      max-height: 90vh;
      overflow-y: auto;
      box-shadow: var(--shadow-popover);
    }
    dialog::backdrop {
      background: rgba(26, 22, 20, 0.56);
      backdrop-filter: blur(1.5px);
    }
    [data-theme="dark"] dialog::backdrop {
      background: rgba(10, 9, 8, 0.74);
    }

    .modal-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--border-subtle);
      margin-bottom: 14px;
    }
    .modal-head h3 {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 20px;
      font-weight: 400;
    }

    /* Modal Inner Tabs */
    .modal-tabs {
      display: flex;
      align-items: center;
      gap: 4px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 14px;
    }
    .modal-tab {
      position: relative;
      border: none;
      background: transparent;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 600;
      color: var(--muted);
      border-radius: 6px 6px 0 0;
    }
    .modal-tab:hover {
      color: var(--text);
      background: var(--bg-subtle);
      border-color: transparent;
    }
    .modal-tab[aria-selected="true"],
    .modal-tab.active {
      color: var(--text);
    }
    .modal-tab[aria-selected="true"]::after,
    .modal-tab.active::after {
      content: "";
      position: absolute;
      left: 8px;
      right: 8px;
      bottom: -1px;
      height: 2px;
      background: var(--cobalt);
      border-radius: 2px 2px 0 0;
    }
    .modal-tab-panel[hidden] { display: none; }

    /* Segmented RO / RW Control */
    .segmented {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 3px;
      padding: 3px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      border-radius: 7px;
    }
    [data-theme="dark"] .segmented {
      background: var(--bg);
    }
    .segmented-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      width: 100%;
      padding: 6px 10px;
      border-radius: 5px;
      border: 1px solid transparent;
      background: transparent;
      font-size: 13px;
      font-weight: 600;
      color: var(--muted);
    }
    .segmented-btn:hover {
      color: var(--text);
      background: transparent;
      border-color: transparent;
    }
    .segmented-btn.active {
      background: var(--bg-card);
      color: var(--text);
      border-color: var(--border-subtle);
      box-shadow: var(--shadow-card);
    }
    [data-theme="dark"] .segmented-btn.active {
      background: var(--bg-subtle);
      border-color: var(--border);
    }
    .segmented-btn[data-mode="ro"].active {
      color: var(--amber);
      border-color: rgba(198, 122, 20, 0.38);
    }
    .segmented-btn[data-mode="rw"].active {
      color: var(--green);
      border-color: rgba(22, 104, 79, 0.38);
    }

    /* Step instructions & OAuth link box */
    .oauth-action-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
    .step-list-wrap {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      margin: 0 0 10px;
      padding: 9px 12px;
      border-radius: 6px;
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      font-size: 12.5px;
      color: var(--muted);
    }
    .step-list {
      margin: 0;
      padding-left: 18px;
      line-height: 1.65;
    }
    .oauth-link-box {
      display: none;
      margin-top: 12px;
      padding: 12px;
      border-radius: 7px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
    }
    .oauth-url-out {
      width: 100%;
      font-family: var(--font-mono);
      font-size: 12px;
      padding: 8px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--cobalt);
      resize: vertical;
    }
    .oauth-code-step {
      display: none;
      margin-top: 12px;
      padding-top: 10px;
      border-top: 1px dashed var(--border);
    }
    .oauth-code-row {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      margin-top: 6px;
    }
    .oauth-code-row input {
      flex: 1;
      min-width: 0;
      padding: 7px 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
    }

    /* Collapsible Advanced Config */
    details.adv-config {
      margin-top: 14px;
      border: 1px solid var(--border-subtle);
      border-radius: 7px;
      background: var(--bg-subtle);
    }
    details.adv-config > summary {
      list-style: none;
      cursor: pointer;
      padding: 8px 12px;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--muted);
      display: flex;
      align-items: center;
      gap: 6px;
      user-select: none;
      border-radius: 7px;
    }
    details.adv-config > summary::-webkit-details-marker { display: none; }
    details.adv-config > summary::before {
      content: "▸";
      font-size: 11px;
      display: inline-block;
      transition: transform 0.15s ease;
      color: var(--muted);
    }
    details.adv-config[open] > summary {
      color: var(--text);
      border-bottom: 1px solid var(--border-subtle);
      border-radius: 7px 7px 0 0;
    }
    details.adv-config[open] > summary::before {
      transform: rotate(90deg);
    }
    .adv-config-body {
      padding: 12px;
      background: var(--bg-card);
      border-radius: 0 0 6px 6px;
    }

    /* Form grids */
    .form-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .form-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 12.5px;
      font-weight: 500;
      min-width: 0;
    }
    .form-field.full { grid-column: 1 / -1; }
    .form-field[hidden] { display: none; }
    .field-label-row {
      display: inline-flex;
      align-items: center;
      gap: 2px;
    }
    .checkbox-row {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .checkbox-row label {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      cursor: pointer;
    }
    .form-field input,
    .form-field select,
    .form-field textarea {
      width: 100%;
      min-width: 0;
      padding: 7px 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      font-size: 13px;
    }
    .form-field input[type="checkbox"] {
      padding: 0;
      width: 15px;
      height: 15px;
      accent-color: var(--accent);
    }
    .form-field input:not([type="checkbox"]):focus,
    .form-field select:focus,
    .form-field textarea:focus {
      outline: 2px solid transparent;
      border-color: var(--cobalt);
      box-shadow: 0 0 0 2px var(--cobalt-soft);
    }

    .cli-box {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      margin-bottom: 12px;
    }
    .cli-box textarea,
    .cli-code {
      flex: 1;
      min-width: 0;
      font-family: var(--font-mono);
      font-size: 11.5px;
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-subtle);
      color: var(--muted);
      resize: vertical;
      white-space: pre-wrap;
      word-break: break-all;
    }

    .modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 16px;
    }
    .modal-actions[hidden] { display: none; }

    /* Accessible ? Tooltip trigger (24px hit area, crisp 16px visual circle) + Top-Layer floating bubble */
    .tip-trigger {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      padding: 0;
      border: none;
      background: transparent;
      color: var(--muted);
      cursor: help;
      flex-shrink: 0;
      border-radius: 999px;
    }
    .tip-trigger:hover,
    .tip-trigger:focus-visible {
      background: transparent;
      border-color: transparent;
      color: var(--cobalt);
    }
    .tip-dot {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      line-height: 1;
      pointer-events: none;
    }
    .tip-trigger:hover .tip-dot,
    .tip-trigger:focus-visible .tip-dot {
      border-color: var(--cobalt);
      background: var(--bg-elev);
    }

    .floating-tooltip {
      position: fixed;
      inset: auto;
      margin: 0;
      max-width: min(260px, calc(100vw - 24px));
      padding: 7px 10px;
      border: none;
      border-radius: 6px;
      background: var(--tip-bg);
      color: var(--tip-text);
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 400;
      line-height: 1.45;
      box-shadow: var(--shadow-popover);
      z-index: 9999;
      pointer-events: none;
      display: none;
    }
    .floating-tooltip.open,
    .floating-tooltip:popover-open {
      display: block;
    }

    /* Minimal Footer Colophon */
    .colophon {
      margin-top: 36px;
      padding-top: 14px;
      border-top: 1px solid var(--border-subtle);
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 4px;
      font-size: 12px;
      color: var(--muted);
    }
    .vault-mark {
      display: inline-flex;
      align-items: center;
      gap: 2px;
    }

    /* Top-Layer Toast (works above open <dialog> modals) */
    .toast {
      position: fixed;
      inset: auto 20px 20px auto;
      margin: 0;
      z-index: 9998;
      max-width: min(420px, calc(100vw - 32px));
      background: var(--bg-elev);
      border: 1.5px solid var(--border-strong);
      color: var(--text);
      padding: 10px 15px;
      border-radius: 6px;
      box-shadow: 3px 3px 0 var(--offset-coral);
      font-weight: 600;
      font-size: 13px;
      word-break: break-word;
      display: none;
    }
    .toast.visible,
    .toast:popover-open {
      display: block;
    }

    /* Responsive breakpoints */
    @media (max-width: 1024px) {
      .kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .kpi-cell:nth-child(odd) { border-left: none; }
      .kpi-cell:nth-child(n+3) { border-top: 1px solid var(--border-subtle); }
      .lanes, .drives-grid { grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr)); }
    }

    @media (max-width: 768px) {
      header { padding: 10px 14px; }
      main { padding: 16px 14px 48px; }
      .kpi-cell { padding: 11px 13px; }
      .kpi-value { font-size: 22px; }
      .main-tabs-bar { gap: 6px; }
      .main-tabs { overflow-x: auto; scrollbar-width: none; white-space: nowrap; }
      .last-updated { width: 100%; padding-bottom: 6px; }
      .tab-toolbar { flex-direction: column; align-items: stretch; }
      .toolbar-right { margin-left: 0; justify-content: space-between; }
      .search-input { width: 100%; min-width: 0; }
      .lanes, .drives-grid, .form-grid { grid-template-columns: minmax(0, 1fr); }
      .sub-tabs { display: flex; width: 100%; }
      .sub-tab { flex: 1 1 auto; justify-content: center; padding: 5px 8px; }
      .audit-panel table { min-width: 620px; }
      .login-card { padding: 24px 18px; }
      .toast { right: 16px; left: 16px; bottom: 16px; max-width: none; }
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
      }
    }
`;
