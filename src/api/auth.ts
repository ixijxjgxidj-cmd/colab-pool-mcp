import { timingSafeEqual } from "../crypto/vault.js";
import type { Env } from "../types.js";

export type AuthRole = "admin" | "mcp" | "none";

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("Authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const apiKey = request.headers.get("X-API-Key");
  if (apiKey) return apiKey.trim();
  const adminHeader = request.headers.get("X-Admin-Token");
  if (adminHeader) return adminHeader.trim();
  return null;
}

export function resolveAuthRole(request: Request, env: Env): AuthRole {
  const token = extractBearerToken(request);
  if (!token) return "none";
  if (env.ADMIN_TOKEN && timingSafeEqual(token, env.ADMIN_TOKEN)) {
    return "admin";
  }
  if (env.MCP_API_KEY && timingSafeEqual(token, env.MCP_API_KEY)) {
    return "mcp";
  }
  return "none";
}

export function requireMcpAuth(request: Request, env: Env): AuthRole | Response {
  const role = resolveAuthRole(request, env);
  if (role === "none") {
    return new Response(
      JSON.stringify({
        error: "Unauthorized: valid Bearer MCP_API_KEY or ADMIN_TOKEN required",
      }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    );
  }
  return role;
}

export function requireAdminAuth(request: Request, env: Env): Response | null {
  const role = resolveAuthRole(request, env);
  if (role !== "admin") {
    return new Response(
      JSON.stringify({ error: "Forbidden: valid ADMIN_TOKEN required" }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
  }
  return null;
}
