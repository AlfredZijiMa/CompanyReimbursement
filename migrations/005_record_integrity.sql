CREATE TRIGGER signatures_no_update BEFORE UPDATE ON signatures BEGIN SELECT RAISE(ABORT,'Append only'); END;
CREATE TRIGGER signatures_no_delete BEFORE DELETE ON signatures BEGIN SELECT RAISE(ABORT,'Append only'); END;
ALTER TABLE tickets ADD COLUMN claimant_department TEXT;
UPDATE tickets SET claimant_department=(SELECT department FROM users WHERE users.id=tickets.claimant_id);
CREATE TRIGGER settled_ticket_immutable BEFORE UPDATE ON tickets WHEN OLD.status='Paid' BEGIN SELECT RAISE(ABORT,'Paid ticket immutable'); END;
