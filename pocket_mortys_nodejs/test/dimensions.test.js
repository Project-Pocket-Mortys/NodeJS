'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const env = require('./fixture').setupServer({growth:true});
process.env.PM_NODE_DIMENSIONS = 'quests-v1';
const sql = async (...args)=>(await env.pool.query(...args))[0];
async function post(path,fields={},session_id='s') {
    const response = await fetch(env.origin+'/session/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...fields})});
    return {status:response.status,body:await response.json()};
}
const item = item_id=>post('dispense-item',{item_id});
const complete = dimension_id=>post('dimensions/dispense-dimension-ftue-rewards',{dimension_id});
const check = async (dimension_id,s)=>(await post('dimensions/check-if-dimension-ftue-rewards-dispensed',
    {dimension_id},s)).body.hasFTUERewardsBeenDispensed;
const world = id=>sql('UPDATE room_ids SET world_id=?',[String(id)]);
beforeEach(async ()=>{
    env.battles.clear();
    for (const table of ['room_ids','owned_items','owned_avatars','users']) await sql('DELETE FROM '+table);
    await sql("INSERT INTO users(secret,session_id,player_id,room_id,state,level,coupons,player_avatar_id) VALUES "+
        "('fixture','s','p','room','WORLD',15,7,'AvatarRickDefault'),('other','t','q','room','WORLD',15,0,'AvatarRickDefault')");
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('room','5','1')");
    await sql("INSERT INTO owned_avatars(player_id,player_avatar_id) VALUES ('p',?)",[JSON.stringify(['AvatarRickDefault'])]);
});

test('seven owned dimensions, strict identifiers and no purchase debit',async ()=>{
    assert.equal((await post('dimensions/query',{},'unknown')).status,401);
    const flags = (await post('dimensions/query')).body;
    assert.equal(Object.keys(flags).length,7);
    for (let id=1;id<=7;id++) {
        assert.equal(flags['dimension_'+id+'_owned'],true);
        assert.equal(await check(id),false);
        assert.equal((await post('dimensions/buy',{dimension_to_buy_id:id})).body.error.code,'PLAYER_ALREADY_OWNS_DIMENSION');
    }
    assert.equal((await complete(1)).status,400);
    assert.equal((await complete('5')).status,400);
    assert.equal((await post('dimensions/buy',{dimension_to_buy_id:8})).status,400);
    assert.equal((await item('ItemMortyChip')).status,400);
    assert.equal((await sql("SELECT coupons FROM users WHERE player_id='p'"))[0].coupons,7);
});

for (const [id,level,items,avatar] of [
    [5,5,['ItemDragonsTear','ItemDragonsSweat'],'AvatarFrank'],
    [6,10,[],'AvatarDrXenonBloom'],
    [7,15,['ItemSentientSwitchblade','ItemWristMountedMatterScanner'],'AvatarBethTheDestroyer']
]) test('world '+id+' checks level, order, account isolation and concurrent completion',async ()=>{
    assert.deepEqual(await buy(avatar),{status:409,body:{error:{code:'INVALID_PLAYER_AVATAR'}}});
    assert.equal((await select(avatar)).status,409);
    const begin = ()=>items.length?item(items[0]):complete(id);
    await world(1);
    assert.equal((await begin()).status,409);
    await world(id);
    await sql('UPDATE users SET level=?',[level-1]);
    assert.equal((await begin()).status,409);
    await sql('UPDATE users SET level=?',[level]);
    env.battles.set('fight',{player_id:'p',state:'ACTIVE'});
    assert.equal((await begin()).status,409);
    env.battles.clear();
    if (items.length) {
        assert.equal((await item(items[1])).status,409);
        assert.equal((await complete(id)).status,409);
        for (const name of items) {
            const replies = await Promise.all([item(name),item(name)]);
            for (const r of replies) assert.deepEqual(r,{status:200,body:{item_id:name}});
        }
    }
    const replies = await Promise.all([complete(id),complete(id)]);
    assert.ok(replies.every(r=>r.status===200));
    assert.deepEqual(replies.flatMap(r=>r.body.rewards),[{id:avatar,amount:1,amount_received:1,type:'AVATAR',player_avatar_id:avatar}]);
    assert.equal(await check(id),true);
    assert.equal(await check(id,'t'),false);
    const profile = (await post('player-details')).body;
    assert.equal(profile.player_avatar_id,'AvatarRickDefault');
    assert.deepEqual(profile.owned_avatars.map(r=>r.player_avatar_id),['AvatarRickDefault',avatar]);
    assert.deepEqual(await select(avatar),{status:200,body:{success:true}});
    assert.equal((await post('player-details')).body.player_avatar_id,avatar);
    assert.deepEqual((await complete(id)).body,{rewards:[]});
    assert.equal((await post('player-details')).body.player_avatar_id,avatar);
    assert.deepEqual(profile.owned_items.map(r=>[r.item_id,r.quantity]).sort(),items.map(name=>[name,1]).sort());
});

for (const [id,invalid,items] of [
    [5,'0',['ItemDragonsTear','ItemDragonsSweat']],
    [6,'null',[]],
    [7,' ',['ItemSentientSwitchblade','ItemWristMountedMatterScanner']]
]) test('disconnected room cannot grant world '+id+' quest items or first-visit rewards',async ()=>{
    const place=async room=>{
        await sql('UPDATE users SET room_id=? WHERE player_id=?',[room,'p']);
        await sql('UPDATE room_ids SET room_id=?,world_id=?',[room,String(id)]);
    };
    await place(invalid);
    if (items.length) {
        assert.equal((await item(items[0])).status,409);
        assert.deepEqual(await sql('SELECT item_id FROM owned_items'),[]);
        await place('room');
        for (const name of items) assert.equal((await item(name)).status,200);
        await place(invalid);
    }
    assert.equal((await complete(id)).status,409);
    assert.equal(await check(id),false);
    const profile=(await post('player-details')).body;
    assert.deepEqual(profile.owned_avatars.map(a=>a.player_avatar_id),['AvatarRickDefault']);
    await place('room');
    assert.equal((await complete(id)).body.rewards.length,1);
    assert.equal(await check(id),true);
    await place(invalid);
    assert.deepEqual((await complete(id)).body,{rewards:[]});
});

test('existing items recover a prefix and prior avatar ownership still needs completion',async ()=>{
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemDragonsTear',3)");
    await sql('UPDATE owned_avatars SET player_avatar_id=?',[JSON.stringify(['AvatarRickDefault','AvatarFrank'])]);
    assert.equal((await select('AvatarFrank')).status,200);
    assert.equal((await buy('AvatarFrank')).status,200);
    assert.equal(await check(5),false);
    assert.equal((await item('ItemDragonsSweat')).status,200);
    assert.deepEqual((await complete(5)).body,{rewards:[]});
    assert.equal(await check(5),true);
    assert.equal((await sql("SELECT quantity FROM owned_items WHERE item_id='ItemDragonsTear'"))[0].quantity,3);
    await sql("UPDATE owned_items SET quantity=0 WHERE item_id='ItemDragonsSweat'");
    assert.equal((await item('ItemDragonsSweat')).status,409);
});

test('unreadable or duplicate save rows reject and late failures roll back inventory and avatar',async ()=>{
    await sql("CREATE TRIGGER reject_step BEFORE UPDATE ON dimension_progress FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await item('ItemDragonsTear')).status,500);
        assert.deepEqual(await sql('SELECT * FROM owned_items'),[]);
        await world(6);
        assert.equal((await complete(6)).status,500);
        assert.equal(await check(6),false);
        assert.deepEqual(JSON.parse((await sql('SELECT player_avatar_id FROM owned_avatars'))[0].player_avatar_id),['AvatarRickDefault']);
    } finally { await sql('DROP TRIGGER reject_step'); }
    await sql("UPDATE owned_avatars SET player_avatar_id='{}'");
    assert.equal((await complete(6)).status,409);
    await sql("UPDATE owned_avatars SET player_avatar_id='[]'");
    await sql("INSERT INTO owned_avatars(player_id,player_avatar_id) VALUES ('p','[]')");
    assert.equal((await complete(6)).status,409);
    assert.equal(await check(6),false);
});

const select = (player_avatar_id,session)=>post('player-avatar/set-active',{player_avatar_id},session);
const buy = (player_avatar_id,session)=>post('player-avatar/buy',{player_avatar_id,price:5000,player_id:'q'},session);
const snapshot = ()=>Promise.all(['users','owned_avatars','dimension_progress'].map(t=>sql('SELECT * FROM '+t+' ORDER BY 1')));
test('selection requires exact ownership and grants require a catalog ID',async ()=>{
    const before=await snapshot();
    assert.deepEqual(await select('AvatarRickGreaser'),{status:409,body:{error:{code:'PLAYER_AVATAR_NOT_OWNED'}}});
    for (const call of [select,buy]) {
        assert.equal((await call('AvatarRickDefault','invalid')).status,401);
        for (const id of ['avatarrickdefault','AvatarMadeUp',['AvatarRickDefault'],'']) {
            assert.deepEqual(await call(id),{status:400,body:{error:{code:'PLAYER_AVATAR_ID_INVALID'}}});
        }
    }
    assert.deepEqual(await snapshot(),before);
});
test('free avatar receipts preserve balances, survive concurrent grants and reload once per ID',async ()=>{
    await sql("UPDATE users SET coins=734 WHERE player_id='p'");
    const ids=['AvatarRickGreaser','AvatarRickKarate','AvatarRickGreaser'];
    const replies=await Promise.all(ids.map(id=>buy(id)));
    for (const [index,response] of replies.entries()) {
        assert.deepEqual(response,{status:200,body:{coins:734,coupons:7,coins_deducted:0,
            result:{type:'AVATAR',player_avatar_id:ids[index]}}});
    }
    const profile=(await post('player-details')).body;
    assert.deepEqual(profile.owned_avatars.map(r=>r.player_avatar_id).sort(),['AvatarRickDefault','AvatarRickGreaser','AvatarRickKarate']);
    assert.ok(ids.includes(profile.player_avatar_id));
    assert.deepEqual([profile.coins,profile.coupons],[734,7]);
    assert.equal((await select('AvatarRickGreaser','t')).status,409);
    assert.equal((await select('AvatarRickDefault')).status,200);
    assert.equal((await post('player-details')).body.player_avatar_id,'AvatarRickDefault');
});
test('quest grants and avatar selections serialize without losing ownership or changing quest credit',async ()=>{
    await world(6);
    const [quest,grant]=await Promise.all([complete(6),buy('AvatarRickGreaser')]);
    assert.equal(quest.status,200);
    assert.equal(grant.status,200);
    const profile=(await post('player-details')).body;
    assert.equal(profile.player_avatar_id,'AvatarRickGreaser');
    assert.deepEqual(profile.owned_avatars.map(r=>r.player_avatar_id).sort(),['AvatarDrXenonBloom','AvatarRickDefault','AvatarRickGreaser']);
    assert.deepEqual((await complete(6)).body,{rewards:[]});
});
test('a late selection failure restores ownership and malformed inventories remain untouched',async ()=>{
    const before=await snapshot();
    await sql("CREATE TRIGGER reject_select BEFORE UPDATE ON users FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await buy('AvatarRickGreaser')).status,500); }
    finally { await sql('DROP TRIGGER reject_select'); }
    assert.deepEqual(await snapshot(),before);
    for (const value of ['{}','invalid','["AvatarRickDefault","AvatarRickDefault"]']) {
        await sql('UPDATE owned_avatars SET player_avatar_id=?',[value]);
        const prior=await snapshot();
        assert.equal((await buy('AvatarRickKarate')).status,409);
        assert.equal((await select('AvatarRickDefault')).status,409);
        assert.deepEqual(await snapshot(),prior);
    }
});

test('quest rooms enforce each advertised minimum on the saved trainer level',async ()=>{
    const {randomUUID} = require('node:crypto');
    const player = randomUUID(),session = randomUUID();
    await sql("UPDATE users SET player_id=?,session_id=? WHERE player_id='p'",[player,session]);
    for (const [index,min] of [1,5,15,30,5,10,15].entries()) {
        const world_id = String(index+1);
        await world(world_id);
        await sql("UPDATE users SET level=?,room_id=NULL,state=NULL WHERE player_id=?",[min-1,player]);
        const denied = await post('join-room',{world_id,level:100},session);
        assert.equal(denied.status,409,world_id);
        assert.deepEqual(await sql("SELECT room_id,state FROM users WHERE player_id=?",[player]),[{room_id:null,state:null}]);
        await sql("UPDATE users SET level=? WHERE player_id=?",[min,player]);
        const entered = await post('join-room',{world_id},session);
        assert.equal(entered.status,200,world_id);
        assert.equal(entered.body.world_id,world_id);
    }
});

const migrate = (player_avatar_ids,session)=>post('player-avatar/migrate',{player_avatar_ids,player_id:'q'},session);
const rowsFor = ids=>ids.map(player_avatar_id=>({player_avatar_id}));
test('avatar migration merges missing entries once without selecting or charging',async ()=>{
    const ids = ['AvatarRickKarate','AvatarRickGreaser'];
    const result = {status:200,body:rowsFor(ids)};
    assert.deepEqual(await Promise.all([migrate(ids),migrate(ids)]),[result,result]);
    const profile = (await post('player-details')).body;
    assert.deepEqual(profile.owned_avatars,rowsFor(['AvatarRickDefault',...ids]));
    assert.equal(profile.player_avatar_id,'AvatarRickDefault');
    assert.equal(profile.coupons,7);
    assert.deepEqual(await sql("SELECT * FROM owned_avatars WHERE player_id='q'"),[]);
    assert.equal((await select(ids[0])).status,200);
    assert.deepEqual(await migrate(ids),result);
    assert.equal((await post('player-details')).body.player_avatar_id,ids[0]);
});
test('avatar migration rejects invalid lists and rolls back failed writes',async ()=>{
    const before = await snapshot();
    assert.equal((await migrate(['AvatarRickKarate'],'missing')).status,401);
    for (const ids of [null,'AvatarRickKarate',[],['AvatarRickKarate','AvatarMadeUp'],['AvatarRickKarate','AvatarRickKarate']]) {
        const result = await migrate(ids);
        assert.equal(result.status,400);
        assert.equal(result.body.error.code,ids?.length===0?'PLAYER_AVATAR_IDS_LENGTH':'PLAYER_AVATAR_IDS_INVALID');
    }
    await sql("CREATE TRIGGER fail_migration BEFORE UPDATE ON owned_avatars FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await migrate(['AvatarRickKarate','AvatarRickGreaser'])).status,500); }
    finally { await sql('DROP TRIGGER fail_migration'); }
    assert.deepEqual(await snapshot(),before);
});
test('avatar migration and first-visit grant preserve both sets of ownership',async ()=>{
    await world(6);
    const [grant,imported] = await Promise.all([complete(6),migrate(['AvatarRickKarate'])]);
    assert.equal(grant.status,200);
    assert.deepEqual(imported,{status:200,body:rowsFor(['AvatarRickKarate'])});
    assert.equal(await check(6),true);
    assert.deepEqual((await post('player-details')).body.owned_avatars.map(a=>a.player_avatar_id).sort(),
        ['AvatarDrXenonBloom','AvatarRickDefault','AvatarRickKarate']);
});

test('avatar migration accepts the complete catalog without marking dimension quests complete',async ()=>{
    const ids = require('../lib/avatars.json');
    const oversized = await migrate([...ids,ids[0]]);
    assert.deepEqual(oversized,{status:400,body:{error:{code:'PLAYER_AVATAR_IDS_LENGTH'}}});
    assert.deepEqual(await migrate(ids),{status:200,body:rowsFor(ids)});
    for (const id of [5,6,7]) assert.equal(await check(id),false);
    await world(6);
    assert.deepEqual((await complete(6)).body.rewards,[]);
    assert.equal(await check(6),true);
    const profile = (await post('player-details')).body;
    assert.deepEqual(profile.owned_avatars.map(row=>row.player_avatar_id).sort(),[...ids].sort());
    assert.equal(profile.player_avatar_id,'AvatarRickDefault');
});

for (const mode of ['commit','rollback','outage']) test('first visit avatar confirmation after '+mode,async t=>{
    await world(6);
    require('./commit-fault')(t,mode!=='rollback',mode==='outage'?env.pool:null);
    const response = await complete(6);
    assert.equal(response.status,mode==='commit'?200:500);
    const avatar='AvatarDrXenonBloom';
    const grant={rewards:[{id:avatar,amount:1,amount_received:1,type:'AVATAR',player_avatar_id:avatar}]};
    if (mode==='commit') assert.deepEqual(response.body,grant);
    else assert.equal(response.body.rewards,undefined);
    assert.equal(await check(6),mode!=='rollback');
    if (mode==='rollback') {
        assert.deepEqual(await sql('SELECT * FROM dimension_progress'),[]);
        assert.deepEqual((await complete(6)).body,grant);
    }
    const [receipt]=await sql('SELECT completion_receipt FROM dimension_progress');
    assert.match(receipt.completion_receipt,/^[0-9a-f-]{36}$/);
    assert.deepEqual((await complete(6)).body,{rewards:[]});
    assert.deepEqual(await sql('SELECT completion_receipt FROM dimension_progress'),[receipt]);
    const profile=(await post('player-details')).body;
    assert.equal(profile.owned_avatars.filter(m=>m.player_avatar_id===avatar).length,1);
    assert.equal(profile.player_avatar_id,'AvatarRickDefault');
    assert.equal(await check(6,'t'),false);
});

for (const id of [5,7]) for (const mode of ['commit','rollback','outage'])
test('quest item recovery for world '+id+' after '+mode,async t=>{
    await world(id);
    const [first,second]=id===5 ? ['ItemDragonsTear','ItemDragonsSweat'] :
        ['ItemSentientSwitchblade','ItemWristMountedMatterScanner'];
    assert.equal((await item(first)).status,200);
    require('./commit-fault')(t,mode!=='rollback',mode==='outage'?env.pool:null);
    const result=await item(second);
    const ok={status:200,body:{item_id:second}};
    if (mode==='commit') assert.deepEqual(result,ok);
    else assert.equal(result.status,500);
    assert.deepEqual(await sql('SELECT step FROM dimension_progress'),[{step:mode==='rollback'?1:2}]);
    if (mode==='rollback') assert.deepEqual(await sql('SELECT item_id FROM owned_items'),[{item_id:first}]);
    assert.deepEqual(await item(second),ok);
    assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items ORDER BY id'),
        [{item_id:first,quantity:1},{item_id:second,quantity:1}]);
    assert.equal(await check(id),false);
    assert.equal((await complete(id)).body.rewards.length,1);
    assert.deepEqual((await complete(id)).body,{rewards:[]});
});

test('quest item recovery requires the checkpoint even with prior stock',async t=>{
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemDragonsTear',3)");
    require('./commit-fault')(t,false);
    assert.equal((await item('ItemDragonsTear')).status,500);
    assert.deepEqual(await sql('SELECT * FROM dimension_progress'),[]);
    assert.equal((await item('ItemDragonsTear')).status,200);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:3}]);
});

