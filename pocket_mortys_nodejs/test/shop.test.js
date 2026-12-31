'use strict';
const { beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { setupServer } = require('./fixture');
const env = setupServer();
let pool, origin;

beforeEach(async () => {
    ({pool, origin} = env);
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

async function dispense(item_id,session_id='s') {
    const response = await fetch(origin+'/session/dispense-item',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({item_id,session_id})});
    return {status:response.status,body:await response.json()};
}

test('default quest dispenser cannot create shop stock or event items', async ()=>{
    const before = await state();
    for (const id of ['ItemSerum','ItemSensationalSerum','ItemShinyPotion','ItemMortyChip','ItemMrMeeseek',
        'ItemDragonsTear ','unknown','constructor',['ItemDragonsTear']]) {
        assert.equal((await dispense(id)).status,400);
    }
    assert.equal((await dispense('ItemDragonsTear','invalid')).status,401);
    assert.deepEqual(await state(),before);
});

test('default quest dispenser acknowledges retries once per account without growth migrations',async ()=>{
    const ids = ['ItemDragonsTear','ItemDragonsSweat','ItemSentientSwitchblade','ItemWristMountedMatterScanner'];
    await pool.query("INSERT INTO users(secret,session_id,player_id) VALUES ('fixture2','t','q')");
    for (const item_id of ids) {
        for (const result of await Promise.all([dispense(item_id),dispense(item_id),dispense(item_id,'t')])) {
            assert.deepEqual(result,{status:200,body:{item_id}});
        }
        assert.deepEqual(await dispense(item_id),{status:200,body:{item_id}});
    }
    assert.deepEqual((await state()).stock,ids.map(item_id=>({item_id,quantity:1})));
    const [other] = await pool.query("SELECT item_id,quantity FROM owned_items WHERE player_id='q' ORDER BY id");
    assert.deepEqual(other,(await state()).stock);
    await pool.query("UPDATE owned_items SET quantity=0 WHERE player_id='p' AND item_id=?",[ids[0]]);
    assert.equal((await dispense(ids[0])).status,409);
    assert.equal((await state()).stock[0].quantity,0);
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p',?,1)",[ids[1]]);
    const ambiguous = await state();
    assert.equal((await dispense(ids[1])).status,409);
    assert.deepEqual(await state(),ambiguous);
});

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

async function pickupFixture() {
    const room = 'meadow';
    const pickup_id = require('node:crypto').randomUUID();
    const contents = [{type:'COIN',amount:125},{type:'ITEM',item_id:'ItemSerum',amount:1}];
    await pool.execute("UPDATE users SET room_id=? WHERE player_id='p'",[room]);
    const events = [];
    const roomItems = [{pickup_id,contents,placement:[27,18]}];
    env.world.SpawnedItems.set(room,roomItems);
    env.world.activeRoomSseConnections.set(room,new Set([(name,data)=>events.push([name,JSON.parse(data)])]));
    env.world.livePlayerPositions.set('p',{roomId:room,x:27,y:18});
    const collect = async (session_id='s')=>{
        const response = await fetch(origin+'/session/collect-pickup',{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id,pickup_id})});
        const body = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
        return {status:response.status,body};
    };
    return {collect,events,roomItems,pickup_id};
}

test('pickup needs valid movement in the current room before granting or broadcasting',async ()=>{
    const f = await pickupFixture();
    const before = await state();
    for (const position of [{roomId:'prior',x:27,y:18},{x:27,y:18},{roomId:'meadow',x:NaN,y:18}]) {
        env.world.livePlayerPositions.set('p',position);
        assert.deepEqual(await f.collect(),{status:403,body:{error:{code:'POSITION_UNKNOWN'}}});
        assert.deepEqual(await state(),before);
        assert.equal(f.events.length,0);
        assert.equal(f.roomItems[0].pickup_id,f.pickup_id);
    }
    env.world.livePlayerPositions.set('p',{roomId:'meadow',x:27,y:18});
    assert.equal((await f.collect()).status,200);
    assert.equal((await state()).coins,before.coins+125);
});

