import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../connection.js';

const version = 11;
const schema = `
CREATE TABLE webhook_deliveries (
  delivery_id TEXT PRIMARY KEY, received_at TEXT NOT NULL
);

CREATE TABLE review_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repository TEXT NOT NULL, pull_request_number INTEGER NOT NULL,
  head_sha TEXT NOT NULL, policy_version TEXT NOT NULL, installation_id INTEGER NOT NULL,
  action TEXT NOT NULL, delivery_id TEXT NOT NULL REFERENCES webhook_deliveries(delivery_id),
  state TEXT NOT NULL DEFAULT 'QUEUED', attempt INTEGER NOT NULL DEFAULT 0, error TEXT,
  check_run_id INTEGER, published_review_id INTEGER,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  base_sha TEXT, pull_request_title TEXT, model TEXT, reasoning TEXT,
  prompt_version TEXT, prompt_hash TEXT, schema_version TEXT, schema_hash TEXT,
  review_started_at TEXT, review_completed_at TEXT, publication_started_at TEXT,
  published_at TEXT, superseded_by_job_id INTEGER, error_code TEXT,
  error_excerpt TEXT, artifact_hash TEXT
);

CREATE TABLE pull_request_state (
  repository TEXT NOT NULL, pull_request_number INTEGER NOT NULL, status_comment_id INTEGER,
  current_job_id INTEGER NOT NULL REFERENCES review_jobs(id), current_head_sha TEXT NOT NULL,
  updated_at TEXT NOT NULL, PRIMARY KEY(repository, pull_request_number)
);

CREATE TABLE command_audits (
  delivery_id TEXT PRIMARY KEY, repository TEXT NOT NULL, pull_request_number INTEGER NOT NULL,
  comment_id INTEGER NOT NULL, actor TEXT NOT NULL, command TEXT NOT NULL, outcome TEXT NOT NULL,
  detail TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE artifact_snapshots (
  content_hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('prompt', 'review_schema')),
  content TEXT NOT NULL, byte_size INTEGER NOT NULL, created_at TEXT NOT NULL
);

CREATE TABLE review_artifacts (
  job_id INTEGER PRIMARY KEY REFERENCES review_jobs(id), schema_version TEXT,
  content_hash TEXT, result_json TEXT, created_at TEXT NOT NULL,
  availability TEXT NOT NULL DEFAULT 'AVAILABLE', unavailable_reason TEXT
);

CREATE TABLE github_finding_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repository TEXT NOT NULL,
  pull_request_number INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  publication_job_id INTEGER NOT NULL REFERENCES review_jobs(id),
  review_database_id TEXT NOT NULL,
  thread_node_id TEXT NOT NULL UNIQUE,
  comment_node_id TEXT NOT NULL,
  resolution_state TEXT NOT NULL DEFAULT 'OPEN'
  CHECK(resolution_state IN ('OPEN','RESOLUTION_PENDING','RESOLVED','RESOLUTION_FAILED')),
  resolved_by_job_id INTEGER REFERENCES review_jobs(id),
  resolved_head_sha TEXT,
  resolution_evidence TEXT,
  resolution_comment_node_id TEXT,
  resolution_attempts INTEGER NOT NULL DEFAULT 0,
  next_resolution_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  UNIQUE(publication_job_id, fingerprint)
);

CREATE INDEX github_finding_threads_target_idx
  ON github_finding_threads(repository, pull_request_number, fingerprint, id DESC);

CREATE INDEX github_finding_threads_pending_idx
  ON github_finding_threads(resolution_state, next_resolution_at, id);

CREATE TABLE github_thread_association_intents (
  job_id INTEGER PRIMARY KEY REFERENCES review_jobs(id),
  repository TEXT NOT NULL,
  pull_request_number INTEGER NOT NULL,
  review_database_id TEXT NOT NULL,
  expected_fingerprints_json TEXT NOT NULL CHECK(json_valid(expected_fingerprints_json)),
  state TEXT NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','COMPLETED','FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX github_thread_association_pending_idx
  ON github_thread_association_intents(state, next_attempt_at, job_id);

CREATE TABLE review_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  model TEXT NOT NULL,
  reasoning_effort TEXT NOT NULL
);

CREATE TABLE review_attempt_usage (
  job_id INTEGER NOT NULL REFERENCES review_jobs(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL,
  model TEXT NOT NULL,
  complete INTEGER NOT NULL,
  usage_json TEXT,
  PRIMARY KEY (job_id, attempt)
);
`;

export function initializeSchema(database: DatabaseSync): void {
  transaction(database, () => {
    const current = database.prepare('PRAGMA user_version').get()?.user_version;
    if (current === version) {
      return;
    }
    if (
      current !== 0 ||
      database.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' LIMIT 1").get()
    ) {
      throw new Error(
        'This database requires offline migration to the review-only schema. See the upgrade guide.',
      );
    }
    database.exec(schema);
    database.exec(`PRAGMA user_version = ${version}`);
  });
}
