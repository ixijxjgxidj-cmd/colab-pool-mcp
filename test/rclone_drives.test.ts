import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptSecretObject } from "../src/crypto/vault.js";
import type { StoredRcloneConfig } from "../src/types.js";
import { createTestHarness, TEST_SECRETS, type TestHarness } from "./helpers/harness.js";

const SAMPLE_MULTI_INI = `
[gdrive_archive_main]
type = drive
scope = drive
token = {"access_token":"test-archive-access-999","token_type":"Bearer","refresh_token":"test-archive-refresh-999"}
client_secret = test-drive-oauth-secret-999

[s3_transit_scratch]
type = s3
provider = Cloudflare
access_key_id = TEST_R2_KEY_ID_888
secret_access_key = TEST_R2_SECRET_888
endpoint = https://r2.example.invalid
`;

const SAMPLE_RO_INI = `
[gdrive_datasets_ro]
type = drive
scope = drive.readonly
token = {"access_token":"test-ro-access-777","refresh_token":"test-ro-refresh-777"}
`;

function assertNoDriveSecrets(raw: string) {
  expect(raw).not.toContain("test-archive-access-999");
  expect(raw).not.toContain("test-archive-refresh-999");
  expect(raw).not.toContain("test-drive-oauth-secret-999");
  expect(raw).not.toContain("TEST_R2_SECRET_888");
  expect(raw).not.toContain("test-ro-access-777");
  expect(raw).not.toContain("test-ro-refresh-777");
  expect(raw).not.toContain("encrypted_rclone_config");
}