test('pickup reservation is released when acquiring a database connection fails',async t=>{
    const f = await pickupFixture();
    const poolCall = t.mock.method(pool,'getConnection',async ()=>{throw Error('no connection');});
    const failed = await f.collect();
    poolCall.mock.restore();
    assert.equal(failed.status,500);
    assert.equal(f.events.length,0);
    assert.equal((await f.collect()).status,200);
    assert.deepEqual(failed.body,{error:'Server error'});
});

test('pickup rollback preserves excess or ambiguous stock and retries after repair',async ()=>{
    const f = await pickupFixture();
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',13)");
    for (const quantity of [13,2]) {
        if (quantity===2) {
            await pool.query("UPDATE owned_items SET quantity=2");
            await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',1)");
        }
        const before = await state();
        assert.equal((await f.collect()).status,409);
        assert.deepEqual(await state(),before);
        assert.deepEqual(f.events,[]);
        assert.equal(f.roomItems[0].pickup_id,f.pickup_id);
    }
    await pool.query('DELETE FROM owned_items');
    assert.equal((await f.collect()).status,200);
});

test('two nearby players race for one crate and only the winner gets the contents',async ()=>{
    const f = await pickupFixture();
    await pool.query("INSERT INTO users(secret,session_id,player_id,room_id,coins) VALUES ('peer','s2','peer','meadow',1000)");
    env.world.livePlayerPositions.set('peer',{x:27,y:18,roomId:'meadow'});
    const results = await Promise.all([f.collect(),f.collect('s2')]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.equal((await f.collect()).status,409);
    const winner = results[0].status===200?'p':'peer';
    assert.deepEqual((await pool.query('SELECT player_id FROM users WHERE coins=1125'))[0],[{player_id:winner}]);
    assert.deepEqual((await pool.query('SELECT player_id,quantity FROM owned_items'))[0],[{player_id:winner,quantity:1}]);
    assert.deepEqual(results.find(r=>r.status===200).body.contents,[
        {type:'COIN',amount:125,amount_received:125,quantity:1125},
        {type:'ITEM',item_id:'ItemSerum',amount:1,amount_received:1,quantity:1}
    ]);
    assert.deepEqual(f.events,[['room:pickup-removed',{pickup_id:f.pickup_id}],['room:pickup-added',f.roomItems[0]]]);
    assert.notEqual(f.roomItems[0].pickup_id,f.pickup_id);
});

test('a full stack keeps its ten items and reports zero received while coins still commit',async ()=>{
    const f = await pickupFixture();
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',10)");
    const result = await f.collect();
    assert.equal(result.status,200);
    assert.deepEqual(result.body.contents[1],{type:'ITEM',item_id:'ItemSerum',quantity:10,amount_received:0,amount:1});
    assert.equal((await state()).coins,1125);
});

test('shop and pickup serialize on the last available stack slot',async ()=>{
    const f = await pickupFixture();
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',9)");
    const [purchase,crate] = await Promise.all([post('ItemSerum'),f.collect()]);
    assert.equal(crate.status,200);
    assert.ok([200,409].includes(purchase.status));
    const charged = purchase.status===200;
    if (!charged) assert.equal(purchase.body.error.code,'ITEM_LIMIT');
    assert.equal(crate.body.contents[1].amount_received,charged?0:1);
    assert.deepEqual(await state(),{coins:charged?875:1125,coupons:5,morty_slots:350,
        stock:[{item_id:'ItemSerum',quantity:10}]});
});

async function craft(extra={}) {
    const res = await fetch(origin+'/session/recipe/use',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:'s',recipe_id:'RecipeSerum',...extra})});
    return {status:res.status,body:await res.json()};
}

test('default crafting rejects ambiguous ingredients, results and sessions without writes',async ()=>{
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemBattery',1),('p','ItemFleeb',1)");
    for (const [id,count] of [['ItemBattery',1],['ItemSerum',2],['ItemSerum',null],['ItemSerum',-1]]) {
        const [row] = await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p',?,?)",[id,count]);
        if (count===2) await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',1)");
        const before = await state();
        assert.deepEqual(await craft(),{status:409,body:{error:{code:'FAILED'}}});
        assert.deepEqual(await state(),before);
        await pool.query('DELETE FROM owned_items WHERE id>=?',[row.insertId]);
    }
    await pool.query("INSERT INTO users(secret,session_id,player_id) VALUES ('second','s','q')");
    const before = await state();
    assert.deepEqual(await craft(),{status:401,body:{error:{code:'INVALID_SESSION'}}});
    assert.deepEqual(await state(),before);
});

