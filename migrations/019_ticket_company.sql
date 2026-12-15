CREATE TABLE companies (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 100)
);
INSERT INTO companies(id,name) VALUES (1,'FACET'),(2,'FACET Atelier');
ALTER TABLE tickets ADD COLUMN company_id INTEGER REFERENCES companies(id);
ALTER TABLE tickets ADD COLUMN company_name TEXT;
