CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL,
  avatar_url TEXT NOT NULL DEFAULT '',
  token_ciphertext TEXT NOT NULL,
  token_last4 TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  scopes TEXT NOT NULL DEFAULT '',
  capabilities TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE UNIQUE INDEX accounts_login ON accounts (login);
CREATE UNIQUE INDEX accounts_one_active ON accounts (is_active) WHERE is_active = 1;

CREATE TABLE IF NOT EXISTS repo_stars (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 repo TEXT NOT NULL COLLATE NOCASE,
 starred INTEGER NOT NULL DEFAULT 1 CHECK(starred IN (0,1)),
 source TEXT NOT NULL DEFAULT 'owner' CHECK(source IN ('owner','agent')),
 updated_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z',
 reason TEXT CHECK(reason IS NULL OR length(reason)<=200),
 PRIMARY KEY(account_id,repo)
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash) = 64),
  label TEXT NOT NULL,
  scopes TEXT NOT NULL CHECK(json_valid(scopes) AND json_type(scopes) = 'array'),
  creator TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK(expires_at > created_at),
  revoked_at TEXT,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS api_tokens_account_created ON api_tokens(account_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS api_authorization_codes (
  code_hash TEXT PRIMARY KEY CHECK(length(code_hash) = 64),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  scopes TEXT NOT NULL CHECK(json_valid(scopes) AND json_type(scopes) = 'array'),
  creator TEXT NOT NULL,
  expires_in_days INTEGER NOT NULL CHECK(expires_in_days BETWEEN 1 AND 90),
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL CHECK(length(code_challenge) = 43),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK(expires_at > created_at),
  consumed_at TEXT,
  token_id TEXT UNIQUE,
  CHECK((consumed_at IS NULL) = (token_id IS NULL))
);
CREATE INDEX IF NOT EXISTS api_authorization_codes_account ON api_authorization_codes(account_id);
CREATE INDEX IF NOT EXISTS api_authorization_codes_expiry ON api_authorization_codes(expires_at);

CREATE TABLE IF NOT EXISTS agent_resources (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 collection TEXT NOT NULL CHECK(collection IN ('records','reports','jobs')),
 id TEXT NOT NULL,
 repository TEXT,
 type TEXT NOT NULL,
 status TEXT NOT NULL,
 source_version TEXT,
 payload TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(account_id,collection,id)
);
CREATE INDEX IF NOT EXISTS agent_resource_filters ON agent_resources(account_id,collection,type,status,repository,id);
CREATE INDEX IF NOT EXISTS agent_analysis_recent ON agent_resources(
 account_id,
 json_array(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.scope'),repository,json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.domain')),
 CASE WHEN json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt') GLOB '????-??-??T*' AND (CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-1)='Z' THEN 1 WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)<=23 THEN 6 END) IS NOT NULL AND (length(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'))=19+(CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-1)='Z' THEN 1 WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)<=23 THEN 6 END) OR (substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),20,1)='.' AND length(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'))>20+(CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-1)='Z' THEN 1 WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)<=23 THEN 6 END) AND (CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),20,1)='.' THEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),21,length(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'))-20-(CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-1)='Z' THEN 1 WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)<=23 THEN 6 END)) ELSE '' END) NOT GLOB '*[^0-9]*')) THEN unixepoch(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),1,19)) - CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6,1) IN ('+','-') THEN (CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)*3600 + CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-2,2) AS INTEGER)*60) * CASE substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6,1) WHEN '+' THEN 1 ELSE -1 END ELSE 0 END END DESC,
 CASE WHEN json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt') GLOB '????-??-??T*' AND (CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-1)='Z' THEN 1 WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)<=23 THEN 6 END) IS NOT NULL AND (length(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'))=19+(CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-1)='Z' THEN 1 WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)<=23 THEN 6 END) OR (substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),20,1)='.' AND length(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'))>20+(CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-1)='Z' THEN 1 WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)<=23 THEN 6 END) AND (CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),20,1)='.' THEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),21,length(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'))-20-(CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-1)='Z' THEN 1 WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)<=23 THEN 6 END)) ELSE '' END) NOT GLOB '*[^0-9]*')) AND unixepoch(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),1,19)) IS NOT NULL THEN rtrim((CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),20,1)='.' THEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),21,length(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'))-20-(CASE WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-1)='Z' THEN 1 WHEN substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-6) GLOB '[+-][0-2][0-9]:[0-5][0-9]' AND CAST(substr(json_extract(CASE WHEN json_valid(payload) THEN payload END,'$.generatedAt'),-5,2) AS INTEGER)<=23 THEN 6 END)) ELSE '' END),'0') END DESC,
 id DESC
) WHERE collection='reports' AND type='github-analysis';