test('default crafting and buying compete for one remaining Serum slot',async ()=>{
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES "+
        "('p','ItemBattery',1),('p','ItemFleeb',1),('p','ItemSerum',9)");
    const [made,bought] = await Promise.all([craft(),post('ItemSerum')]);
    const spent = bought.status===200;
    assert.equal(made.status,spent?400:200);
    if (spent) assert.equal(made.body.error.code,'ITEM_LIMIT_REACHED');
    else assert.equal(bought.body.error.code,'ITEM_LIMIT');
    assert.deepEqual(await state(),{coins:spent?750:1000,coupons:5,morty_slots:350,stock:[
        {item_id:'ItemBattery',quantity:Number(spent)},{item_id:'ItemFleeb',quantity:Number(spent)},
        {item_id:'ItemSerum',quantity:10}]});
});

test('default crafting rolls back both ingredients if the grant fails',async ()=>{
    assert.deepEqual(await craft(),{status:400,body:{error:{code:'RECIPE_ITEM_NOT_OWNED'}}});
    assert.deepEqual(await craft({recipe_id:'missing'}),{status:400,body:{error:{code:'RECIPE_NOT_FOUND'}}});
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemBattery',1),('p','ItemFleeb',1)");
    const before = await state();
    await pool.query("CREATE TRIGGER reject_craft BEFORE INSERT ON owned_items FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.deepEqual(await craft(),{status:500,body:{error:{code:'RECIPE_USE_FAILED'}}});
        assert.deepEqual(await state(),before);
    } finally { await pool.query('DROP TRIGGER reject_craft'); }
});

test('default Node crafting keeps its legacy response using the shared Android catalog',async ()=>{
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemBattery',1),('p','ItemFleeb',2)");
    const reply = await fetch(origin+'/session/recipe/use',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:'s',recipe_id:'RecipeSerum'})});
    assert.equal(reply.status,200);
    assert.deepEqual(await reply.json(),{owned_items:[{item_id:'ItemBattery',quantity:0},{item_id:'ItemFleeb',quantity:1}],
        result:{type:'ITEM',item_id:'ItemSerum',quantity:1,amount:1,amount_received:1}});
});

test('profile rejects stale and ambiguous identities without returning account data',async ()=>{
    const denied = async session_id=>{
        const response = await fetch(origin+'/session/player-details',{
            method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id})
        });
        assert.equal(response.status,401);
        assert.deepEqual(await response.json(),{error:{code:'NOT_AUTHENTICATED'}});
    };
    await denied('expired');
    await denied('S');
    await pool.query("INSERT INTO users(secret,session_id,player_id) VALUES ('second','s','q')");
    await denied('s');
    await pool.query("UPDATE users SET session_id='t',player_id='p' WHERE secret='second'");
    await denied('s');
});

test('profile read errors roll back and release the connection before the next purchase',async t=>{
    const acquire = pool.getConnection.bind(pool);
    const calls = [];
    t.mock.method(pool,'getConnection',async ()=>{
        const db = await acquire();
        for (const method of ['rollback','release']) {
            const original = db[method].bind(db);
            t.mock.method(db,method,()=>{ calls.push(method); return original(); });
        }
        const execute = db.execute.bind(db);
        t.mock.method(db,'execute',async (statement,params)=>{
            if (statement.includes('FROM owned_items')) throw Error('fixture stock failure');
            return execute(statement,params);
        });
        return db;
    },{times:1});
    const response = await fetch(origin+'/session/player-details',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id:'s'})
    });
    assert.equal(response.status,500);
    assert.deepEqual(await response.json(),{error:{code:'SERVER_ERROR'}});
    assert.deepEqual(calls,['rollback','release']);
    assert.equal((await post('ItemSerum')).body.coins,750);
});

