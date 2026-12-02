import { GOOGLE_FONTS_LINK } from "./styles.js";

function escapeTitleHtml(raw: string): string {
  return raw.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

export function renderOAuthResultPage(
  title: string,
  detailHtml: string,
  ok: boolean,
  stampLabel = "OAUTH VAULT RECEIPT",
): Response {
  const safeTitle = escapeTitleHtml(title);
  const accent = ok ? "#1D7A5F" : "#D93829";
  const offset = ok ? "#2B4C7E" : "#E8553A";
  const statusTag = ok ? "STAMP · VERIFIED & ISOLATED" : "STAMP · ACTION REQUIRED";

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} · Colab Pool MCP</title>
  ${GOOGLE_FONTS_LINK}
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background-color: #FAF6F0;
      color: #1A1614;
      font-family: "Work Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    .sheet {
      position: relative;
      overflow: hidden;
      max-width: 540px;
      width: 100%;
      background: #FFFDF9;
      border: 2px solid #1A1614;
      border-radius: 6px;
      padding: 28px 28px 24px;
      box-shadow: 5px 5px 0 ${offset};
    }
    .sheet::before {
      content: "";
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 7px;
      background-color: #F2ECE2;
      background-image: radial-gradient(circle, ${accent} 1.3px, transparent 1.4px);
      background-size: 5px 5px;
      border-bottom: 1.5px solid #1A1614;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 14px;
      font-family: "IBM Plex Mono", ui-monospace, Consolas, monospace;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .stamp {
      padding: 3px 9px;
      border: 1.5px solid ${accent};
      color: ${accent};
      background: ${ok ? "rgba(29, 122, 95, 0.09)" : "rgba(217, 56, 41, 0.09)"};
      border-radius: 3px;
    }
    h2 {
      margin: 0 0 12px;
      font-family: "DM Serif Display", "Songti SC", Georgia, serif;
      font-size: 26px;
      font-weight: 400;
      line-height: 1.2;
      color: #1A1614;
    }
    .detail {
      color: #3D3630;
      font-size: 14px;
      line-height: 1.65;
      background: #F2ECE2;
      border: 1px solid #D5CBBF;
      border-left: 3.5px solid ${accent};
      padding: 12px 14px;
      border-radius: 4px;
      margin: 0 0 18px;
    }
    code {
      font-family: "IBM Plex Mono", ui-monospace, Consolas, monospace;
      font-size: 12px;
      background: #FFFDF9;
      padding: 1px 5px;
      border: 1px solid #D5CBBF;
      border-radius: 3px;
    }
    .footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      font-size: 13px;
      color: #6E645A;
    }
    a.btn {
      display: inline-block;
      padding: 8px 14px;
      background: #E8553A;
      color: #FFFDF9;
      text-decoration: none;
      font-weight: 600;
      border: 1.5px solid #1A1614;
      border-radius: 4px;
      box-shadow: 2.5px 2.5px 0 #2B4C7E;
    }
    a.btn:hover { background: #D6452A; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="meta-row">
      <span>${escapeTitleHtml(stampLabel)}</span>
      <span class="stamp">${statusTag}</span>
    </div>
    <h2>${safeTitle}</h2>
    <div class="detail">${detailHtml}</div>
    <div class="footer">
      <a class="btn" href="/">返回 Colab Pool 控制台</a>
      <span>原控制台标签页会自动检测并刷新</span>
    </div>
  </div>
</body>
</html>`;

  return new Response(html, {
    status: ok ? 200 : 400,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
