import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptCredentials, encryptCredentials, sanitizeErrorMessage } from "../src/crypto/vault.js";
import { createTestHarness, TEST_SECRETS, type TestHarness } from "./helpers/harness.js";

describe("vault encryption, read-back release safety, and auth enforcement", () => {
  let h: TestHarness;

  beforeEach(async () => {
    h = await createTestHarness();
  });

  afterEach(async () => {
    await h.dispose();
  });

  it("AES-256-GCM round-trips credentials with random IV and redacts sensitive error tokens", async () => {
    const creds = {
      provider: "gcloud_adc" as const,
      refresh_token: "test-refresh-token-fixture-abc",
      client_id: "000000000000.apps.googleusercontent.com",
      client_secret: "test-client-secret-fixture-999",
      quota_project_id: "demo-project-1",
    };

    const enc1 = await encryptCredentials(creds, TEST_SECRETS.VAULT_MASTER_KEY);
    const enc2 = await encryptCredentials(creds, TEST_SECRETS.VAULT_MASTER_KEY);
    expect(enc1).not.toBe(enc2);
    expect(enc1).not.toContain(creds.refresh_token);
    expect(enc1).not.toContain(creds.client_secret);

    const dec = await decryptCredentials(enc1, TEST_SECRETS.VAULT_MASTER_KEY);
    expect(dec).toEqual(creds);

    // Build Google-shaped synthetic tokens dynamically so static secret scanners do not false-positive
    const fakeAccess = ["ya29", "abc123token"].join(".");
    const fakeRefresh = ["1//0g", "SECRET"].join("");
    const fakeClientSecret = ["GOCSPX", "abc"].join("-");
    const sanitized = sanitizeErrorMessage(
      `OAuth error for ${fakeAccess} and ${fakeRefresh} and ${fakeClientSecret} "refresh_token":"topsecret"`,
    );
    expect(sanitized).not.toContain(fakeAccess);
    expect(sanitized).not.toContain(fakeRefresh);
    expect(sanitized).not.toContain(fakeClientSecret);
    expect(sanitized).not.toContain("topsecret");
  });

  it("keeps instance in releasing state with warning if unassign read-back still sees endpoint", async () => {
    await h.addAccount({
      account_id: "paid_1",
      email: "paid1@test.local",
      label: "Paid-1",
      tier: "paid",
      ccu_balance: 50,
    });

    const claimResp = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "agent-x",
        task_title: "stuck-unassign-test",
        task_size: "large",
        hardware_type: "t4",
      }),
    });
    const claimed = (await claimResp.json()) as {
      instance: { instance_id: string; endpoint_id: string };
    };

    // Inject stuck unassign once
    h.mock.injectFault("paid_1", {
      type: "unassign_stuck",
      endpoint_id: claimed.instance.endpoint_id,
      remaining: 1,
    });

    const firstRelease = await h.api(
      `/api/instances/${claimed.instance.instance_id}/release`,
      {
        method: "POST",
        role: "mcp",
        body: JSON.stringify({ agent: "agent-x" }),
      },
    );
    expect(firstRelease.status).toBe(200);
    const r1 = (await firstRelease.json()) as {
      verified_removed: boolean;
      warning?: string;
      instance: { state: string };
    };
    expect(r1.verified_removed).toBe(false);
    expect(r1.warning).toBeTruthy();
    expect(r1.instance.state).toBe("releasing");

    // Second retry succeeds and transitions to terminated
    const secondRelease = await h.api(
      `/api/instances/${claimed.instance.instance_id}/release`,
      {
        method: "POST",
        role: "mcp",
        body: JSON.stringify({ agent: "agent-x" }),
      },
    );
    const r2 = (await secondRelease.json()) as {
      verified_removed: boolean;
      instance: { state: string };
    };
    expect(r2.verified_removed).toBe(true);
    expect(r2.instance.state).toBe("terminated");
  });

  it("enforces Bearer auth on /mcp and /api/* and restricts write admin operations to ADMIN_TOKEN", async () => {
    expect((await h.api("/api/health", { role: "none" })).status).toBe(200);
    expect((await h.api("/api/pool", { role: "none" })).status).toBe(401);
    expect((await h.mcp("tools/list", {}, "none")).status).toBe(401);

    // MCP_API_KEY cannot PATCH global settings (requires ADMIN_TOKEN -> 403)
    const patchAsMcp = await h.api("/api/settings", {
      method: "PATCH",
      role: "mcp",
      body: JSON.stringify({ small_task_allow_paid_fallback: true }),
    });
    expect(patchAsMcp.status).toBe(403);

    // ADMIN_TOKEN succeeds
    const patchAsAdmin = await h.api("/api/settings", {
      method: "PATCH",
      role: "admin",
      body: JSON.stringify({ small_task_allow_paid_fallback: true }),
    });
    expect(patchAsAdmin.status).toBe(200);
  });
});
