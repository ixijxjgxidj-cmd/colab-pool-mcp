import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestHarness, TEST_SECRETS, type TestHarness } from "./helpers/harness.js";

describe("colab-pool-mcp 8 acceptance scenarios", () => {
  let h: TestHarness;

  beforeEach(async () => {
    h = await createTestHarness();
  });

  afterEach(async () => {
    await h.dispose();
  });

  it("Scenario 1: Fill single account to max_cpu_slots then overflow to Free-2 and record dispatch_events", async () => {
    await h.addAccount({
      account_id: "free_1",
      email: "free1@test.local",
      label: "Free-1",
      tier: "free",
      max_cpu_slots: 2,
      priority: 10,
    });
    await h.addAccount({
      account_id: "free_2",
      email: "free2@test.local",
      label: "Free-2",
      tier: "free",
      max_cpu_slots: 2,
      priority: 20,
    });

    const claims = [];
    for (let i = 1; i <= 3; i++) {
      const resp = await h.api("/api/instances/claim", {
        method: "POST",
        role: "mcp",
        body: JSON.stringify({
          agent: `agent-${i}`,
          task_title: `small-job-${i}`,
          task_size: "small",
        }),
      });
      expect(resp.status).toBe(201);
      claims.push((await resp.json()) as Record<string, unknown>);
    }

    expect(claims[0].account_id).toBe("free_1");
    expect(claims[1].account_id).toBe("free_1");
    expect(claims[2].account_id).toBe("free_2");
    expect(claims[2].overflow_reason).toBe("slot_full");

    const evResp = await h.api("/api/dispatch-events", { role: "mcp" });
    expect(evResp.status).toBe(200);
    const evData = (await evResp.json()) as {
      events: Array<{
        final_account_id: string;
        overflow_reason: string | null;
        attempted_path: Array<{ account_id: string; result: string; reason?: string }>;
      }>;
    };
    const thirdEvent = evData.events.find((e) => e.final_account_id === "free_2");
    expect(thirdEvent).toBeDefined();
    expect(thirdEvent!.overflow_reason).toBe("slot_full");
    expect(thirdEvent!.attempted_path[0]).toMatchObject({
      account_id: "free_1",
      result: "skipped",
      reason: "slot_full",
    });
    expect(thirdEvent!.attempted_path[1]).toMatchObject({
      account_id: "free_2",
      result: "assigned",
    });
  });

  it("Scenario 2: HTTP 400 quota exceeded sets cooldown on Free-1 and seamlessly fails over to Free-2 in same claim", async () => {
    await h.addAccount({
      account_id: "free_1",
      email: "free1@test.local",
      label: "Free-1",
      tier: "free",
      max_cpu_slots: 2,
      priority: 10,
    });
    await h.addAccount({
      account_id: "free_2",
      email: "free2@test.local",
      label: "Free-2",
      tier: "free",
      max_cpu_slots: 2,
      priority: 20,
    });

    h.mock.injectFault("free_1", {
      type: "http_400",
      message: "HTTP 400: Quota exhausted on Free-1",
    });

    const resp = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "claude-code",
        task_title: "data-clean",
        task_size: "small",
      }),
    });
    expect(resp.status).toBe(201);
    const body = (await resp.json()) as {
      account_id: string;
      overflow_reason: string;
      attempted_path: Array<{ account_id: string; result: string }>;
    };

    expect(body.account_id).toBe("free_2");
    expect(body.overflow_reason).toBe("http_400");
    expect(body.attempted_path[0]).toMatchObject({
      account_id: "free_1",
      result: "http_400",
    });

    const free1Row = await h.store.getAccountById("free_1");
    expect(free1Row?.cpu_cooldown_until).toBeTruthy();
    expect(Date.parse(free1Row!.cpu_cooldown_until!)).toBeGreaterThan(
      h.clock.now.getTime(),
    );
  });

  it("Scenario 3: Small task paid fallback obeys flag and strictly stays Standard CPU (never GPU)", async () => {
    await h.addAccount({
      account_id: "free_1",
      email: "free1@test.local",
      label: "Free-1",
      tier: "free",
      max_cpu_slots: 1,
      priority: 10,
    });
    await h.addAccount({
      account_id: "paid_1",
      email: "paid1@test.local",
      label: "Paid-1",
      tier: "paid",
      max_cpu_slots: 2,
      max_gpu_slots: 2,
      ccu_balance: 80,
      ccu_reserve_floor: 10,
      priority: 10,
    });

    // Occupy Free-1 completely
    const first = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "agent-a",
        task_title: "small-1",
        task_size: "small",
      }),
    });
    expect(first.status).toBe(201);

    // With allow_paid_fallback=false -> must fail with explicit exhausted error (409)
    const denied = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "agent-b",
        task_title: "small-2-no-fallback",
        task_size: "small",
        allow_paid_fallback: false,
      }),
    });
    expect(denied.status).toBe(409);
    const deniedJson = (await denied.json()) as { code: string; error: string };
    expect(deniedJson.code).toBe("POOL_EXHAUSTED");

    // With allow_paid_fallback=true -> overflows to Paid-1 as Standard CPU, NEVER GPU
    const overflowed = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "agent-c",
        task_title: "small-3-with-fallback",
        task_size: "small",
        allow_paid_fallback: true,
      }),
    });
    expect(overflowed.status).toBe(201);
    const overflowJson = (await overflowed.json()) as {
      account_id: string;
      account_tier: string;
      instance: { hardware_type: string; accelerator: string | null };
    };
    expect(overflowJson.account_id).toBe("paid_1");
    expect(overflowJson.account_tier).toBe("paid");
    expect(overflowJson.instance.hardware_type).toBe("cpu");
    expect(overflowJson.instance.accelerator).toBeNull();
  });

  it("Scenario 4: Large / GPU task routes directly to Paid pool and skips accounts below ccu_reserve_floor", async () => {
    await h.addAccount({
      account_id: "free_1",
      email: "free1@test.local",
      label: "Free-1",
      tier: "free",
      max_cpu_slots: 4,
      max_gpu_slots: 2,
      priority: 1,
    });
    await h.addAccount({
      account_id: "paid_low",
      email: "paid-low@test.local",
      label: "Paid-Low",
      tier: "paid",
      ccu_balance: 5.0,
      ccu_reserve_floor: 15.0,
      priority: 5,
    });
    await h.addAccount({
      account_id: "paid_healthy",
      email: "paid-ok@test.local",
      label: "Paid-Healthy",
      tier: "paid",
      ccu_balance: 120.0,
      ccu_reserve_floor: 15.0,
      priority: 10,
    });

    const resp = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "trainer-agent",
        task_title: "L4 training run",
        task_size: "large",
        hardware_type: "l4",
      }),
    });
    expect(resp.status).toBe(201);
    const data = (await resp.json()) as {
      account_id: string;
      overflow_reason: string;
      instance: { hardware_type: string };
      attempted_path: Array<{ account_id: string; result: string; reason?: string }>;
    };

    expect(data.account_id).toBe("paid_healthy");
    expect(data.instance.hardware_type).toBe("l4");
    expect(data.overflow_reason).toBe("ccu_below_floor");
    // Free tier was never attempted
    expect(data.attempted_path.some((p) => p.account_id === "free_1")).toBe(false);
    expect(data.attempted_path[0]).toMatchObject({
      account_id: "paid_low",
      result: "skipped",
      reason: "ccu_below_floor",
    });
  });

  it("Scenario 5: HTTP 503 with implicit backend creation recovers via same notebook_hash with strictly 1 backend instance", async () => {
    await h.addAccount({
      account_id: "free_1",
      email: "free1@test.local",
      label: "Free-1",
      tier: "free",
      max_cpu_slots: 2,
      priority: 10,
    });
    await h.addAccount({
      account_id: "free_2",
      email: "free2@test.local",
      label: "Free-2",
      tier: "free",
      max_cpu_slots: 2,
      priority: 20,
    });

    h.mock.injectFault("free_1", {
      type: "http_503_implicit_create",
      message: "HTTP 503 after implicit VM provisioning",
    });

    const resp = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "claude-code",
        task_title: "503-idempotency-job",
        task_size: "small",
      }),
    });
    expect(resp.status).toBe(201);
    const body = (await resp.json()) as {
      account_id: string;
      overflow_reason: string;
      instance: { endpoint_id: string; notebook_hash: string };
      attempted_path: Array<{ account_id: string; result: string }>;
    };

    expect(body.account_id).toBe("free_1");
    expect(body.overflow_reason).toBe("http_503_recovered");
    expect(body.attempted_path).toHaveLength(1);
    expect(body.attempted_path[0].result).toBe("http_503_recovered");
    // Critically: strictly 1 instance exists across the entire mock backend (no double-open leak on Free-2)
    expect(h.mock.getTotalBackendInstances()).toBe(1);
    expect(h.mock.getAccountAssignmentsSnapshot("free_2")).toHaveLength(0);
    expect(h.mock.getAccountAssignmentsSnapshot("free_1")[0].notebook_hash).toBe(
      body.instance.notebook_hash,
    );
  });

  it("Scenario 6: Multi-agent Ownership Guard rejects Agent B with 403 on heartbeat, get_connection, and release", async () => {
    await h.addAccount({
      account_id: "free_1",
      email: "free1@test.local",
      label: "Free-1",
      tier: "free",
      max_cpu_slots: 2,
    });

    const claimResp = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "agent-A",
        task_title: "private-run",
        task_size: "small",
      }),
    });
    expect(claimResp.status).toBe(201);
    const claimed = (await claimResp.json()) as { instance: { instance_id: string } };
    const id = claimed.instance.instance_id;

    // Agent B tries heartbeat -> 403
    const hbB = await h.api(`/api/instances/${id}/heartbeat`, {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({ agent: "agent-B", task_progress: "hijack" }),
    });
    expect(hbB.status).toBe(403);

    // Agent B tries get_connection -> 403
    const connB = await h.api(`/api/instances/${id}/connection?agent=agent-B`, {
      method: "GET",
      role: "mcp",
    });
    expect(connB.status).toBe(403);

    // Agent B tries release -> 403
    const relB = await h.api(`/api/instances/${id}/release`, {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({ agent: "agent-B", note: "hijack release" }),
    });
    expect(relB.status).toBe(403);

    // Verify instance is still active and owned by agent-A
    const row = await h.store.getInstanceById(id);
    expect(row?.state).toBe("active");
    expect(row?.owner_agent).toBe("agent-A");

    // Also verify via MCP tool calls that Ownership Guard returns 403 error payloads
    const mcpHbB = await h.mcp("tools/call", {
      name: "colab_heartbeat",
      arguments: { instance_id: id, agent: "agent-B" },
    });
    const mcpHbJson = (await mcpHbB.json()) as {
      result: { isError: boolean; structuredContent: { status: number } };
    };
    expect(mcpHbJson.result.isError).toBe(true);
    expect(mcpHbJson.result.structuredContent.status).toBe(403);
  });

  it("Scenario 7: Reconciler detects unregistered orphan T4 (force_terminate removes it), marks vanished active instance terminated, and flags silent instance idle_warning", async () => {
    await h.addAccount({
      account_id: "paid_1",
      email: "paid1@test.local",
      label: "Paid-1",
      tier: "paid",
      max_cpu_slots: 4,
      max_gpu_slots: 3,
      ccu_balance: 100,
      ccu_reserve_floor: 10,
    });

    // Claim two active instances: inst1 will silently vanish on backend; inst2 will go silent past idle_warning_minutes
    const c1 = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "agent-1",
        task_title: "vanishing-job",
        task_size: "large",
        hardware_type: "cpu",
      }),
    });
    const c2 = await h.api("/api/instances/claim", {
      method: "POST",
      role: "mcp",
      body: JSON.stringify({
        agent: "agent-2",
        task_title: "long-silent-job",
        task_size: "large",
        hardware_type: "cpu",
      }),
    });
    const inst1 = ((await c1.json()) as { instance: { instance_id: string; endpoint_id: string } }).instance;
    const inst2 = ((await c2.json()) as { instance: { instance_id: string; endpoint_id: string } }).instance;

    // Backend injects 1 unregistered external orphan T4
    h.mock.injectExternalAssignment("paid_1", {
      endpoint_id: "m-s-external-orphan-t4",
      notebook_hash: "external_nbh_orphan",
      hardware_type: "t4",
      accelerator: "NVIDIA T4",
    });

    // Backend silently terminates inst1
    expect(h.mock.silentlyTerminateEndpoint("paid_1", inst1.endpoint_id)).toBe(true);

    // Advance virtual clock 130 minutes (> default 120 min idle_warning_minutes) without heartbeat on inst2
    h.clock.advanceMinutes(130);

    // Trigger reconcile
    const recResp = await h.api("/api/reconcile", { method: "POST", role: "admin" });
    expect(recResp.status).toBe(200);
    const rec = (await recResp.json()) as {
      total_discovered_orphans: number;
      total_terminated_missing: number;
      total_flagged_idle_warning: number;
      accounts: Array<{ discovered_orphans: string[] }>;
    };

    expect(rec.total_discovered_orphans).toBe(1);
    expect(rec.total_terminated_missing).toBe(1);
    expect(rec.total_flagged_idle_warning).toBe(1);

    // Verify states in D1
    expect((await h.store.getInstanceById(inst1.instance_id))?.state).toBe("terminated");
    expect((await h.store.getInstanceById(inst2.instance_id))?.state).toBe("idle_warning");

    const orphanId = rec.accounts[0].discovered_orphans[0];
    expect((await h.store.getInstanceById(orphanId))?.state).toBe("orphaned");

    // External/orphaned instances MUST also be counted in account CPU/GPU slots and pool summary
    const poolWithOrphan = (await (await h.api("/api/pool", { role: "admin" })).json()) as {
      summary: { active_cpu_instances: number; active_gpu_instances: number; orphaned_instances: number };
      accounts: Array<{ account_id: string; active_cpu_count: number; active_gpu_count: number; orphaned_count: number }>;
    };
    expect(poolWithOrphan.summary.orphaned_instances).toBe(1);
    // inst2 (idle_warning CPU) + orphan (T4 GPU) -> 1 CPU, 1 GPU
    expect(poolWithOrphan.summary.active_cpu_instances).toBe(1);
    expect(poolWithOrphan.summary.active_gpu_instances).toBe(1);
    const paidAcctView = poolWithOrphan.accounts.find((a) => a.account_id === "paid_1")!;
    expect(paidAcctView.active_cpu_count).toBe(1);
    expect(paidAcctView.active_gpu_count).toBe(1);
    expect(paidAcctView.orphaned_count).toBe(1);

    // Admin can adopt an external/orphaned runtime into an owned active instance
    const adoptResp = await h.api(`/api/instances/${orphanId}/adopt`, {
      method: "POST",
      role: "admin",
      body: JSON.stringify({
        owner_agent: "manual-web",
        task_title: "User notebook on Colab Web",
      }),
    });
    expect(adoptResp.status).toBe(200);
    const adoptedInst = (await h.store.getInstanceById(orphanId))!;
    expect(adoptedInst.state).toBe("active");
    expect(adoptedInst.owner_agent).toBe("manual-web");
    expect(adoptedInst.task_title).toBe("User notebook on Colab Web");

    // After adoption, orphaned_instances drops to 0 while GPU slot stays 1
    const poolAfterAdopt = (await (await h.api("/api/pool", { role: "admin" })).json()) as {
      summary: { active_cpu_instances: number; active_gpu_instances: number; orphaned_instances: number };
    };
    expect(poolAfterAdopt.summary.orphaned_instances).toBe(0);
    expect(poolAfterAdopt.summary.active_gpu_instances).toBe(1);

    // Force terminate via MCP colab_force_terminate and confirm removed on backend
    const killResp = await h.mcp(
      "tools/call",
      {
        name: "colab_force_terminate",
        arguments: { instance_id: orphanId, reason: "reap unregistered T4" },
      },
      "admin",
    );
    const killJson = (await killResp.json()) as {
      result: { structuredContent: { verified_removed: boolean; instance: { state: string } } };
    };
    expect(killJson.result.structuredContent.verified_removed).toBe(true);
    expect(killJson.result.structuredContent.instance.state).toBe("terminated");
    expect(
      h.mock
        .getAccountAssignmentsSnapshot("paid_1")
        .some((a) => a.endpoint_id === "m-s-external-orphan-t4"),
    ).toBe(false);
  });

  it("Scenario 8: End-to-end MCP tools/list & claim->heartbeat->get_pool->release lifecycle + zero plaintext secret leakage", async () => {
    await h.addAccount({
      account_id: "free_1",
      email: "free1@test.local",
      label: "Free-1",
      tier: "free",
      max_cpu_slots: 2,
    });

    const allPayloads: string[] = [];

    // 1. initialize + tools/list
    const initResp = await h.mcp("initialize", {});
    expect(initResp.status).toBe(200);
    allPayloads.push(await initResp.text());

    const listResp = await h.mcp("tools/list", {});
    expect(listResp.status).toBe(200);
    const listText = await listResp.text();
    allPayloads.push(listText);
    const listJson = JSON.parse(listText) as {
      result: { tools: Array<{ name: string }> };
    };
    const toolNames = listJson.result.tools.map((t) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        "colab_get_pool",
        "colab_claim",
        "colab_heartbeat",
        "colab_release",
        "colab_get_connection",
        "colab_reconcile",
        "colab_manage_account",
        "colab_force_terminate",
      ]),
    );

    // 2. colab_claim
    const claimResp = await h.mcp("tools/call", {
      name: "colab_claim",
      arguments: {
        agent: "e2e-agent",
        thread_id: "thr-42",
        task_title: "E2E MCP test job",
        task_size: "small",
      },
    });
    const claimText = await claimResp.text();
    allPayloads.push(claimText);
    const claimJson = JSON.parse(claimText) as {
      result: {
        isError?: boolean;
        structuredContent: {
          instance_id: string;
          endpoint_id: string;
          account_label: string;
          connection: { ssh_proxy_command_template: string };
        };
      };
    };
    expect(claimJson.result.isError).toBeUndefined();
    const instanceId = claimJson.result.structuredContent.instance_id;
    expect(claimJson.result.structuredContent.account_label).toBe("Free-1");
    expect(claimJson.result.structuredContent.connection.ssh_proxy_command_template).toContain(
      "--proxy-mode",
    );

    // 3. colab_heartbeat
    const hbResp = await h.mcp("tools/call", {
      name: "colab_heartbeat",
      arguments: {
        instance_id: instanceId,
        agent: "e2e-agent",
        task_progress: "step 5/10 complete",
      },
    });
    const hbText = await hbResp.text();
    allPayloads.push(hbText);
    expect(JSON.parse(hbText).result.structuredContent.task_progress).toBe(
      "step 5/10 complete",
    );

    // 4. colab_get_pool + REST /api/pool + Dashboard /
    const poolMcpResp = await h.mcp("tools/call", {
      name: "colab_get_pool",
      arguments: { include_dispatch_events: true },
    });
    const poolMcpText = await poolMcpResp.text();
    allPayloads.push(poolMcpText);
    expect(JSON.parse(poolMcpText).result.structuredContent.summary.active_cpu_instances).toBe(1);

    const poolApiResp = await h.api("/api/pool", { role: "admin" });
    expect(poolApiResp.status).toBe(200);
    allPayloads.push(await poolApiResp.text());

    const connResp = await h.mcp("tools/call", {
      name: "colab_get_connection",
      arguments: { instance_id: instanceId, agent: "e2e-agent" },
    });
    allPayloads.push(await connResp.text());

    const homeResp = await h.api("/", { role: "none" });
    expect(homeResp.status).toBe(200);
    allPayloads.push(await homeResp.text());

    // 5. colab_release (with read-back verification)
    const relResp = await h.mcp("tools/call", {
      name: "colab_release",
      arguments: {
        instance_id: instanceId,
        agent: "e2e-agent",
        note: "e2e finished",
      },
    });
    const relText = await relResp.text();
    allPayloads.push(relText);
    const relJson = JSON.parse(relText) as {
      result: { structuredContent: { verified_removed: boolean; instance: { state: string } } };
    };
    expect(relJson.result.structuredContent.verified_removed).toBe(true);
    expect(relJson.result.structuredContent.instance.state).toBe("terminated");
    expect(h.mock.getTotalBackendInstances()).toBe(0);

    // Security assertion: NO response anywhere may contain plaintext refresh_token, client_secret, encrypted_credentials, or master key
    const joined = allPayloads.join("\n");
    expect(joined).not.toContain(TEST_SECRETS.PLAINTEXT_REFRESH_PREFIX);
    expect(joined).not.toContain(TEST_SECRETS.PLAINTEXT_CLIENT_SECRET);
    expect(joined).not.toContain(TEST_SECRETS.VAULT_MASTER_KEY);
    expect(joined).not.toContain("encrypted_credentials");
  });
});
