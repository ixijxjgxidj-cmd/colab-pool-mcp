import { requireMcpAuth } from "./api/auth.js";
import { handleApiRequest } from "./api/routes.js";
import { RcloneDriveService } from "./core/driveService.js";
import { ensureDemoSeeded } from "./core/poolView.js";
import { ColabReconciler } from "./core/reconciler.js";
import { ColabScheduler, type SchedulerRuntimeOptions } from "./core/scheduler.js";
import { PoolStore } from "./db/store.js";
import { handleMcpRequest } from "./mcp/server.js";
import { createColabProvider } from "./providers/factory.js";
import { MockColabProvider } from "./providers/mock.js";
import type { ColabProvider } from "./providers/types.js";
import type { Env } from "./types.js";
import { renderDashboardHtml } from "./ui/dashboard.js";

export interface AppRuntimeOverrides {
  provider?: ColabProvider;
  schedulerOpts?: SchedulerRuntimeOptions;
  now?: () => Date;
  oauthFetch?: typeof fetch;
}

export function createWorkerApp(overrides: AppRuntimeOverrides = {}) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      const store = new PoolStore(env.DB);
      const provider = createColabProvider(env, overrides.provider);

      if (provider instanceof MockColabProvider) {
        await ensureDemoSeeded(store, provider, env);
      }

      const scheduler = new ColabScheduler(store, provider, env, {
        ...(overrides.schedulerOpts ?? {}),
        ...(overrides.now ? { now: overrides.now } : {}),
      });
      const reconciler = new ColabReconciler(
        store,
        provider,
        env,
        overrides.now,
      );
      const driveService = new RcloneDriveService(store, env, overrides.now);

      // Web Dashboard SPA
      if ((url.pathname === "/" || url.pathname === "/index.html") && request.method === "GET") {
        return new Response(renderDashboardHtml(), {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }

      // Remote Streamable HTTP MCP endpoint
      if (url.pathname === "/mcp") {
        const authRes = requireMcpAuth(request, env);
        if (authRes instanceof Response) return authRes;
        return handleMcpRequest(request, {
          store,
          scheduler,
          reconciler,
          driveService,
          provider,
          env,
          isAdmin: authRes === "admin",
        });
      }

      // REST Control Plane & Dashboard API
      if (url.pathname.startsWith("/api/")) {
        return handleApiRequest(request, url, {
          store,
          scheduler,
          reconciler,
          driveService,
          provider,
          env,
          oauthFetch: overrides.oauthFetch,
        });
      }

      return new Response(JSON.stringify({ error: "Not Found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    },

    async scheduled(
      _controller: ScheduledController,
      env: Env,
      ctx: ExecutionContext,
    ): Promise<void> {
      const store = new PoolStore(env.DB);
      const provider = createColabProvider(env, overrides.provider);
      if (provider instanceof MockColabProvider) {
        await ensureDemoSeeded(store, provider, env);
      }
      const reconciler = new ColabReconciler(
        store,
        provider,
        env,
        overrides.now,
      );
      ctx.waitUntil(reconciler.reconcile());
    },
  };
}

const defaultWorker = createWorkerApp();

export default defaultWorker;
