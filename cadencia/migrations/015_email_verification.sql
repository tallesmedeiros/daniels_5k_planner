ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ;

-- Legacy invitation tokens were returned to coaches. Only invitations issued
-- through the recipient's e-mail can establish proof of mailbox ownership.
ALTER TABLE invitations ADD COLUMN sent_to_recipient BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE email_verifications (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);
CREATE INDEX email_verifications_user_idx ON email_verifications(user_id);
CREATE INDEX email_verifications_expiry_idx ON email_verifications(expires_at);
