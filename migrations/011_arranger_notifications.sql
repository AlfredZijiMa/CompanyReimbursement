ALTER TABLE tickets ADD COLUMN arranger_id INTEGER REFERENCES users(id);
CREATE TABLE notifications(
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
 ticket_id INTEGER NOT NULL REFERENCES tickets(id), revision INTEGER NOT NULL,
 kind TEXT NOT NULL, node TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at TEXT,
 UNIQUE(user_id,ticket_id,revision,kind,node)
);
CREATE INDEX notifications_inbox ON notifications(user_id,read_at,id);