test('quest item recovery cannot confirm a replacement stack with the same name',async t=>{
    const challenges=require('../lib/challenges');
    const commit=challenges.commit;
    t.mock.method(challenges,'commit',async (db,...args)=>{
        const save=db.commit.bind(db);
        t.mock.method(db,'commit',async()=>{
            await save();
            await sql("UPDATE owned_items SET id=id+100 WHERE player_id='p' AND item_id='ItemDragonsTear'");
            throw new Error('Lost acknowledgement');
        },{times:1});
        return commit(db,...args);
    },{times:1});
    assert.equal((await item('ItemDragonsTear')).status,500);
    assert.deepEqual(await item('ItemDragonsTear'),{status:200,body:{item_id:'ItemDragonsTear'}});
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1}]);
});

for (const [id,first,second] of [
    [5,'ItemDragonsTear','ItemDragonsSweat'],
    [7,'ItemSentientSwitchblade','ItemWristMountedMatterScanner']
]) test('legacy inventory restores both checkpoints on first callback in world '+id,async ()=>{
    await world(id);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p',?,2),('p',?,1)",[first,second]);
    assert.deepEqual(await item(first),{status:200,body:{item_id:first}});
    assert.equal(await check(id),false);
    assert.deepEqual(await sql("SELECT quantity FROM owned_items WHERE player_id='p' ORDER BY id"),
        [{quantity:2},{quantity:1}]);
    await sql("DELETE FROM owned_items WHERE player_id='p' AND item_id=?",[second]);
    assert.equal((await item(second)).status,409);
    assert.deepEqual(await sql('SELECT step FROM dimension_progress'),[{step:2}]);
    assert.deepEqual(await sql('SELECT item_id FROM owned_items'),[{item_id:first}]);
    assert.equal((await complete(id)).body.rewards.length,1);
    await world(1);
    await sql("UPDATE users SET session_id='fresh' WHERE player_id='p'");
    assert.equal(await check(id,'fresh'),true);
    assert.equal(await check(id,'t'),false);
    assert.deepEqual(await post('dimensions/dispense-dimension-ftue-rewards',{dimension_id:id},'fresh'),
        {status:200,body:{rewards:[]}});
});

