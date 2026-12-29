ALTER TABLE collection_receipts
    MODIFY COLUMN operation ENUM('absorb','release','craft','use-item','gacha') NOT NULL;