test('shop receipt migration works independently on an existing baseline save',async t=>{
    assert.equal((await post('ItemSerum')).status,200);
    const data = require('node:fs').readFileSync(require.resolve('../migrations/018-shop-receipts.sql'),'utf8');
    const [before] = await pool.query('SELECT * FROM users');
    await pool.query(data);
    try {
        assert.deepEqual((await pool.query('SELECT * FROM users'))[0],before);
        assert.deepEqual((await pool.query('SELECT * FROM shop_receipts'))[0],[]);
        require('./commit-fault')(t,true);
        const sale = await post('ItemSerum');
        assert.equal(sale.status,200);
        assert.equal(sale.body.coins,500);
        assert.equal(sale.body.result.quantity,2);
        await pool.query(data);
        const [rows] = await pool.query('SELECT user_id,product FROM shop_receipts');
        assert.deepEqual(rows,[{user_id:before[0].id,product:'ItemSerum'}]);
        await pool.query('DELETE FROM users WHERE id=?',[before[0].id]);
        assert.deepEqual((await pool.query('SELECT * FROM shop_receipts'))[0],[]);
    } finally { await pool.query('DROP TABLE shop_receipts'); }
});

async function installPickupReceipts(t) {
    const schema=require('node:fs').readFileSync(require.resolve('../migrations/024-pickup-receipts.sql'),'utf8');
    await pool.query(schema);
    t.after(()=>pool.query('DROP TABLE pickup_receipts'));
    await pool.query(schema);
}

for (const mode of ['baseline','recovery','rotation','outage'])
test('delayed pickup keeps crate grants and reconciles shop changes on '+mode,async t=>{
    if (mode==='recovery') await installPickupReceipts(t);
    const f=await pickupFixture();
    f.roomItems[0].contents.push({type:'ITEM',item_id:'ItemSerum',amount:1});
    let purchase,failedRead=false;
    const acquire=pool.getConnection.bind(pool);
    t.mock.method(pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            purchase=await post('ItemSerum');
            if (mode==='rotation') await pool.query("UPDATE users SET session_id='replacement' WHERE player_id='p'");
            if (mode==='outage') t.mock.method(db,'query',async ()=>{
                failedRead=true;
                throw new Error('Synthetic pickup refresh failure');
            },{times:1});
            if (mode==='recovery') throw Object.assign(Error('Lost pickup acknowledgement'),{code:'ECONNRESET'});
        },{times:1});
        return db;
    },{times:1});
    const reply=await f.collect();
    assert.equal(purchase.status,200);
    const fresh=mode==='baseline' || mode==='recovery';
    assert.deepEqual(reply,{status:200,body:{pickup_id:f.pickup_id,contents:[
        {type:'COIN',amount:125,amount_received:125,quantity:fresh?875:1125},
        {type:'ITEM',item_id:'ItemSerum',amount:1,amount_received:1,quantity:1},
        {type:'ITEM',item_id:'ItemSerum',amount:1,amount_received:1,quantity:fresh?3:2}
    ]}});
    if (mode==='outage') assert.equal(failedRead,true);
    assert.equal((await f.collect(mode==='rotation'?'replacement':'s')).status,409);
    assert.deepEqual(await state(),{coins:875,coupons:5,morty_slots:350,stock:[{item_id:'ItemSerum',quantity:3}]});
    assert.deepEqual(f.events,[['room:pickup-removed',{pickup_id:f.pickup_id}],['room:pickup-added',f.roomItems[0]]]);
});

