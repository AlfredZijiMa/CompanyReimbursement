ALTER TABLE tickets ADD COLUMN approved_payouts TEXT;
ALTER TABLE payment_attempts ADD COLUMN currency TEXT NOT NULL DEFAULT 'HKD';
DROP INDEX one_successful_settlement;
CREATE UNIQUE INDEX one_successful_settlement ON payment_attempts(ticket_id,currency) WHERE status='Succeeded';
