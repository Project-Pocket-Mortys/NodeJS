'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream,until} = require('./stream');
const env = require('./fixture').setupServer({growth:true,challenges:true});
const sql = async (...args)=>(await env.pool.query(...args))[0];
const stock = (quantity,player_id='p')=>sql('INSERT INTO owned_items SET ?',{player_id,item_id:'ItemBattery',quantity});
beforeEach(async ()=>{
    process.env.PM_NODE_STORAGE_TUTORIAL='peer-fixture';
    env.battles.clear();
    await sql('DELETE FROM owned_items');
    await sql('DELETE FROM users');
    await sql("INSERT INTO users(secret,session_id,player_id,state,room_id,coupons,coins) VALUES "+
        "('fixture','s','p','WORLD','lab',5,125),('other','t','q','WORLD','lab',5,125)");
    await stock(10);
});
async function post(path,fields={}) {
    const r = await fetch(env.origin+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:'s',...fields})});
    return {status:r.status,body:await r.json()};
}
const complete = fields=>post('/session/morty/slots/ftue',fields);
const paid = ()=>post('/session/morty/slots/buy');
const state = ()=>sql("SELECT morty_slots,coupons,coins,quantity FROM users JOIN owned_items USING(player_id) WHERE player_id='p'");
const initial = [{morty_slots:350,coupons:5,coins:125,quantity:10}];

