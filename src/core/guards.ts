import type { ColabAccountRow, ColabInstanceRow, HardwareType } from "../types.js";
import { isGpuOrTpuHardware } from "../types.js";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string = "ERROR",
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function assertInstanceOwnership(
  instance: ColabInstanceRow,
  callerAgent: string,
  action: "heartbeat" | "release" | "get_connection" | "exec" | "files" | "drive_exec",
  isAdmin = false,
): void {
  if (isAdmin) return;
  if (!callerAgent || callerAgent.trim() === "") {
    throw new HttpError(400, `agent is required for ${action}`, "MISSING_AGENT");
  }
  if (!instance.owner_agent) {
    throw new HttpError(
      403,
      `Instance ${instance.instance_id} has no owner (state=${instance.state}); admin force_terminate required`,
      "FORBIDDEN_ORPHAN_INSTANCE",
    );
  }
  if (instance.owner_agent !== callerAgent) {
    throw new HttpError(
      403,
      `Ownership guard rejected ${action}: instance ${instance.instance_id} is owned by "${instance.owner_agent}", not "${callerAgent}"`,
      "OWNERSHIP_MISMATCH",
      {
        instance_id: instance.instance_id,
        owner_agent: instance.owner_agent,
        caller_agent: callerAgent,
      },
    );
  }
}

export interface ConnectionGuide {
  execution_mode: "direct_api";
  instance_id: string;
  account_id: string;
  account_label: string;
  account_email: string;
  endpoint_id: string;
  session_name: string;
  hardware_type: HardwareType;
  quota_project: string | null;
  api_endpoints: {
    exec: string;
    files_list: string;
    files_read: string;
    files_write: string;
    drive_exec: string;
    heartbeat: string;
    release: string;
  };
  mcp_tools_workflow: {
    run_python_or_bash: string;
    upload_or_read_files: string;
    mount_or_sync_rclone_drive: string;
    release_runtime: string;
  };
  isolated_config_path: string;
  cli_generate_config_cmd: string;
  colab_cli_config_template: {
    session: {
      name: string;
      endpoint: string;
      hardware: string;
      account_email: string;
      auth_provider: string;
      quota_project: string | null;
      token_note: string;
    };
  };
  ssh_proxy_command_template: string;
  ssh_config_snippet: string;
  zero_click_rclone_drive_mount_template: string;
  security_notice: string;
}

export function buildConnectionGuide(
  instance: ColabInstanceRow,
  account: ColabAccountRow,
): ConnectionGuide {
  const safeSession = instance.session_name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const configPath = `~/.colab-pool/configs/${instance.instance_id}.json`;
  const gpuFlag = isGpuOrTpuHardware(instance.hardware_type)
    ? instance.hardware_type.startsWith("tpu_")
      ? ` --tpu ${instance.hardware_type.replace("tpu_", "")}`
      : ` --gpu ${instance.hardware_type.toUpperCase()}`
    : "";

  const sshProxyCommand = `colab --config ${configPath} ssh --proxy-mode -s ${safeSession}`;
  const sshConfigSnippet = [
    `Host colab-${instance.instance_id}`,
    `    ProxyCommand ${sshProxyCommand}`,
    `    User root`,
    `    StrictHostKeyChecking no`,
    `    UserKnownHostsFile /dev/null`,
  ].join("\n");

  const rcloneMountTemplate = [
    `# Direct API Rclone Mount / Backup / Transit (NO colab-cli, NO PowerShell needed):`,
    `# 1. Inspect drives & RO/RW rules: colab_list_drives {}`,
    `# 2. Request scoped grant: colab_drive_request { agent, instance_id: "${instance.instance_id}", drive_name, operation }`,
    `# 3. Execute directly on Colab VM via API: colab_drive_exec { agent, instance_id: "${instance.instance_id}", grant_id }`,
    `#    Worker injects encrypted temp rclone.conf directly via Colab Runtime API, runs rclone, and auto-deletes temp conf.`,
  ].join("\n");

  return {
    execution_mode: "direct_api",
    instance_id: instance.instance_id,
    account_id: account.account_id,
    account_label: account.label,
    account_email: account.email,
    endpoint_id: instance.endpoint_id,
    session_name: instance.session_name,
    hardware_type: instance.hardware_type,
    quota_project: account.quota_project,
    api_endpoints: {
      exec: `POST /api/instances/${instance.instance_id}/exec`,
      files_list: `GET /api/instances/${instance.instance_id}/files?agent=<agent>&path=/content`,
      files_read: `GET /api/instances/${instance.instance_id}/files?agent=<agent>&path=<remote_path>&content=1`,
      files_write: `PUT /api/instances/${instance.instance_id}/files`,
      drive_exec: `POST /api/instances/${instance.instance_id}/drive-exec`,
      heartbeat: `POST /api/instances/${instance.instance_id}/heartbeat`,
      release: `POST /api/instances/${instance.instance_id}/release`,
    },
    mcp_tools_workflow: {
      run_python_or_bash: `colab_exec { instance_id: "${instance.instance_id}", agent: "<agent>", language: "python"|"bash", code: "..." }`,
      upload_or_read_files: `colab_files { instance_id: "${instance.instance_id}", agent: "<agent>", action: "list"|"read"|"write", path: "/content/..." }`,
      mount_or_sync_rclone_drive: `colab_drive_request -> colab_drive_exec { instance_id: "${instance.instance_id}", agent: "<agent>", grant_id: "<grant_id>" }`,
      release_runtime: `colab_release { instance_id: "${instance.instance_id}", agent: "<agent>" }`,
    },
    isolated_config_path: configPath,
    cli_generate_config_cmd: `python cli/colab_pool_cli.py config-for ${instance.instance_id} --out ${configPath}`,
    colab_cli_config_template: {
      session: {
        name: instance.session_name,
        endpoint: instance.endpoint_id,
        hardware: `${instance.hardware_type}${gpuFlag ? ` (${gpuFlag.trim()})` : ""}`,
        account_email: account.email,
        auth_provider: account.auth_provider,
        quota_project: account.quota_project,
        token_note:
          "Direct Colab API execution is default via colab_exec / colab_files / colab_drive_exec. Permanent refresh_token is never exported over MCP.",
      },
    },
    ssh_proxy_command_template: sshProxyCommand,
    ssh_config_snippet: sshConfigSnippet,
    zero_click_rclone_drive_mount_template: rcloneMountTemplate,
    security_notice:
      "Credentials remain encrypted inside Account Vault (v2 HKDF-isolated per account); all Colab execution runs directly via Colab API without colab-cli or exposing refresh_token/access_token/client_secret.",
  };
}
