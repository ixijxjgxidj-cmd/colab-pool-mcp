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
  <title>Colab Pool MCP · 多账号算力集群控制台</title>
  ${GOOGLE_FONTS_LINK}
  <style>${DASHBOARD_STYLES}</style>
</head>
<body>
${DASHBOARD_MARKUP}
  <script>
${DASHBOARD_SCRIPT_RENDER}
${DASHBOARD_SCRIPT_ACTIONS}
  </script>
</body>
</html>`;
}
