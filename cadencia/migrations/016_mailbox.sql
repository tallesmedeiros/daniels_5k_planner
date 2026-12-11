CREATE TABLE mailbox_messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES users(id),
  recipient_id TEXT NOT NULL REFERENCES users(id),
  subject VARCHAR(120) NOT NULL CHECK (subject <> ''),
  body VARCHAR(4000) NOT NULL CHECK (body <> ''),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  in_reply_to TEXT REFERENCES mailbox_messages(id) ON DELETE SET NULL,
  client_request_id TEXT,
  client_request_fingerprint TEXT,
  read_at TIMESTAMPTZ,
  sender_deleted_at TIMESTAMPTZ,
  recipient_deleted_at TIMESTAMPTZ,
  UNIQUE (sender_id, client_request_id),
  CHECK (sender_id <> recipient_id)
);

CREATE TABLE mailbox_purged_requests (
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_request_id TEXT NOT NULL,
  PRIMARY KEY (sender_id, client_request_id)
);

CREATE INDEX mailbox_inbox_idx ON mailbox_messages(recipient_id, recipient_deleted_at, created_at DESC, id DESC);
CREATE INDEX mailbox_sent_idx ON mailbox_messages(sender_id, sender_deleted_at, created_at DESC, id DESC);
CREATE INDEX mailbox_unread_idx ON mailbox_messages(recipient_id, recipient_deleted_at, read_at);
CREATE INDEX mailbox_reply_idx ON mailbox_messages(in_reply_to, id)
  WHERE in_reply_to IS NOT NULL;
