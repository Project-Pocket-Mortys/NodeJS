CREATE TABLE IF NOT EXISTS wild_effects (
    battle_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    effects_json JSON NOT NULL,
    CONSTRAINT wild_effects_encounter FOREIGN KEY (battle_id) REFERENCES wild_encounters(battle_id) ON DELETE CASCADE
) ENGINE=InnoDB;
