'use strict';
const { mock, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const express = require('express');
const mysql = require('mysql2/promise');
const { EventEmitter } = require('node:events');

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
function setupServer({growth = false,challenges = false} = {}) {
    delete process.env.PM_NODE_DIMENSIONS;
    delete process.env.PM_NODE_MOVING;
    delete process.env.PM_NODE_RAID;
    delete process.env.PM_NODE_ARENA;
    delete process.env.PM_NODE_BOTS;
    if (challenges) process.env.PM_NODE_CHALLENGES = 'rotate-v1';
    else delete process.env.PM_NODE_CHALLENGES;
    if (growth) process.env.PM_NODE_GROWTH = 'campaign-v1';
    else delete process.env.PM_NODE_GROWTH;
    const env = {};
    let container, pool, server, origin;

    before(async () => {
        // No game .env, existing DB, user data, external services or payment SDKs.
        const password = randomUUID();
        container = docker('run', '--rm', '-d', '--tmpfs', '/var/lib/mysql',
            '-p', '127.0.0.1::3306', '-e', 'MARIADB_DATABASE=shop_test',
            '-e', 'MARIADB_USER=fixture', '-e', 'MARIADB_PASSWORD='+password,
            '-e', 'MARIADB_RANDOM_ROOT_PASSWORD=1',
            'mariadb:10.11@sha256:7db29378d4fdab73f8123bbc2b48905c90d1a4b00cf848b028f1e81e623257f2');
        const port = Number(docker('port', container, '3306/tcp').split(':').pop());
        assert.ok(port > 0);
        pool = mysql.createPool({ host:'127.0.0.1', port, user:'fixture', password, database:'shop_test' });
        for (let i=0; ; ++i) {
            try { await pool.query('SELECT 1'); break; }
            catch (err) { if (i >= 100) throw err; await delay(300); }
        }
        const dump = readFileSync(require.resolve('../../pocket_mortys.sql'), 'utf8');
        const ddl = dump.match(/^(?:CREATE|ALTER) TABLE [^;]*;/gm);
        for (const stmt of ddl) await pool.query(stmt);

        if (growth) {
            for (const file of ['001-growth.sql','002-wild-xp.sql','003-trainer.sql','004-bot-xp.sql','005-attack-ap.sql','006-wild-encounters.sql','007-wild-effects.sql','008-challenges.sql','009-arena.sql','010-raids.sql','011-moving.sql','012-dimensions.sql']) {
                const sql = readFileSync(require.resolve('../migrations/'+file),'utf8');
                for (let pass=0;pass<2;pass++) {
                    for (const statement of sql.split(/;\s*(?=CREATE TABLE)/)) await pool.query(statement);
                }
            }
        }

        // Load the real entry point. Redirect the database and keep all external startup
        // activity (including the public IP lookup and UDP listener) out of this test.
        let app;
        try {
            mock.method(require('dotenv'), 'config', () => ({}));
            mock.method(mysql, 'createPool', () => pool);
            mock.method(require('node:dgram'), 'createSocket', () =>
                Object.assign(new EventEmitter(), { bind() {} }));
            mock.method(globalThis, 'fetch', async () => ({ok:true,json:async () => ({ip:'127.0.0.1'})}));
            mock.method(globalThis, 'setInterval', () => ({}));
            mock.method(express.application, 'listen', function () { app = this; });
            env.world = require('../lib/world');
            env.battles = env.world.Battles;
            require('../official_game_server');
        } finally {
            mock.restoreAll();
        }
        server = require('node:http').createServer(app).listen(0, '127.0.0.1');
        await once(server, 'listening');
        origin = 'http://127.0.0.1:'+server.address().port;
        Object.assign(env,{pool,origin});
    });

    after(async () => {
        try {
            if (server) server.close();
            if (pool) await pool.end();
        } finally {
            if (container) docker('rm', '-f', container);
        }
    });

    return env;
}

module.exports = { setupServer };
