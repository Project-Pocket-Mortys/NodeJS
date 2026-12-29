CREATE INDEX IF NOT EXISTS encounter_owner_state_time
    ON wild_encounters (player_id, outcome, updated_at);
