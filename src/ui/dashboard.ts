import { DASHBOARD_MARKUP } from "./markup.js";
import { DASHBOARD_SCRIPT_ACTIONS } from "./scriptActions.js";
import { DASHBOARD_SCRIPT_RENDER } from "./scriptRender.js";
import { DASHBOARD_STYLES, GOOGLE_FONTS_LINK } from "./styles.js";

export function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Colab Pool 控制台</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='1' y='1' width='30' height='30' rx='6' fill='%23FAF6F0' stroke='%231A1614' stroke-width='2'/%3E%3Ccircle cx='13' cy='14' r='7' fill='%23C53B21'/%3E%3Ccircle cx='19' cy='18' r='7' fill='%232B4C7E' fill-opacity='0.88'/%3E%3C/svg%3E" />
  ${GOOGLE_FONTS_LINK}
  <style>${DASHBOARD_STYLES}</style>
</head>
<body data-auth="unauthenticated">
${DASHBOARD_MARKUP}
  <script>
${DASHBOARD_SCRIPT_RENDER}
${DASHBOARD_SCRIPT_ACTIONS}
  </script>
</body>
</html>`;
}
