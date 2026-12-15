ALTER TABLE upload_jobs ADD COLUMN line_ids TEXT NOT NULL DEFAULT '[]';
ALTER TABLE upload_jobs ADD COLUMN replaces_id INTEGER REFERENCES attachments(id);
