import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import { encryptCredentials } from "../../src/crypto/vault.js";
import { PoolStore } from "../../src/db/store.js";
import { createWorkerApp } from "../../src/index.js";
import { MockColabProvider } from "../../src/providers/mock.js";
import type { AccountTier, Env } from "../../src/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_FILES = [
  "../../migrations/0001_initial_schema.sql",
  "../../migrations/0002_oauth_sessions_and_key_isolation.sql",
  "../../migrations/0003_rclone_drives.sql",
  "../../migrations/0004_drive_oauth_sessions.sql",
  "../../migrations/0005_rclone_loopback_oauth.sql",
  "../../migrations/0006_gcloud_sdk_drive_oauth_and_runtime_api.sql",
];
const MIGRATIONS_SQL = MIGRATION_FILES.map((rel) =>
  fs.readFileSync(path.resolve(__dirname, rel), "utf-8"),
);

export const TEST_SECRETS = {
  VAULT_MASTER_KEY: "test-vault-master-key-min-32-bytes-entropy-9999",
  MCP_API_KEY: "test-mcp-key-secret-value",
  ADMIN_TOKEN: "test-admin-token-secret-value",
  PLAINTEXT_REFRESH_PREFIX: "test-refresh-token-fixture-",
  PLAINTEXT_CLIENT_SECRET: "test-oauth-client-secret-placeholder",
};

export interface TestHarness {
  mf: Miniflare;
  db: D1Database;
  env: Env;
  store: PoolStore;
  mock: MockColabProvider;
  clock: { now: Date; advanceMinutes: (min: number) => void };
  app: ReturnType<typeof createWorkerApp>;
  addAccount: (opts: {
    account_id: string;
    email: string;
    label: string;
    tier: AccountTier;
    max_cpu_slots?: number;
    max_gpu_slots?: number;
    ccu_balance?: number;
    ccu_reserve_floor?: number;
    priority?: number;
    enabled?: boolean;
  }) => Promise<void>;
  api: (
    path: string,
    init?: RequestInit & { role?: "admin" | "mcp" | "none" },
  ) => Promise<Response>;
  mcp: (
    method: string,
    params?: Record<string, unknown>,
    role?: "admin" | "mcp" | "none",
  ) => Promise<Response>;
  dispose: () => Promise<void>;
}

function splitSqlStatements(sql: string): string[] {
  const withoutComments = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  return withoutComments
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function createTestHarness(opts?: {
  envOverrides?: Partial<Env>;
  oauthFetch?: typeof fetch;
}): Promise<TestHarness> {
  const mf = new Miniflare({
    modules: true,
    script: `export default { fetch() { return new Response("ok"); } }`,
    d1Databases: { DB: "test-colab-pool-db" },
  });

  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const sql of MIGRATIONS_SQL) {
    for (const stmt of splitSqlStatements(sql)) {
      await db.prepare(stmt).run();
    }
  }

  const clock = {
    now: new Date("2026-11-27T12:00:00.000Z"),
    advanceMinutes(min: number) {
      this.now = new Date(this.now.getTime() + min * 60_000);
    },
  };

  const mock = new MockColabProvider();
  const env: Env = {
    DB: db,
    VAULT_MASTER_KEY: TEST_SECRETS.VAULT_MASTER_KEY,
    MCP_API_KEY: TEST_SECRETS.MCP_API_KEY,
    ADMIN_TOKEN: TEST_SECRETS.ADMIN_TOKEN,
    COLAB_PROVIDER: "mock",
    ENABLE_DEMO_SEED: "false",
    DEFAULT_COOLDOWN_MINUTES: "10",
    HTTP_503_RETRY_DELAY_MS: "0",
    PUBLIC_BASE_URL: "http://127.0.0.1:8787",
    ...(opts?.envOverrides ?? {}),
  };

  const store = new PoolStore(db);
  const app = createWorkerApp({
    provider: mock,
    schedulerOpts: {
      now: () => clock.now,
      sleep: async () => {},
      retry503DelayMs: 0,
    },
    now: () => clock.now,
    oauthFetch: opts?.oauthFetch,
  });

  async function addAccount(opts: {
    account_id: string;
    email: string;
    label: string;
    tier: AccountTier;
    max_cpu_slots?: number;
    max_gpu_slots?: number;
    ccu_balance?: number;
    ccu_reserve_floor?: number;
    priority?: number;
    enabled?: boolean;
  }) {
    const encrypted = await encryptCredentials(
      {
        provider: "colab_oauth",
        refresh_token: `${TEST_SECRETS.PLAINTEXT_REFRESH_PREFIX}${opts.account_id}`,
        client_id: "test-oauth-client.apps.googleusercontent.com",
        client_secret: TEST_SECRETS.PLAINTEXT_CLIENT_SECRET,
        email: opts.email,
      },
      env.VAULT_MASTER_KEY,
      opts.account_id,
    );

    await store.upsertAccount(
      {
        account_id: opts.account_id,
        email: opts.email,
        label: opts.label,
        tier: opts.tier,
        auth_provider: "colab_oauth",
        encrypted_credentials: encrypted,
        max_cpu_slots: opts.max_cpu_slots ?? (opts.tier === "paid" ? 4 : 2),
        max_gpu_slots: opts.max_gpu_slots ?? (opts.tier === "paid" ? 2 : 1),
        ccu_balance: opts.ccu_balance ?? (opts.tier === "paid" ? 100 : 0),
        ccu_reserve_floor: opts.ccu_reserve_floor ?? (opts.tier === "paid" ? 10 : 0),
        priority: opts.priority ?? 100,
        enabled: opts.enabled ?? true,
      },
      clock.now,
    );

    mock.setAccountState(opts.account_id, {
      ccu_balance: opts.ccu_balance ?? (opts.tier === "paid" ? 100 : 0),
      eligible_gpus: opts.tier === "paid" ? ["T4", "L4", "A100", "H100"] : ["T4"],
      assignments: [],
      faults: [],
    });
  }

  function makeAuthHeader(role: "admin" | "mcp" | "none"): Record<string, string> {
    if (role === "admin") return { Authorization: `Bearer ${env.ADMIN_TOKEN}` };
    if (role === "mcp") return { Authorization: `Bearer ${env.MCP_API_KEY}` };
    return {};
  }

  async function api(
    urlPath: string,
    init: RequestInit & { role?: "admin" | "mcp" | "none" } = {},
  ): Promise<Response> {
    const role = init.role ?? "admin";
    const headers = new Headers(init.headers);
    for (const [k, v] of Object.entries(makeAuthHeader(role))) {
      if (!headers.has(k)) headers.set(k, v);
    }
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const req = new Request(`http://127.0.0.1:8787${urlPath}`, {
      ...init,
      headers,
    });
    return app.fetch(req, env);
  }

  async function mcp(
    method: string,
    params: Record<string, unknown> = {},
    role: "admin" | "mcp" | "none" = "mcp",
  ): Promise<Response> {
    const req = new Request("http://127.0.0.1:8787/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...makeAuthHeader(role),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params,
      }),
    });
    return app.fetch(req, env);
  }

  return {
    mf,
    db,
    env,
    store,
    mock,
    clock,
    app,
    addAccount,
    api,
    mcp,
    dispose: () => mf.dispose(),
  };
}
