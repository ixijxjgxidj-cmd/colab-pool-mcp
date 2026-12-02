-- 0001_initial_schema.sql
-- Google Colab multi-account cluster control plane schema

CREATE TABLE IF NOT EXISTS colab_accounts (
  account_id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('free', 'paid')),
  auth_provider TEXT NOT NULL CHECK (auth_provider IN ('colab_oauth', 'gcloud_adc')),
  encrypted_credentials TEXT NOT NULL,
  quota_project TEXT,
  max_cpu_slots INTEGER NOT NULL DEFAULT 2 CHECK (max_cpu_slots >= 0),
  max_gpu_slots INTEGER NOT NULL DEFAULT 1 CHECK (max_gpu_slots >= 0),
  ccu_balance REAL NOT NULL DEFAULT 0,
  ccu_reserve_floor REAL NOT NULL DEFAULT 0,
  cpu_cooldown_until TEXT,
  gpu_cooldown_until TEXT,
  token_health TEXT NOT NULL DEFAULT 'healthy' CHECK (token_health IN ('healthy', 'expiring', 'error')),
  last_error TEXT,
  priority INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_colab_accounts_tier_priority
  ON colab_accounts (tier, enabled, priority ASC, created_at ASC);

CREATE TABLE IF NOT EXISTS colab_instances (
  instance_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  session_name TEXT NOT NULL,
  notebook_hash TEXT NOT NULL,
  hardware_type TEXT NOT NULL CHECK (
    hardware_type IN ('cpu', 'highmem_cpu', 't4', 'l4', 'a100', 'h100', 'tpu_v5e1', 'tpu_v6e1')
  ),
  cpu_model TEXT,
  accelerator TEXT,
  state TEXT NOT NULL CHECK (
    state IN ('provisioning', 'active', 'idle_warning', 'orphaned', 'releasing', 'terminated')
  ),
  owner_agent TEXT,
  owner_thread_id TEXT,
  task_title TEXT,
  task_progress TEXT,
  claimed_at TEXT NOT NULL,
  last_heartbeat_at TEXT NOT NULL,
  released_at TEXT,
  estimated_ccu_used REAL NOT NULL DEFAULT 0,
  FOREIGN KEY (account_id) REFERENCES colab_accounts (account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_colab_instances_account_state
  ON colab_instances (account_id, state);

CREATE INDEX IF NOT EXISTS idx_colab_instances_endpoint
  ON colab_instances (account_id, endpoint_id);

CREATE INDEX IF NOT EXISTS idx_colab_instances_notebook_hash
  ON colab_instances (account_id, notebook_hash);

CREATE TABLE IF NOT EXISTS dispatch_events (
  event_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  requested_task_size TEXT NOT NULL,
  requested_hardware TEXT NOT NULL,
  owner_agent TEXT NOT NULL,
  owner_thread_id TEXT,
  task_title TEXT,
  allow_paid_fallback INTEGER NOT NULL DEFAULT 0,
  attempted_path_json TEXT NOT NULL,
  overflow_reason TEXT,
  final_account_id TEXT,
  final_account_label TEXT,
  final_instance_id TEXT,
  final_hardware_type TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('assigned', 'failed')),
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dispatch_events_created_at
  ON dispatch_events (created_at DESC);

CREATE TABLE IF NOT EXISTS ccu_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  account_label TEXT NOT NULL,
  tier TEXT NOT NULL,
  ccu_balance REAL NOT NULL,
  active_cpu_count INTEGER NOT NULL DEFAULT 0,
  active_gpu_count INTEGER NOT NULL DEFAULT 0,
  orphaned_count INTEGER NOT NULL DEFAULT 0,
  sampled_at TEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES colab_accounts (account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ccu_snapshots_account_time
  ON ccu_snapshots (account_id, sampled_at DESC);

CREATE INDEX IF NOT EXISTS idx_ccu_snapshots_time
  ON ccu_snapshots (sampled_at DESC);

CREATE TABLE IF NOT EXISTS pool_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO pool_settings (setting_key, setting_value, updated_at) VALUES
  ('small_task_allow_paid_fallback', 'false', '2026-01-01T00:00:00.000Z'),
  ('idle_warning_minutes', '120', '2026-01-01T00:00:00.000Z'),
  ('orphan_auto_reap_paid_gpu_minutes', '0', '2026-01-01T00:00:00.000Z'),
  ('default_cooldown_minutes', '10', '2026-01-01T00:00:00.000Z');
