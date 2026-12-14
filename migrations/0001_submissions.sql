PRAGMA foreign_keys = ON;
CREATE TABLE programs (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  frontier_id TEXT,
  frontier_score INTEGER NOT NULL CHECK (frontier_score > 0 AND frontier_score <= 1024)
);
INSERT INTO programs VALUES ('quic-encode-rv64', 'quic-encode-rv64/v1', NULL, 446);
CREATE TABLE credentials (
  hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, login TEXT NOT NULL,
  expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE limits (
  key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE submissions (
  id TEXT PRIMARY KEY, program TEXT NOT NULL REFERENCES programs(id),
  version TEXT NOT NULL, base TEXT NOT NULL, user_id INTEGER NOT NULL, login TEXT NOT NULL,
  note TEXT NOT NULL, model TEXT NOT NULL, harness TEXT NOT NULL,
  idempotency_key TEXT NOT NULL, fingerprint TEXT NOT NULL,
  artifact TEXT NOT NULL, artifact_hash TEXT NOT NULL, file_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'accepted', 'rejected')),
  created INTEGER NOT NULL, finished INTEGER, attempt INTEGER NOT NULL DEFAULT 0,
  lease TEXT, lease_until INTEGER, result_hash TEXT, score INTEGER, counts TEXT, reason TEXT,
  UNIQUE(user_id, idempotency_key),
  CHECK ((status = 'accepted' AND score > 0 AND score <= 1024 AND counts IS NOT NULL)
    OR (status <> 'accepted' AND score IS NULL))
);
CREATE INDEX submission_queue ON submissions(status, created);
CREATE INDEX submission_owner ON submissions(user_id, created);
CREATE TABLE attempts (
  submission TEXT NOT NULL REFERENCES submissions(id), attempt INTEGER NOT NULL,
  lease TEXT NOT NULL, started INTEGER NOT NULL, finished INTEGER, outcome TEXT,
  PRIMARY KEY(submission, attempt)
);
CREATE TRIGGER submission_terminal BEFORE UPDATE ON submissions
WHEN OLD.status IN ('accepted', 'rejected')
BEGIN SELECT RAISE(ABORT, 'terminal_submission'); END;
CREATE TRIGGER submission_transition BEFORE UPDATE ON submissions
WHEN NOT ((OLD.status = 'queued' AND NEW.status = 'running') OR
  (OLD.status = 'running' AND NEW.status IN ('running', 'accepted', 'rejected')))
BEGIN SELECT RAISE(ABORT, 'invalid_transition'); END;
CREATE TRIGGER submission_immutable BEFORE UPDATE ON submissions
WHEN NEW.artifact_hash <> OLD.artifact_hash OR NEW.fingerprint <> OLD.fingerprint
  OR NEW.version <> OLD.version OR NEW.base <> OLD.base OR NEW.artifact <> OLD.artifact
BEGIN SELECT RAISE(ABORT, 'immutable_submission'); END;
