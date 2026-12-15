ALTER TABLE attachments ADD COLUMN storage_path TEXT;
CREATE UNIQUE INDEX attachments_storage_path ON attachments(storage_path) WHERE storage_path IS NOT NULL;
