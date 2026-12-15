CREATE INDEX review_tasks_ticket_revision_status ON review_tasks(ticket_id,workflow_revision,status);
CREATE INDEX attachments_ticket_active ON attachments(ticket_id,active);
CREATE INDEX ticket_events_ticket_kind_revision ON ticket_events(ticket_id,kind,revision);
