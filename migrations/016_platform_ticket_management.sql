CREATE VIEW live_tickets AS
SELECT t.* FROM tickets t
WHERE t.deleted_at IS NULL AND NOT EXISTS (
    SELECT 1 FROM ticket_events e WHERE e.ticket_id=t.id AND e.kind='ADMIN_TICKET_DELETED'
);
