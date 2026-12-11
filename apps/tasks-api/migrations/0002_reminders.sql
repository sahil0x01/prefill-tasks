-- Reminders: the one thing about a task the server can read is when to remind, so it can send a
-- push while the app is closed. Which task, its title and everything else stay encrypted.
CREATE TABLE reminders (
    user_id   uuid        NOT NULL,
    record_id uuid        NOT NULL,
    fire_at   timestamptz NOT NULL,
    sent_at   timestamptz,
    PRIMARY KEY (user_id, record_id)
);
CREATE INDEX reminders_due ON reminders (fire_at) WHERE sent_at IS NULL;

-- Where to send them: each browser or phone that turned notifications on.
CREATE TABLE push_subscriptions (
    endpoint   text        PRIMARY KEY,
    user_id    uuid        NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);
