-- Previous issuers did not record the delivery channel. Leave those rows in
-- place and require an authorized channel when a reset token is consumed.
ALTER TABLE password_resets ADD COLUMN delivery_method TEXT
  CHECK (delivery_method IS NULL OR delivery_method IN ('owner_email','support_operator'));
