ALTER TABLE tickets ADD COLUMN draft_number TEXT;
DROP TRIGGER ticket_number_immutable;
CREATE TRIGGER ticket_number_immutable BEFORE UPDATE OF ticket_number ON tickets
WHEN NEW.ticket_number IS NOT OLD.ticket_number AND NOT (
    OLD.ticket_number IS NULL AND OLD.draft_number IS NOT NULL AND
    OLD.status='Draft' AND OLD.workflow_revision=0 AND NEW.status='Pending approval'
)
BEGIN SELECT RAISE(ABORT,'Ticket number is immutable'); END;