for (const mode of ['committed','rollback','outage']) test('pickup commit recovery '+mode,async t=>{
    await installPickupReceipts(t);
    const f=await pickupFixture();
    await pool.query("INSERT INTO users(secret,session_id,player_id,room_id,coins) VALUES ('peer','s2','peer','meadow',1000)");
    env.world.livePlayerPositions.set('peer',{x:27,y:18,roomId:'meadow'});
    const acquire=pool.getConnection.bind(pool);
    t.mock.method(pool,'getConnection',async()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async()=>{
            if (mode!=='rollback') await commit();
            if (mode==='outage') t.mock.method(pool,'getConnection',async()=>{
                throw Error('Synthetic receipt outage');
            },{times:1});
            throw Object.assign(Error('Lost pickup commit acknowledgement'),{code:'ECONNRESET'});
        },{times:1});
        return db;
    },{times:1});
    const first=await f.collect();
    assert.equal(first.status,mode==='committed'?200:500);
    if (mode==='committed') {
        assert.deepEqual(first.body,{pickup_id:f.pickup_id,contents:[
            {type:'COIN',amount:125,amount_received:125,quantity:1125},
            {type:'ITEM',item_id:'ItemSerum',amount:1,amount_received:1,quantity:1}
        ]});
    } else {
        assert.deepEqual(f.events,[]);
        assert.equal(f.roomItems[0].pickup_id,f.pickup_id);
    }
    t.mock.restoreAll();
    const second=await f.collect('s2');
    assert.equal(second.status,mode==='rollback'?200:409);
    if (mode!=='rollback') assert.deepEqual(second.body,{error:{code:'PICKUP_ALREADY_COLLECTED'}});
    assert.equal((await f.collect()).status,409);
    const winner=mode==='rollback'?'peer':'p';
    assert.deepEqual((await pool.query('SELECT player_id FROM users WHERE coins=1125'))[0],[{player_id:winner}]);
    assert.deepEqual((await pool.query('SELECT player_id,quantity FROM owned_items'))[0],[{player_id:winner,quantity:1}]);
    assert.deepEqual((await pool.query('SELECT r.room_id,pickup_id,player_id FROM pickup_receipts r JOIN users u ON r.user_id=u.id'))[0],
        [{room_id:'meadow',pickup_id:f.pickup_id,player_id:winner}]);
    assert.deepEqual(f.events,[['room:pickup-removed',{pickup_id:f.pickup_id}],['room:pickup-added',f.roomItems[0]]]);
    assert.notEqual(f.roomItems[0].pickup_id,f.pickup_id);
});

test('pickup commit receipt rolls back with invalid stock and protects stale rooms after account deletion',async t=>{
    await installPickupReceipts(t);
    const f=await pickupFixture();
    const original=f.roomItems[0];
    await pool.query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',13)");
    const before=await state();
    assert.equal((await f.collect()).status,409);
    assert.deepEqual(await state(),before);
    assert.deepEqual((await pool.query('SELECT * FROM pickup_receipts'))[0],[]);
    await pool.query("UPDATE owned_items SET quantity=10");
    const receipt=await f.collect();
    assert.equal(receipt.status,200);
    assert.equal(receipt.body.contents[1].amount_received,0);
    await pool.query("DELETE FROM users WHERE player_id='p'");
    assert.deepEqual((await pool.query('SELECT user_id FROM pickup_receipts'))[0],[{user_id:null}]);
    await pool.query("INSERT INTO users(secret,session_id,player_id,room_id,coins) VALUES ('peer','s2','peer','meadow',1000)");
    env.world.livePlayerPositions.set('peer',{x:27,y:18,roomId:'meadow'});
    // Recreate a stale room view. It must retire the old crate without replaying the grant.
    env.world.SpawnedItems.set('meadow',new Map([[f.pickup_id,original]]));
    f.events.length=0;
    assert.deepEqual(await f.collect('s2'),{status:409,body:{error:{code:'PICKUP_ALREADY_COLLECTED'}}});
    assert.deepEqual(f.events.map(([event])=>event),['room:pickup-removed','room:pickup-added']);
    assert.deepEqual((await pool.query("SELECT coins FROM users WHERE player_id='peer'"))[0],[{coins:1000}]);
    assert.deepEqual((await pool.query("SELECT quantity FROM owned_items WHERE player_id='peer'"))[0],[]);
    // Pickup IDs are scoped to their room.
    await pool.query("UPDATE users SET room_id='other' WHERE player_id='peer'");
    env.world.livePlayerPositions.set('peer',{x:27,y:18,roomId:'other'});
    env.world.SpawnedItems.set('other',[original]);
    assert.equal((await f.collect('s2')).status,200);
    assert.deepEqual((await pool.query('SELECT room_id FROM pickup_receipts ORDER BY room_id'))[0],
        [{room_id:'meadow'},{room_id:'other'}]);
});
