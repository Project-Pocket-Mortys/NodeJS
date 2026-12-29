ALTER TABLE collection_receipts
    MODIFY COLUMN operation ENUM('absorb','release','craft','use-item','gacha','learn-attacks') NOT NULL;
