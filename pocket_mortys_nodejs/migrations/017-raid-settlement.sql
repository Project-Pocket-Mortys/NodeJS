-- Keep settlement durable even if every ranked account is deleted.
ALTER TABLE asteroid_events ADD COLUMN IF NOT EXISTS ranks_frozen TINYINT UNSIGNED NOT NULL DEFAULT 0;

UPDATE asteroid_events e SET ranks_frozen=1
WHERE ranks_frozen=0 AND EXISTS (
    SELECT 1 FROM asteroid_players p
    WHERE p.event_id=e.event_id AND (p.final_rank IS NOT NULL OR p.grants IS NOT NULL)
);
