-- Offline MariaDB restore only, after importing the campaign schema and data.
-- Historical captures and XP awards can outlive their owned Morty.
SET @pm_next_owned = (
    SELECT GREATEST(
        COALESCE((SELECT MAX(id) FROM owned_morties),0),
        COALESCE((SELECT MAX(captured_row_id) FROM wild_encounters),0),
        COALESCE((SELECT MAX(owned_row_id) FROM wild_xp_awards),0),
        COALESCE((SELECT MAX(owned_row_id) FROM bot_xp_awards),0)
    ) + 1
);
SET @pm_owned_sql = (
    SELECT IF(AUTO_INCREMENT < @pm_next_owned,
        CONCAT('ALTER TABLE owned_morties AUTO_INCREMENT = ', @pm_next_owned),
        'SELECT 1 AS sequence_already_reserved')
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='owned_morties'
);
PREPARE pm_restore_owned FROM @pm_owned_sql;
EXECUTE pm_restore_owned;
DEALLOCATE PREPARE pm_restore_owned;
