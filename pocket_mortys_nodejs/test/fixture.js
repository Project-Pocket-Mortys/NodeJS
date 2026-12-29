'use strict';
const { mock, before, after } = require('node:test');
const {createDatabase} = require('../tools/isolated-db');
const {once} = require('node:events');
const express = require('express');
const mysql = require('mysql2/promise');
const { EventEmitter } = require('node:events');

function setupServer({growth = false,challenges = false,parkTeams = null,raidSeasons = false,beforeLoad} = {}) {
    delete process.env.PM_NODE_STORAGE_TUTORIAL;
    delete process.env.PM_NODE_SHINY_POTION;
    delete process.env.PM_NODE_TRADING;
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
    let database, pool, server, origin;

    before(async () => {
        // No game .env, existing DB, user data, external services or payment SDKs.
        database = await createDatabase(growth,{raidSeasons});
        pool = database.pool;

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
            mock.method(require('../lib/runtime'),'serverInterval',callback=>{
                if (callback.name==='cleanupIdleSessions') env.sweepSessions = callback;
            });
            mock.method(express.application, 'listen', function () { app = this; });
            env.world = require('../lib/world');
            env.battles = env.world.Battles;
            require('../lib/runtime').parkTeams = parkTeams;
            if (beforeLoad) await beforeLoad(pool);
            require('../official_game_server');
        } finally {
            mock.restoreAll();
        }
        server = require('node:http').createServer(app).listen(0, '127.0.0.1');
        await once(server, 'listening');
        origin = 'http://127.0.0.1:'+server.address().port;
        Object.assign(env,{pool,origin,connection:database.connection,migrate:database.migrate});
    });

    after(async () => {
        if (server) server.close();
        await database?.close();
    });

    return env;
}

module.exports = { setupServer };
