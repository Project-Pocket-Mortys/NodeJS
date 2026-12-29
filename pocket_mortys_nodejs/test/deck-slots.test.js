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
