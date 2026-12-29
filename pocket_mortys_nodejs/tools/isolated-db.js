'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const mysql = require('mysql2/promise');
const docker = (...args) => execFileSync('docker',args,{encoding:'utf8',windowsHide:true}).trim();

// Only schema definitions are read from the dump. The disposable container receives no saved accounts.
async function createDatabase(growth=true,{raidSeasons=false}={}) {
    let container,pool;
    async function close() {
        try { if (pool) await pool.end(); }
        finally { if (container) docker('rm','-f',container); }
    }
    try {
        const password = randomUUID();
        container = docker('run', '--rm', '-d', '--tmpfs', '/var/lib/mysql',
            '-p', '127.0.0.1::3306', '-e', 'MARIADB_DATABASE=shop_test',
            '-e', 'MARIADB_USER=fixture', '-e', 'MARIADB_PASSWORD='+password,
            '-e', 'MARIADB_RANDOM_ROOT_PASSWORD=1',
            'mariadb:10.11@sha256:7db29378d4fdab73f8123bbc2b48905c90d1a4b00cf848b028f1e81e623257f2');
        const port = Number(docker('port', container, '3306/tcp').split(':').pop());
        assert.ok(port > 0);
        const connection = {host:'127.0.0.1',port,user:'fixture',password,database:'shop_test'};
        pool = mysql.createPool(connection);
        for (let i=0; ; ++i) {
            try { await pool.query('SELECT 1'); break; }
            catch (err) { if (i >= 100) throw err; await delay(300); }
        }
        const dump = readFileSync(require.resolve('../../pocket_mortys.sql'), 'utf8');
        const ddl = dump.match(/^(?:CREATE|ALTER) TABLE [^;]*;/gm);
        for (const stmt of ddl) await pool.query(stmt);

        async function migrate() {
            for (const file of ['001-growth.sql','002-wild-xp.sql','003-trainer.sql','004-bot-xp.sql','005-attack-ap.sql','006-wild-encounters.sql','007-wild-effects.sql','008-challenges.sql','009-arena.sql','010-raids.sql','011-moving.sql','012-dimensions.sql','013-encounter-cleanup.sql','014-shiny-potions.sql','015-storage-tutorial.sql','016-park-wins.sql','017-raid-settlement.sql','018-shop-receipts.sql','019-legacy-attack-ap.sql','020-seed-bonuses.sql','021-ranked-payout-receipts.sql','022-collection-receipts.sql','023-inventory-receipts.sql','024-pickup-receipts.sql','025-moving-stops.sql','026-gacha-receipts.sql','027-dimension-receipts.sql','028-attack-receipts.sql']) {
                let sql = readFileSync(require.resolve('../migrations/'+file),'utf8');
                // Only the fresh tmpfs schema can opt into the repeat-season experiment.
                if (raidSeasons && file==='010-raids.sql') {
                    const original = "event_id='RaidBossKillerAsteroid_2025'";
                    assert.ok(sql.includes(original));
                    sql = sql.replace(original,()=>"event_id REGEXP '^RaidBossKillerAsteroid_[0-9]+$'");
                }
                for (let pass=0;pass<2;pass++) {
                    for (const statement of sql.split(/;\s*(?=CREATE TABLE|UPDATE )/)) await pool.query(statement);
                }
            }
        }

        if (growth) await migrate();
        return {pool,close,connection,migrate};
    } catch (error) {
        await close();
        throw error;
    }
}
module.exports = {createDatabase};
