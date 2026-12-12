-- One row per person who has used Tasks. Writes lock it, so one person's writes are counted
-- against their storage one at a time, and the hourly recount knows everyone to send totals
-- for, even someone whose files are all gone. Accounts, sessions, plans and billing live in the
-- shared prefill account service; this is only Tasks' own list of whose data it holds.
CREATE TABLE members (
    user_id     UUID PRIMARY KEY,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO members (user_id)
    SELECT user_id FROM records UNION SELECT user_id FROM blobs
    ON CONFLICT DO NOTHING;