for (const change of ['reassigned','removed','duplicated','rerouted']) {
    test('quest transfer rejects a room '+change+' after lookup and retries from the prior world',async t=>{
        const {randomUUID}=require('node:crypto');
        const player=randomUUID(),session=randomUUID();
        await sql("UPDATE users SET player_id=?,session_id=?,level=5 WHERE player_id='p'",[player,session]);
        await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('target','2','1')");
        const execute=env.pool.execute.bind(env.pool);
        let changed=false;
        t.mock.method(env.pool,'execute',async (statement,...args)=>{
            const rows=await execute(statement,...args);
            if (!changed && statement.includes('room_udp_host') && statement.trimStart().startsWith('SELECT')) {
                changed=true;
                if (change==='removed') await sql("DELETE FROM room_ids WHERE room_id='target'");
                if (change==='reassigned') await sql("UPDATE room_ids SET world_id='4' WHERE room_id='target'");
                if (change==='duplicated') await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('TARGET','4','1')");
                if (change==='rerouted') await sql("UPDATE room_ids SET room_udp_port='13004' WHERE room_id='target'");
            }
            return rows;
        });
        const join=()=>post('join-room',{world_id:'2'},session);
        const denied=await join();
        assert.equal(changed,true);
        assert.equal(denied.status,409);
        const saved=()=>sql('SELECT room_id,state,level,coupons FROM users WHERE player_id=?',[player]);
        assert.deepEqual(await saved(),[{room_id:'room',state:'WORLD',level:5,coupons:7}]);
        await sql("DELETE FROM room_ids WHERE room_id='target'");
        await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('target','2','1')");
        assert.equal((await join()).status,200);
        assert.deepEqual(await saved(),[{room_id:'target',state:'WORLD',level:5,coupons:7}]);
    });
}

