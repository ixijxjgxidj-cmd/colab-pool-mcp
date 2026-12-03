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
  stampLabel = "授权结果",
): Response {
  const safeTitle = escapeTitleHtml(title);
  const accent = ok ? "#1D7A5F" : "#D93829";
  const statusTag = ok ? "授权成功" : "需要处理";

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} · Colab Pool</title>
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
      max-width: 500px;
      width: 100%;
      background: #FFFDF9;
      border: 1px solid #DDD4C7;
      border-radius: 10px;
      padding: 26px 26px 22px;
      box-shadow: 0 8px 24px rgba(26, 22, 20, 0.08);
    }
    .sheet::before {
      content: "";
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 4px;
      background: ${accent};
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 12px;
      font-size: 12px;
      font-weight: 600;
      color: #6E645A;
    }
    .stamp {
      padding: 2px 8px;
      color: ${accent};
      background: ${ok ? "rgba(29, 122, 95, 0.10)" : "rgba(217, 56, 41, 0.10)"};
      border-radius: 4px;
    }
    h2 {
      margin: 0 0 12px;
      font-family: "DM Serif Display", "Songti SC", Georgia, serif;
      font-size: 24px;
      font-weight: 400;
      line-height: 1.2;
      color: #1A1614;
    }
    .detail {
      color: #3D3630;
      font-size: 13.5px;
      line-height: 1.65;
      background: #F3EDE3;
      border: 1px solid #EAE2D7;
      border-left: 3px solid ${accent};
      padding: 12px 14px;
      border-radius: 6px;
      margin: 0 0 18px;
    }
    code {
      font-family: "IBM Plex Mono", ui-monospace, Consolas, monospace;
      font-size: 12px;
      background: #FFFDF9;
      padding: 1px 5px;
      border: 1px solid #DDD4C7;
      border-radius: 4px;
    }
    .footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      font-size: 12.5px;
      color: #6E645A;
    }
    a.btn {
      display: inline-block;
      padding: 7px 14px;
      background: #C53B21;
      color: #FFFDF9;
      text-decoration: none;
      font-weight: 600;
      border: 1.5px solid #1A1614;
      border-radius: 6px;
      box-shadow: 2px 2px 0 #2B4C7E;
    }
    a.btn:hover { background: #B3321A; }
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
      <a class="btn" href="/">返回控制台</a>
      <span>原页面将自动刷新</span>
    </div>
  </div>
</body>
</html>`;

  return new Response(html, {
    status: ok ? 200 : 400,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
