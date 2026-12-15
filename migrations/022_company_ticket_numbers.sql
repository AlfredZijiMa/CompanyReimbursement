CREATE TABLE company_ticket_sequences (
    company_id INTEGER PRIMARY KEY REFERENCES companies(id),
    prefix TEXT NOT NULL UNIQUE CHECK(prefix GLOB '[A-Z][A-Z]'),
    last_number INTEGER NOT NULL DEFAULT 0 CHECK(last_number BETWEEN 0 AND 999999)
);
-- These stable company IDs were established in migration 019.
INSERT INTO company_ticket_sequences(company_id,prefix) VALUES (1,'FC'),(2,'FA');
