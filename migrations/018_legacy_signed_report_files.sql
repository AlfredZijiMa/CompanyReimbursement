-- Reconstructed weekly summaries use a stable week/operator key and version 1.
CREATE TABLE legacy_signed_report_files (
    report_key TEXT PRIMARY KEY NOT NULL,
    filename TEXT NOT NULL,
    storage_path TEXT NOT NULL UNIQUE,
    size INTEGER NOT NULL,
    digest TEXT NOT NULL
);
