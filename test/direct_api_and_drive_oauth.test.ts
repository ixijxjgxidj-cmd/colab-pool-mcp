import { afterEach, describe, expect, it } from "vitest";
import { sanitizeErrorMessage } from "../src/crypto/vault.js";
import { formatColabNotebookHash, RealColabProvider } from "../src/providers/real.js";
import { createTestHarness, type TestHarness } from "./helpers/harness.js";

describe("Direct Colab Runtime API execution (no colab-cli) and zero-PowerShell Google Drive OAuth", () => {
  let h: TestHarness | null = null;

  afterEach(async () => {
    if (h) {
      await h.dispose();
      h = null;
    }
  });

  it("executes Python/Bash, manages files, and runs Rclone drive mounts/backups directly via API/MCP with Ownership Guard and zero secret leakage", async () => {
    h = await createTestHarness();
    await h.addAccount({
      account_id: "acct_paid_api",
      email: "api-worker@test.local",
      label: "Paid-API-01",
      tier: "paid",
      ccu_balance: 120,
      ccu_reserve_floor: 10,
    });

    // Claim an L4 instance
    const claimResp = await h.mcp("tools/call", {
      name: "colab_claim",
      arguments: {
        agent: "agent-alpha",
        task_title: "Direct API execution test",
        task_size: "large",
        hardware_type: "l4",
      },
    });
    const claimJson = (await claimResp.json()) as {
      result: {
        structuredContent: {
          instance_id: string;
          connection: { execution_mode: string; api_endpoints: { exec: string } };
        };
      };
    };
    const instanceId = claimJson.result.structuredContent.instance_id;
    expect(claimJson.result.structuredContent.connection.execution_mode).toBe("direct_api");
    expect(claimJson.result.structuredContent.connection.api_endpoints.exec).toContain("/exec");

    // 1. Direct API Python execution via MCP colab_exec
    const execResp = await h.mcp("tools/call", {
      name: "colab_exec",
      arguments: {
        instance_id: instanceId,
        agent: "agent-alpha",
        language: "python",
        code: "import torch; print(torch.cuda.is_available())",
      },
    });
    const execJson = (await execResp.json()) as {
      result: { isError?: boolean; structuredContent: { status: string; stdout: string } };
    };
    expect(execJson.result.isError).toBeUndefined();
    expect(execJson.result.structuredContent.status).toBe("ok");
    expect(execJson.result.structuredContent.stdout).toContain("mock-api-exec:l4");

    // 2. Ownership Guard blocks another agent on colab_exec & colab_files (403)
    const hijackExec = await h.api(`/api/instances/${instanceId}/exec`, {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({ agent: "agent-intruder", code: "print(1)" }),
    });
    expect(hijackExec.status).toBe(403);

    // 3. Direct API file write -> list -> read via MCP colab_files
    const writeResp = await h.mcp("tools/call", {
      name: "colab_files",
      arguments: {
        instance_id: instanceId,
        agent: "agent-alpha",
        action: "write",
        path: "/content/train.py",
        content: "print('pure-api-upload')\n",
      },
    });
    const writeJson = (await writeResp.json()) as {
      result: { structuredContent: { path: string } };
    };
    expect(writeJson.result.structuredContent.path).toBe("/content/train.py");

    const listResp = await h.mcp("tools/call", {
      name: "colab_files",
      arguments: {
        instance_id: instanceId,
        agent: "agent-alpha",
        action: "list",
        path: "/content",
      },
    });
    const listJson = (await listResp.json()) as {
      result: { structuredContent: { entries: Array<{ path: string }> } };
    };
    expect(listJson.result.structuredContent.entries.some((e) => e.path === "/content/train.py")).toBe(true);

    const readResp = await h.mcp("tools/call", {
      name: "colab_files",
      arguments: {
        instance_id: instanceId,
        agent: "agent-alpha",
        action: "read",
        path: "/content/train.py",
      },
    });
    const readJson = (await readResp.json()) as {
      result: { structuredContent: { content: string } };
    };
    expect(readJson.result.structuredContent.content).toBe(
      "print('pure-api-upload')\n",
    );

    // 4. Pure-API Rclone Drive mount via colab_drive_request -> colab_drive_exec (zero PowerShell, zero token leakage)
    await h.api("/api/drives", {
      method: "POST",
      role: "admin",
      body: JSON.stringify({
        rclone_conf_ini: `[gdrive_api_rw]\ntype = drive\nscope = drive\ntoken = {"access_token":"test-drive-exec-access-999","refresh_token":"test-drive-exec-refresh-999"}\n`,
        access_mode: "rw",
        purpose: "archive",
        notes: "Pure API test archive drive",
      }),
    });

    const reqGrant = await h.mcp("tools/call", {
      name: "colab_drive_request",
      arguments: {
        agent: "agent-alpha",
        instance_id: instanceId,
        drive_name: "gdrive_api_rw",
        operation: "mount_rw",
        mount_point: "/content/drives/archive",
      },
    });
    const reqGrantJson = (await reqGrant.json()) as {
      result: { structuredContent: { grant_id: string } };
    };
    const grantId = reqGrantJson.result.structuredContent.grant_id;

    const driveExecResp = await h.mcp("tools/call", {
      name: "colab_drive_exec",
      arguments: {
        agent: "agent-alpha",
        instance_id: instanceId,
        grant_id: grantId,
        mount_point: "/content/drives/archive",
      },
    });
    const driveExecText = await driveExecResp.text();
    expect(driveExecText).not.toContain("test-drive-exec-access-999");
    expect(driveExecText).not.toContain("test-drive-exec-refresh-999");
    const driveExecJson = JSON.parse(driveExecText) as {
      result: {
        isError?: boolean;
        structuredContent: { status: string; mount_point: string; remote_path: string };
      };
    };
    expect(driveExecJson.result.isError).toBeUndefined();
    expect(driveExecJson.result.structuredContent.status).toBe("ok");
    expect(driveExecJson.result.structuredContent.mount_point).toBe("/content/drives/archive");
    // Confirm the mock runtime received the rclone bash mount script directly via API
    expect(
      h.mock.execHistory.some(
        (entry) =>
          entry.language === "bash" &&
          entry.code.includes("rclone --config") &&
          entry.code.includes("/content/drives/archive"),
      ),
    ).toBe(true);
  });

  it("supports zero-PowerShell Google Cloud SDK Drive OAuth copy-link flow identical to Colab OAuth", async () => {
    const fakeOAuthFetch: typeof fetch = async (input) => {
      const urlStr =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (urlStr.startsWith("https://oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({
            access_token: "test-gcloud-drive-access-1",
            refresh_token: "test-gcloud-drive-refresh-1",
            expires_in: 3600,
            token_type: "Bearer",
            scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/drive",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.startsWith("https://www.googleapis.com/drive/v3/about")) {
        return new Response(
          JSON.stringify({ user: { emailAddress: "drive-owner@example.com" } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    h = await createTestHarness({
      envOverrides: {
        GCLOUD_SDK_OAUTH_CLIENT_ID: "000000000000.apps.googleusercontent.com",
        GCLOUD_SDK_OAUTH_CLIENT_SECRET: "test-gcloud-sdk-secret",
      },
      oauthFetch: fakeOAuthFetch,
    });

    const health = (await (await h.api("/api/health", { role: "none" })).json()) as {
      drive_oauth_ready: boolean;
      drive_oauth_gcloud_enabled: boolean;
      drive_oauth_default_mode: string;
      direct_colab_api_exec: boolean;
    };
    expect(health.drive_oauth_ready).toBe(true);
    expect(health.drive_oauth_gcloud_enabled).toBe(true);
    expect(health.drive_oauth_default_mode).toBe("gcloud_sdk_code");
    expect(health.direct_colab_api_exec).toBe(true);

    const startResp = await h.api("/api/oauth/drive/start", {
      method: "POST",
      role: "admin",
      body: JSON.stringify({
        access_mode: "rw",
        purpose: "archive",
        label: "Chrome-Copy-Link-Drive",
        notes: "Zero-PowerShell Chrome OAuth imported",
      }),
    });
    expect(startResp.status).toBe(200);
    const startJson = (await startResp.json()) as {
      session_id: string;
      flow_mode: string;
      authorize_url: string;
      redirect_uri: string;
    };
    expect(startJson.flow_mode).toBe("gcloud_sdk_code");
    expect(startJson.redirect_uri).toBe("https://sdk.cloud.google.com/authcode.html");
    expect(startJson.authorize_url).toContain("accounts.google.com/o/oauth2/auth");
    expect(startJson.authorize_url).toContain("token_usage=remote");
    expect(startJson.authorize_url).toContain("code_challenge_method=S256");

    const exchangeResp = await h.api(
      `/api/oauth/drive/sessions/${startJson.session_id}/exchange`,
      {
        method: "POST",
        role: "admin",
        body: JSON.stringify({ code: "test-gcloud-drive-auth-code" }),
      },
    );
    expect(exchangeResp.status).toBe(200);
    const exchangeText = await exchangeResp.text();
    expect(exchangeText).not.toContain("test-gcloud-drive-refresh-1");
    expect(exchangeText).not.toContain("test-gcloud-sdk-secret");
    const exchangeJson = JSON.parse(exchangeText) as {
      status: string;
      vault_isolation: string;
      drive: { name: string; account_email: string; access_mode: string };
    };
    expect(exchangeJson.status).toBe("completed");
    expect(exchangeJson.vault_isolation).toBe("v2-hkdf-isolated");
    expect(exchangeJson.drive.account_email).toBe("drive-owner@example.com");
    expect(exchangeJson.drive.access_mode).toBe("rw");
  });

  it("enforces QA regression fixes: MCP admin RBAC, pre-redemption ownership check, shell injection guard, trap cleanup, 44-char nbh 503 match, and unbound fetch safety", async () => {
    h = await createTestHarness();
    await h.addAccount({
      account_id: "acct_qa_1",
      email: "qa-reg@test.local",
      label: "QA-Reg-01",
      tier: "paid",
      ccu_balance: 80,
    });

    // 1. Non-admin MCP_API_KEY MUST receive 403 ADMIN_REQUIRED on colab_manage_account and colab_force_terminate
    const nonAdminManage = await h.mcp(
      "tools/call",
      { name: "colab_manage_account", arguments: { action: "clear_cooldown", account_id: "acct_qa_1" } },
      "mcp",
    );
    const nonAdminManageJson = (await nonAdminManage.json()) as {
      result: { isError: boolean; structuredContent: { status: number; code: string } };
    };
    expect(nonAdminManageJson.result.isError).toBe(true);
    expect(nonAdminManageJson.result.structuredContent.status).toBe(403);
    expect(nonAdminManageJson.result.structuredContent.code).toBe("ADMIN_REQUIRED");

    const nonAdminKill = await h.mcp(
      "tools/call",
      { name: "colab_force_terminate", arguments: { instance_id: "inst_nonexistent" } },
      "mcp",
    );
    const nonAdminKillJson = (await nonAdminKill.json()) as {
      result: { isError: boolean; structuredContent: { status: number; code: string } };
    };
    expect(nonAdminKillJson.result.isError).toBe(true);
    expect(nonAdminKillJson.result.structuredContent.status).toBe(403);
    expect(nonAdminKillJson.result.structuredContent.code).toBe("ADMIN_REQUIRED");

    // 2. colab_drive_exec validates instance existence/ownership BEFORE redeeming grant, rejects newline injection, and emits trap cleanup
    await h.api("/api/drives", {
      method: "POST",
      role: "admin",
      body: JSON.stringify({
        rclone_conf_ini: `[gdrive_qa]\ntype = drive\ntoken = {"access_token":"test-qa-access","refresh_token":"test-qa-refresh"}\n`,
        access_mode: "rw",
        purpose: "archive",
      }),
    });

    const claimResp = await h.mcp("tools/call", {
      name: "colab_claim",
      arguments: { agent: "agent-owner", task_title: "drive-exec-safety", task_size: "large", hardware_type: "cpu" },
    });
    const instId = (
      (await claimResp.json()) as { result: { structuredContent: { instance_id: string } } }
    ).result.structuredContent.instance_id;

    const grantResp = await h.mcp("tools/call", {
      name: "colab_drive_request",
      arguments: { agent: "agent-owner", instance_id: instId, drive_name: "gdrive_qa", operation: "backup_archive" },
    });
    const grantId = (
      (await grantResp.json()) as { result: { structuredContent: { grant_id: string } } }
    ).result.structuredContent.grant_id;

    // Wrong instance ID must fail with 404 WITHOUT consuming the single-use grant
    const badInstResp = await h.api("/api/instances/inst_typo_missing/drive-exec", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({ agent: "agent-owner", grant_id: grantId }),
    });
    expect(badInstResp.status).toBe(404);
    const grantAfterBadInst = await h.store.getDriveGrant(grantId);
    expect(grantAfterBadInst?.redeemed_at).toBeNull();

    // Newline injection in local_path must be rejected (400)
    const injectResp = await h.mcp("tools/call", {
      name: "colab_drive_request",
      arguments: {
        agent: "agent-owner",
        instance_id: instId,
        drive_name: "gdrive_qa",
        operation: "backup_archive",
        local_path: "/content/out\nrm -rf /",
      },
    });
    const injectJson = (await injectResp.json()) as {
      result: { isError: boolean; structuredContent: { status: number; code: string } };
    };
    expect(injectJson.result.isError).toBe(true);
    expect(injectJson.result.structuredContent.status).toBe(400);
    expect(injectJson.result.structuredContent.code).toBe("INVALID_PATH");

    // Legitimate drive-exec succeeds on the preserved grant and includes trap cleanup + base64 atomic conf write
    const okDriveExec = await h.api(`/api/instances/${instId}/drive-exec`, {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({ agent: "agent-owner", grant_id: grantId }),
    });
    expect(okDriveExec.status).toBe(200);
    const lastExec = h.mock.execHistory[h.mock.execHistory.length - 1];
    expect(lastExec.code).toContain("trap 'rm -f");
    expect(lastExec.code).toContain("umask 077");

    // 3. RealColabProvider fetch does NOT rely on `this` binding, writeFile omits `chunk`, and sanitizeErrorMessage redacts proxy tokens
    let seenWriteBody: Record<string, unknown> | null = null;
    const strictFetch: typeof fetch = function (this: unknown, input, init) {
      // Simulate Cloudflare workerd rejecting non-global `this` binding
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation");
      }
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.startsWith("https://oauth2.googleapis.com/token")) {
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: "test-real-access", expires_in: 3600 }), { status: 200 }),
        );
      }
      if (u.includes("/tun/m/assignments")) {
        return Promise.resolve(
          new Response(
            `)]}'\n${JSON.stringify({
              assignments: [
                {
                  endpoint: "m-s-real-test",
                  nbh: formatColabNotebookHash("0123456789abcdef0123456789abcdef"),
                  variant: 0,
                  accelerator: "NONE",
                  machineShape: 0,
                  runtimeProxyInfo: {
                    url: "https://runtime.colab.invalid",
                    token: "proxy_secret_tok_999",
                    tokenExpiresInSeconds: 3600,
                  },
                },
              ],
            })}`,
            { status: 200 },
          ),
        );
      }
      if (u.includes("/api/contents/")) {
        seenWriteBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return Promise.resolve(new Response(JSON.stringify({ path: "content/a.txt" }), { status: 201 }));
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    };

    const realProv = new RealColabProvider("cid", "csec", strictFetch);
    await realProv.writeFile(
      {
        account_id: "acct_real",
        email: "r@test.local",
        label: "R",
        tier: "free",
        quota_project: null,
        credentials: { provider: "colab_oauth", refresh_token: "test-real-refresh", client_id: "cid", client_secret: "csec" },
      },
      { endpoint_id: "m-s-real-test", remote_path: "/content/a.txt", content: "hello" },
    );
    expect(seenWriteBody).toBeTruthy();
    expect(seenWriteBody).not.toHaveProperty("chunk");

    const redacted = sanitizeErrorMessage(
      "WS failed at https://runtime.colab.invalid/channels?colab-runtime-proxy-token=SECRET_PROXY_123&authuser=0",
    );
    expect(redacted).not.toContain("SECRET_PROXY_123");
    expect(redacted).toContain("colab-runtime-proxy-token=[REDACTED]");
  });

  it("does NOT actively sample CCU during claim or scheduled reconcile, and automatically queries & updates CCU once after release", async () => {
    h = await createTestHarness();
    await h.addAccount({
      account_id: "acct_ccu_policy",
      email: "ccu-policy@test.local",
      label: "Paid-CCU-Policy",
      tier: "paid",
      ccu_balance: 100.0,
      ccu_reserve_floor: 10.0,
    });

    const ccuCalls = () => h!.mock.callLog.filter((c) => c.op === "getCcuInfo").length;

    // 1. Default reconcile (Cron / manual without refresh_ccu) MUST NOT poll getCcuInfo or write ccu_snapshots
    const recResp = await h.api("/api/reconcile", { method: "POST", role: "admin" });
    expect(recResp.status).toBe(200);
    expect(ccuCalls()).toBe(0);
    expect(await h.store.listCcuSnapshots(10)).toHaveLength(0);

    // 2. Claim MUST NOT poll getCcuInfo
    const claimResp = await h.mcp("tools/call", {
      name: "colab_claim",
      arguments: {
        agent: "agent-ccu",
        task_title: "L4 training job",
        task_size: "large",
        hardware_type: "l4",
      },
    });
    const instId = (
      (await claimResp.json()) as { result: { structuredContent: { instance_id: string } } }
    ).result.structuredContent.instance_id;
    expect(ccuCalls()).toBe(0);

    // Simulate backend CCU deduction during job execution (e.g. down to 91.25)
    h.mock.setAccountState("acct_ccu_policy", { ccu_balance: 91.25 });

    // 3. Releasing instance MUST automatically query getCcuInfo once, update account ccu_balance, and write 1 ledger record
    const relResp = await h.mcp("tools/call", {
      name: "colab_release",
      arguments: {
        instance_id: instId,
        agent: "agent-ccu",
        note: "job finished",
      },
    });
    const relJson = (await relResp.json()) as {
      result: {
        structuredContent: {
          verified_removed: boolean;
          ccu_updated: boolean;
          ccu_balance: number;
        };
      };
    };
    expect(relJson.result.structuredContent.verified_removed).toBe(true);
    expect(relJson.result.structuredContent.ccu_updated).toBe(true);
    expect(relJson.result.structuredContent.ccu_balance).toBe(91.25);
    expect(ccuCalls()).toBe(1);

    const updatedAcct = await h.store.getAccountById("acct_ccu_policy");
    expect(updatedAcct?.ccu_balance).toBe(91.25);
    const snaps = await h.store.listCcuSnapshots(10);
    expect(snaps).toHaveLength(1);
    expect(snaps[0].ccu_balance).toBe(91.25);
  });

  it("RealColabProvider.execCode sends session_id, complete Jupyter header, probes kernel_info before execute_request, and parses binary/text WS frames", async () => {
    let wsRequestUrl = "";
    const sentFrames: Array<Record<string, unknown>> = [];

    class FakeServerWebSocket {
      private listeners = new Map<string, Array<(ev: unknown) => void>>();
      closed = false;

      accept() {}

      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }

      private emit(type: string, ev: unknown) {
        for (const fn of this.listeners.get(type) ?? []) {
          fn(ev);
        }
      }

      send(raw: string) {
        const msg = JSON.parse(raw) as Record<string, unknown>;
        sentFrames.push(msg);
        const header = (msg.header ?? {}) as Record<string, unknown>;
        const msgType = String(header.msg_type ?? "");
        const msgId = String(header.msg_id ?? "");

        if (msgType === "kernel_info_request") {
          queueMicrotask(() => {
            this.emit("message", {
              data: JSON.stringify({
                header: { msg_type: "kernel_info_reply" },
                msg_type: "kernel_info_reply",
                parent_header: { msg_id: msgId },
                content: { status: "ok", protocol_version: "5.3" },
              }),
            });
          });
        } else if (msgType === "execute_request") {
          queueMicrotask(() => {
            // Emit stream as Jupyter default binary WS frame
            const streamJson = new TextEncoder().encode(
              JSON.stringify({
                header: { msg_type: "stream" },
                msg_type: "stream",
                parent_header: { msg_id: msgId },
                content: { name: "stdout", text: "hello-ws\n" },
              }),
            );
            const binFrame = new Uint8Array(8 + streamJson.byteLength);
            const dv = new DataView(binFrame.buffer);
            dv.setUint32(0, 1, false);
            dv.setUint32(4, 8, false);
            binFrame.set(streamJson, 8);
            this.emit("message", { data: binFrame.buffer });

            this.emit("message", {
              data: JSON.stringify({
                header: { msg_type: "execute_reply" },
                msg_type: "execute_reply",
                parent_header: { msg_id: msgId },
                content: { status: "ok" },
              }),
            });
            this.emit("message", {
              data: JSON.stringify({
                header: { msg_type: "status" },
                msg_type: "status",
                parent_header: { msg_id: msgId },
                content: { execution_state: "idle" },
              }),
            });
          });
        }
      }

      close() {
        this.closed = true;
      }
    }

    const fakeWs = new FakeServerWebSocket();
    const mockFetch: typeof fetch = async (input) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.startsWith("https://oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "test-ws-access", expires_in: 3600 }), { status: 200 });
      }
      if (u.includes("/tun/m/assignments")) {
        return new Response(
          `)]}'\n${JSON.stringify({
            assignments: [
              {
                endpoint: "m-s-ws-test",
                nbh: formatColabNotebookHash("abcdef0123456789abcdef0123456789"),
                variant: 0,
                accelerator: "NONE",
                machineShape: 0,
                runtimeProxyInfo: {
                  url: "https://runtime.colab.invalid",
                  token: "proxy_ws_tok",
                  tokenExpiresInSeconds: 3600,
                },
              },
            ],
          })}`,
          { status: 200 },
        );
      }
      if (u.includes("/api/kernels/kern-1/channels")) {
        wsRequestUrl = u;
        return { status: 101, webSocket: fakeWs } as unknown as Response;
      }
      if (u.includes("/api/kernels")) {
        return new Response(JSON.stringify([{ id: "kern-1", execution_state: "idle" }]), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    };

    const prov = new RealColabProvider("cid", "csec", mockFetch);
    const res = await prov.execCode(
      {
        account_id: "acct_ws",
        email: "ws@test.local",
        label: "WS",
        tier: "free",
        quota_project: null,
        credentials: { provider: "colab_oauth", refresh_token: "test-ws-refresh", client_id: "cid", client_secret: "csec" },
      },
      { endpoint_id: "m-s-ws-test", code: "print('hello-ws')", language: "python", timeout_seconds: 10 },
    );

    expect(res.status).toBe("ok");
    expect(res.stdout).toBe("hello-ws\n");
    expect(wsRequestUrl).toContain("session_id=");
    expect(sentFrames.length).toBe(2);
    expect(sentFrames[0].msg_type).toBe("kernel_info_request");
    expect(sentFrames[1].msg_type).toBe("execute_request");
    expect((sentFrames[1].header as Record<string, unknown>).date).toBeTruthy();
    expect(sentFrames[1].buffers).toEqual([]);
  });
});
