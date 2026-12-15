-- Only paths from explicit removals of active draft attachments enter this queue.
CREATE TABLE pending_file_deletions (
    storage_path TEXT PRIMARY KEY,
    attachment_id INTEGER NOT NULL REFERENCES attachments(id)
);
