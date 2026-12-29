CREATE TABLE IF NOT EXISTS legacy_attack_ap (
    owned_row_id INT NOT NULL,
    attack_id VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    pp INT UNSIGNED NOT NULL,
    PRIMARY KEY (owned_row_id,attack_id),
    CONSTRAINT legacy_attack_ap_owner FOREIGN KEY (owned_row_id) REFERENCES owned_morties(id) ON DELETE CASCADE
) ENGINE=InnoDB;
