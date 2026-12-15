-- Include applicants already waiting for an executive decision at activation.
INSERT OR IGNORE INTO notifications(user_id,ticket_id,revision,kind,node)
SELECT t.claimant_id,t.id,t.revision,'PRINT_SUMMARY','Executive'
FROM live_tickets t
JOIN review_tasks a ON a.ticket_id=t.id AND a.workflow_revision=t.workflow_revision AND a.node='Accounting'
JOIN review_tasks e ON e.ticket_id=t.id AND e.workflow_revision=t.workflow_revision AND e.node='Executive'
WHERE t.status='Pending approval' AND a.status='Approved' AND e.status='Pending';
