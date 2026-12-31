'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream,until} = require('./stream');
const env = require('./fixture').setupServer({growth:true,challenges:true});
const sql = async (...args)=>(await env.pool.query(...args))[0];
let secret,session_id;
async function post(path,fields={}) {
    const response = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...fields})});
    return {status:response.status,body:await response.json()};
}
const buy = (fields)=>post('session/decks/slots/buy',fields);
const profile = async ()=>(await post('session/player-details')).body;
beforeEach(async ()=>{
    for (const table of ['decks','owned_items','owned_avatars','mortydex','owned_morties','users']) await sql('DELETE FROM '+table);
    const registration = await post('user/register',{username:'Trainer',player_avatar_ids:['AvatarRickDefault']});
    assert.equal(registration.status,200);
    secret = registration.body.secret;
    session_id = randomUUID();
    await sql('UPDATE users SET session_id=?,coupons=10',[session_id]);
});

test('deck slot purchase unlocks editing without changing the party and survives fresh login',async t=>{
    const config = (await post('decks/slots/config')).body.config_data;
    assert.deepEqual(config,{config_id:'MP',starting_deck_slots:3,max_deck_slots:9,cost_additional_slot:10});
    const initial = await profile();
    assert.equal(initial.decks_owned,3);
    const owned_morty_ids = [initial.owned_morties[0].owned_morty_id];
    const edit = ()=>post('session/deck/edit',{deck_id:3,owned_morty_ids});
    assert.equal((await edit()).status,409);
    assert.deepEqual(await buy({deck_slots:9,cost:0,coupons:999}),{status:200,body:{deck_slots:4,coupons:0}});
    const upgraded = await profile();
    assert.deepEqual(upgraded.decks,initial.decks);
    assert.equal(upgraded.active_deck_id,initial.active_deck_id);
    assert.equal(upgraded.coins,initial.coins);
    assert.equal((await edit()).status,200);
    const login = await post('user/login',{secret,consent_identifier:randomUUID()});
    assert.equal(login.status,200);
    const url = new URL(login.body.session_url);
    const live = await openStream(env,t,url.pathname+url.search);
    const [,start] = live.messages.find(([key])=>key==='session:start');
    assert.notEqual(start.session_id,session_id);
    assert.equal((await buy()).status,401);
    session_id = start.session_id;
    const saved = await profile();
    assert.deepEqual([saved.decks_owned,saved.active_deck_id,saved.coupons],[4,3,0]);
    assert.deepEqual(saved.decks.find(d=>d.deck_id===3).owned_morty_ids,owned_morty_ids);
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(start.player_id));
});

test('only one concurrent deck purchase can reach nine and rejected requests keep the wallet',async ()=>{
    await sql('UPDATE users SET decks_owned=8,coupons=20');
    const replies = await Promise.all([buy(),buy()]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,400]);
    assert.deepEqual(replies.find(r=>r.status===200).body,{deck_slots:9,coupons:10});
    assert.equal(replies.find(r=>r.status===400).body.error.code,'MAX_DECK_SLOTS');
    assert.equal((await buy({session_id:''})).status,401);
    assert.equal((await buy({session_id:'unknown'})).status,401);
    assert.deepEqual(await sql('SELECT decks_owned,coupons FROM users'),[{decks_owned:9,coupons:10}]);
});

test('a deck slot and shiny potion cannot spend the same ten coupons',async ()=>{
    const [slot,item] = await Promise.all([buy(),post('session/buy-item',{item_id:'ItemShinyPotion'})]);
    assert.equal([slot,item].filter(r=>r.status===200).length,1);
    const saved = await profile();
    if (slot.status===200) {
        assert.equal(item.body.error.code,'NO_COUPON');
        assert.deepEqual([saved.decks_owned,saved.coupons],[4,0]);
    } else {
        assert.equal(slot.body.error.code,'NOT_ENOUGH_COUPONS');
        assert.deepEqual([saved.decks_owned,saved.coupons],[3,5]);
    }
});

function delayReply(t,afterCommit) {
    const acquire=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            await afterCommit(db);
        },{times:1});
        return db;
    },{times:1});
}

