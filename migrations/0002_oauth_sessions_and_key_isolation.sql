-- 0002_oauth_sessions_and_key_isolation.sql
-- Support isolated per-account HKDF key derivation (v2 vault) and stateful multi-account OAuth onboarding

CREATE TABLE IF NOT EXISTS oauth_sessions (
  session_id TEXT PRIMARY KEY,
  flow_mode TEXT NOT NULL CHECK (flow_mode IN ('web_callback', 'colab_public_code')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed', 'expired')),
  tier TEXT NOT NULL CHECK (tier IN ('free', 'paid')),
  label TEXT,
  max_cpu_slots INTEGER NOT NULL DEFAULT 2,
  max_gpu_slots INTEGER NOT NULL DEFAULT 1,
  ccu_reserve_floor REAL NOT NULL DEFAULT 0,
  priority INTEGER NOT NULL DEFAULT 100,
  quota_project TEXT,
  pkce_verifier TEXT,
  redirect_uri TEXT NOT NULL,
  client_id TEXT NOT NULL,
  imported_account_id TEXT,
  imported_email TEXT,
  imported_label TEXT,
  vault_key_version TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_oauth_sessions_status_expires
  ON oauth_sessions (status, expires_at);
