CREATE TABLE IF NOT EXISTS dimension_progress (
    user_id INT UNSIGNED NOT NULL,
    dimension_id TINYINT UNSIGNED NOT NULL,
    step TINYINT UNSIGNED NOT NULL DEFAULT 0,
    completed_at DATETIME(6),
    avatar_id VARCHAR(96) CHARACTER SET ascii,
    PRIMARY KEY(user_id,dimension_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    CHECK (dimension_id BETWEEN 5 AND 7 AND step<=2),
    CHECK ((completed_at IS NULL AND avatar_id IS NULL) OR
        (completed_at IS NOT NULL AND avatar_id IS NOT NULL))
) ENGINE=InnoDB;
