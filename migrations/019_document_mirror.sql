-- Second copy of every clean document in another store (S3 main store, SharePoint copy).
-- mirror_key is the path of the copy; it differs from storage_key until the copy is up to date.
ALTER TABLE documents ADD COLUMN mirror_key text;
ALTER TABLE documents ADD COLUMN mirrored_at timestamptz;
ALTER TABLE documents ADD COLUMN mirror_attempts int NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN mirror_next_at timestamptz;
ALTER TABLE documents ADD COLUMN mirror_error text;
CREATE INDEX documents_mirror_due_idx ON documents (mirror_next_at) WHERE scan_status = 'CLEAN' AND purged_at IS NULL;