test('one tutorial receipt survives concurrent completion, session rotation and battery restock',async ()=>{
    const config = (await post('/morty/slots/config')).body.config_data;
    assert.deepEqual(config,{config_id:'MP',starting_morty_slots:350,max_morty_slots:750,increment_slot_count:100,cost_additional_slot:5});
    const replies = await Promise.all([complete(),complete()]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(replies.find(r=>r.status===200).body,{morty_slots:450});
    assert.equal(replies.find(r=>r.status===409).body.error.code,'ALREADY_COMPLETED_FTUE');
    assert.deepEqual(await state(),[{morty_slots:450,coupons:5,coins:125,quantity:0}]);
    await sql("UPDATE users SET session_id='fresh' WHERE player_id='p'");
    await sql("UPDATE owned_items SET quantity=10 WHERE player_id='p'");
    assert.equal((await complete()).status,401);
    assert.equal((await complete({session_id:'fresh'})).body.error.code,'ALREADY_COMPLETED_FTUE');
    const profile = (await post('/session/player-details',{session_id:'fresh'})).body;
    assert.equal(profile.morty_slots,450);
    assert.equal(profile.owned_items.find(i=>i.item_id==='ItemBattery').quantity,10);
    assert.equal((await complete({session_id:'t'})).body.error.code,'NOT_ENOUGH_ITEMS');
    await stock(10,'q');
    assert.equal((await complete({session_id:'t'})).status,200);
    assert.equal((await sql('SELECT * FROM storage_tutorials')).length,2);
});

test('storage tutorial rejects malformed, ambiguous, busy and ineligible requests without a debit',async ()=>{
    assert.equal((await complete({quantity:1})).status,400);
    assert.equal((await complete({session_id:'stale'})).status,401);
    await sql('UPDATE owned_items SET quantity=9');
    assert.equal((await complete()).body.error.code,'NOT_ENOUGH_ITEMS');
    await stock(1);
    assert.equal((await complete()).status,409);
    await sql('DELETE FROM owned_items');
    await stock(10);
    env.battles.set('busy',{player_id:'p',state:'ACTIVE'});
    assert.equal((await complete()).status,409);
    env.battles.clear();
    await sql("UPDATE users SET state=NULL WHERE player_id='p'");
    assert.equal((await complete()).status,409);
    delete process.env.PM_NODE_STORAGE_TUTORIAL;
    await sql("UPDATE users SET state='WORLD' WHERE player_id='p'");
    assert.equal((await complete()).status,409);
    assert.deepEqual(await state(),initial);
    assert.deepEqual(await sql('SELECT * FROM storage_tutorials'),[]);
});

test('failed tutorial receipt rolls back stock and slots before a paid upgrade and retry',async ()=>{
    await sql("CREATE TRIGGER reject_tutorial BEFORE INSERT ON storage_tutorials FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await complete()).status,500);
        assert.deepEqual(await state(),initial);
    } finally { await sql('DROP TRIGGER reject_tutorial'); }
    assert.equal((await paid()).body.morty_slots,450);
    assert.deepEqual((await complete()).body,{morty_slots:550});
    assert.deepEqual(await state(),[{morty_slots:550,coupons:0,coins:125,quantity:0}]);
});

test('only one tutorial or paid expansion can consume the final bundle',async ()=>{
    await sql("UPDATE users SET morty_slots=650 WHERE player_id='p'");
    const [quest,buy] = await Promise.all([complete(),paid()]);
    assert.equal([quest,buy].filter(r=>r.status===200).length,1);
    const won = quest.status===200;
    assert.deepEqual(await state(),[{morty_slots:750,coupons:won?5:0,coins:125,quantity:won?0:10}]);
    assert.equal((await sql('SELECT * FROM storage_tutorials')).length,Number(won));
    assert.equal((await complete()).status,409);
});

test('crafting and the tutorial cannot spend the same battery',async ()=>{
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemFleeb',1),('p','ItemSerum',1)");
    const [quest,craft] = await Promise.all([complete(),post('/session/recipe/use',{recipe_id:'RecipeSerum'})]);
    assert.deepEqual([quest.status,craft.status].sort(),[200,409]);
    const won = quest.status===200;
    const stock = await sql('SELECT item_id,quantity FROM owned_items ORDER BY item_id');
    assert.deepEqual(stock.map(item=>item.quantity),won?[0,1,1]:[9,0,2]);
    assert.deepEqual(await sql("SELECT morty_slots FROM users WHERE player_id='p'"),[{morty_slots:won?450:350}]);
    assert.equal((await sql('SELECT * FROM storage_tutorials')).length,Number(won));
});

test('new trainer earns ten batteries from world pickups and retains the upgrade across login',{timeout:60000},async t=>{
    await sql('DELETE FROM owned_items');
    await sql('DELETE FROM users');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[randomUUID()]);
    const {secret} = (await post('/user/register',{username:'Collector',player_avatar_ids:['AvatarRickDefault']})).body;
    async function connect() {
        const login = await post('/user/login',{secret,consent_identifier:randomUUID()});
        const url = new URL(login.body.session_url);
        const live = await openStream(env,t,url.pathname+url.search);
        const [,auth] = live.messages.find(([name])=>name==='session:start');
        const call = (route,body={})=>post('/session/'+route,{session_id:auth.session_id,...body});
        const profile = async ()=>(await call('player-details')).body;
        return {live,auth,call,profile};
    }
    const {live,auth,call,profile} = await connect();
    const count = data=>data.owned_items.find(item=>item.item_id==='ItemBattery')?.quantity??0;
    const initial = await profile();
    assert.deepEqual([initial.morty_slots,count(initial)],[350,0]);
    const room = (await call('join-room',{world_id:'1'})).body;
    let pickup = room.pickups[0],batteries = 0;
    live.messages.length = 0;
    for (let i=0;i<500 && batteries<10;i++) {
        const [x,y] = pickup.placement;
        env.world.livePlayerPositions.set(auth.player_id,{roomId:room.room_id,x,y});
        const receipt = await call('collect-pickup',{pickup_id:pickup.pickup_id});
        assert.equal(receipt.status,200);
        for (const item of receipt.body.contents) if (item.item_id==='ItemBattery') batteries+=item.amount_received;
        await until(()=>live.messages.some(([name])=>name==='room:pickup-added'));
        pickup = live.messages.find(([name])=>name==='room:pickup-added')[1];
        live.messages.length = 0;
    }
    const earned = await profile();
    assert.deepEqual([batteries,count(earned)],[10,10]);
    assert.deepEqual(await call('morty/slots/ftue'),{status:200,body:{morty_slots:450}});
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(auth.player_id));
    const next = await connect();
    assert.notEqual(next.auth.session_id,auth.session_id);
    const saved = await next.profile();
    assert.deepEqual([saved.morty_slots,count(saved),saved.coins,saved.coupons],[450,0,earned.coins,earned.coupons]);
    assert.equal((await next.call('morty/slots/ftue')).body.error.code,'ALREADY_COMPLETED_FTUE');
    await next.live.close();
    await until(()=>!env.world.activeSseConnections.has(auth.player_id));
});