describe("Rclone Multi-Drive Hub (RO/RW enforcement, notes, per-drive HKDF isolation, MCP gateway)", () => {
  let h: TestHarness;

  beforeEach(async () => {
    h = await createTestHarness();
    await h.addAccount({
      account_id: "acct_paid_main",
      email: "paid-main@example.com",
      label: "Paid-Main",
      tier: "paid",
      ccu_balance: 166.9,
      ccu_reserve_floor: 15,
    });
    await h.addAccount({
      account_id: "acct_free_1",
      email: "free-01@test.local",
      label: "Free-01",
      tier: "free",
    });
  });

  afterEach(async () => {
    await h.dispose();
  });

  it("imports multiple Rclone drives from one rclone.conf, isolates encryption per drive, links accounts, stores RO/RW and notes with zero plaintext leakage", async () => {
    // Batch import 2 drives from one rclone.conf linked to Paid-Main as RW archive drives
    const impResp = await h.api("/api/drives", {
      method: "POST",
      role: "admin",
      body: JSON.stringify({
        rclone_conf_ini: SAMPLE_MULTI_INI,
        access_mode: "rw",
        purpose: "archive",
        account_id: "acct_paid_main",
        base_path: "Research-Backups/DemoProject",
        notes: "正式实验归档与中转主盘",
      }),
    });
    expect(impResp.status).toBe(201);
    const impText = await impResp.text();
    assertNoDriveSecrets(impText);
    const impJson = JSON.parse(impText) as {
      imported_count: number;
      drives: Array<{
        drive_id: string;
        name: string;
        remote_type: string;
        access_mode: string;
        purpose: string;
        account_id: string;
        account_email: string;
        notes: string;
        vault_isolation: string;
        config_keys: string[];
      }>;
    };
    expect(impJson.imported_count).toBe(2);
    expect(impJson.drives.map((d) => d.name)).toEqual([
      "gdrive_archive_main",
      "s3_transit_scratch",
    ]);
    expect(impJson.drives[0].access_mode).toBe("rw");
    expect(impJson.drives[0].account_id).toBe("acct_paid_main");
    expect(impJson.drives[0].account_email).toBe("paid-main@example.com");
    expect(impJson.drives[0].notes).toBe("正式实验归档与中转主盘");
    expect(impJson.drives[0].vault_isolation).toBe("v2-hkdf-isolated");
    expect(impJson.drives[0].config_keys).toContain("token (encrypted)");
    expect(impJson.drives[1].config_keys).toContain("secret_access_key (encrypted)");

    // Verify per-drive HKDF key isolation: ciphertext of drive 0 CANNOT decrypt under drive 1 context
    const rawDrive0 = await h.store.getDriveById(impJson.drives[0].drive_id);
    const rawDrive1 = await h.store.getDriveById(impJson.drives[1].drive_id);
    expect(rawDrive0?.encrypted_rclone_config.startsWith("v2:")).toBe(true);
    const decOk = await decryptSecretObject<StoredRcloneConfig>(
      rawDrive0!.encrypted_rclone_config,
      TEST_SECRETS.VAULT_MASTER_KEY,
      `drive:${rawDrive0!.drive_id}`,
    );
    expect(decOk.remote_type).toBe("drive");
    await expect(
      decryptSecretObject<StoredRcloneConfig>(
        rawDrive0!.encrypted_rclone_config,
        TEST_SECRETS.VAULT_MASTER_KEY,
        `drive:${rawDrive1!.drive_id}`,
      ),
    ).rejects.toThrow();

    // Update second drive to transit purpose + custom notes
    const patchResp = await h.api(`/api/drives/${rawDrive1!.drive_id}`, {
      method: "PATCH",
      role: "admin",
      body: JSON.stringify({
        label: "R2 中转临时盘",
        purpose: "transit",
        access_mode: "rw",
        notes: "仅作 Colab 与远端节点间高速中转，7天清理",
      }),
    });
    expect(patchResp.status).toBe(200);
    const patched = (await patchResp.json()) as {
      drive: { label: string; purpose: string; notes: string };
    };
    expect(patched.drive.label).toBe("R2 中转临时盘");
    expect(patched.drive.purpose).toBe("transit");
    expect(patched.drive.notes).toBe("仅作 Colab 与远端节点间高速中转，7天清理");

    // Verify /api/pool exposes drive summary and per-account linked drives without secrets
    const poolResp = await h.api("/api/pool", { role: "mcp" });
    const poolText = await poolResp.text();
    assertNoDriveSecrets(poolText);
    const pool = JSON.parse(poolText) as {
      summary: { total_drives: number; ro_drives: number; rw_drives: number };
      accounts: Array<{ account_id: string; drives: Array<{ name: string }> }>;
      drives: Array<{ name: string }>;
    };
    expect(pool.summary.total_drives).toBe(2);
    expect(pool.summary.rw_drives).toBe(2);
    expect(pool.summary.ro_drives).toBe(0);
    const paidLane = pool.accounts.find((a) => a.account_id === "acct_paid_main");
    expect(paidLane?.drives.length).toBe(2);
  });

  it("strictly enforces RO vs RW permissions, blocks non-admin elevation, logs audit entries, and validates instance ownership", async () => {
    // Import one RO drive linked to Free-01 and one RW archive drive linked to Paid-Main
    const roRes = await h.api("/api/drives", {
      method: "POST",
      role: "admin",
      body: JSON.stringify({
        rclone_conf_ini: SAMPLE_RO_INI,
        access_mode: "ro",
        purpose: "dataset",
        account_id: "acct_free_1",
        label: "原始数据集盘(只读)",
        base_path: "Demo-Datasets-Raw",
        notes: "冻结原始数据集，严禁写入",
      }),
    });
    const roDrive = ((await roRes.json()) as { drive: { drive_id: string } }).drive;

    const rwRes = await h.api("/api/drives", {
      method: "POST",
      role: "admin",
      body: JSON.stringify({
        rclone_conf_ini: SAMPLE_MULTI_INI,
        access_mode: "rw",
        purpose: "archive",
        account_id: "acct_paid_main",
        base_path: "Demo-Archive",
        notes: "主归档盘",
      }),
    });
    expect(rwRes.status).toBe(201);

    // Agent A claims a Colab instance
    const claimResp = await h.mcp("tools/call", {
      name: "colab_claim",
      arguments: {
        agent: "agent-A",
        thread_id: "thr-01",
        task_title: "Run demo-job-01 and archive",
        task_size: "large",
        hardware_type: "cpu",
      },
    });
    const instId = (
      (await claimResp.json()) as { result: { structuredContent: { instance_id: string } } }
    ).result.structuredContent.instance_id;

    // 1. Agent A requests backup_archive (RW) on RO drive -> DENIED 403 DRIVE_READ_ONLY
    const deniedResp = await h.mcp("tools/call", {
      name: "colab_drive_request",
      arguments: {
        agent: "agent-A",
        instance_id: instId,
        drive_id: roDrive.drive_id,
        operation: "backup_archive",
        target_subpath: "demo-job-01",
        purpose_note: "Attempt unauthorized write to RO dataset drive",
      },
    });
    const deniedJson = (await deniedResp.json()) as {
      result: { isError: boolean; structuredContent: { status: number; code: string } };
    };
    expect(deniedJson.result.isError).toBe(true);
    expect(deniedJson.result.structuredContent.status).toBe(403);
    expect(deniedJson.result.structuredContent.code).toBe("DRIVE_READ_ONLY");

    // 2. Non-admin MCP agent CANNOT elevate RO drive to RW via colab_manage_drive -> 403 ADMIN_REQUIRED
    const elevateResp = await h.mcp(
      "tools/call",
      {
        name: "colab_manage_drive",
        arguments: {
          action: "update_drive",
          drive_id: roDrive.drive_id,
          access_mode: "rw",
        },
      },
      "mcp",
    );
    const elevateJson = (await elevateResp.json()) as {
      result: { isError: boolean; structuredContent: { status: number; code: string } };
    };
    expect(elevateJson.result.isError).toBe(true);
    expect(elevateJson.result.structuredContent.status).toBe(403);
    expect(elevateJson.result.structuredContent.code).toBe("ADMIN_REQUIRED");

    // 3. Agent A requests read on RO drive -> ALLOWED with --read-only enforced and zero plaintext tokens
    const readResp = await h.mcp("tools/call", {
      name: "colab_drive_request",
      arguments: {
        agent: "agent-A",
        instance_id: instId,
        drive_id: roDrive.drive_id,
        operation: "read",
        target_subpath: "shard_01",
        purpose_note: "Download frozen shard 01",
      },
    });
    const readText = await readResp.text();
    assertNoDriveSecrets(readText);
    const readJson = JSON.parse(readText) as {
      result: {
        isError?: boolean;
        structuredContent: {
          grant_id: string;
          effective_mode: string;
          resolved_remote_path: string;
          rclone_commands: { primary_command: string; mount_command: string };
        };
      };
    };
    expect(readJson.result.isError).toBeUndefined();
    expect(readJson.result.structuredContent.effective_mode).toBe("ro");
    expect(readJson.result.structuredContent.resolved_remote_path).toBe(
      "gdrive_datasets_ro:Demo-Datasets-Raw/shard_01",
    );
    expect(readJson.result.structuredContent.rclone_commands.primary_command).toContain("--read-only");
    expect(readJson.result.structuredContent.rclone_commands.mount_command).toContain("--read-only");

    // 4. Agent B trying to use Agent A's instance_id for drive request -> 403 OWNERSHIP_MISMATCH
    const hijackResp = await h.mcp("tools/call", {
      name: "colab_drive_request",
      arguments: {
        agent: "agent-B",
        instance_id: instId,
        drive_name: "gdrive_archive_main",
        operation: "backup_archive",
      },
    });
    const hijackJson = (await hijackResp.json()) as {
      result: { isError: boolean; structuredContent: { status: number; code: string } };
    };
    expect(hijackJson.result.isError).toBe(true);
    expect(hijackJson.result.structuredContent.status).toBe(403);
    expect(hijackJson.result.structuredContent.code).toBe("OWNERSHIP_MISMATCH");

    // 5. Path traversal attempt -> 400 INVALID_SUBPATH
    const travResp = await h.mcp("tools/call", {
      name: "colab_drive_request",
      arguments: {
        agent: "agent-A",
        drive_name: "gdrive_archive_main",
        operation: "backup_archive",
        target_subpath: "../../escape",
      },
    });
    const travJson = (await travResp.json()) as {
      result: { isError: boolean; structuredContent: { status: number; code: string } };
    };
    expect(travJson.result.isError).toBe(true);
    expect(travJson.result.structuredContent.code).toBe("INVALID_SUBPATH");

    // 6. Auto-select archive RW drive by purpose, redeem single-use grant once, reject replay & cross-agent redeem
    const archiveResp = await h.mcp("tools/call", {
      name: "colab_drive_request",
      arguments: {
        agent: "agent-A",
        instance_id: instId,
        purpose: "archive",
        operation: "backup_archive",
        target_subpath: "demo-job-01/final",
        local_path: "/content/demo_bundle.tar.zst",
        purpose_note: "Upload verified demo formal archive",
      },
    });
    const archiveText = await archiveResp.text();
    assertNoDriveSecrets(archiveText);
    const archivePlan = JSON.parse(archiveText).result.structuredContent as {
      grant_id: string;
      drive_name: string;
      effective_mode: string;
      resolved_remote_path: string;
    };
    expect(archivePlan.drive_name).toBe("gdrive_archive_main");
    expect(archivePlan.effective_mode).toBe("rw");
    expect(archivePlan.resolved_remote_path).toBe("gdrive_archive_main:Demo-Archive/demo-job-01/final");

    // Cross-agent redemption blocked (403)
    const crossRedeem = await h.api(`/api/drives/grants/${archivePlan.grant_id}/redeem`, {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({ agent: "agent-B" }),
    });
    expect(crossRedeem.status).toBe(403);

    // Legitimate first redemption succeeds and returns single-remote INI
    const okRedeem = await h.api(`/api/drives/grants/${archivePlan.grant_id}/redeem`, {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({ agent: "agent-A" }),
    });
    expect(okRedeem.status).toBe(200);
    const redeemed = (await okRedeem.json()) as {
      drive_name: string;
      effective_mode: string;
      rclone_conf_ini: string;
    };
    expect(redeemed.drive_name).toBe("gdrive_archive_main");
    expect(redeemed.effective_mode).toBe("rw");
    expect(redeemed.rclone_conf_ini).toContain("[gdrive_archive_main]");
    expect(redeemed.rclone_conf_ini).toContain("type = drive");

    // Second redemption (replay) blocked (409)
    const replayRedeem = await h.api(`/api/drives/grants/${archivePlan.grant_id}/redeem`, {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({ agent: "agent-A" }),
    });
    expect(replayRedeem.status).toBe(409);

    // 7. Admin downgrading RW drive to RO immediately revokes unredeemed RW grants
    const rwGrant2Resp = await h.mcp("tools/call", {
      name: "colab_drive_request",
      arguments: {
        agent: "agent-A",
        drive_name: "gdrive_archive_main",
        operation: "transit_upload",
      },
    });
    const rwGrant2Id = (
      (await rwGrant2Resp.json()) as { result: { structuredContent: { grant_id: string } } }
    ).result.structuredContent.grant_id;

    // Admin flips gdrive_archive_main to RO via MCP colab_manage_drive (with admin role)
    const driveRow = await h.store.getDriveByName("gdrive_archive_main");
    const downgradeResp = await h.mcp(
      "tools/call",
      {
        name: "colab_manage_drive",
        arguments: {
          action: "update_drive",
          drive_id: driveRow!.drive_id,
          access_mode: "ro",
          notes: "临时锁为只读，冻结中",
        },
      },
      "admin",
    );
    const downgradeJson = (await downgradeResp.json()) as {
      result: { isError?: boolean };
    };
    expect(downgradeJson.result.isError).toBeUndefined();

    // Unredeemed RW grant is now rejected at redemption time (403)
    const revokedRedeem = await h.api(`/api/drives/grants/${rwGrant2Id}/redeem`, {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({ agent: "agent-A" }),
    });
    expect(revokedRedeem.status).toBe(403);

    // 8. Check audit trail contains both denied and allowed records & zero secrets
    const logsResp = await h.api("/api/drive-logs?limit=20", { role: "mcp" });
    const logsText = await logsResp.text();
    assertNoDriveSecrets(logsText);
    const logs = (JSON.parse(logsText) as {
      logs: Array<{ decision: string; deny_reason: string | null; operation: string }>;
    }).logs;
    expect(logs.some((l) => l.decision === "denied" && l.deny_reason === "DRIVE_READ_ONLY")).toBe(
      true,
    );
    expect(logs.some((l) => l.decision === "allowed" && l.operation === "backup_archive")).toBe(
      true,
    );

    // 9. Verify MCP colab_list_drives & Dashboard HTML
    const listMcp = await h.mcp("tools/call", {
      name: "colab_list_drives",
      arguments: { only_enabled: true },
    });
    const listText = await listMcp.text();
    assertNoDriveSecrets(listText);
    expect(JSON.parse(listText).result.structuredContent.total).toBe(3);

    const htmlResp = await h.api("/", { role: "none" });
    expect(htmlResp.status).toBe(200);
    const html = await htmlResp.text();
    expect(html).toContain("addDriveModal");
    expect(html).toContain("driveOauthGenerateBtn");
    expect(html).toContain("Rclone 网盘");
    expect(html).toContain("driveLogsBody");
    expect(html).toContain('data-main-tab="drives"');
    expect(html).toContain('data-audit-tab="drive-logs"');
    expect(html).not.toContain("drive_access_logs");
    expect(html).not.toContain("dispatch_events");
    expect(html).not.toContain("ccu_snapshots");
    expect(html).not.toContain("RISO CONTROL EDITION");
    expect(html).not.toContain("PRESS PASS");
    expect(html).not.toContain("PLATE 01");
    expect(html).not.toContain("SECTION 01");
  });

  it("supports rclone-only Drive OAuth (web_callback & rclone_loopback), fetches email via Drive API without cloud-platform scope, and refuses Colab public client fallback", async () => {
    let exchangeNum = 0;
    const fakeDriveOAuthFetch: typeof fetch = async (input) => {
      const urlStr =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (urlStr.startsWith("https://oauth2.googleapis.com/token")) {
        exchangeNum += 1;
        return new Response(
          JSON.stringify({
            access_token: `test-drive-oauth-access-${exchangeNum}`,
            refresh_token: `test-drive-oauth-refresh-${exchangeNum}`,
            expires_in: 3600,
            token_type: "Bearer",
            scope: "https://www.googleapis.com/auth/drive",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.startsWith("https://www.googleapis.com/drive/v3/about")) {
        const email =
          exchangeNum === 1 ? "paid-main@example.com" : "ro-dataset-drive@example.com";
        return new Response(
          JSON.stringify({ user: { emailAddress: email, displayName: "Test User" } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    // Guard check: when ONLY COLAB_PUBLIC_OAUTH_CLIENT_* is set, Drive OAuth MUST NOT fall back to it (Google blocks full drive on Colab client)
    const hBlockedGuard = await createTestHarness({
      envOverrides: {
        COLAB_PUBLIC_OAUTH_CLIENT_ID: "colab-only-client.apps.googleusercontent.com",
        COLAB_PUBLIC_OAUTH_CLIENT_SECRET: "test-colab-only-secret",
      },
    });
    try {
      const guardStart = await hBlockedGuard.api("/api/oauth/drive/start", {
        method: "POST",
        role: "admin",
        body: JSON.stringify({ access_mode: "rw", purpose: "archive" }),
      });
      expect(guardStart.status).toBe(400);
      const guardHealth = (await (await hBlockedGuard.api("/api/health", { role: "none" })).json()) as {
        oauth_ready: boolean;
        drive_oauth_ready: boolean;
      };
      expect(guardHealth.oauth_ready).toBe(true);
      expect(guardHealth.drive_oauth_ready).toBe(false);
    } finally {
      await hBlockedGuard.dispose();
    }

    const hOauth = await createTestHarness({
      envOverrides: {
        GOOGLE_OAUTH_CLIENT_ID: "drive-web-client.apps.googleusercontent.com",
        GOOGLE_OAUTH_CLIENT_SECRET: "test-drive-web-secret",
        RCLONE_OAUTH_CLIENT_ID: "rclone-drive-client.apps.googleusercontent.com",
        RCLONE_OAUTH_CLIENT_SECRET: "test-rclone-drive-secret",
      },
      oauthFetch: fakeDriveOAuthFetch,
    });

    try {
      await hOauth.addAccount({
        account_id: "acct_paid_main",
        email: "paid-main@example.com",
        label: "Paid-Main",
        tier: "paid",
      });

      // Flow 1: web_callback (Drive-only scope, NO cloud-platform / colaboratory!) -> auto-links matching Colab account
      const start1 = await hOauth.api("/api/oauth/drive/start", {
        method: "POST",
        role: "admin",
        body: JSON.stringify({
          access_mode: "rw",
          purpose: "archive",
          base_path: "Research-Backups/DemoProject",
          notes: "Chrome 网页一键授权导入的主归档盘",
          flow_mode: "web_callback",
        }),
      });
      expect(start1.status).toBe(200);
      const s1 = (await start1.json()) as {
        session_id: string;
        authorize_url: string;
        auto_callback: boolean;
      };
      expect(s1.session_id.startsWith("doauth_")).toBe(true);
      expect(s1.auto_callback).toBe(true);
      expect(s1.authorize_url).toContain("https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive");
      expect(s1.authorize_url).not.toContain("cloud-platform");
      expect(s1.authorize_url).not.toContain("colaboratory");
      expect(s1.authorize_url).toContain("code_challenge_method=S256");

      const cb1 = await hOauth.api(
        `/api/oauth/google/callback?code=chrome_drive_code_1&state=${encodeURIComponent(s1.session_id)}`,
        { method: "GET", role: "none" },
      );
      expect(cb1.status).toBe(200);
      const cb1Html = await cb1.text();
      expect(cb1Html).toContain("paid-main@example.com");
      expect(cb1Html).toContain("可读写 (RW)");
      expect(cb1Html).not.toContain("test-drive-oauth-refresh-1");
      expect(cb1Html).not.toContain("test-drive-web-secret");

      // Poll confirms completed and auto-linked to acct_paid_main
      const poll1 = await hOauth.api(`/api/oauth/drive/sessions/${s1.session_id}`, {
        method: "GET",
        role: "admin",
      });
      const p1 = (await poll1.json()) as {
        status: string;
        imported_drive_id: string;
        imported_drive_name: string;
        imported_email: string;
        vault_key_version: string;
      };
      expect(p1.status).toBe("completed");
      expect(p1.imported_email).toBe("paid-main@example.com");
      expect(p1.imported_drive_name).toBe("gdrive_paid-main");
      expect(p1.vault_key_version).toBe("v2-hkdf-isolated");

      const driveRow1 = await hOauth.store.getDriveById(p1.imported_drive_id);
      expect(driveRow1?.account_id).toBe("acct_paid_main");
      expect(driveRow1?.notes).toBe("Chrome 网页一键授权导入的主归档盘");

      // Request backup grant via MCP & redeem -> verify valid rclone drive INI generated
      const reqResp = await hOauth.mcp("tools/call", {
        name: "colab_drive_request",
        arguments: {
          agent: "codex-archive",
          drive_id: p1.imported_drive_id,
          operation: "backup_archive",
          target_subpath: "demo-run-02",
        },
      });
      const reqText = await reqResp.text();
      expect(reqText).not.toContain("test-drive-oauth-refresh-1");
      const grantId = JSON.parse(reqText).result.structuredContent.grant_id as string;

      const redeemResp = await hOauth.api(`/api/drives/grants/${grantId}/redeem`, {
        method: "POST",
        role: "mcp",
        body: JSON.stringify({ agent: "codex-archive" }),
      });
      expect(redeemResp.status).toBe(200);
      const redeemed = (await redeemResp.json()) as { rclone_conf_ini: string };
      expect(redeemed.rclone_conf_ini).toContain("[gdrive_paid-main]");
      expect(redeemed.rclone_conf_ini).toContain("type = drive");
      expect(redeemed.rclone_conf_ini).toContain("scope = drive");
      expect(redeemed.rclone_conf_ini).toContain("test-drive-oauth-refresh-1");

      // Replay of same callback state must be rejected
      const replay = await hOauth.api(
        `/api/oauth/google/callback?code=chrome_drive_code_1&state=${encodeURIComponent(s1.session_id)}`,
        { method: "GET", role: "none" },
      );
      expect(await replay.text()).toContain("该网盘授权链接已使用");

      // Flow 2: rclone_loopback (127.0.0.1:53682) with strict_ro_scope=true (ONLY drive.readonly)
      const start2 = await hOauth.api("/api/oauth/drive/start", {
        method: "POST",
        role: "admin",
        body: JSON.stringify({
          access_mode: "ro",
          strict_ro_scope: true,
          purpose: "dataset",
          remote_name: "gdrive_ro_datasets",
          label: "只读公共数据集盘",
          notes: "OAuth Scope 层也锁死只读",
          flow_mode: "rclone_loopback",
        }),
      });
      expect(start2.status).toBe(200);
      const s2 = (await start2.json()) as {
        session_id: string;
        authorize_url: string;
        auto_callback: boolean;
        redirect_uri: string;
      };
      expect(s2.auto_callback).toBe(false);
      expect(s2.redirect_uri).toBe("http://127.0.0.1:53682/");
      expect(s2.authorize_url).toContain("drive.readonly");
      expect(s2.authorize_url).not.toContain("cloud-platform");

      const ex2 = await hOauth.api(`/api/oauth/drive/sessions/${s2.session_id}/exchange`, {
        method: "POST",
        role: "admin",
        body: JSON.stringify({
          code: "http://127.0.0.1:53682/?code=rclone_loopback_ro_2&scope=https://www.googleapis.com/auth/drive.readonly",
        }),
      });
      expect(ex2.status).toBe(200);
      const ex2Text = await ex2.text();
      expect(ex2Text).not.toContain("test-drive-oauth-refresh-2");
      const ex2Json = JSON.parse(ex2Text) as {
        drive: { drive_id: string; name: string; access_mode: string; notes: string };
      };
      expect(ex2Json.drive.name).toBe("gdrive_ro_datasets");
      expect(ex2Json.drive.access_mode).toBe("ro");
      expect(ex2Json.drive.notes).toBe("OAuth Scope 层也锁死只读");

      // Write to this RO drive must be denied (403)
      const denyWrite = await hOauth.mcp("tools/call", {
        name: "colab_drive_request",
        arguments: {
          agent: "codex-archive",
          drive_id: ex2Json.drive.drive_id,
          operation: "backup_archive",
        },
      });
      expect((await denyWrite.json() as { result: { structuredContent: { status: number } } }).result.structuredContent.status).toBe(403);
    } finally {
      await hOauth.dispose();
    }
  });
});
