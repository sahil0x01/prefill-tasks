-- prefill Tasks: encrypted records and files.
--
-- No accounts, sessions, plans or usage counters live here. One prefill account and one
-- plan cover every prefill app, so those belong to the shared account service (schema
-- prefill_accounts). `user_id` below is that service's id for the person; there is no
-- foreign key across schemas. What Tasks stores for someone is read from these tables
-- (see src/usage.rs) and reserved with the account service before every write that grows it.

-- ── Encrypted records ───────────────────────────────────────────────────
-- Everything a person makes is a record: a list, a task, a tag, a saved place, a setting.
-- What a record *is* lives inside the ciphertext, so the server sees neither content nor
-- structure (not which list a task is in, its due date, or whether it is done).
CREATE SEQUENCE record_seq;

CREATE TABLE records (
    user_id     UUID NOT NULL,
    -- Chosen by the browser. Scoped to the user.
    id          UUID NOT NULL,
    -- Starts at 1, +1 on every write. A write names the version it started from.
    version     INTEGER NOT NULL CHECK (version >= 1),
    -- Position in the user's change feed. Devices ask for "everything after seq N".
    seq         BIGINT NOT NULL,
    ciphertext  BYTEA NOT NULL,
    -- A delete keeps the row (so other devices hear about it) but drops the bytes.
    deleted     BOOLEAN NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
);
CREATE INDEX records_user_seq_idx ON records (user_id, seq);
-- The hourly usage reconciliation looks for people who wrote recently.
CREATE INDEX records_updated_at_idx ON records (updated_at);

-- ── Files in object storage ─────────────────────────────────────────────
-- The browser encrypts a file and uploads the ciphertext straight to the bucket; the
-- server hands out short-lived signed URLs and keeps this ledger so storage is counted.
CREATE TABLE blobs (
    user_id    UUID NOT NULL,
    id         UUID NOT NULL,
    size       BIGINT NOT NULL CHECK (size > 0),
    -- False until the upload is confirmed; unconfirmed rows are cleaned up after an hour.
    committed  BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
);
CREATE INDEX blobs_pending_idx ON blobs (created_at) WHERE NOT committed;