for (const mode of ['committed','rollback','outage'])
test('Storage Rick confirms only this battery exchange after commit loss: '+mode,async t=>{
    // A previous coupon purchase cannot confirm this request.
    assert.deepEqual(await paid(),{status:200,body:{morty_slots:450,coupons:0}});
    const saved=mode!=='rollback';
    require('./commit-fault')(t,saved,mode==='outage'?env.pool:undefined);
    const result=await complete();
    assert.deepEqual(result,mode==='committed'?{status:200,body:{morty_slots:550}}:
        {status:500,body:{error:{code:'FAILED'}}});
    assert.deepEqual(await state(),[{morty_slots:saved?550:450,coupons:0,coins:125,quantity:saved?0:10}]);
    assert.equal((await sql('SELECT * FROM storage_tutorials')).length,Number(saved));
    const retry=await complete();
    if (saved) assert.equal(retry.body.error.code,'ALREADY_COMPLETED_FTUE');
    else assert.deepEqual(retry,{status:200,body:{morty_slots:550}});
    assert.deepEqual(await state(),[{morty_slots:550,coupons:0,coins:125,quantity:0}]);
    assert.deepEqual(await sql('SELECT product,coins_spent,coupons_spent FROM shop_receipts ORDER BY product'),[
        {product:'MORTY_SLOTS',coins_spent:0,coupons_spent:5},
        {product:'MORTY_SLOTS_FTUE',coins_spent:0,coupons_spent:0}
    ]);
    assert.deepEqual(await sql('SELECT slots_before,slots_after,batteries_spent FROM storage_tutorials'),
        [{slots_before:450,slots_after:550,batteries_spent:10}]);
});

test('Storage Rick rolls back on receipt write failure and still supports migration 015 alone',async ()=>{
    await sql("CREATE TRIGGER reject_exchange BEFORE INSERT ON shop_receipts FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await complete()).status,500);
        assert.deepEqual(await state(),initial);
        assert.deepEqual(await sql('SELECT * FROM storage_tutorials'),[]);
    } finally { await sql('DROP TRIGGER reject_exchange'); }
    await sql('RENAME TABLE shop_receipts TO later_shop_receipts');
    try {
        assert.deepEqual(await complete(),{status:200,body:{morty_slots:450}});
        assert.equal((await complete()).body.error.code,'ALREADY_COMPLETED_FTUE');
        assert.deepEqual(await state(),[{morty_slots:450,coupons:5,coins:125,quantity:0}]);
    } finally { await sql('RENAME TABLE later_shop_receipts TO shop_receipts'); }
});

test('full Serum stack can make room for crafting before a Storage Rick exchange',{timeout:60000},async t=>{
    let seed=42;
    t.mock.method(Math,'random',()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296));
    await sql('DELETE FROM room_ids');
    const roomId=randomUUID();
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[roomId]);
    const {secret}=(await post('/user/register',{username:'Crafter',player_avatar_ids:['AvatarRickDefault']})).body;
    const login=await post('/user/login',{secret,consent_identifier:randomUUID()});
    const url=new URL(login.body.session_url);
    const live=await openStream(env,t,url.pathname+url.search);
    const [,auth]=live.messages.find(([name])=>name==='session:start');
    const update=await sql("UPDATE owned_items SET quantity=10 WHERE player_id=? AND item_id='ItemSerum'",[auth.player_id]);
    assert.equal(update.affectedRows,1);
    const move=(x,y)=>env.world.livePlayerPositions.set(auth.player_id,{roomId,x,y});
    async function read(event) {
        const index=()=>live.messages.findIndex(([name])=>name===event);
        await until(()=>index()>=0);
        return live.messages.splice(index(),1)[0][1];
    }
    async function request(path,fields,expected) {
        const result=await post(path,fields);
        assert.equal(result.status,expected,path+' '+JSON.stringify(result.body.error));
        return result.body;
    }
    await require('../tools/room-crafting')(env.pool,auth,request,move,read,true);
    assert.deepEqual(await sql('SELECT slots_after,batteries_spent FROM storage_tutorials'),
        [{slots_after:450,batteries_spent:10}]);
});
