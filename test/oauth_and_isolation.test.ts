import { afterEach, describe, expect, it } from "vitest";
import { decryptCredentials, encryptCredentials } from "../src/crypto/vault.js";
import { createTestHarness, TEST_SECRETS, type TestHarness } from "./helpers/harness.js";

describe("multi-account OAuth onboarding and per-account cryptographic key isolation", () => {
  let h: TestHarness | null = null;

  afterEach(async () => {
    if (h) {
      await h.dispose();
      h = null;
    }
  });

  it("enforces strict HKDF-SHA256 per-account key isolation (Account A ciphertext cannot decrypt under Account B)", async () => {
    const credsA = {
      provider: "colab_oauth" as const,
      refresh_token: "test-account-a-unique-refresh",
      client_id: "client-a",
      client_secret: "test-client-secret-a",
      email: "alice@example.com",
    };

    const encA = await encryptCredentials(
      credsA,
      TEST_SECRETS.VAULT_MASTER_KEY,
      "acct_alice_01",
    );
    expect(encA.startsWith("v2:")).toBe(true);
    expect(encA).not.toContain(credsA.refresh_token);

    // Decrypting with the matching account context succeeds
    const decOk = await decryptCredentials(
      encA,
      TEST_SECRETS.VAULT_MASTER_KEY,
      "acct_alice_01",
    );
    expect(decOk).toEqual(credsA);

    // Attempting to decrypt Account A's ciphertext under Account B's context MUST fail
    await expect(
      decryptCredentials(encA, TEST_SECRETS.VAULT_MASTER_KEY, "acct_bob_02"),
    ).rejects.toThrow();

    // Missing account context MUST fail for v2
    await expect(
      decryptCredentials(encA, TEST_SECRETS.VAULT_MASTER_KEY),
    ).rejects.toThrow();
  });

  it("completes full Chrome copy-link -> auto-callback OAuth flow for multiple Google accounts with isolated v2 vault keys", async () => {
    let callCounter = 0;
    const fakeGoogleFetch: typeof fetch = async (input) => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith("https://oauth2.googleapis.com/token")) {
        callCounter += 1;
        return new Response(
          JSON.stringify({
            access_token: `test-fake-access-${callCounter}`,
            refresh_token: `test-fake-refresh-account-${callCounter}`,
            scope: "openid email https://www.googleapis.com/auth/colaboratory",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.startsWith("https://www.googleapis.com/oauth2/v2/userinfo")) {
        const idx = callCounter;
        return new Response(
          JSON.stringify({ email: `google-user-${idx}@example.com` }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        urlStr.startsWith("https://colab.research.google.com/tun/m/ccu-info") ||
        urlStr.startsWith("https://colab.pa.googleapis.com/v1/user-info")
      ) {
        const balance = callCounter === 2 ? 98.5 : 0;
        return new Response(
          `)]}'\n${JSON.stringify({ currentBalance: balance, paidComputeUnitsBalance: balance })}`,
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    h = await createTestHarness({
      envOverrides: {
        GOOGLE_OAUTH_CLIENT_ID: "web-client.apps.googleusercontent.com",
        GOOGLE_OAUTH_CLIENT_SECRET: "test-web-client-secret",
      },
      oauthFetch: fakeGoogleFetch,
    });

    // Import Account 1 (Free) via web_callback
    const start1 = await h.api("/api/oauth/google/start", {
      method: "POST",
      role: "admin",
      body: JSON.stringify({ tier: "free", label: "Free-Alpha", max_cpu_slots: 2 }),
    });
    expect(start1.status).toBe(200);
    const s1 = (await start1.json()) as {
      session_id: string;
      authorize_url: string;
      auto_callback: boolean;
    };
    expect(s1.auto_callback).toBe(true);
    expect(s1.authorize_url).toContain("accounts.google.com/o/oauth2/v2/auth");
    expect(s1.authorize_url).toContain(`state=${s1.session_id}`);
    expect(s1.authorize_url).toContain("code_challenge_method=S256");

    // Simulate Chrome finishing consent and redirecting to /api/oauth/google/callback
    const cb1 = await h.api(
      `/api/oauth/google/callback?code=auth_code_1&state=${encodeURIComponent(s1.session_id)}`,
      { method: "GET", role: "none" },
    );
    expect(cb1.status).toBe(200);
    const cb1Html = await cb1.text();
    expect(cb1Html).toContain("google-user-1@example.com");
    expect(cb1Html).not.toContain("test-fake-refresh-account-1");

    // Polling session confirms completed + v2 isolated key
    const poll1 = await h.api(`/api/oauth/google/sessions/${s1.session_id}`, {
      method: "GET",
      role: "admin",
    });
    const poll1Json = (await poll1.json()) as {
      status: string;
      imported_email: string;
      vault_key_version: string;
      imported_account_id: string;
    };
    expect(poll1Json.status).toBe("completed");
    expect(poll1Json.imported_email).toBe("google-user-1@example.com");
    expect(poll1Json.vault_key_version).toBe("v2-hkdf-isolated");

    // Replaying the same callback state must be rejected (single-use state)
    const replay = await h.api(
      `/api/oauth/google/callback?code=auth_code_1&state=${encodeURIComponent(s1.session_id)}`,
      { method: "GET", role: "none" },
    );
    expect(await replay.text()).toContain("该授权链接已使用");

    // Import Account 2 (Auto-detected Paid via 98.5 CCU)
    const start2 = await h.api("/api/oauth/google/start", {
      method: "POST",
      role: "admin",
      body: JSON.stringify({ tier: "free", label: "AutoPaid-Beta", max_cpu_slots: 4, max_gpu_slots: 2 }),
    });
    const s2 = (await start2.json()) as { session_id: string };
    const cb2 = await h.api(
      `/api/oauth/google/callback?code=auth_code_2&state=${encodeURIComponent(s2.session_id)}`,
      { method: "GET", role: "none" },
    );
    expect(cb2.status).toBe(200);

    // Verify both accounts stored separately in D1 with cross-account decryption blocked
    const acct1 = await h.store.getAccountByEmail("google-user-1@example.com");
    const acct2 = await h.store.getAccountByEmail("google-user-2@example.com");
    expect(acct1).toBeTruthy();
    expect(acct2).toBeTruthy();
    expect(acct1!.account_id).not.toBe(acct2!.account_id);
    expect(acct2!.tier).toBe("paid");
    expect(acct2!.ccu_balance).toBe(98.5);
    expect(acct1!.encrypted_credentials.startsWith("v2:")).toBe(true);
    expect(acct2!.encrypted_credentials.startsWith("v2:")).toBe(true);

    // Account 1 cannot decrypt Account 2's vault row and vice versa
    await expect(
      decryptCredentials(acct2!.encrypted_credentials, TEST_SECRETS.VAULT_MASTER_KEY, acct1!.account_id),
    ).rejects.toThrow();
    const dec2 = await decryptCredentials(
      acct2!.encrypted_credentials,
      TEST_SECRETS.VAULT_MASTER_KEY,
      acct2!.account_id,
    );
    expect(dec2.refresh_token).toBe("test-fake-refresh-account-2");
  });

  it("supports colab_public_code flow (copy link -> Chrome auth -> submit code -> isolated v2 import)", async () => {
    const fakeGoogleFetch: typeof fetch = async (input) => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith("https://oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({
            access_token: "test-public-flow-access",
            refresh_token: "test-public-flow-refresh-token",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.startsWith("https://www.googleapis.com/oauth2/v2/userinfo")) {
        return new Response(
          JSON.stringify({ email: "public-colab@example.com" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200 });
    };

    h = await createTestHarness({
      envOverrides: {
        COLAB_PUBLIC_OAUTH_CLIENT_ID: "000000000000-public.apps.googleusercontent.com",
        COLAB_PUBLIC_OAUTH_CLIENT_SECRET: "public-secret-val",
      },
      oauthFetch: fakeGoogleFetch,
    });

    const start = await h.api("/api/oauth/google/start", {
      method: "POST",
      role: "admin",
      body: JSON.stringify({ tier: "paid", label: "Public-Paid-01", flow_mode: "colab_public_code" }),
    });
    expect(start.status).toBe(200);
    const s = (await start.json()) as {
      session_id: string;
      flow_mode: string;
      auto_callback: boolean;
      authorize_url: string;
    };
    expect(s.flow_mode).toBe("colab_public_code");
    expect(s.auto_callback).toBe(false);
    expect(s.authorize_url).toContain("token_usage=remote");

    const ex = await h.api(`/api/oauth/google/sessions/${s.session_id}/exchange`, {
      method: "POST",
      role: "admin",
      body: JSON.stringify({ code: "test-sample-auth-code" }),
    });
    expect(ex.status).toBe(200);
    const exJson = (await ex.json()) as {
      status: string;
      vault_isolation: string;
      account: { email: string; vault_isolation: string };
    };
    expect(exJson.status).toBe("completed");
    expect(exJson.vault_isolation).toBe("v2-hkdf-isolated");
    expect(exJson.account.email).toBe("public-colab@example.com");
    expect(exJson.account.vault_isolation).toBe("v2-hkdf-isolated");
  });
});
