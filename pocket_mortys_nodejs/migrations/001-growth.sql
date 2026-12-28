CREATE TABLE IF NOT EXISTS morty_growth (
    owned_row_id INT NOT NULL PRIMARY KEY,
    player_id VARCHAR(64) NOT NULL,
    species VARCHAR(128) NOT NULL,
    ivs JSON NOT NULL,
    evs JSON NOT NULL,
    CONSTRAINT growth_instance FOREIGN KEY (owned_row_id) REFERENCES owned_morties(id) ON DELETE CASCADE
) ENGINE=InnoDB;
