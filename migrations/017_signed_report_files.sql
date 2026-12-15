CREATE TABLE signed_report_files (
    report_id INTEGER PRIMARY KEY REFERENCES batch_reports(id),
    filename TEXT NOT NULL,
    storage_path TEXT NOT NULL UNIQUE,
    size INTEGER NOT NULL,
    digest TEXT NOT NULL
);
