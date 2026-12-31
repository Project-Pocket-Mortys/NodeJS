'use strict';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');

// UnityPy offsets and SHA-256 values for the reviewed uncompressed Android bundle.
// See docs/shop-transactions.md for the independent decoded TextAsset comparison.
const source = 'f9101d6012defb85545913db6a0f3fa0d1eb06014d604a6f341937a61887b413';
const preview = 'cb36f62cc69dbe2e1c49adf08f79bfa7fbfc65b0e1bec517d1f139088546d1dd';
const digest = bytes=>createHash('sha256').update(bytes).digest('hex');
const item = 'ItemSensationalSerum';
const info = bytes=>bytes.subarray(1228848,1228848+29995);

function build(original) {
    assert.equal(digest(original),source,'Unreviewed mpdata');
    const bytes = Buffer.from(original);
    const data = info(bytes);
    const rows = JSON.parse(data);
    const matches = rows.filter(r=>r.item_id===item);
    assert.equal(matches.length,1);
    const [row] = matches;
    assert.deepEqual([row.type,row.store_level,row.cost,row.mp_premium_cost],['ITEM',10,0,0]);
    const target = data.indexOf('"item_id": "'+item+'"');
    const offset = data.indexOf('        "cost": 0,',target);
    assert.ok(target>=0 && offset>target);
    data.write('     "cost": 1000,',offset,'ascii');
    row.cost = 1000;
    assert.deepEqual(JSON.parse(data),rows);
    assert.equal(digest(bytes),preview,'Unexpected preview payload');
    return bytes;
}

async function prepare(pool) {
    // MariaDB exposes zero before assigning the registration ID. A dump restores explicit IDs.
    await pool.query('CREATE TRIGGER shop_preview BEFORE INSERT ON users FOR EACH ROW '+
        'BEGIN IF NEW.id=0 THEN SET NEW.level=10,NEW.xp=4500,NEW.xp_lower=4500,NEW.xp_upper=5500,'+
        'NEW.coins=1000,NEW.coupons=5; END IF; END');
    console.log('Shop preview 1016/1054. Level 10 synthetic trainers. Sensational Serum costs 1000 coins.');
}

async function verify(profile,auth,post) {
    assert.deepEqual([profile.level,profile.xp,profile.coins,profile.coupons],[10,4500,1000,5]);
    assert.deepEqual(require('../lib/shop-catalog').get(item),{level:10,coins:1000});
    const reload = await post('/session/player-details',auth);
    assert.deepEqual([reload.coins,reload.coupons],[1000,5]);
    assert.deepEqual(reload.owned_items,profile.owned_items);
    console.log('Verified preview eligibility, pinned offer and unchanged wallet and inventory');
}
function previewRows(bytes) {
    assert.equal(digest(bytes),preview);
    return JSON.parse(info(bytes));
}

function serumOffer(bytes) {
    const row=previewRows(bytes).find(r=>r.item_id===item);
    assert.deepEqual([row.type,row.store_level,row.cost,row.mp_premium_cost],['ITEM',10,1000,0]);
    return Object.freeze({level:row.store_level,coins:row.cost});
}

async function compareOffers(bytes,pool,peer,post) {
    const offers = previewRows(bytes).filter(row=>
        row.type==='ITEM' && row.store_level>=0);
    assert.equal(new Set(offers.map(row=>row.item_id)).size,9);
    assert.equal(offers.length,9);
    const {session_id,player_id} = peer;
    let coins = offers.reduce((sum,row)=>sum+row.cost,0);
    let coupons = offers.reduce((sum,row)=>sum+row.mp_premium_cost,0);
    // Seed only this disposable shopper with the exact cost of one of each.
    const [funded] = await pool.execute('UPDATE users SET coins=?,coupons=? WHERE player_id=? AND session_id=?',
        [coins,coupons,player_id,session_id]);
    assert.equal(funded.affectedRows,1);
    const profile = ()=>post('/session/player-details',{session_id});
    const stock = snapshot=>new Map(snapshot.owned_items.map(row=>[row.item_id,row.quantity]));
    const expected = stock(await profile());
    for (const {item_id,cost,mp_premium_cost} of offers) {
        const [receipt,during] = await Promise.all([post('/session/buy-item',{session_id,item_id}),profile()]);
        const prior = during.coins===coins && during.coupons===coupons;
        if (prior) assert.deepEqual(stock(during),expected,item_id);
        coins -= cost;
        coupons -= mp_premium_cost;
        expected.set(item_id,(expected.get(item_id)??0)+1);
        if (!prior) {
            assert.deepEqual([during.coins,during.coupons],[coins,coupons],item_id);
            assert.deepEqual(stock(during),expected,item_id);
        }
        assert.deepEqual([receipt.result.item_id,receipt.result.quantity,receipt.coins,receipt.coupons],
            [item_id,expected.get(item_id),coins,coupons],item_id);
    }
    const saved = await profile();
    assert.deepEqual([saved.coins,saved.coupons],[0,0]);
    assert.deepEqual(stock(saved),expected);
    console.log('Verified nine Android ItemInfo prices, concurrent profile snapshots and final stock');
}

module.exports = {build,prepare,verify,compareOffers,previewRows,serumOffer};
