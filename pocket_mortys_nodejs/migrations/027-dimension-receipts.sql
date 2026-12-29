ALTER TABLE dimension_progress
    ADD COLUMN IF NOT EXISTS completion_receipt CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD UNIQUE INDEX IF NOT EXISTS dimension_completion_receipt (completion_receipt);