for (const grant of ['scanner','avatar']) test('Froopyland '+grant+' rolls back on a late room conflict and retries once',async t=>{
    await world(7);
    const blade='ItemSentientSwitchblade',scanner='ItemWristMountedMatterScanner';
    assert.equal((await item(blade)).status,200);
    if (grant==='avatar') assert.equal((await item(scanner)).status,200);
    const claim=()=>grant==='scanner' ? item(scanner) : complete(7);
    const snapshot=async ()=>({
        progress:await sql('SELECT d.* FROM dimension_progress d JOIN users u ON u.id=d.user_id WHERE u.player_id=?',['p']),
        items:await sql('SELECT item_id,quantity FROM owned_items ORDER BY item_id'),
        avatars:await sql('SELECT player_avatar_id FROM owned_avatars')
    });
    const before=await snapshot();
    const db=await env.pool.getConnection();
    const execute=db.execute.bind(db);
    let changed=false;
    t.mock.method(db,'execute',async (statement,...args)=>{
        const result=await execute(statement,...args);
        // A second connection commits the ambiguity after the quest write.
        if (!changed && statement.startsWith('UPDATE dimension_progress SET step=')) {
            await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('ROOM','1','1')");
            changed=true;
        }
        return result;
    });
    t.mock.method(env.pool,'getConnection',async ()=>db,{times:1});
    const refused=await claim();
    assert.equal(changed,true);
    assert.deepEqual(refused,{status:409,body:{error:{code:'FAILED'}}});
    assert.deepEqual(await snapshot(),before);
    assert.equal(await check(7),false);
    await sql("DELETE FROM room_ids WHERE world_id='1'");
    const replies=await Promise.all([claim(),claim()]);
    assert.ok(replies.every(r=>r.status===200));
    assert.equal(await check(7),grant==='avatar');
    if (grant==='avatar') assert.deepEqual(replies.flatMap(r=>r.body.rewards.map(a=>a.id)),['AvatarBethTheDestroyer']);
    else assert.ok(replies.every(r=>r.body.item_id===scanner));
    assert.deepEqual((await snapshot()).items,[blade,scanner].map(item_id=>({item_id,quantity:1})));
});

