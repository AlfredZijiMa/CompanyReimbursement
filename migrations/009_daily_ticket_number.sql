-- Existing IDs and historical snapshots remain unchanged.
ALTER TABLE tickets ADD COLUMN ticket_number TEXT;
CREATE UNIQUE INDEX tickets_number_unique ON tickets(ticket_number);
CREATE TABLE ticket_number_sequences(day TEXT PRIMARY KEY, last_number INTEGER NOT NULL CHECK(last_number > 0));
CREATE TRIGGER ticket_number_immutable BEFORE UPDATE OF ticket_number ON tickets
WHEN NEW.ticket_number IS NOT OLD.ticket_number
BEGIN SELECT RAISE(ABORT,'Ticket number is immutable'); END;
