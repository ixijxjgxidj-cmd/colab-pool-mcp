export const GOOGLE_FONTS_LINK = `<link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Serif+Display:ital@0;1&family=IBM+Plex+Mono:wght@400;500;600&family=Work+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" />`;

export const DASHBOARD_STYLES = `
    :root {
      --bg: #FAF6F0;
      --bg-elev: #FFFDF9;
      --bg-card: #FFFDF9;
      --bg-subtle: #F2ECE2;
      --bg-well: #EAE2D5;
      --text: #1A1614;
      --muted: #6E645A;
      --ink: #1A1614;
      --border: #D5CBBF;
      --border-strong: #1A1614;
      --accent: #E8553A;
      --accent-strong: #D6452A;
      --cobalt: #2B4C7E;
      --cobalt-soft: rgba(43, 76, 126, 0.10);
      --coral-soft: rgba(232, 85, 58, 0.11);
      --green: #1D7A5F;
      --green-soft: rgba(29, 122, 95, 0.11);
      --amber: #C67A14;
      --amber-soft: rgba(198, 122, 20, 0.13);
      --red: #D93829;
      --red-bg: rgba(217, 56, 41, 0.08);
      --paid: #2B4C7E;
      --free: #1D7A5F;
      --offset-ink: #1A1614;
      --offset-cobalt: #2B4C7E;
      --offset-coral: #E8553A;
      --dot-coral: rgba(232, 85, 58, 0.24);
      --dot-cobalt: rgba(43, 76, 126, 0.20);
      --font-serif: "DM Serif Display", "Songti SC", "Noto Serif SC", "STSong", Georgia, serif;
      --font-sans: "Work Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    [data-theme="dark"] {
      --bg: #151311;
      --bg-elev: #1E1B18;
      --bg-card: #211D1A;
      --bg-subtle: #2B2622;
      --bg-well: #342E29;
      --text: #F4EFE6;
      --muted: #A69B8F;
      --ink: #EAE0D2;
      --border: #3D3630;
      --border-strong: #C8BCA9;
      --accent: #F06449;
      --accent-strong: #E8553A;
      --cobalt: #6D97D6;
      --cobalt-soft: rgba(109, 151, 214, 0.15);
      --coral-soft: rgba(240, 100, 73, 0.15);
      --green: #38B892;
      --green-soft: rgba(56, 184, 146, 0.15);
      --amber: #ECA23B;
      --amber-soft: rgba(236, 162, 59, 0.16);
      --red: #F25A4B;
      --red-bg: rgba(242, 90, 75, 0.12);
      --paid: #6D97D6;
      --free: #38B892;
      --offset-ink: #0A0908;
      --offset-cobalt: #3B5F99;
      --offset-coral: #B83E28;
      --dot-coral: rgba(240, 100, 73, 0.22);
      --dot-cobalt: rgba(109, 151, 214, 0.20);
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

    /* Subtle archival paper grain <= 3.5% opacity (strictly < 5% per spec) */
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 999;
      opacity: 0.032;
      background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    }

    /* Top sticky Risograph press bar */
    header {
      position: sticky;
      top: 0;
      z-index: 30;
      background: var(--bg-elev);
      border-bottom: 2px solid var(--border-strong);
      padding: 12px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;
    }

    .brand-mark {
      position: relative;
      width: 28px;
      height: 28px;
      border: 1.5px solid var(--border-strong);
      background: var(--bg-subtle);
      display: grid;
      place-items: center;
      flex-shrink: 0;
    }
    .brand-mark::before,
    .brand-mark::after {
      content: "";
      position: absolute;
      width: 13px;
      height: 13px;
      border-radius: 50%;
    }
    .brand-mark::before {
      background: var(--accent);
      transform: translate(-2.5px, -2px);
      mix-blend-mode: multiply;
    }
    .brand-mark::after {
      background: var(--cobalt);
      transform: translate(2.5px, 2px);
      opacity: 0.88;
    }
    [data-theme="dark"] .brand-mark::before { mix-blend-mode: normal; opacity: 0.9; }

    .brand-title-group { display: flex; flex-direction: column; }
    .brand-eyebrow {
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--muted);
      line-height: 1.1;
    }
    .brand h1 {
      font-family: var(--font-serif);
      font-size: 22px;
      font-weight: 400;
      margin: 1px 0 0;
      letter-spacing: 0.01em;
      line-height: 1.1;
      text-shadow: 1.2px 1.2px 0 var(--coral-soft), -1px -1px 0 var(--cobalt-soft);
    }

    .controls {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    /* Risograph ink stamps / pills */
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.03em;
      padding: 2px 8px;
      border-radius: 3px;
      border: 1px solid var(--border-strong);
      background: var(--bg-subtle);
      color: var(--text);
      white-space: nowrap;
    }
    .pill.paid {
      background: var(--cobalt-soft);
      color: var(--cobalt);
      border-color: var(--cobalt);
    }
    .pill.free {
      background: var(--green-soft);
      color: var(--green);
      border-color: var(--green);
    }
    .pill.healthy {
      background: var(--green-soft);
      color: var(--green);
      border-color: var(--green);
    }
    .pill.warn {
      background: var(--amber-soft);
      color: var(--amber);
      border-color: var(--amber);
    }
    .pill.danger {
      background: var(--red-bg);
      color: var(--red);
      border-color: var(--red);
    }

    /* Tactile Risograph print buttons with 2px offset registration */
    button, .btn {
      cursor: pointer;
      font-family: var(--font-sans);
      border-radius: 4px;
      padding: 7px 13px;
      font-size: 13px;
      font-weight: 600;
      border: 1.5px solid var(--border-strong);
      background: var(--bg-elev);
      color: var(--text);
      box-shadow: 2px 2px 0 var(--border-strong);
      transition: transform 0.1s ease, box-shadow 0.1s ease, background-color 0.15s ease;
    }
    button:hover, .btn:hover {
      background: var(--bg-subtle);
      transform: translate(-1px, -1px);
      box-shadow: 3px 3px 0 var(--border-strong);
    }
    button:active, .btn:active {
      transform: translate(1.5px, 1.5px);
      box-shadow: 0.5px 0.5px 0 var(--border-strong);
    }
    button.primary {
      background: var(--accent);
      border-color: var(--border-strong);
      color: #FFFDF9;
      box-shadow: 2.5px 2.5px 0 var(--offset-cobalt);
    }
    button.primary:hover {
      background: var(--accent-strong);
      box-shadow: 3.5px 3.5px 0 var(--offset-cobalt);
    }
    button.secondary-cobalt {
      background: var(--cobalt);
      border-color: var(--border-strong);
      color: #FFFDF9;
      box-shadow: 2.5px 2.5px 0 var(--offset-coral);
    }
    button.secondary-cobalt:hover {
      filter: brightness(1.08);
      box-shadow: 3.5px 3.5px 0 var(--offset-coral);
    }
    button.danger {
      background: var(--red-bg);
      border-color: var(--red);
      color: var(--red);
      box-shadow: 2px 2px 0 var(--red);
    }
    button.danger:hover {
      background: var(--red);
      color: #FFFDF9;
    }
    button.sm {
      padding: 4px 9px;
      font-size: 12px;
      box-shadow: 1.5px 1.5px 0 var(--border-strong);
    }
    button.sm.primary { box-shadow: 2px 2px 0 var(--offset-cobalt); }
    button.sm.danger { box-shadow: 1.5px 1.5px 0 var(--red); }

    main {
      max-width: 1440px;
      margin: 0 auto;
      padding: 22px 24px 64px;
    }

    /* Editorial Masthead Banner with decorative-only Halftone Dot Matrix */
    .hero-specimen {
      position: relative;
      overflow: hidden;
      background: var(--bg-subtle);
      border: 1.5px solid var(--border-strong);
      border-radius: 6px;
      padding: 20px 24px;
      margin-bottom: 18px;
      box-shadow: 3px 3px 0 var(--border-strong);
      display: grid;
      grid-template-columns: 1.35fr 1fr;
      gap: 20px;
      align-items: center;
    }
    /* Halftone dot field strictly confined to decorative right-edge zone */
    .hero-specimen::before {
      content: "";
      position: absolute;
      right: -20px;
      top: -20px;
      width: 300px;
      height: 220px;
      pointer-events: none;
      background-image: radial-gradient(circle, var(--dot-coral) 1.6px, transparent 1.7px);
      background-size: 8px 8px;
      mask-image: radial-gradient(ellipse at 75% 35%, #000 15%, transparent 72%);
      -webkit-mask-image: radial-gradient(ellipse at 75% 35%, #000 15%, transparent 72%);
    }
    .hero-specimen::after {
      content: "";
      position: absolute;
      right: 90px;
      bottom: -30px;
      width: 240px;
      height: 160px;
      pointer-events: none;
      background-image: radial-gradient(circle, var(--dot-cobalt) 1.4px, transparent 1.5px);
      background-size: 7px 7px;
      mask-image: radial-gradient(ellipse at 50% 65%, #000 10%, transparent 70%);
      -webkit-mask-image: radial-gradient(ellipse at 50% 65%, #000 10%, transparent 70%);
    }

    .specimen-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      padding: 3px 10px;
      border: 1px solid var(--border-strong);
      background: var(--bg-elev);
      margin-bottom: 8px;
    }
    .specimen-badge i {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--accent);
      display: inline-block;
    }
    .hero-title {
      font-family: var(--font-serif);
      font-size: 28px;
      font-weight: 400;
      line-height: 1.15;
      margin: 0 0 6px;
      letter-spacing: 0.01em;
      text-shadow: 1.5px 1.5px 0 var(--coral-soft), -1px 0 0 var(--cobalt-soft);
    }
    .hero-sub {
      font-size: 13.5px;
      color: var(--muted);
      margin: 0;
      max-width: 640px;
    }

    /* Auth bar styled as Risograph Press Pass */
    .auth-bar {
      position: relative;
      z-index: 1;
      background: var(--bg-elev);
      border: 1.5px solid var(--border-strong);
      border-radius: 5px;
      padding: 13px 15px;
      box-shadow: 2.5px 2.5px 0 var(--offset-cobalt);
      display: flex;
      flex-direction: column;
      gap: 8px;
      transition: box-shadow 0.2s ease, border-color 0.2s ease;
    }
    .auth-bar.need-token {
      border-color: var(--accent);
      box-shadow: 3px 3px 0 var(--accent);
    }
    .auth-bar-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .auth-bar-label {
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .auth-bar-controls {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .auth-bar input {
      flex: 1;
      min-width: 180px;
      padding: 7px 10px;
      border-radius: 4px;
      border: 1.5px solid var(--border-strong);
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-mono);
      font-size: 12.5px;
    }
    .auth-bar input:focus {
      outline: 2px solid var(--cobalt);
      outline-offset: 1px;
    }

    /* KPI Specimen Cards */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 24px;
    }
    @media (max-width: 1180px) {
      .hero-specimen { grid-template-columns: 1fr; }
      .kpi-grid { grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); }
    }

    .kpi {
      position: relative;
      background: var(--bg-card);
      border: 1.5px solid var(--border-strong);
      border-radius: 5px;
      padding: 15px 16px 14px;
      box-shadow: 2.5px 2.5px 0 var(--border-strong);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
    }
    /* Decorative top halftone registration strip (4px high, away from text) */
    .kpi::before {
      content: "";
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 5px;
      background-color: var(--bg-subtle);
      background-image: radial-gradient(circle, var(--accent) 1px, transparent 1.2px);
      background-size: 4px 4px;
      border-bottom: 1px solid var(--border);
    }
    .kpi.cobalt-strip::before {
      background-image: radial-gradient(circle, var(--cobalt) 1px, transparent 1.2px);
    }
    .kpi.teal-strip::before {
      background-image: radial-gradient(circle, var(--green) 1px, transparent 1.2px);
    }

    .kpi-index {
      font-family: var(--font-mono);
      font-size: 10px;
      color: var(--muted);
      letter-spacing: 0.08em;
      text-transform: uppercase;
      display: flex;
      justify-content: space-between;
      margin-top: 2px;
    }
    .kpi-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--muted);
      margin-top: 3px;
    }
    .kpi-value {
      font-family: var(--font-serif);
      font-size: 30px;
      line-height: 1.1;
      margin-top: 8px;
      color: var(--text);
      font-variant-numeric: tabular-nums;
    }
    .kpi-value.coral { color: var(--accent); }
    .kpi-value.cobalt { color: var(--cobalt); }
    .kpi-sub {
      font-size: 11.5px;
      color: var(--muted);
      margin-top: 6px;
      line-height: 1.35;
    }

    .switch-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12.5px;
      font-weight: 600;
      margin-top: 10px;
      padding: 5px 8px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      border-radius: 4px;
    }
    .switch-wrap input[type="checkbox"] {
      accent-color: var(--accent);
      width: 15px;
      height: 15px;
      cursor: pointer;
    }

    /* Orphan alert slip */
    .orphan-banner {
      background: var(--red-bg);
      border: 2px solid var(--red);
      border-radius: 5px;
      padding: 14px 18px;
      margin-bottom: 22px;
      box-shadow: 3px 3px 0 var(--red);
      display: none;
    }
    .orphan-banner.visible { display: block; }
    .orphan-banner h2 {
      margin: 0 0 10px;
      font-size: 14.5px;
      font-weight: 700;
      color: var(--red);
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .orphan-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 9px 12px;
      background: var(--bg-elev);
      border: 1px solid var(--red);
      border-radius: 4px;
      margin-top: 7px;
      font-size: 13px;
    }

    /* Section headers with editorial rule */
    .section-head {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin: 28px 0 14px;
      padding-bottom: 8px;
      border-bottom: 1.5px solid var(--border-strong);
    }
    .section-title-wrap {
      display: flex;
      align-items: baseline;
      gap: 10px;
      flex-wrap: wrap;
    }
    .section-num {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      color: var(--accent);
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .section-head h2 {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 21px;
      font-weight: 400;
      letter-spacing: 0.01em;
    }

    /* Filter toolbar */
    .filter-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .filter-chip {
      padding: 4px 10px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      border-radius: 3px;
      border: 1px solid var(--border-strong);
      background: var(--bg-elev);
      color: var(--muted);
      box-shadow: none;
    }
    .filter-chip:hover {
      background: var(--bg-subtle);
      color: var(--text);
      transform: none;
      box-shadow: 1.5px 1.5px 0 var(--border-strong);
    }
    .filter-chip.active {
      background: var(--cobalt);
      color: #FFFDF9;
      border-color: var(--border-strong);
      box-shadow: 1.5px 1.5px 0 var(--offset-coral);
    }
    .search-input {
      padding: 5px 10px;
      border-radius: 3px;
      border: 1px solid var(--border-strong);
      background: var(--bg-elev);
      color: var(--text);
      font-size: 12.5px;
      min-width: 190px;
    }

    /* Account Swimlanes */
    .lanes {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(430px, 1fr));
      gap: 16px;
    }
    .lane {
      position: relative;
      background: var(--bg-card);
      border: 1.5px solid var(--border-strong);
      border-radius: 5px;
      padding: 16px;
      box-shadow: 3px 3px 0 var(--border-strong);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .lane.tier-paid { box-shadow: 3px 3px 0 var(--offset-cobalt); }
    .lane.tier-free { box-shadow: 3px 3px 0 var(--green); }
    .lane.disabled { opacity: 0.56; filter: grayscale(0.35); }

    .lane-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
    }
    .lane-title {
      font-weight: 700;
      font-size: 15.5px;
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
    }

    .lane-metrics {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      padding: 10px 12px;
      border-radius: 4px;
      font-size: 12px;
    }
    .metric-k {
      font-family: var(--font-mono);
      font-size: 10.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }
    .metric-v {
      font-family: var(--font-mono);
      font-size: 15px;
      font-weight: 600;
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }
    .slot-bar {
      height: 5px;
      background: var(--bg-well);
      border: 1px solid var(--border);
      margin-top: 5px;
      overflow: hidden;
    }
    .slot-bar-fill {
      height: 100%;
      background: var(--cobalt);
      transition: width 0.25s ease;
    }
    .slot-bar-fill.coral { background: var(--accent); }
    .slot-bar-fill.teal { background: var(--green); }

    .inst-list { display: flex; flex-direction: column; gap: 8px; }
    .inst-card {
      border: 1px solid var(--border-strong);
      border-left: 4px solid var(--green);
      background: var(--bg-elev);
      border-radius: 4px;
      padding: 10px 12px;
      font-size: 12.5px;
    }
    .inst-card.orphaned {
      border-color: var(--red);
      border-left-width: 4px;
      background: var(--red-bg);
    }
    .inst-card.idle_warning {
      border-color: var(--amber);
      border-left-width: 4px;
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
    .inst-task { margin-top: 6px; font-weight: 600; color: var(--text); }
    .inst-prog {
      color: var(--cobalt);
      font-family: var(--font-mono);
      font-size: 11.5px;
      margin-top: 3px;
    }

    .empty-slot {
      position: relative;
      font-size: 12.5px;
      color: var(--muted);
      padding: 12px;
      text-align: center;
      border: 1px dashed var(--border-strong);
      border-radius: 4px;
      background: var(--bg-subtle);
    }

    .lane-drives {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding-top: 8px;
      border-top: 1px dashed var(--border-strong);
    }
    .lane-drive-chip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      padding: 6px 10px;
      border-radius: 4px;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      font-size: 12px;
    }

    /* Rclone Drives Archival Index Grid */
    .drives-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(390px, 1fr));
      gap: 16px;
    }
    .drive-card {
      background: var(--bg-card);
      border: 1.5px solid var(--border-strong);
      border-radius: 5px;
      padding: 15px 16px;
      box-shadow: 3px 3px 0 var(--offset-cobalt);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .drive-card.mode-ro { box-shadow: 3px 3px 0 var(--amber); }
    .drive-card.disabled { opacity: 0.55; }
    .drive-notes {
      font-size: 12.5px;
      color: var(--text);
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      border-left: 3.5px solid var(--accent);
      padding: 8px 10px;
      border-radius: 3px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .copy-code {
      cursor: pointer;
      padding: 1px 5px;
      border-radius: 3px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      transition: border-color 0.15s ease;
    }
    .copy-code:hover {
      border-color: var(--accent);
      color: var(--accent);
    }

    /* Audit Ledger Panels & Tables */
    .two-col {
      display: grid;
      grid-template-columns: 1.32fr 1fr;
      gap: 16px;
      margin-top: 18px;
    }
    @media (max-width: 960px) {
      .two-col, .lanes, .drives-grid { grid-template-columns: 1fr; }
      header { padding: 12px 16px; }
      main { padding: 16px 14px 48px; }
    }

    .panel {
      background: var(--bg-card);
      border: 1.5px solid var(--border-strong);
      border-radius: 5px;
      padding: 16px;
      box-shadow: 2.5px 2.5px 0 var(--border-strong);
      overflow-x: auto;
    }
    .panel-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--border);
    }
    .panel-head h3 {
      margin: 0;
      font-family: var(--font-serif);
      font-size: 17px;
      font-weight: 400;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
      font-variant-numeric: tabular-nums;
    }
    th, td {
      text-align: left;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    th {
      font-family: var(--font-mono);
      color: var(--muted);
      font-weight: 600;
      font-size: 11px;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      background: var(--bg-subtle);
      border-bottom: 1.5px solid var(--border-strong);
    }
    tbody tr:hover { background: var(--bg-subtle); }

    code {
      font-family: var(--font-mono);
      font-size: 11.5px;
    }

    /* Risograph Press Sheet Modals */
    dialog {
      background: var(--bg-elev);
      color: var(--text);
      border: 2px solid var(--border-strong);
      border-radius: 6px;
      padding: 22px;
      width: min(580px, 94vw);
      box-shadow: 6px 6px 0 var(--offset-cobalt);
    }
    dialog::backdrop {
      background: rgba(26, 22, 20, 0.62);
      backdrop-filter: blur(1.5px);
    }
    dialog h3 {
      font-family: var(--font-serif);
      font-size: 21px;
      font-weight: 400;
    }
    .oauth-sheet {
      border: 1.5px solid var(--border-strong);
      border-radius: 5px;
      padding: 14px;
      background: var(--bg-subtle);
      box-shadow: 2.5px 2.5px 0 var(--offset-coral);
      margin-bottom: 14px;
    }
    .oauth-link-box {
      display: none;
      margin-top: 12px;
      padding: 12px;
      border-radius: 4px;
      background: var(--bg-elev);
      border: 1.5px solid var(--border-strong);
    }
    .form-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-top: 10px;
    }
    @media (max-width: 600px) { .form-grid { grid-template-columns: 1fr; } }
    .form-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 12.5px;
      font-weight: 500;
    }
    .form-field.full { grid-column: 1 / -1; }
    .form-field input, .form-field select, .form-field textarea {
      padding: 7px 10px;
      border-radius: 4px;
      border: 1.5px solid var(--border-strong);
      background: var(--bg-elev);
      color: var(--text);
      font-family: var(--font-sans);
      font-size: 13px;
    }
    .form-field input:focus, .form-field select:focus, .form-field textarea:focus {
      outline: 2px solid var(--cobalt);
      outline-offset: 1px;
    }
    details.adv-box {
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      padding: 10px 12px;
      background: var(--bg);
    }
    .modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 16px;
    }

    /* Editorial Footer Colophon */
    .colophon {
      margin-top: 32px;
      padding-top: 14px;
      border-top: 1.5px solid var(--border-strong);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
    }

    .toast {
      position: fixed;
      bottom: 22px;
      right: 22px;
      z-index: 60;
      background: var(--bg-elev);
      border: 2px solid var(--border-strong);
      color: var(--text);
      padding: 10px 16px;
      border-radius: 4px;
      box-shadow: 4px 4px 0 var(--offset-coral);
      font-family: var(--font-sans);
      font-weight: 600;
      font-size: 13px;
      display: none;
    }
`;