CREATE TABLE IF NOT EXISTS repo_agent_state (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 identity_key TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload) AND json_type(payload)='object' AND length(CAST(payload AS BLOB))<=16384),
 revision INTEGER NOT NULL CHECK(revision>0 AND revision<=9007199254740991),
 updated_at TEXT NOT NULL,
 updated_by TEXT NOT NULL,
 PRIMARY KEY(account_id,identity_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS repo_agent_state_revision ON repo_agent_state(account_id,revision);

CREATE TABLE IF NOT EXISTS repo_meta (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 identity_key TEXT NOT NULL,
 created_at TEXT,
 created_at_source TEXT CHECK(created_at_source IN ('agent','catalog')),
 archived_at TEXT,
 archived_at_source TEXT CHECK(archived_at_source IN ('agent','catalog')),
 category TEXT CHECK(category IN ('app','docs-vault','profile','repro','derivative')),
 category_source TEXT CHECK(category_source IN ('agent','catalog')),
 exclusion_reason TEXT CHECK(length(exclusion_reason)<=200),
 exclusion_reason_source TEXT CHECK(exclusion_reason_source IN ('agent','catalog')),
 updated_at TEXT NOT NULL,
 PRIMARY KEY(account_id,identity_key),
 CHECK((created_at IS NULL)=(created_at_source IS NULL)),
 CHECK((archived_at IS NULL)=(archived_at_source IS NULL)),
 CHECK((category IS NULL)=(category_source IS NULL)),
 CHECK((exclusion_reason IS NULL)=(exclusion_reason_source IS NULL))
);

CREATE TABLE IF NOT EXISTS refresh_catalog (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 repo_id TEXT NOT NULL,
 repo TEXT NOT NULL COLLATE NOCASE,
 discovered_day TEXT NOT NULL,
 timezone TEXT NOT NULL,
 payload TEXT NOT NULL,
 fetched_at TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 PRIMARY KEY(account_id,repo_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS refresh_catalog_name ON refresh_catalog(account_id,repo) WHERE active=1;
CREATE TABLE IF NOT EXISTS refresh_accounts (
 account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 payload TEXT NOT NULL,
 fetched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS refresh_day_observations (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 repo_id TEXT NOT NULL,
 timezone TEXT NOT NULL,
 day TEXT NOT NULL,
 dimension TEXT NOT NULL CHECK(dimension IN ('commits','issues','prs','actions','releases','alerts')),
 status TEXT NOT NULL CHECK(status IN ('complete','partial','unavailable')),
 payload TEXT NOT NULL,
 fetched_at TEXT NOT NULL,
 PRIMARY KEY(account_id,repo_id,timezone,day,dimension)
);
CREATE TABLE IF NOT EXISTS refresh_items (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 repo_id TEXT NOT NULL,
 stream TEXT NOT NULL CHECK(stream IN ('issues','prs')),
 item_id TEXT NOT NULL,
 payload TEXT NOT NULL,
 PRIMARY KEY(account_id,repo_id,stream,item_id)
);
CREATE TABLE IF NOT EXISTS refresh_repository_publications (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 repo_id TEXT NOT NULL,
 payload TEXT NOT NULL,
 fetched_at TEXT NOT NULL,
 PRIMARY KEY(account_id,repo_id)
);
CREATE TABLE IF NOT EXISTS refresh_snapshots (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 kind TEXT NOT NULL,
 payload TEXT NOT NULL,
 fetched_at TEXT NOT NULL,
 content_meta TEXT,
 PRIMARY KEY(account_id,kind)
);
CREATE TABLE IF NOT EXISTS refresh_publications (
 account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 payload TEXT NOT NULL,
 published_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS refresh_resources (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 repo_id TEXT NOT NULL,
 stream TEXT NOT NULL,
 payload TEXT NOT NULL,
 content_meta TEXT,
 PRIMARY KEY(account_id,repo_id,stream)
);

CREATE TABLE IF NOT EXISTS refresh_runs (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 status TEXT NOT NULL CHECK(status IN ('queued','running','completed','partial','failed','cancelled')),
 trigger TEXT NOT NULL CHECK(trigger IN ('manual','scheduled')),
 schedule_day TEXT,
 payload TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 writer_revision INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS refresh_run_history ON refresh_runs(account_id,created_at DESC,id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS refresh_run_active ON refresh_runs(account_id) WHERE status='running';
CREATE UNIQUE INDEX IF NOT EXISTS refresh_run_schedule ON refresh_runs(account_id,schedule_day) WHERE trigger='scheduled';

CREATE TRIGGER IF NOT EXISTS refresh_run_modern_payload_insert
BEFORE INSERT ON refresh_runs
WHEN NEW.status IN ('queued','running')
 AND CASE
  WHEN json_valid(NEW.payload)=0 THEN 1
  WHEN json_type(NEW.payload,'$.requestBreakdown') IS NULL THEN 1
  WHEN json_type(NEW.payload,'$.requestBreakdown.a') IS NULL THEN 1
  WHEN json_type(NEW.payload,'$.requestBreakdown.b') IS NULL THEN 1
  WHEN json_type(NEW.payload,'$.partialReasons') IS NULL THEN 1
  WHEN json_type(NEW.payload,'$.cancelRequested') IS NULL THEN 1
  ELSE 0
 END
BEGIN
 SELECT RAISE(ABORT,'refresh_schema_cutover');
END;
CREATE TRIGGER IF NOT EXISTS refresh_run_modern_payload_update
BEFORE UPDATE ON refresh_runs
WHEN NEW.writer_revision != OLD.writer_revision + 1 OR CASE
 WHEN json_valid(NEW.payload)=0 THEN 1
 WHEN json_type(NEW.payload,'$.requestBreakdown') IS NULL THEN 1
 WHEN json_type(NEW.payload,'$.requestBreakdown.a') IS NULL THEN 1
 WHEN json_type(NEW.payload,'$.requestBreakdown.b') IS NULL THEN 1
 WHEN json_type(NEW.payload,'$.partialReasons') IS NULL THEN 1
 WHEN json_type(NEW.payload,'$.cancelRequested') IS NULL THEN 1
 ELSE 0 END
BEGIN
 SELECT RAISE(ABORT,'refresh_schema_cutover');
END;
CREATE TRIGGER IF NOT EXISTS refresh_run_no_terminal_revive
BEFORE UPDATE ON refresh_runs
WHEN OLD.status IN ('completed','partial','failed','cancelled')
 AND NEW.status IN ('queued','running')
BEGIN
 SELECT RAISE(ABORT,'refresh_terminal_run');
END;

CREATE TABLE IF NOT EXISTS dashboard_warm_responses (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 cache_key TEXT NOT NULL,
 data_version TEXT NOT NULL,
 etag TEXT NOT NULL,
 body TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY (account_id, cache_key)
);
CREATE INDEX IF NOT EXISTS dashboard_warm_responses_updated ON dashboard_warm_responses(account_id,updated_at DESC);
