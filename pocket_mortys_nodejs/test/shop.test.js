'use strict';
const { mock, before, after, beforeEach, test } = require('node:test');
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
        require('../official_game_server');
    } finally {
        mock.restoreAll();
    }
    server = require('node:http').createServer(app).listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:'+server.address().port;
});

after(async () => {
    try {
        if (server) server.close();
        if (pool) await pool.end();
    } finally {
        if (container) docker('rm', '-f', container);
    }
});

beforeEach(async () => {
    await pool.query('DELETE FROM owned_items');
    await pool.query('DELETE FROM users');
    await pool.query("INSERT INTO users(secret,session_id,player_id,level,coins,coupons) VALUES ('fixture','s','p',1,1000,5)");
});

async function post(item, session='s') {
    const url = item === null ? '/session/morty/slots/buy' : '/session/buy-item';
    const res = await fetch(origin+url, { method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:session,item_id:item,price:0,quantity:99}) });
    return {status:res.status,body:await res.json()};
}

async function state() {
    const [[user]] = await pool.query("SELECT coins,coupons,morty_slots FROM users WHERE player_id='p'");
    const [stock] = await pool.query("SELECT item_id,quantity FROM owned_items WHERE player_id='p' ORDER BY id");
    return {...user,stock};
}

test('persist absolute wallet and stock, including level gates', async () => {
    assert.equal((await post('ItemGreatSerum')).status,409);
    assert.equal((await post('ItemPurePlutonicRock')).status,409);
    await pool.query('UPDATE users SET level=7');
    assert.deepEqual(await post('ItemPurePlutonicRock'), {status:200,body:{coins:200,coupons:5,
        result:{type:'ITEM',item_id:'ItemPurePlutonicRock',amount:1,amount_received:1,quantity:1}}});
    assert.equal((await post('ItemSerum')).body.error.code,'NO_COIN');
    assert.equal((await post('ItemShinyPotion')).body.coupons,0);
    assert.equal((await post('ItemShinyPotion')).body.error.code,'NO_COUPON');
    assert.deepEqual(await state(),{coins:200,coupons:0,morty_slots:350,stock:[
        {item_id:'ItemPurePlutonicRock',quantity:1},{item_id:'ItemShinyPotion',quantity:1}]});
});

test('invalid and ambiguous sessions and unavailable items cannot debit', async () => {
    const initial = await state();
    assert.equal((await post('ItemSerum','invalid')).status,401);
    for (const id of ['ItemSensationalSerum','unknown','constructor']) {
        assert.equal((await post(id)).body.error.code,'ITEM_NOT_AVAILABLE');
    }
    await pool.query("INSERT INTO users(secret,session_id,player_id) VALUES ('fixture2','s','q')");
    assert.equal((await post('ItemSerum')).status,401);
    assert.deepEqual(await state(),initial);
});

test('reject full, duplicate and malformed stacks before charging', async () => {
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',10)");
    assert.equal((await post('ItemSerum')).body.error.code,'ITEM_LIMIT');
    await pool.query('UPDATE owned_items SET quantity=NULL');
    assert.equal((await post('ItemSerum')).status,409);
    await pool.query('UPDATE owned_items SET quantity=1');
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',1)");
    const initial = await state();
    assert.equal((await post('ItemSerum')).status,409);
    assert.deepEqual(await state(),initial);
    assert.equal(initial.coins,1000);
});

test('failed inventory insert rolls back wallet and permits retry', async () => {
    const initial = await state();
    await pool.query("CREATE TRIGGER fail_grant BEFORE INSERT ON owned_items FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture'");
    try {
        assert.equal((await post('ItemSerum')).status,500);
        assert.deepEqual(await state(),initial);
    } finally { await pool.query('DROP TRIGGER fail_grant'); }
    assert.equal((await post('ItemSerum')).body.coins,750);
});

test('parallel purchases serialize on a missing stack and at the cap', async () => {
    await pool.query('UPDATE users SET coins=5000');
    const results = await Promise.all(Array.from({length:14},()=>post('ItemSerum')));
    assert.equal(results.filter(r=>r.status===200).length,10);
    assert.equal(results.filter(r=>r.body.error?.code==='ITEM_LIMIT').length,4);
    assert.deepEqual(await state(),{coins:2500,coupons:5,morty_slots:350,stock:[{item_id:'ItemSerum',quantity:10}]});
});

test('storage and shop cannot both spend the same five coupons', async () => {
    const [slots, potion] = await Promise.all([post(null),post('ItemShinyPotion')]);
    assert.equal(Number(slots.status===200)+Number(potion.status===200),1);
    const data = await state();
    assert.equal(data.coupons,0);
    assert.equal(data.morty_slots,slots.status===200 ? 450 : 350);
    assert.equal(data.stock.length,potion.status===200 ? 1 : 0);
});

test('player-details reload reflects debits and storage grants', async () => {
    assert.equal((await post('ItemSerum')).status,200);
    assert.equal((await post(null)).status,200);
    const response = await fetch(origin+'/session/player-details', {
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id:'s'})
    });
    assert.equal(response.status,200);
    const user = await response.json();
    assert.deepEqual([user.coins,user.coupons,user.morty_slots],[750,0,450]);
    assert.deepEqual(user.owned_items,[{item_id:'ItemSerum',quantity:1}]);
});

test('accounts with duplicate player IDs and stale sessions cannot spend', async () => {
    await pool.query("INSERT INTO users(secret,session_id,player_id) VALUES ('other','other','p')");
    assert.equal((await post('ItemSerum')).status,401);
    await pool.query("DELETE FROM users WHERE session_id='other'");
    await pool.query("UPDATE users SET session_id='new'");
    assert.equal((await post('ItemSerum')).status,401);
    assert.equal((await post('ItemSerum','NEW')).status,401);
    assert.deepEqual(await state(),{coins:1000,coupons:5,morty_slots:350,stock:[]});
});

test('Android catalog prices and exact minimum levels', async () => {
    const prices = [
        ['ItemSerum',0,250,0],['ItemMortyChip',0,500,0],['ItemShinyPotion',0,0,5],
        ['ItemPoisonCure',0,500,0],['ItemParalysisCure',0,500,0],['ItemPlutonicRock',0,200,0],
        ['ItemGreatSerum',4,500,0],['ItemPurePlutonicRock',7,800,0]
    ];
    for (const [id,level,coins,coupons] of prices) {
        if (level) {
            await pool.execute('UPDATE users SET level=?,coins=1000,coupons=5',[level-1]);
            assert.equal((await post(id)).body.error.code,'PLAYER_LEVEL');
        }
        await pool.execute('UPDATE users SET level=?,coins=1000,coupons=5',[level]);
        const {status,body} = await post(id);
        assert.equal(status,200,id);
        assert.deepEqual([body.coins,body.coupons,body.result.quantity],[1000-coins,5-coupons,1]);
    }
    await pool.query('UPDATE users SET level=10');
    assert.equal((await post('ItemSensationalSerum')).status,409);
});

test('only one concurrent upgrade can reach the final storage cap', async () => {
    await pool.query('UPDATE users SET morty_slots=650,coupons=10');
    const replies = await Promise.all([post(null),post(null)]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,400]);
    assert.deepEqual(await state(),{coins:1000,coupons:5,morty_slots:750,stock:[]});
});