for (const scenario of ['shop','rotation','outage'])
test('delayed avatar reply preserves the grant and checks the wallet after '+scenario,async t=>{
    const player_avatar_id='AvatarBugAnne';
    await sql("UPDATE users SET state='OCCUPIED',coins=1000,coupons=10");
    const purchases=[];
    let attempted=false;
    delayReply(t,async db=>{
        purchases.push(await post('session/buy-item',{item_id:'ItemSerum'}));
        purchases.push(await post('session/buy-item',{item_id:'ItemShinyPotion'}));
        if (scenario==='rotation') await sql('UPDATE users SET session_id=?',[randomUUID()]);
        if (scenario==='outage') t.mock.method(db,'execute',async ()=>{
            attempted=true;
            throw new Error('Synthetic avatar wallet outage');
        },{times:1});
    });
    const reply=await post('session/player-avatar/buy',{player_avatar_id});
    assert.deepEqual(purchases.map(p=>p.status),[200,200]);
    const wallet=scenario==='shop' ? {coins:750,coupons:5} : {coins:1000,coupons:10};
    assert.deepEqual(reply,{status:200,body:{...wallet,coins_deducted:0,result:{type:'AVATAR',player_avatar_id}}});
    if (scenario==='outage') assert.equal(attempted,true);
    assert.deepEqual(await sql('SELECT player_avatar_id,coins,coupons FROM users'),[{player_avatar_id,coins:750,coupons:5}]);
    const [owned]=await sql('SELECT player_avatar_id FROM owned_avatars');
    assert.deepEqual(JSON.parse(owned.player_avatar_id),['AvatarRickDefault',player_avatar_id]);
});

for (const recovered of [false,true]) for (const product of ['ItemSerum','MORTY_SLOTS','DECK_SLOT'])
test('delayed shop response keeps current balances and quantities '+product+(recovered?' after receipt recovery':''),async t=>{
    await sql('UPDATE users SET coins=2000,coupons=40');
    const purchase=()=>product==='ItemSerum' ? post('session/buy-item',{item_id:product}) :
        product==='MORTY_SLOTS' ? post('session/morty/slots/buy') : buy();
    const later=[];
    delayReply(t,async ()=>{
        later.push(await purchase());
        later.push(await post('session/buy-item',{item_id:'ItemShinyPotion'}));
        if (recovered) throw Object.assign(new Error('Lost payment acknowledgement'),{code:'ECONNRESET'});
    });
    const first=await purchase();
    assert.deepEqual(later.map(r=>r.status),[200,200]);
    assert.equal(first.status,200);
    const saved=await profile();
    const expected={
        ItemSerum:{coins:1500,coupons:35,result:{type:'ITEM',item_id:'ItemSerum',quantity:3,amount:1,amount_received:1}},
        MORTY_SLOTS:{morty_slots:550,coupons:25},
        DECK_SLOT:{deck_slots:5,coupons:15}
    }[product];
    assert.deepEqual(first.body,expected);
    assert.equal(saved.coupons,expected.coupons);
    assert.equal(saved.coins,expected.coins??2000);
    assert.equal(saved.decks_owned,expected.deck_slots??3);
    assert.equal(saved.morty_slots,expected.morty_slots??350);
    assert.equal(saved.owned_items.find(r=>r.item_id==='ItemSerum').quantity,expected.result?.quantity??1);
    const [receipts]=await sql('SELECT COUNT(*) AS n,SUM(coins_spent) AS coins,SUM(coupons_spent) AS coupons FROM shop_receipts');
    assert.deepEqual([receipts.n,Number(receipts.coins),Number(receipts.coupons)],[3,2000-saved.coins,40-saved.coupons]);
});

test('a purchase consumed before its reply reports empty stock and one successful grant',async t=>{
    const item_id='ItemSerum';
    await sql("UPDATE users SET state='WORLD',coins=250");
    await sql('UPDATE owned_items SET quantity=0 WHERE item_id=?',[item_id]);
    await sql('UPDATE owned_morties SET hp=1');
    const [{owned_morty_id}]=await sql('SELECT owned_morty_id FROM owned_morties');
    let used;
    delayReply(t,async ()=>{ used=await post('session/use-item',{item_id,owned_morty_id}); });
    const reply=await post('session/buy-item',{item_id});
    assert.equal(used.status,200);
    assert.deepEqual(reply,{status:200,body:{coins:0,coupons:10,
        result:{type:'ITEM',item_id,quantity:0,amount:1,amount_received:1}}});
    const saved=await profile();
    assert.equal(saved.owned_items.find(r=>r.item_id===item_id).quantity,0);
    assert.equal(saved.owned_morties[0].hp,saved.owned_morties[0].hp_stat);
});

for (const reason of ['rotation','outage'])
test('confirmed purchase keeps its original reply on '+reason,async t=>{
    await sql('UPDATE users SET coupons=25');
    let checked=false;
    delayReply(t,async db=>{
        if (reason==='rotation') {
            await sql('UPDATE users SET session_id=?,coupons=7',[randomUUID()]);
            checked=true;
        } else {
            t.mock.method(db,'execute',async ()=>{
                checked=true;
                throw new Error('Synthetic wallet refresh failure');
            },{times:1});
        }
    });
    assert.deepEqual(await buy(),{status:200,body:{deck_slots:4,coupons:15}});
    assert.ok(checked);
    assert.deepEqual(await sql('SELECT product,coupons_spent FROM shop_receipts'),[{product:'DECK_SLOT',coupons_spent:10}]);
    assert.deepEqual(await sql('SELECT decks_owned,coupons FROM users'),[{decks_owned:4,coupons:reason==='rotation'?7:15}]);
});
