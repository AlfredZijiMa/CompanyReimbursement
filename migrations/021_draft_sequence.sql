ALTER TABLE tickets ADD COLUMN draft_created_day TEXT;
ALTER TABLE tickets ADD COLUMN draft_sequence INTEGER CHECK(draft_sequence > 0);

UPDATE tickets AS t SET draft_created_day = strftime('%Y%m%d', COALESCE(
    (SELECT created_at FROM ticket_events WHERE ticket_id=t.id AND kind='CREATED' ORDER BY id LIMIT 1),
    t.updated_at), '+8 hours') WHERE draft_number IS NOT NULL;

WITH ranked AS MATERIALIZED (
    SELECT id, row_number() OVER (PARTITION BY draft_created_day ORDER BY id) AS seq
    FROM tickets WHERE draft_created_day IS NOT NULL
)
UPDATE tickets SET draft_sequence=ranked.seq FROM ranked WHERE ranked.id=tickets.id;

CREATE UNIQUE INDEX ticket_draft_sequence ON tickets(draft_created_day,draft_sequence);
UPDATE tickets AS t SET draft_number='DRAFT-' || draft_created_day || '-' || draft_sequence ||
    '-' || u.username || '-' || t.claim_type FROM users u
    WHERE u.id=t.claimant_id AND t.draft_sequence IS NOT NULL AND t.ticket_number IS NULL;
UPDATE tickets SET title='#' || draft_number WHERE draft_sequence IS NOT NULL AND ticket_number IS NULL;
