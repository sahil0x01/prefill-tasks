-- Devices you can see and pause in settings: a name the browser gives itself ("Firefox on
-- macOS"), whether reminders are paused there, and when one was last sent.
ALTER TABLE push_subscriptions
    ADD COLUMN id           uuid        NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN label        text        NOT NULL DEFAULT '',
    ADD COLUMN paused       boolean     NOT NULL DEFAULT false,
    ADD COLUMN last_sent_at timestamptz;
CREATE UNIQUE INDEX push_subscriptions_id ON push_subscriptions (id);
