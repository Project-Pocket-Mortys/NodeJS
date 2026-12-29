-- Older matches retain their original deadline and inactivity checks.
ALTER TABLE moving_matches ADD COLUMN IF NOT EXISTS stop_key VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NULL;