test('Froopyland checks completion independently of local part and location progress',async t=>{
    const {openStream,until}=require('./stream');
    const {randomUUID}=require('node:crypto');
    const path='dimensions/check-if-dimension-ftue-rewards-dispensed';
    const fields={dimension_id:7};
    const stock=()=>sql("SELECT item_id,quantity FROM owned_items WHERE player_id='p' ORDER BY item_id");
    const progress=()=>sql('SELECT * FROM dimension_progress WHERE dimension_id=7');
    async function reconnect(expected,afterCheck){
        const login=await fetch(env.origin+'/user/login',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({secret:'fixture',consent_identifier:randomUUID()})});
        assert.equal(login.status,200);
        const url=new URL((await login.json()).session_url);
        const stream=await openStream(env,t,url.pathname+url.search);
        const {session_id}=stream.messages.find(([name])=>name==='session:start')[1];
        assert.deepEqual(await post(path,fields,session_id),{status:200,body:{hasFTUERewardsBeenDispensed:expected}});
        assert.equal(await check(7,'t'),false);
        if(afterCheck) await afterCheck(session_id);
        await stream.close();
        await until(()=>!env.world.activeSseConnections.has('p'));
    }
    await world(7);
    for(const name of ['ItemSentientSwitchblade','ItemWristMountedMatterScanner'])
        assert.equal((await item(name)).status,200);
    const inventory=await stock();
    const pending=await progress();
    assert.equal(pending[0].step,2);
    assert.equal(pending[0].completed_at,null);
    await reconnect(false,async session_id=>{
        assert.equal((await post(path,fields)).status,401);
        assert.deepEqual(await progress(),pending);
        // Return the fixture to its quest room before the final dialogue callback.
        await sql("UPDATE users SET room_id='room',state='WORLD' WHERE player_id='p'");
        const finish=await post('dimensions/dispense-dimension-ftue-rewards',fields,session_id);
        assert.equal(finish.status,200);
        assert.equal(finish.body.rewards[0].id,'AvatarBethTheDestroyer');
    });
    const done=await progress();
    assert.ok(done[0].completed_at);
    await reconnect(true);
    assert.deepEqual(await progress(),done);
    assert.deepEqual(await stock(),inventory);
});
