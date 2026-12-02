#!/usr/bin/env python3
"""Local CLI for colab-pool-mcp: account import, status display, and isolated --config generation.

Uses Python 3 standard library only (zero third-party dependencies).
Never prints plaintext refresh_token, access_token, or client_secret.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


REPO_ROOT = Path(__file__).resolve().parent.parent


def _read_dotenv_file(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path.is_file():
        return out
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def _read_wrangler_public_url() -> str | None:
    for filename in ("wrangler.local.toml", "wrangler.toml"):
        toml_path = REPO_ROOT / filename
        if not toml_path.is_file():
            continue
        m = re.search(
            r'PUBLIC_BASE_URL\s*=\s*"([^"]+)"',
            toml_path.read_text(encoding="utf-8", errors="ignore"),
        )
        if not m:
            continue
        candidate = m.group(1).strip()
        if candidate and "<" not in candidate and ">" not in candidate:
            return candidate
    return None


def copy_to_clipboard(text: str) -> bool:
    try:
        if sys.platform == "win32":
            subprocess.run(["clip"], input=text.encode("utf-8"), check=True)
            return True
        if shutil.which("pbcopy"):
            subprocess.run(["pbcopy"], input=text.encode("utf-8"), check=True)
            return True
        if shutil.which("xclip"):
            subprocess.run(["xclip", "-selection", "clipboard"], input=text.encode("utf-8"), check=True)
            return True
    except Exception:
        return False
    return False


class Ansi:
    RESET = "\033[0m"
    BOLD = "\033[1m"
    DIM = "\033[2m"
    RED = "\033[31m"
    GREEN = "\033[32m"
    YELLOW = "\033[33m"
    BLUE = "\033[34m"
    MAGENTA = "\033[35m"
    CYAN = "\033[36m"

    @classmethod
    def wrap(cls, color: str, text: str) -> str:
        if not sys.stdout.isatty() or os.environ.get("NO_COLOR"):
            return text
        return f"{color}{text}{cls.RESET}"


def get_base_url(cli_url: str | None, use_prod: bool = False) -> str:
    if cli_url:
        return cli_url.strip().rstrip("/")
    if use_prod:
        env_url = (os.environ.get("COLAB_POOL_URL") or "").strip()
        if env_url:
            return env_url.rstrip("/")
        prod_url = _read_wrangler_public_url()
        if prod_url:
            return prod_url.rstrip("/")
        raise SystemExit(
            "Error: --prod could not find a real PUBLIC_BASE_URL in wrangler.local.toml / wrangler.toml. "
            "Pass --url https://<your-worker>.workers.dev or set COLAB_POOL_URL."
        )
    url = (os.environ.get("COLAB_POOL_URL") or "http://127.0.0.1:8787").strip()
    return url.rstrip("/")


def get_token(cli_token: str | None, require_admin: bool = False, use_prod: bool = False) -> str:
    token = (cli_token or "").strip()
    if not token and use_prod:
        prod_secrets = _read_dotenv_file(REPO_ROOT / ".prod.secrets.local")
        token = prod_secrets.get("ADMIN_TOKEN", "") if require_admin else (
            prod_secrets.get("ADMIN_TOKEN") or prod_secrets.get("MCP_API_KEY", "")
        )
    if not token:
        token = (
            os.environ.get("COLAB_POOL_ADMIN_TOKEN")
            or ("" if require_admin else os.environ.get("COLAB_POOL_API_KEY", ""))
        ).strip()
    if not token:
        env_hint = "COLAB_POOL_ADMIN_TOKEN (或加 --prod 读取 .prod.secrets.local)" if require_admin else "COLAB_POOL_ADMIN_TOKEN / COLAB_POOL_API_KEY"
        raise SystemExit(f"Error: authentication token required (pass --token or set {env_hint}).")
    return token


def api_request(
    base_url: str,
    path: str,
    token: str,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        url=f"{base_url}{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "User-Agent": "colab-pool-cli/1.0 (+https://github.com/ixijxjgxidj-cmd/colab-pool-mcp)",
            **({"Content-Type": "application/json"} if data is not None else {}),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            err_json = json.loads(body)
            msg = err_json.get("error", body)
        except Exception:
            msg = body
        raise SystemExit(f"API error ({exc.code}): {msg}")
    except urllib.error.URLError as exc:
        raise SystemExit(f"Network error contacting {base_url}: {exc.reason}")


def parse_credential_file(file_path: Path) -> tuple[str, dict[str, Any], str | None, str | None]:
    """Parse either a colab-cli OAuth JSON file or a gcloud ADC JSON file.

    Returns: (auth_provider, credentials_dict, detected_email, detected_quota_project)
    """
    if not file_path.is_file():
        raise SystemExit(f"Error: credential file not found: {file_path}")
    try:
        raw = json.loads(file_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise SystemExit(f"Error: failed to parse JSON file {file_path}: {exc}")

    # Support nested structures occasionally used by colab-cli / google-auth wrappers
    nested = raw.get("token") if isinstance(raw.get("token"), dict) else raw
    if isinstance(raw.get("oauth2"), dict):
        nested = raw["oauth2"]

    refresh_token = nested.get("refresh_token") or raw.get("refresh_token")
    if not refresh_token or not isinstance(refresh_token, str):
        raise SystemExit("Error: JSON file does not contain a valid refresh_token.")

    is_adc = raw.get("type") == "authorized_user" or "quota_project_id" in raw
    auth_provider = "gcloud_adc" if is_adc else "colab_oauth"

    creds: dict[str, Any] = {
        "refresh_token": refresh_token,
    }
    for key in ("client_id", "client_secret", "token_uri", "quota_project_id"):
        val = nested.get(key) or raw.get(key)
        if val:
            creds[key] = str(val)

    detected_email = nested.get("email") or raw.get("email") or raw.get("account")
    detected_quota_project = creds.get("quota_project_id")
    return auth_provider, creds, detected_email, detected_quota_project


def cmd_import_account(args: argparse.Namespace) -> None:
    use_prod = getattr(args, "prod", False)
    base_url = get_base_url(args.url, use_prod=use_prod)
    token = get_token(args.token, require_admin=True, use_prod=use_prod)
    file_path = Path(args.file).expanduser().resolve()

    detected_provider, creds, detected_email, detected_quota_project = parse_credential_file(file_path)
    email = args.email or detected_email
    if not email:
        raise SystemExit("Error: email not found inside credential file; please pass --email.")

    auth_provider = args.auth_provider or detected_provider
    label = args.label or email.split("@")[0]
    quota_project = args.quota_project or detected_quota_project

    payload: dict[str, Any] = {
        "email": email,
        "label": label,
        "tier": args.tier,
        "auth_provider": auth_provider,
        "max_cpu_slots": args.max_cpu,
        "max_gpu_slots": args.max_gpu,
        "ccu_balance": args.ccu_balance,
        "ccu_reserve_floor": args.ccu_floor,
        "priority": args.priority,
        "enabled": not args.disabled,
        "credentials": creds,
    }
    if quota_project:
        payload["quota_project"] = quota_project

    result = api_request(base_url, "/api/accounts", token, method="POST", payload=payload)
    acct = result.get("account", {})
    print(Ansi.wrap(Ansi.GREEN + Ansi.BOLD, "Account encrypted and imported into colab-pool-mcp:"))
    print(f"  account_id : {acct.get('account_id')}")
    print(f"  label      : {acct.get('label')} [{str(acct.get('tier', '')).upper()}]")
    print(f"  email      : {acct.get('email')}")
    print(f"  provider   : {acct.get('auth_provider')}")
    print(f"  slots      : CPU={acct.get('max_cpu_slots')} GPU={acct.get('max_gpu_slots')}")
    print(f"  ccu_floor  : {acct.get('ccu_reserve_floor')}")
    print("  credentials: [ENCRYPTED IN VAULT - NOT DISPLAYED]")


def cmd_status(args: argparse.Namespace) -> None:
    use_prod = getattr(args, "prod", False)
    base_url = get_base_url(args.url, use_prod=use_prod)
    token = get_token(args.token, require_admin=False, use_prod=use_prod)
    pool = api_request(base_url, "/api/pool", token, method="GET")

    s = pool.get("summary", {})
    settings = pool.get("settings", {})
    mode = str(pool.get("provider_mode", "unknown")).upper()

    print(
        Ansi.wrap(Ansi.BOLD + Ansi.CYAN, f"=== Colab Pool Status ({mode}) ===")
        + f"  Accounts: {s.get('total_accounts', 0)} (Free={s.get('free_accounts', 0)}, Paid={s.get('paid_accounts', 0)})"
        + f" | Total CCU: {Ansi.wrap(Ansi.MAGENTA + Ansi.BOLD, str(s.get('total_ccu_balance', 0)))}"
        + f" | Active: {s.get('active_cpu_instances', 0)} CPU / {s.get('active_gpu_instances', 0)} GPU"
        + f" | PaidFallback: {'ON' if settings.get('small_task_allow_paid_fallback') else 'OFF'}"
    )

    orphans = pool.get("orphans", [])
    if orphans:
        print(Ansi.wrap(Ansi.RED + Ansi.BOLD, f"\n[ALERT] {len(orphans)} ORPHANED INSTANCE(S) DETECTED:"))
        for o in orphans:
            print(
                f"  - {o.get('instance_id')} | {o.get('account_label')} ({o.get('account_email')}) "
                f"| {o.get('hardware_type')} | endpoint={o.get('endpoint_id')}"
            )

    print()
    header = f"{'LABEL':<14} {'TIER':<6} {'CCU':>8} {'CPU':>7} {'GPU':>7} {'HEALTH':<9} {'COOLDOWN':<10} {'EMAIL'}"
    print(Ansi.wrap(Ansi.BOLD, header))
    print("-" * len(header))

    for acct in pool.get("accounts", []):
        tier_raw = str(acct.get("tier", "free")).upper()
        tier_colored = Ansi.wrap(Ansi.MAGENTA if tier_raw == "PAID" else Ansi.GREEN, f"{tier_raw:<6}")
        health_raw = str(acct.get("token_health", "unknown"))
        health_colored = Ansi.wrap(Ansi.GREEN if health_raw == "healthy" else Ansi.RED, f"{health_raw:<9}")
        cd_flags = []
        if acct.get("cpu_in_cooldown"):
            cd_flags.append("CPU")
        if acct.get("gpu_in_cooldown"):
            cd_flags.append("GPU")
        cd_text = ",".join(cd_flags) if cd_flags else "-"

        print(
            f"{str(acct.get('label', '')):<14} {tier_colored} "
            f"{float(acct.get('ccu_balance', 0)):>8.2f} "
            f"{acct.get('active_cpu_count', 0):>3}/{acct.get('max_cpu_slots', 0):<3} "
            f"{acct.get('active_gpu_count', 0):>3}/{acct.get('max_gpu_slots', 0):<3} "
            f"{health_colored} {cd_text:<10} {acct.get('email', '')}"
        )
        for inst in acct.get("instances", []):
            state = str(inst.get("state", ""))
            state_color = Ansi.RED if state == "orphaned" else Ansi.YELLOW if state == "idle_warning" else Ansi.CYAN
            owner = inst.get("owner_agent") or "ORPHAN"
            thread = f"/{inst.get('owner_thread_id')}" if inst.get("owner_thread_id") else ""
            print(
                f"    `- {Ansi.wrap(state_color, f'[{state}]')} {inst.get('instance_id')} "
                f"hw={inst.get('hardware_type')} ep={inst.get('endpoint_id')} "
                f"agent={owner}{thread} task={inst.get('task_title') or '-'} "
                f"({inst.get('task_progress') or ''})"
            )


def cmd_config_for(args: argparse.Namespace) -> None:
    use_prod = getattr(args, "prod", False)
    base_url = get_base_url(args.url, use_prod=use_prod)
    token = get_token(args.token, require_admin=False, use_prod=use_prod)
    query = f"?agent={urllib.parse.quote(args.agent)}" if args.agent else ""
    res = api_request(
        base_url,
        f"/api/instances/{urllib.parse.quote(args.instance_id)}/connection{query}",
        token,
        method="GET",
    )
    guide = res.get("connection", {})
    if not guide:
        raise SystemExit("Error: empty connection guide returned.")

    out_path = (
        Path(args.out).expanduser()
        if args.out
        else Path.home() / ".colab-pool" / "configs" / f"{args.instance_id}.json"
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)

    # Isolated colab-cli compatible state file (contains zero permanent secrets)
    isolated_config = {
        "colab_pool_instance_id": guide.get("instance_id"),
        "account_id": guide.get("account_id"),
        "account_label": guide.get("account_label"),
        "account_email": guide.get("account_email"),
        "quota_project": guide.get("quota_project"),
        "sessions": {
            guide.get("session_name", args.instance_id): {
                "endpoint": guide.get("endpoint_id"),
                "hardware_type": guide.get("hardware_type"),
                "auth_provider": guide.get("colab_cli_config_template", {})
                .get("session", {})
                .get("auth_provider", "colab_oauth"),
            }
        },
        "security_notice": guide.get("security_notice"),
    }

    out_path.write_text(json.dumps(isolated_config, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(out_path, 0o600)
    except OSError:
        pass

    print(Ansi.wrap(Ansi.GREEN + Ansi.BOLD, f"Isolated colab-cli config written to: {out_path}"))
    print("\nUse with isolated --config flag (safe for concurrent agents):")
    print(f"  colab --config \"{out_path}\" status -s {guide.get('session_name')}")
    print(f"  colab --config \"{out_path}\" ssh -s {guide.get('session_name')} -- nvidia-smi")
    if args.print_ssh:
        print("\nSSH Config Snippet:")
        print(guide.get("ssh_config_snippet", ""))


def extract_rclone_sections(raw_ini: str, only_section: str | None = None) -> str:
    """Filter an rclone.conf file to a single [section] if requested, otherwise return full INI."""
    if not only_section:
        return raw_ini
    target = only_section.strip()
    out_lines: list[str] = []
    in_target = False
    for line in raw_ini.splitlines():
        stripped = line.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            sec_name = stripped[1:-1].strip()
            in_target = sec_name.lower() == target.lower()
            if in_target:
                out_lines.append(line)
        elif in_target:
            out_lines.append(line)
    if not out_lines:
        raise SystemExit(f"Error: section [{target}] not found in rclone.conf.")
    return "\n".join(out_lines) + "\n"


def cmd_import_rclone(args: argparse.Namespace) -> None:
    use_prod = getattr(args, "prod", False)
    base_url = get_base_url(args.url, use_prod=use_prod)
    token = get_token(args.token, require_admin=True, use_prod=use_prod)
    file_path = Path(args.file).expanduser().resolve()
    if not file_path.is_file():
        raise SystemExit(f"Error: rclone.conf file not found: {file_path}")

    raw_ini = file_path.read_text(encoding="utf-8")
    selected_ini = extract_rclone_sections(raw_ini, args.section)

    payload: dict[str, Any] = {
        "rclone_conf_ini": selected_ini,
        "access_mode": args.access_mode,
        "purpose": args.purpose,
        "notes": args.notes or "",
        "priority": args.priority,
        "enabled": not args.disabled,
    }
    if args.label:
        payload["label"] = args.label
    if args.account_id:
        payload["account_id"] = args.account_id
    if args.account_email:
        payload["account_email"] = args.account_email
    if args.base_path:
        payload["base_path"] = args.base_path

    res = api_request(base_url, "/api/drives", token, method="POST", payload=payload)
    drives = res.get("drives", [])
    print(Ansi.wrap(Ansi.GREEN + Ansi.BOLD, f"Encrypted and imported {len(drives)} Rclone drive(s):"))
    for drv in drives:
        mode = str(drv.get("access_mode", "ro")).upper()
        mode_colored = Ansi.wrap(Ansi.GREEN if mode == "RW" else Ansi.YELLOW, f"[{mode}]")
        print(
            f"  - {drv.get('drive_id')} | {drv.get('name')} ({drv.get('remote_type')}) "
            f"{mode_colored} purpose={drv.get('purpose')} vault={drv.get('vault_isolation')}"
        )
        if drv.get("notes"):
            print(f"      notes: {drv.get('notes')}")
    print("  credentials: [ENCRYPTED IN VAULT - NOT DISPLAYED]")


def cmd_drives(args: argparse.Namespace) -> None:
    use_prod = getattr(args, "prod", False)
    base_url = get_base_url(args.url, use_prod=use_prod)
    token = get_token(args.token, require_admin=False, use_prod=use_prod)
    res = api_request(base_url, "/api/drives", token, method="GET")
    drives = res.get("drives", [])
    print(Ansi.wrap(Ansi.BOLD + Ansi.CYAN, f"=== Rclone Cloud Drives ({len(drives)}) ==="))
    if not drives:
        print("  (no Rclone drives registered yet)")
        return
    header = f"{'NAME':<20} {'TYPE':<8} {'MODE':<6} {'PURPOSE':<9} {'LINKED ACCOUNT':<24} {'NOTES'}"
    print(Ansi.wrap(Ansi.BOLD, header))
    print("-" * len(header))
    for drv in drives:
        mode_raw = str(drv.get("access_mode", "ro")).upper()
        mode_col = Ansi.wrap(Ansi.GREEN if mode_raw == "RW" else Ansi.YELLOW, f"{mode_raw:<6}")
        linked = drv.get("account_label") or drv.get("account_email") or "-"
        disabled_tag = " [DISABLED]" if not drv.get("enabled", True) else ""
        print(
            f"{str(drv.get('name', '')):<20} {str(drv.get('remote_type', '')):<8} "
            f"{mode_col} {str(drv.get('purpose', '')):<9} {str(linked):<24} "
            f"{str(drv.get('notes') or '-')}{disabled_tag}"
        )


def cmd_rclone_config(args: argparse.Namespace) -> None:
    """Redeem a single-use drive grant from colab-pool-mcp and write a 0600 temp rclone.conf."""
    use_prod = getattr(args, "prod", False)
    base_url = get_base_url(args.url, use_prod=use_prod)
    token = get_token(args.token, require_admin=False, use_prod=use_prod)
    payload: dict[str, Any] = {}
    if args.agent:
        payload["agent"] = args.agent

    res = api_request(
        base_url,
        f"/api/drives/grants/{urllib.parse.quote(args.grant_id)}/redeem",
        token,
        method="POST",
        payload=payload,
    )
    ini_text = res.get("rclone_conf_ini")
    if not ini_text:
        raise SystemExit("Error: server returned empty rclone_conf_ini.")

    out_path = (
        Path(args.out).expanduser()
        if args.out
        else Path.home() / ".colab-pool" / "rclone" / f"{args.grant_id}.conf"
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(ini_text, encoding="utf-8")
    try:
        os.chmod(out_path, 0o600)
    except OSError:
        pass

    print(
        Ansi.wrap(
            Ansi.GREEN + Ansi.BOLD,
            f"Single-use grant redeemed -> isolated rclone.conf written (0600) to: {out_path}",
        )
    )
    print(f"  drive          : {res.get('drive_name')} ({res.get('drive_id')})")
    print(f"  effective_mode : {str(res.get('effective_mode', '')).upper()}")
    print(f"  operation      : {res.get('operation')}")
    print("  security_note  : Secrets are NOT printed to stdout. Delete this temp file immediately after use.")


def _find_rclone_binary() -> str:
    found = shutil.which("rclone")
    if found:
        return found
    win_candidate = Path.home() / "AppData" / "Local" / "Programs" / "rclone" / "rclone.exe"
    if win_candidate.is_file():
        return str(win_candidate)
    raise SystemExit("Error: rclone binary not found in PATH. Please install rclone first.")


def _fetch_drive_email(access_token: str) -> str | None:
    req = urllib.request.Request(
        "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)",
        headers={"Authorization": f"Bearer {access_token}", "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            email = data.get("user", {}).get("emailAddress")
            return str(email).strip() if email else None
    except Exception:
        return None


def _run_official_rclone_authorize(rclone_bin: str, scope: str) -> dict[str, Any]:
    """Run official `rclone authorize drive --auth-no-open-browser`, copy link to clipboard, capture token silently."""
    cmd = [rclone_bin, "authorize", "drive", "--auth-no-open-browser"]
    if scope != "drive":
        blob = base64.b64encode(json.dumps({"scope": scope}).encode("utf-8")).decode("ascii")
        cmd.append(blob)

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )
    assert proc.stdout is not None

    auth_url_shown = False
    capturing_token = False
    token_lines: list[str] = []

    for raw_line in proc.stdout:
        line = raw_line.rstrip("\r\n")
        if not auth_url_shown:
            m = re.search(r"(http://127\.0\.0\.1:\d+/auth\S+|http://localhost:\d+/auth\S+)", line)
            if m:
                auth_url = m.group(1)
                auth_url_shown = True
                copied = copy_to_clipboard(auth_url)
                print()
                print(Ansi.wrap(Ansi.CYAN + Ansi.BOLD, "=== 官方 Rclone 授权链接（仅授权 rclone / Google Drive，不被 Google 阻止） ==="))
                print(Ansi.wrap(Ansi.BOLD, f"  {auth_url}"))
                if copied:
                    print(Ansi.wrap(Ansi.GREEN, "  ✓ 已自动复制到剪贴板！请直接粘贴到对应 Google 账号的 Chrome / 无痕窗口，点击「允许」。"))
                else:
                    print("  请复制上面的链接到对应 Google 账号的 Chrome / 无痕窗口，点击「允许」。")
                print("  授权完成后本程序将自动捕获密钥并加密入库，无需任何复制粘贴...")
                continue

        if "Paste the following into your remote machine" in line:
            capturing_token = True
            continue
        if "<---End paste" in line:
            capturing_token = False
            continue
        if capturing_token:
            token_lines.append(line.strip())

    rc = proc.wait()
    if rc != 0:
        raise SystemExit(f"Error: rclone authorize exited with code {rc}.")

    token_raw = "".join(token_lines).strip()
    if not token_raw.startswith("{"):
        raise SystemExit("Error: failed to capture JSON token from rclone authorize output.")
    try:
        token_obj = json.loads(token_raw)
    except Exception as exc:
        raise SystemExit(f"Error: invalid JSON token from rclone authorize: {exc}")
    if not token_obj.get("refresh_token") and not token_obj.get("access_token"):
        raise SystemExit("Error: rclone token missing access_token/refresh_token.")
    return token_obj


def cmd_auth_rclone(args: argparse.Namespace) -> None:
    """Official rclone-only Chrome copy-link OAuth -> automatic encrypted import into colab-pool-mcp."""
    use_prod = getattr(args, "prod", False)
    base_url = get_base_url(args.url, use_prod=use_prod)
    token = get_token(args.token, require_admin=True, use_prod=use_prod)
    rclone_bin = _find_rclone_binary()
    scope = "drive.readonly" if (args.strict_ro_scope and args.access_mode == "ro") else "drive"

    while True:
        token_obj = _run_official_rclone_authorize(rclone_bin, scope)
        detected_email = _fetch_drive_email(str(token_obj.get("access_token", "")))
        email = args.account_email or detected_email
        prefix = (email.split("@")[0] if email and "@" in email else "google_drive")
        safe_prefix = re.sub(r"[^a-zA-Z0-9._-]", "_", prefix)

        remote_name = args.name or f"gdrive_{safe_prefix}"
        label = args.label or f"Google Drive ({safe_prefix})"

        rclone_cfg: dict[str, str] = {
            "type": "drive",
            "scope": scope,
            "token": json.dumps(token_obj, separators=(",", ":")),
        }
        if args.quota_project:
            rclone_cfg["quota_project"] = args.quota_project

        payload: dict[str, Any] = {
            "name": remote_name,
            "label": label,
            "remote_type": "drive",
            "rclone_config": rclone_cfg,
            "access_mode": args.access_mode,
            "purpose": args.purpose,
            "notes": args.notes or "",
            "priority": args.priority,
            "enabled": True,
        }
        if args.account_id:
            payload["account_id"] = args.account_id
        if email:
            payload["account_email"] = email
        if args.base_path:
            payload["base_path"] = args.base_path

        res = api_request(base_url, "/api/drives", token, method="POST", payload=payload)
        drv = res.get("drive", {})
        mode_tag = Ansi.wrap(
            Ansi.GREEN if drv.get("access_mode") == "rw" else Ansi.YELLOW,
            f"[{str(drv.get('access_mode', 'ro')).upper()}]",
        )
        print()
        print(Ansi.wrap(Ansi.GREEN + Ansi.BOLD, "✓ Rclone 网盘已自动加密导入 colab-pool-mcp:"))
        print(f"  drive_id       : {drv.get('drive_id')}")
        print(f"  name / label   : {drv.get('name')}  ({drv.get('label')}) {mode_tag}")
        print(f"  account_email  : {drv.get('account_email') or '-'}")
        print(f"  linked_account : {drv.get('account_label') or drv.get('account_id') or '独立网盘'}")
        print(f"  purpose / path : {drv.get('purpose')}  |  base_path={drv.get('base_path') or '/'}")
        print(f"  notes          : {drv.get('notes') or '-'}")
        print(f"  vault          : {drv.get('vault_isolation')} [明文密钥已隐藏，绝不打印]")

        if not args.loop:
            break
        ans = input("\n继续授权导入下一个网盘？按回车继续，输入 q 退出: ").strip().lower()
        if ans == "q":
            break
        args.name = None
        args.label = None
        args.account_email = None


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="colab-pool-cli",
        description="Local account import, pool status, and isolated --config generator for colab-pool-mcp",
    )
    parser.add_argument("--url", help="Control plane base URL (default: $COLAB_POOL_URL or http://127.0.0.1:8787)")
    parser.add_argument("--token", help="Bearer ADMIN_TOKEN or MCP_API_KEY")
    parser.add_argument("--prod", action="store_true", help="Auto-load production URL from $COLAB_POOL_URL / wrangler.local.toml / wrangler.toml and ADMIN_TOKEN from .prod.secrets.local")

    sub = parser.add_subparsers(dest="command", required=True)

    p_imp = sub.add_parser("import-account", help="Encrypt and import a colab-cli or gcloud ADC credential JSON")
    p_imp.add_argument("--file", required=True, help="Path to local colab-cli or gcloud ADC JSON file")
    p_imp.add_argument("--email", help="Google account email (auto-detected if present in JSON)")
    p_imp.add_argument("--label", help="Human-friendly lane label, e.g. Free-01 or Paid-01")
    p_imp.add_argument("--tier", choices=["free", "paid"], default="free")
    p_imp.add_argument("--auth-provider", choices=["colab_oauth", "gcloud_adc"], dest="auth_provider")
    p_imp.add_argument("--quota-project", dest="quota_project", help="GCP quota project ID")
    p_imp.add_argument("--max-cpu", type=int, default=2, dest="max_cpu")
    p_imp.add_argument("--max-gpu", type=int, default=1, dest="max_gpu")
    p_imp.add_argument("--ccu-balance", type=float, default=0.0, dest="ccu_balance")
    p_imp.add_argument("--ccu-floor", type=float, default=0.0, dest="ccu_floor")
    p_imp.add_argument("--priority", type=int, default=100)
    p_imp.add_argument("--disabled", action="store_true")
    p_imp.set_defaults(func=cmd_import_account)

    p_st = sub.add_parser("status", help="Display pool accounts, CCU balances, and active/orphan instances")
    p_st.set_defaults(func=cmd_status)

    p_cfg = sub.add_parser("config-for", help="Generate an isolated colab --config file for a claimed instance")
    p_cfg.add_argument("instance_id", help="Claimed instance ID (inst_...)")
    p_cfg.add_argument("--agent", help="Owner agent name (required when using non-admin MCP_API_KEY)")
    p_cfg.add_argument("--out", help="Output JSON file path (default: ~/.colab-pool/configs/<instance_id>.json)")
    p_cfg.add_argument("--print-ssh", action="store_true", help="Also print OpenSSH ProxyCommand snippet")
    p_cfg.set_defaults(func=cmd_config_for)

    p_ir = sub.add_parser("import-rclone", help="Encrypt and import one or all remotes from a local rclone.conf")
    p_ir.add_argument("--file", required=True, help="Path to local rclone.conf file")
    p_ir.add_argument("--section", help="Optional single [remote_name] section to import (omit to import all sections)")
    p_ir.add_argument("--label", help="Display label (when importing a single remote)")
    p_ir.add_argument("--access-mode", choices=["ro", "rw"], default="ro", dest="access_mode", help="ro (read-only) or rw (read-write)")
    p_ir.add_argument("--purpose", choices=["archive", "transit", "dataset", "general"], default="general")
    p_ir.add_argument("--account-id", dest="account_id", help="Optional linked Colab account_id")
    p_ir.add_argument("--account-email", dest="account_email", help="Optional linked Google account email")
    p_ir.add_argument("--base-path", dest="base_path", help="Optional default remote subfolder path")
    p_ir.add_argument("--notes", default="", help="Human-readable notes for this drive")
    p_ir.add_argument("--priority", type=int, default=100)
    p_ir.add_argument("--disabled", action="store_true")
    p_ir.set_defaults(func=cmd_import_rclone)

    p_drv = sub.add_parser("drives", help="List all registered Rclone drives with RO/RW permissions and notes")
    p_drv.set_defaults(func=cmd_drives)

    p_rc = sub.add_parser("rclone-config", help="Redeem a single-use drive grant into an isolated 0600 rclone.conf")
    p_rc.add_argument("grant_id", help="Single-use grant ID (dgr_...) returned by colab_drive_request")
    p_rc.add_argument("--agent", help="Agent identity that requested the grant")
    p_rc.add_argument("--out", help="Output rclone.conf file path")
    p_rc.set_defaults(func=cmd_rclone_config)

    p_ar = sub.add_parser(
        "auth-rclone",
        help="Authorize Google Drive via official rclone (Chrome copy-link, no Google block) and auto-encrypt into colab-pool-mcp",
    )
    p_ar.add_argument("--access-mode", choices=["ro", "rw"], default="rw", dest="access_mode", help="ro (read-only) or rw (read-write)")
    p_ar.add_argument("--strict-ro-scope", action="store_true", dest="strict_ro_scope", help="Also restrict Google OAuth scope to drive.readonly when --access-mode ro")
    p_ar.add_argument("--purpose", choices=["archive", "transit", "dataset", "general"], default="archive")
    p_ar.add_argument("--name", help="Custom rclone remote name (auto-generated from email if omitted)")
    p_ar.add_argument("--label", help="Display label (auto-generated from email if omitted)")
    p_ar.add_argument("--account-id", dest="account_id", help="Optional linked Colab account_id (auto-matched by email if omitted)")
    p_ar.add_argument("--account-email", dest="account_email", help="Optional override email")
    p_ar.add_argument("--base-path", dest="base_path", help="Optional default remote subfolder path")
    p_ar.add_argument("--quota-project", dest="quota_project", help="Optional GCP quota project")
    p_ar.add_argument("--notes", default="", help="Human-readable notes for this drive")
    p_ar.add_argument("--priority", type=int, default=100)
    p_ar.add_argument("--loop", action="store_true", help="Keep prompting to authorize multiple Google Drives back-to-back")
    p_ar.set_defaults(func=cmd_auth_rclone)

    return parser


def main(argv: list[str] | None = None) -> None:
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    parser = build_parser()
    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
