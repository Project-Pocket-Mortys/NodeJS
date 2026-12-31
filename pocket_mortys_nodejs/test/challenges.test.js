'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {periods,draw} = require('../lib/challenges');
const catalog = require('../lib/challenge-boards.json');
const env = require('./fixture').setupServer({growth:true,challenges:true});
const sql = async (...args) => (await env.pool.query(...args))[0];
let user_id,events;
beforeEach(async () => {
    for (const table of ['friend_list','owned_morties','mortydex','decks']) await sql('DELETE FROM '+table);
    await sql('DELETE FROM owned_items');
    await sql('DELETE FROM users');
    user_id = (await sql("INSERT INTO users(secret,session_id,player_id,level,coins,coupons,room_id) VALUES "+
        "('fixture','s','p',1,1000,5,'test'),('foreign','t','q',1,1000,5,'test')")).insertId;
    events = [];
    for (const id of ['p','q']) env.world.activeSseConnections.set(id,(name,data)=>events.push([id,name,data]));
});
async function post(path,fields={},session_id='s') {
    const response = await fetch(env.origin+'/session/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...fields})});
    return {status:response.status,body:await response.json()};
}
const list = () => post('challenge/list');
const buy = () => post('buy-item',{item_id:'ItemSerum'});
const claim = (challenge_id,session) => post('challenge/claim-reward',{challenge_id,reward_amount:999},session);
async function seed(template_id,progress,kind='daily',owner=user_id) {
    const challenge_id = randomUUID();
    const [{now}] = await sql('SELECT UNIX_TIMESTAMP() AS now');
    await sql('INSERT INTO challenge_assignments SET ?',{challenge_id,user_id:owner,template_id,progress,
        is_daily:Number(kind==='daily'),ends_at:periods(now)[kind],...catalog[kind].templates[template_id]});
    return challenge_id;
}

test('Sunday and Monday UTC boundaries and supported assignments',()=>{
    const monday = Date.parse('2026-12-28T00:00:00Z')/1000;
    assert.deepEqual(periods(monday-1),{daily:monday,weekly:monday});
    assert.deepEqual(periods(monday),{daily:monday+86400,weekly:monday+604800});
    for (let i=0;i<50;i++) for (const kind of ['daily','weekly']) {
        const rows = draw('p'+i,kind,monday,false,1,false,false);
        assert.equal(new Set(rows.map(r=>r.tag)).size,catalog[kind].limit);
        assert.ok(rows.every(r=>!['BattleCompleteArena','BattleWinArena','PlayerLevelUp','BattleCompletePvP','BattleWinPvP'].includes(r.tag)));
    }
});

test('authenticated concurrent draws persist nine private assignments and rotate expired rows',async ()=>{
    assert.equal((await post('challenge/list',{},'invalid')).status,401);
    const [a,b] = await Promise.all([list(),list()]);
    assert.equal(a.status,200);
    assert.deepEqual(a,b);
    assert.equal(a.body.length,9);
    assert.equal(a.body.filter(r=>r.is_daily).length,5);
    assert.ok(a.body.every(r=>r.progress===0 && r.cooldown_expires===null));
    // Android compares the parsed wall clock directly to DateTime.UtcNow.
    const saved=await sql('SELECT challenge_id,ends_at FROM challenge_assignments');
    for (const row of a.body) {
        const {ends_at}=saved.find(x=>x.challenge_id===row.challenge_id);
        assert.equal(row.end_time,new Date(ends_at*1000).toISOString().slice(0,-1));
    }
    const id = a.body[0].challenge_id;
    assert.equal((await claim(id)).status,409);
    await sql('UPDATE challenge_assignments SET progress=target,ends_at=1 WHERE is_daily=?',[a.body[0].is_daily]);
    assert.equal((await claim(id)).status,409);
    const fresh = (await list()).body;
    assert.equal(fresh.length,9);
    assert.ok(!fresh.some(r=>r.challenge_id===id));
});

test('shop completion alerts once and simultaneous claims pay only the owner once',async ()=>{
    const id = await seed('ChallengeItemPurchaseNumber',2);
    const weekly = await seed('ChallengeSpendGrind',4750,'weekly');
    assert.equal((await buy()).status,200);
    assert.equal((await buy()).status,200);
    assert.deepEqual(events,[['p','challenge:complete','[]']]);
    assert.equal((await post('player-details')).body.challenge_reward,true);
    assert.equal((await claim(id,'t')).status,404);
    const replies = await Promise.all([claim(id),claim(id)]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    const paid = replies.find(r=>r.status===200).body;
    assert.equal(paid.reward.quantity,700);
    assert.equal(paid.challenge_reward,true);
    assert.equal(paid.challenge.cooldown_expires,Date.parse(paid.challenge.end_time+'Z')/1000);
    assert.equal((await claim(weekly)).body.reward.quantity,7);
    assert.deepEqual(await sql("SELECT coins,coupons FROM users WHERE player_id='p'"),[{coins:700,coupons:7}]);
    assert.equal((await post('player-details')).body.challenge_reward,false);
});

test('mixed Android challenge claims retain board IDs and clear the pending flag on the last payout',async ()=>{
    await sql("UPDATE users SET coins=32106,coupons=124 WHERE player_id='p'");
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',1)");
    await seed('ChallengeItemPurchaseNumber',0);
    await seed('ChallengePvPComplete',0);
    await seed('ChallengeFightPitWin',1,'weekly');
    await seed('ChallengePvWMWin40',6,'weekly');
    await seed('ChallengeItemUseNumber40',34,'weekly');
    const claims=[
        [await seed('ChallengeSpendPremium',15,'weekly'),'COUPON',3,127,[32106,127,1]],
        [await seed('ChallengePvWMCatch',5),'COIN',750,32856,[32856,127,1]],
        [await seed('ChallengeItemUseNumber3',3),'ITEM',1,2,[32856,127,2]],
        [await seed('ChallengeEvolveMorty',1),'COIN',500,33356,[33356,127,2]]
    ];
    const board=async ()=>(await list()).body.sort((a,b)=>a.challenge_id.localeCompare(b.challenge_id));
    const expected=await board();
    assert.equal(expected.length,9);
    for (const [index,[id,type,amount,quantity,balances]] of claims.entries()) {
        const row=expected.find(c=>c.challenge_id===id);
        const pending=index<claims.length-1;
        const response=await claim(id);
        assert.equal(response.status,200);
        const {reward,challenge,challenge_reward}=response.body;
        assert.deepEqual([reward.type,reward.amount,reward.amount_received,reward.quantity],[type,amount,amount,quantity]);
        row.cooldown_expires=Date.parse(row.end_time+'Z')/1000;
        assert.deepEqual(challenge,row);
        assert.equal(challenge_reward,pending);
        assert.equal((await claim(id)).status,409);
        assert.deepEqual(await board(),expected);
        const profile=(await post('player-details')).body;
        assert.equal(profile.challenge_reward,pending);
        assert.deepEqual([profile.coins,profile.coupons,profile.owned_items.find(r=>r.item_id==='ItemSerum').quantity],balances);
    }
});

test('one storage upgrade completes weekly coupon spending without buying an item',async ()=>{
    const weekly = await seed('ChallengeSpendPremium',10,'weekly');
    const daily = await seed('ChallengeItemPurchaseNumber',2);
    const upgrade = ()=>post('morty/slots/buy');
    const attempts = await Promise.all([upgrade(),upgrade()]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,400]);
    assert.deepEqual(attempts.find(r=>r.status===200).body,{morty_slots:450,coupons:0});
    const board = (await list()).body;
    assert.equal(board.find(row=>row.challenge_id===weekly).progress,15);
    assert.equal(board.find(row=>row.challenge_id===daily).progress,2);
    assert.deepEqual(events,[['p','challenge:complete','[]']]);
    const profile = (await post('player-details')).body;
    assert.deepEqual([profile.morty_slots,profile.coupons,profile.challenge_reward],[450,0,true]);
    assert.equal((await claim(weekly,'t')).status,404);
    const claims = await Promise.all([claim(weekly),claim(weekly)]);
    assert.deepEqual(claims.map(r=>r.status).sort(),[200,409]);
    const saved = (await post('player-details')).body;
    assert.deepEqual([saved.morty_slots,saved.coupons,saved.challenge_reward],[450,3,false]);
});

test('storage upgrade rolls back with progress and stops credit at the slot cap',async ()=>{
    await seed('ChallengeSpendPremium',0,'weekly');
    await sql("UPDATE users SET morty_slots=650,coupons=10 WHERE player_id='p'");
    const upgrade = ()=>post('morty/slots/buy');
    const state = ()=>sql("SELECT morty_slots,coupons,progress FROM users JOIN challenge_assignments "+
        "ON users.id=user_id WHERE player_id='p' AND tag='SpendPremium'");
    await sql("CREATE TRIGGER reject_storage_progress BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await upgrade()).status,500);
        assert.deepEqual(await state(),[{morty_slots:650,coupons:10,progress:0}]);
        assert.deepEqual(await sql('SELECT * FROM shop_receipts'),[]);
    } finally { await sql('DROP TRIGGER reject_storage_progress'); }
    assert.equal((await upgrade()).status,200);
    assert.equal((await upgrade()).status,400);
    assert.deepEqual(await state(),[{morty_slots:750,coupons:5,progress:5}]);
    assert.deepEqual(events,[]);
});

test('deck expansion and weekly spend credit roll back together before a successful retry',async ()=>{
    await seed('ChallengeSpendPremium',5,'weekly');
    await seed('ChallengeItemPurchaseNumber',2);
    await sql("UPDATE users SET decks_owned=3,coupons=10 WHERE player_id='p'");
    const upgrade = ()=>post('decks/slots/buy');
    const wallet = ()=>sql("SELECT decks_owned,coupons FROM users WHERE player_id='p'");
    await sql("CREATE TRIGGER reject_deck_progress BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.deepEqual(await upgrade(),{status:500,body:{error:{code:'FAILED'}}});
        assert.deepEqual(await wallet(),[{decks_owned:3,coupons:10}]);
        assert.deepEqual(events,[]);
    } finally { await sql('DROP TRIGGER reject_deck_progress'); }
    assert.deepEqual(await upgrade(),{status:200,body:{deck_slots:4,coupons:0}});
    assert.deepEqual(await wallet(),[{decks_owned:4,coupons:0}]);
    assert.deepEqual(events,[['p','challenge:complete','[]']]);
    assert.deepEqual(await sql('SELECT progress FROM challenge_assignments ORDER BY is_daily'),[{progress:15},{progress:2}]);
    assert.equal((await upgrade()).body.error.code,'NOT_ENOUGH_COUPONS');
});

test('Shiny Potion activation is private and atomic with item use progress',async t=>{
    const use = (fields={})=>post('use-shiny-potion',fields);
    assert.equal((await use()).body.error.code,'SHINY_POTIONS_IN_MAINTENANCE_MODE');
    process.env.PM_NODE_SHINY_POTION='fixtures-v1';
    t.after(()=>{delete process.env.PM_NODE_SHINY_POTION;});
    await seed('ChallengeItemUseNumber3',2);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemShinyPotion',2)");
    assert.equal((await use({duration:10})).status,400);
    assert.equal((await use({session_id:'unknown'})).status,401);
    await sql("UPDATE users SET state='WORLD'");
    await sql("CREATE TRIGGER reject_potion BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await use()).status,500);
        assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:2}]);
        assert.deepEqual(await sql('SELECT * FROM shiny_potions'),[]);
        assert.deepEqual(events,[]);
    } finally { await sql('DROP TRIGGER reject_potion'); }
    assert.equal((await use()).body.quantity,1);
    assert.equal((await use()).body.error.code,'ALREADY_ACTIVE_SHINY_POTION');
    assert.deepEqual(events,[['p','challenge:complete','[]']]);
    await sql('UPDATE shiny_potions SET expires_at=UTC_TIMESTAMP(6)');
    assert.equal((await use()).body.quantity,0);
    assert.equal(events.length,1);
});

test('a full stack keeps the grant pending and a later retry credits exactly one',async ()=>{
    const id = await seed('ChallengeWildMorty',5);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',10)");
    assert.equal((await claim(id)).status,409);
    assert.deepEqual(await sql('SELECT * FROM ranked_payout_receipts'),[]);
    await sql('UPDATE owned_items SET quantity=0');
    assert.deepEqual((await claim(id)).body.reward,{type:'ITEM',item_id:'ItemSerum',amount:1,amount_received:1,quantity:1});
    assert.equal((await claim(id)).status,409);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1}]);
});

test('a late progress failure reverses stock and debit without notification',async ()=>{
    await seed('ChallengeItemPurchaseNumber',2);
    await sql("CREATE TRIGGER reject_progress BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await buy()).status,500);
        assert.deepEqual(await sql('SELECT progress FROM challenge_assignments'),[{progress:2}]);
        assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[]);
        assert.equal((await sql("SELECT coins FROM users WHERE player_id='p'"))[0].coins,1000);
        assert.deepEqual(events,[]);
    } finally { await sql('DROP TRIGGER reject_progress'); }
});

const invite = (session='s',player_id='q')=>post('friend/request',{player_id},session);
const respond = (approve,session='t',player_id='p')=>post('friend/response',{player_id,approve},session);
const progress = ()=>sql("SELECT progress FROM challenge_assignments WHERE tag='FriendAdd' ORDER BY user_id");
async function friendshipBoards() {
    const [{id}]=await sql("SELECT id FROM users WHERE player_id='q'");
    return [await seed('ChallengeFriend',0),await seed('ChallengeFriend',0,'daily',id)];
}
const removeFriend = (session='s',player_id='q')=>post('friend/remove',{player_id},session);
async function links(session) {
    const {body} = await post('friend/list',{},session);
    return [body.requests_sent,body.requests_received,body.friends].map(rows=>rows.map(row=>row.player_id));
}

test('friend removal cancels outgoing requests and cannot repeat a daily friendship reward',async ()=>{
    const [sender,recipient] = await friendshipBoards();
    assert.equal((await invite()).status,200);
    assert.deepEqual(await links('s'),[['q'],[],[]]);
    assert.deepEqual(await links('t'),[[],['p'],[]]);
    assert.deepEqual(await removeFriend(),{status:200,body:{success:true,message:'Friend removed successfully',removed_friend_id:'q'}});
    assert.equal((await respond(true)).status,400);
    assert.deepEqual(await progress(),[{progress:0},{progress:0}]);
    assert.deepEqual(events,[]);
    await invite();
    await respond(true);
    assert.deepEqual(await links('s'),[[],[],['q']]);
    assert.deepEqual(await links('t'),[[],[],['p']]);
    assert.equal((await claim(sender)).status,200);
    const results = await Promise.all([removeFriend(),removeFriend('t','p')]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,404]);
    for (const session of ['s','t']) assert.deepEqual(await links(session),[[],[],[]]);
    assert.equal((await invite('t','p')).status,200);
    assert.equal((await respond(true,'s','q')).status,200);
    assert.equal((await claim(sender)).status,409);
    assert.equal((await claim(recipient,'t')).status,200);
    assert.deepEqual(events.sort(),[['p','challenge:complete','[]'],['q','challenge:complete','[]']]);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:2},{quantity:2}]);
});

test('friend removal fails closed for foreign, ambiguous and failed deletes',async ()=>{
    await invite();
    await respond(true);
    await sql("INSERT INTO users(secret,session_id,player_id) VALUES ('neighbor','u','r')");
    assert.equal((await removeFriend('u','q')).status,404);
    assert.equal((await removeFriend('stale')).status,401);
    assert.equal((await removeFriend('s','p')).body.error.code,'PLAYER_ID_INVALID');
    assert.equal((await removeFriend('s',[])).status,400);
    await sql("CREATE TRIGGER fail_unfriend BEFORE DELETE ON friend_list FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await removeFriend()).status,500); }
    finally { await sql('DROP TRIGGER fail_unfriend'); }
    assert.deepEqual(await links('s'),[[],[],['q']]);
    const [{id,...row}] = await sql('SELECT * FROM friend_list');
    await sql('INSERT INTO friend_list SET ?',[row]);
    assert.equal((await removeFriend()).status,409);
    assert.equal((await sql('SELECT id FROM friend_list')).length,2);
});

test('friend refresh during approval never lists the same peer as pending and accepted',async t=>{
    assert.equal((await invite()).status,200);
    const acquire = env.pool.getConnection.bind(env.pool);
    let approved = false;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db = await acquire();
        const execute = db.execute.bind(db);
        t.mock.method(db,'execute',async (statement,args)=>{
            const result = await execute(statement,args);
            if (!approved && statement.includes('JOIN users p ON p.player_id = r.player_id_b')) {
                approved = true;
                assert.equal((await respond(true)).status,200);
            }
            return result;
        });
        return db;
    });
    assert.deepEqual(await links('s'),[['q'],[],[]]);
    assert.ok(approved);
    assert.deepEqual(await links('s'),[[],[],['q']]);
    assert.equal((await post('friend/list',{},'S')).status,401);
    await sql("INSERT INTO users(secret,session_id,player_id) VALUES ('copy','s','r')");
    assert.equal((await post('friend/list')).status,401);
});

test('daily draw can assign the approved friendship objective and approval draws for both players',async ()=>{
    const [{now}]=await sql('SELECT UNIX_TIMESTAMP() AS now');
    const players=[];
    for (let i=0;i<100 && players.length<2;i++) {
        const id='trainer'+i;
        if (draw(id,'daily',periods(now).daily,false).some(r=>r.tag==='FriendAdd')) players.push(id);
    }
    assert.equal(players.length,2);
    for (const [i,session] of ['s','t'].entries()) {
        await sql('UPDATE users SET player_id=? WHERE session_id=?',[players[i],session]);
    }
    assert.equal((await invite('s',players[1])).status,200);
    assert.deepEqual(await progress(),[]);
    assert.equal((await respond(true,'t',players[0])).status,200);
    assert.deepEqual(await progress(),[{progress:1},{progress:1}]);
    for (const session of ['s','t']) {
        const rows=(await post('challenge/list',{},session)).body;
        assert.equal(rows.length,9);
        assert.equal(rows.filter(r=>r.is_daily).length,5);
    }
});
test('only mutual friendship completes both boards with independent private alerts and claims',async ()=>{
    const [sender,recipient]=await friendshipBoards();
    assert.equal((await invite()).status,200);
    assert.equal((await respond(true,'s','q')).status,400);
    assert.equal((await respond(false)).status,200);
    assert.deepEqual(await progress(),[{progress:0},{progress:0}]);
    assert.deepEqual(events,[]);
    assert.equal((await invite()).status,200);
    const attempts=await Promise.all([respond(true),respond(true)]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,400]);
    assert.equal(attempts.find(r=>r.status===200).body,1);
    assert.deepEqual(await progress(),[{progress:1},{progress:1}]);
    assert.deepEqual(events.sort(),[['p','challenge:complete','[]'],['q','challenge:complete','[]']]);
    assert.equal((await claim(sender,'t')).status,404);
    assert.equal((await claim(sender)).body.reward.quantity,2);
    assert.equal((await claim(sender)).status,409);
    assert.equal((await claim(recipient,'t')).body.reward.quantity,2);
    assert.deepEqual(await sql('SELECT player_id,item_id,quantity FROM owned_items ORDER BY player_id'),
        ['p','q'].map(player_id=>({player_id,item_id:'ItemGreatSerum',quantity:2})));
});
test('failure writing second progress leaves both boards and invitation retryable',async ()=>{
    await friendshipBoards();
    assert.equal((await invite()).status,200);
    await sql("CREATE TRIGGER fail_friend BEFORE UPDATE ON challenge_assignments FOR EACH ROW BEGIN "+
        "IF NEW.user_id=(SELECT id FROM users WHERE player_id='q') THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try { assert.equal((await respond(true)).status,500); }
    finally { await sql('DROP TRIGGER fail_friend'); }
    assert.deepEqual(await sql('SELECT pending FROM friend_list'),[{pending:'true'}]);
    assert.deepEqual(await progress(),[{progress:0},{progress:0}]);
    assert.deepEqual(events,[]);
    assert.equal((await respond(true)).status,200);
    assert.deepEqual(await progress(),[{progress:1},{progress:1}]);
});
test('crossed invitations serialize and ambiguous historical pairs cannot award credit',async ()=>{
    const replies=await Promise.all([invite(),invite('t','p')]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,400]);
    const [row]=await sql('SELECT * FROM friend_list');
    const {id,...copy}=row;
    await sql('INSERT INTO friend_list SET ?',[copy]);
    assert.equal((await respond(true,row.player_id_b==='q'?'t':'s',row.player_id_a)).status,400);
    assert.deepEqual(await progress(),[]);
    assert.deepEqual(await sql('SELECT pending FROM friend_list'),[{pending:'true'},{pending:'true'}]);
});

test('two private completion streams, a silent neighbor and pending friendship payout after reconnect',async t=>{
    const {stream,until} = require('./stream');
    const [sender,recipient]=await friendshipBoards();
    await sql("INSERT INTO users(secret,session_id,player_id,room_id) VALUES ('neighbor','u','r','fixture')");
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('q','ItemGreatSerum',9)");
    const a=await stream(env,t,'s'), b=await stream(env,t,'t'), neighbor=await stream(env,t,'u');
    const completions=peer=>peer.messages.filter(([name])=>name==='challenge:complete');
    assert.equal((await invite()).status,200);
    assert.equal((await respond(true)).status,200);
    await until(()=>completions(a).length && completions(b).length);
    for (const peer of [a,b]) assert.deepEqual(completions(peer),[['challenge:complete',[]]]);
    assert.equal((await claim(sender)).status,200);
    assert.equal((await claim(recipient,'t')).status,409);
    const reconnect=await stream(env,t,'t');
    assert.equal((await post('player-details',{},'t')).body.challenge_reward,true);
    assert.equal((await post('player-details')).body.challenge_reward,false);
    assert.deepEqual(completions(reconnect),[]);
    await sql("UPDATE owned_items SET quantity=8 WHERE player_id='q' AND item_id='ItemGreatSerum'");
    assert.equal((await claim(recipient,'t')).body.reward.quantity,10);
    assert.equal((await post('player-details',{},'t')).body.challenge_reward,false);
    await stream(env,t,'u');
    await neighbor.done;
    assert.deepEqual(completions(neighbor),[]);
});

async function addScruffy() {
    const inputs=require('../lib/growth').initial('MortyScruffy');
    const enemy=require('../lib/wild-combat').generate('MortyScruffy','Normal',5,inputs);
    return (await require('../lib/store-morty')(env.pool,{player_id:'p'},enemy,inputs)).row.owned_morty_id;
}
async function failCredit(action) {
    await sql("CREATE TRIGGER reject_progress BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await action()).status,500); }
    finally { await sql('DROP TRIGGER reject_progress'); }
    assert.deepEqual(events,[]);
}

test('half restores count only effective uses toward weekly completion with odd HP and AP',async ()=>{
    const weekly=await seed('ChallengeItemUseNumber40',36,'weekly');
    const owned_morty_id=randomUUID();
    const attacks=['Upbeat','StarGaze','ArtsyFartsy','Sparkle'].map((name,position)=>({
        attack_id:'Attack'+name,position,pp:position===3?9:0,pp_stat:[10,15,5,10][position]
    }));
    await sql("UPDATE users SET state='OCCUPIED' WHERE player_id='p'");
    await sql("INSERT INTO owned_morties SET ?",{owned_morty_id,player_id:'p',morty_id:'MortyBirdingMan',
        hp:0,hp_stat:23,level:6,variant:'Normal',attacks_array:JSON.stringify(attacks)});
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemHalzinger',2),('p','ItemPlutonicRock',4)");
    const revive=()=>post('use-item',{owned_morty_id,item_id:'ItemHalzinger'});
    const rock=()=>post('use-item',{owned_morty_id,item_id:'ItemPlutonicRock'});
    assert.equal((await rock()).status,409);
    assert.equal((await revive()).body.owned_morties[0].hp,11);
    assert.equal((await revive()).status,409);
    for (const pp of [[5,7,2,10],[10,14,4,10],[10,15,5,10]]) {
        assert.deepEqual(events,[]);
        const result=await rock();
        assert.equal(result.status,200);
        assert.deepEqual(result.body.owned_morties[0].owned_attacks.map(a=>a.pp),pp);
    }
    assert.equal((await rock()).status,409);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1},{quantity:1}]);
    assert.deepEqual(await sql('SELECT progress FROM challenge_assignments WHERE challenge_id=?',[weekly]),[{progress:40}]);
    assert.deepEqual(events,[['p','challenge:complete','[]']]);

    const attempts=await Promise.all([claim(weekly),claim(weekly)]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
    const {reward,challenge}=attempts.find(r=>r.status===200).body;
    assert.deepEqual([reward.type,reward.amount,reward.amount_received,reward.quantity],['ITEM',2,2,2]);
    assert.equal(challenge.cooldown_expires,Date.parse(challenge.end_time+'Z')/1000);
    const profile=(await post('player-details')).body;
    const stock=item=>profile.owned_items.find(row=>row.item_id===item).quantity;
    assert.equal(stock('ItemPurePlutonicRock'),2);
    assert.equal(stock('ItemPlutonicRock'),1);
    assert.deepEqual((await list()).body.find(row=>row.challenge_id===weekly),challenge);
});

test('one successful heal advances both periods once and late credit failure restores HP and stock',async ()=>{
    const daily=await seed('ChallengeItemUseNumber3',2);
    const weekly=await seed('ChallengeItemUseNumber40',39,'weekly');
    const owned_morty_id=await addScruffy();
    await sql("UPDATE users SET state='WORLD' WHERE player_id='p'");
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',2)");
    const use=()=>post('use-item',{owned_morty_id,item_id:'ItemSerum'});
    const counts=()=>sql('SELECT progress FROM challenge_assignments ORDER BY is_daily DESC');
    assert.equal((await use()).status,409);
    await sql('UPDATE owned_morties SET hp=hp_stat-1');
    await failCredit(use);
    assert.deepEqual(await counts(),[{progress:2},{progress:39}]);
    assert.deepEqual(await sql('SELECT hp_stat-hp AS damage FROM owned_morties'),[{damage:1}]);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:2}]);
    const attempts=await Promise.all([use(),use()]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(await counts(),[{progress:3},{progress:40}]);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1}]);
    assert.deepEqual(events,[['p','challenge:complete','[]']]);
    assert.equal((await claim(daily)).body.reward.quantity,2);
    assert.equal((await claim(weekly)).status,200);
});
test('only a committed species change counts and failed challenge credit restores donor and growth',async ()=>{
    const objective=await seed('ChallengeEvolveMorty',0);
    const target=await addScruffy(), first=await addScruffy(), second=await addScruffy(), last=await addScruffy();
    await sql("UPDATE users SET state='WORLD',active_deck_id=0 WHERE player_id='p'");
    await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES ('p',0,?)",[JSON.stringify([target,last])]);
    const absorb=(...ids)=>post('owned_morties/absorb',{owned_morty_id:target,absorb_owned_morty_ids:ids});
    assert.equal((await absorb(first,second)).body.modified.evolution_points,2);
    assert.deepEqual(await sql('SELECT progress FROM challenge_assignments'),[{progress:0}]);
    const snapshot=()=>Promise.all(['owned_morties','decks','morty_growth','mortydex','challenge_assignments']
        .map(table=>sql('SELECT * FROM '+table+' ORDER BY 1')));
    const before=await snapshot();
    await failCredit(()=>absorb(last));
    assert.deepEqual(await snapshot(),before);
    const evolved=(await absorb(last)).body.created;
    assert.equal(evolved.morty_id,'MortyUnkempt');
    assert.equal((await absorb(last)).status,404);
    assert.deepEqual(await sql('SELECT challenge_id,progress FROM challenge_assignments WHERE progress>0'),
        [{challenge_id:objective,progress:1}]);
    assert.deepEqual(events,[['p','challenge:complete','[]']]);
    assert.equal((await claim(objective)).body.reward.quantity,1500);
    assert.equal((await claim(objective)).status,409);
});

test('profile reads one committed wallet, item stack and challenge state during purchase and claim',async t=>{
    const id = await seed('ChallengeItemPurchaseNumber',2);
    // Complete a real HTTP write after MariaDB has returned the account row,
    // before the profile handler can issue any inventory or challenge queries.
    let interleave;
    function intercept(db) {
        const execute = db.execute.bind(db);
        t.mock.method(db,'execute',async (statement,params)=>{
            const result = await execute(statement,params);
            if (interleave && /FROM users WHERE session_id\s*=/.test(statement)) {
                const write = interleave;
                interleave = null;
                await write();
            }
            return result;
        });
    }
    intercept(env.pool);
    const acquire = env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db = await acquire();
        intercept(db);
        return db;
    });
    async function snapshot(write) {
        interleave = write;
        const {status,body} = await post('player-details');
        assert.ok(!interleave);
        assert.equal(status,200);
        return [body.coins,body.owned_items,body.challenge_reward];
    }
    const serum = [{item_id:'ItemSerum',quantity:1}];
    assert.deepEqual(await snapshot(async ()=>assert.equal((await buy()).status,200)),[1000,[],false]);
    assert.deepEqual(await snapshot(async ()=>assert.equal((await claim(id)).status,200)),[750,serum,true]);
    assert.deepEqual(await snapshot(),[950,serum,false]);
});

for (const [kind,template] of [['daily','ChallengeCraft'],['daily','ChallengeItemPurchaseNumber'],['weekly','ChallengeSpendGrind']])
test(template+' rolls back a reward crossing UTC reset and rotates the board',async t=>{
    const {target} = catalog[kind].templates[template];
    const id = await seed(template,target,kind);
    const [{ends_at}] = await sql('SELECT ends_at FROM challenge_assignments WHERE challenge_id=?',[id]);
    // Hold a single session clock across sequential HTTP requests, including the retry.
    const db = await env.pool.getConnection();
    const acquire = t.mock.method(env.pool,'getConnection',async ()=>db);
    const release = t.mock.method(db,'release',()=>{});
    const execute = db.execute.bind(db);
    let staged = false;
    try {
        await db.query('SET timestamp=?',[ends_at-1]);
        t.mock.method(db,'execute',async (statement,params)=>{
            const result = await execute(statement,params);
            if (/^(INSERT INTO owned_items|UPDATE users SET (coins|coupons)=)/.test(statement)) {
                staged = result[0].affectedRows===1;
                await db.query('SET timestamp=?',[ends_at]);
            }
            return result;
        });
        const response = await claim(id);
        assert.ok(staged);
        assert.deepEqual(response,{status:409,body:{error:{code:'FAILED'}}});
        assert.equal((await claim(id)).status,409);
        const next = await list();
        assert.equal(next.status,200);
        assert.equal(next.body.length,9);
        assert.ok(next.body.every(row=>row.challenge_id!==id && row.progress===0));
        assert.deepEqual(events,[]);
    } finally {
        acquire.mock.restore();
        release.mock.restore();
        db.destroy();
    }
    assert.deepEqual(await sql('SELECT claimed_at,progress FROM challenge_assignments WHERE challenge_id=?',[id]),
        [{claimed_at:null,progress:target}]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users WHERE id=?',[user_id]),[{coins:1000,coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM owned_items'),[]);
});

test('older trainers draw bot objectives with either resolver and a consistent account',async t=>{
    t.after(()=>{delete process.env.PM_NODE_BOTS;});
    const [{now}] = await sql('SELECT UNIX_TIMESTAMP() AS now');
    const tag = 'BattleWinPvP';
    const player = Array.from({length:100},(_,i)=>'legacy'+i).find(id=>
        draw(id,'weekly',periods(now).weekly,true,100).some(r=>r.tag===tag));
    assert.ok(player);
    await sql('UPDATE users SET player_id=?,level=100 WHERE id=?',[player,user_id]);
    const tags = async ()=>(await list()).body.map(r=>r.tag);
    const original = await tags();
    assert.ok(original.includes(tag));
    process.env.PM_NODE_BOTS='campaign-v1';
    assert.deepEqual((await tags()).sort(),original.sort());
    await sql('DELETE FROM challenge_assignments');
    const fresh = await tags();
    assert.ok(fresh.includes(tag));
    assert.ok(!fresh.includes('PlayerLevelUp'));
    await sql('DELETE FROM challenge_assignments');
    await sql("INSERT INTO trainer_growth(user_id,player_id) VALUES (?,'other')",[user_id]);
    assert.ok(!(await tags()).includes(tag));
});

for (const persisted of [false,true]) test('uncertain shop commit keeps the grant, debit and completion alert together, persisted '+persisted,async t=>{
    const id = await seed('ChallengeItemPurchaseNumber',2);
    require('./commit-fault')(t,persisted);
    let response = await buy();
    assert.equal(response.status,persisted ? 200 : 500);
    if (!persisted) {
        assert.deepEqual(events,[]);
        assert.deepEqual(await sql('SELECT * FROM shop_receipts'),[]);
        assert.deepEqual(await sql('SELECT * FROM owned_items'),[]);
        assert.equal((await post('player-details')).body.coins,1000);
        assert.equal((await sql('SELECT progress FROM challenge_assignments WHERE challenge_id=?',[id]))[0].progress,2);
        response = await buy();
    }
    assert.equal(response.status,200);
    assert.deepEqual(response.body,{coins:750,coupons:5,result:{
        type:'ITEM',item_id:'ItemSerum',quantity:1,amount_received:1,amount:1}});
    assert.deepEqual(events,[['p','challenge:complete','[]']]);
    const profile = (await post('player-details')).body;
    assert.equal(profile.coins,750);
    assert.equal(profile.challenge_reward,true);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1}]);
    assert.deepEqual(await sql('SELECT user_id,product,coins_spent,coupons_spent FROM shop_receipts'),
        [{user_id,product:'ItemSerum',coins_spent:250,coupons_spent:0}]);
    assert.equal((await claim(id)).status,200);
    assert.equal((await claim(id)).status,409);
});

for (const [route,product,body] of [
    ['morty/slots/buy','MORTY_SLOTS',{morty_slots:450,coupons:5}],
    ['decks/slots/buy','DECK_SLOT',{deck_slots:4,coupons:0}]
]) test('uncertain shop commit recovers '+product,async t=>{
    await sql('UPDATE users SET coupons=10,decks_owned=3,morty_slots=350 WHERE id=?',[user_id]);
    require('./commit-fault')(t,true);
    assert.deepEqual(await post(route),{status:200,body});
    const profile = (await post('player-details')).body;
    assert.equal(profile.coupons,body.coupons);
    assert.deepEqual(await sql('SELECT decks_owned,morty_slots FROM users WHERE id=?',[user_id]),
        [{decks_owned:body.deck_slots??3,morty_slots:body.morty_slots??350}]);
    assert.deepEqual(await sql('SELECT product,coins_spent,coupons_spent FROM shop_receipts'),
        [{product,coins_spent:0,coupons_spent:10-body.coupons}]);
});

test('uncertain shop commit still permits independent identical purchases',async t=>{
    require('./commit-fault')(t,true);
    const replies = await Promise.all([buy(),buy()]);
    assert.deepEqual(replies.map(r=>r.status),[200,200]);
    assert.deepEqual(replies.map(r=>[r.body.result.quantity,r.body.coins]).sort(),[[1,750],[2,500]]);
    assert.equal((await post('player-details')).body.coins,500);
    assert.equal((await sql('SELECT COUNT(DISTINCT receipt_id) AS n FROM shop_receipts'))[0].n,2);
});

test('uncertain shop commit never reports success from a previous receipt',async t=>{
    assert.equal((await buy()).status,200);
    require('./commit-fault')(t,false);
    assert.equal((await buy()).status,500);
    assert.equal((await post('player-details')).body.coins,750);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1}]);
    assert.equal((await sql('SELECT * FROM shop_receipts')).length,1);
});

test('shop receipt insert failure rolls back inventory and wallet before any challenge notification',async ()=>{
    const id = await seed('ChallengeItemPurchaseNumber',2);
    await sql("CREATE TRIGGER reject_sale BEFORE INSERT ON shop_receipts FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await buy()).status,500);
        assert.equal((await post('player-details')).body.coins,1000);
        assert.deepEqual(await sql('SELECT * FROM shop_receipts'),[]);
        assert.deepEqual(await sql('SELECT * FROM owned_items'),[]);
        assert.equal((await sql('SELECT progress FROM challenge_assignments WHERE challenge_id=?',[id]))[0].progress,2);
        assert.deepEqual(events,[]);
    } finally { await sql('DROP TRIGGER reject_sale'); }
});

test('shop receipt read outage leaves a committed coupon purchase visible on reload without replay',async t=>{
    const id = await seed('ChallengeSpendPremium',10,'weekly');
    require('./commit-fault')(t,true,env.pool);
    const potion = ()=>post('buy-item',{item_id:'ItemShinyPotion'});
    assert.equal((await potion()).status,500);
    assert.deepEqual(events,[]);
    const profile = (await post('player-details')).body;
    assert.equal(profile.coupons,0);
    assert.equal(profile.challenge_reward,true);
    assert.equal((await potion()).status,409);
    assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items'),[{item_id:'ItemShinyPotion',quantity:1}]);
    assert.deepEqual(await sql('SELECT product,coupons_spent FROM shop_receipts'),[{product:'ItemShinyPotion',coupons_spent:5}]);
    assert.equal((await claim(id)).status,200);
    assert.equal((await claim(id)).status,409);
});

for (const [kind,template_id] of [['daily','ChallengeWildMorty'],['weekly','ChallengeSpendGrind']]) {
    for (const outcome of ['persisted','rollback','outage']) {
        test('challenge claim recovery '+kind+' '+outcome,async t=>{
            const id = await seed(template_id,catalog[kind].templates[template_id].target,kind);
            require('./commit-fault').payout(t,outcome,env.pool);
            let result = await claim(id);
            assert.equal(result.status,outcome==='persisted' ? 200 : 500);
            if (outcome==='rollback') {
                assert.equal((await post('player-details')).body.challenge_reward,true);
                assert.deepEqual(await sql('SELECT * FROM owned_items'),[]);
                assert.deepEqual(await sql('SELECT coupons FROM users WHERE id=?',[user_id]),[{coupons:5}]);
                result = await claim(id);
                assert.equal(result.status,200);
            }
            if (outcome!=='outage') {
                assert.equal(result.body.challenge_reward,false);
                assert.equal(result.body.reward.quantity,kind==='daily' ? 1 : 7);
                assert.equal(result.body.challenge.challenge_id,id);
                assert.ok(!('receipt' in result.body));
            }
            assert.equal((await claim(id)).status,409);
            assert.equal((await post('player-details')).body.challenge_reward,false);
            assert.deepEqual(await sql('SELECT user_id,kind,event_id FROM ranked_payout_receipts'),[{user_id,kind,event_id:id}]);
            assert.deepEqual(await sql('SELECT coupons FROM users WHERE id=?',[user_id]),[{coupons:kind==='daily' ? 5 : 7}]);
            assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items'),kind==='daily' ? [{item_id:'ItemSerum',quantity:1}] : []);
            assert.deepEqual(events,[]);
        });
    }
}

for (const mode of ['committed','rollback','outage']) test('collection commit recovery for evolution '+mode,async t=>{
    const objective=await seed('ChallengeEvolveMorty',0);
    const target=await addScruffy(), first=await addScruffy(), second=await addScruffy(), last=await addScruffy();
    await sql("UPDATE users SET state='WORLD',active_deck_id=0 WHERE player_id='p'");
    await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES ('p',0,?)",[JSON.stringify([target,last])]);
    const absorb=(...ids)=>post('owned_morties/absorb',{owned_morty_id:target,absorb_owned_morty_ids:ids});
    const interrupt=require('./commit-fault');
    interrupt(t,true);
    const partial=await absorb(first,second);
    assert.equal(partial.status,200);
    assert.deepEqual(partial.body.modified,{owned_morty_id:target,evolution_points:2});
    assert.equal((await absorb(first,second)).status,409);
    interrupt(t,mode!=='rollback',mode==='outage'?env.pool:undefined);
    const result=await absorb(last);
    assert.equal(result.status,mode==='committed'?200:500);
    assert.deepEqual(events,mode==='committed'?[['p','challenge:complete','[]']]:[]);
    const profile=(await post('player-details')).body;
    assert.equal(profile.challenge_reward,mode!=='rollback');
    assert.equal((await sql('SELECT * FROM collection_receipts')).length,mode==='rollback'?1:2);
    if (mode==='rollback') {
        assert.equal((await absorb(last)).status,200);
    } else {
        const saved=profile.owned_morties.find(m=>m.morty_id==='MortyUnkempt');
        assert.ok(saved);
        if (mode==='committed') assert.deepEqual(result.body.created,saved);
        assert.deepEqual(JSON.parse((await sql('SELECT owned_morty_ids FROM decks'))[0].owned_morty_ids),[saved.owned_morty_id]);
        assert.equal((await absorb(last)).status,404);
    }
    assert.equal((await claim(objective)).status,200);
    assert.equal((await claim(objective)).status,409);
});

for (const operation of ['craft','use-item']) for (const mode of ['committed','rollback','outage'])
test('inventory commit recovery '+operation+' '+mode,async t=>{
    const crafting=operation==='craft';
    const template=crafting?'ChallengeCraft':'ChallengeItemUseNumber40';
    const kind=crafting?'daily':'weekly';
    const {target}=catalog[kind].templates[template];
    const id=await seed(template,target-1,kind);
    const owned_morty_id=await addScruffy();
    await sql("UPDATE users SET state='WORLD' WHERE player_id='p'");
    await sql('UPDATE owned_morties SET hp=hp_stat-1');
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',2),('p','ItemBattery',2),('p','ItemFleeb',2)");
    require('./commit-fault')(t,mode!=='rollback',mode==='outage'?env.pool:undefined);
    const result=crafting ? await post('recipe/use',{recipe_id:'RecipeSerum'}) :
        await post('use-item',{owned_morty_id,item_id:'ItemSerum'});
    const saved=mode!=='rollback';
    assert.equal(result.status,mode==='committed'?200:500);
    assert.deepEqual(events,mode==='committed'?[['p','challenge:complete','[]']]:[]);
    const profile=(await post('player-details')).body;
    assert.equal(profile.challenge_reward,saved);
    const counts=Object.fromEntries(profile.owned_items.map(i=>[i.item_id,i.quantity]));
    const ingredients=saved && crafting ? 1 : 2;
    assert.deepEqual(counts,{ItemBattery:ingredients,ItemFleeb:ingredients,ItemSerum:saved?(crafting?3:1):2});
    const morty=profile.owned_morties.find(m=>m.owned_morty_id===owned_morty_id);
    assert.equal(morty.hp_stat-morty.hp,saved && !crafting?0:1);
    if (mode==='committed') {
        assert.equal(result.body.owned_items.length,crafting?3:1);
        for (const item of result.body.owned_items) assert.equal(item.quantity,counts[item.item_id]);
        if (crafting) assert.equal(result.body.result.quantity,3);
        else assert.equal(result.body.owned_morties[0].hp,morty.hp);
    }
    assert.deepEqual(await sql('SELECT operation FROM collection_receipts'),saved?[{operation}]:[]);
    assert.equal((await claim(id)).status,saved?200:409);
});

test('inventory commit migration preserves evolution receipts and supports 022 during upgrade',async t=>{
    await sql('DROP TABLE collection_receipts');
    const migrate=name=>sql(require('node:fs').readFileSync(require.resolve('../migrations/'+name),'utf8'));
    await migrate('022-collection-receipts.sql');
    t.after(()=>migrate('023-inventory-receipts.sql'));
    const receipt=randomUUID();
    await sql("INSERT INTO collection_receipts(receipt_id,user_id,operation) VALUES (?,?,'absorb')",[receipt,user_id]);
    await sql("UPDATE users SET state='WORLD' WHERE player_id='p'");
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemBattery',2),('p','ItemFleeb',2)");
    const craft=()=>post('recipe/use',{recipe_id:'RecipeSerum'});
    assert.equal((await craft()).body.result.quantity,1);
    await migrate('023-inventory-receipts.sql');
    require('./commit-fault')(t,true);
    assert.equal((await craft()).body.result.quantity,2);
    assert.deepEqual(await sql('SELECT operation FROM collection_receipts WHERE receipt_id=?',[receipt]),[{operation:'absorb'}]);
    assert.deepEqual(await sql('SELECT operation FROM collection_receipts WHERE receipt_id<>?',[receipt]),[{operation:'craft'}]);
});

for (const mode of ['committed','rollback','outage'])
test('Shiny Potion commit recovery '+mode,async t=>{
    process.env.PM_NODE_SHINY_POTION='fixtures-v1';
    t.after(()=>{delete process.env.PM_NODE_SHINY_POTION;});
    const id=await seed('ChallengeItemUseNumber3',2);
    await sql("UPDATE users SET state='WORLD'");
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemShinyPotion',2)");
    require('./commit-fault')(t,mode!=='rollback',mode==='outage'?env.pool:undefined);
    const result=await post('use-shiny-potion');
    const saved=mode!=='rollback';
    assert.equal(result.status,mode==='committed'?200:500);
    assert.deepEqual(events,mode==='committed'?[['p','challenge:complete','[]']]:[]);
    const profile=(await post('player-details')).body;
    assert.equal(profile.challenge_reward,saved);
    assert.equal(profile.owned_items[0].quantity,saved?1:2);
    assert.equal(Boolean(profile.play_shiny_potion),saved);
    if (mode==='committed') {
        assert.equal(result.body.quantity,1);
        assert.equal(result.body.end_usage_time,profile.play_shiny_potion[0].end_usage_time+'Z');
    }
    assert.deepEqual(await sql('SELECT operation FROM collection_receipts'),saved?[{operation:'use-item'}]:[]);
    const retry=await post('use-shiny-potion');
    if (saved) assert.equal(retry.body.error.code,'ALREADY_ACTIVE_SHINY_POTION');
    else assert.equal(retry.status,200);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1}]);
    assert.deepEqual(await sql('SELECT progress FROM challenge_assignments WHERE challenge_id=?',[id]),[{progress:3}]);
});

async function fillFriends(owner,n) {
    const peers=Array.from({length:n},(_,i)=>'peer'+i);
    await sql('INSERT INTO users(secret,session_id,player_id) VALUES ?',[peers.map(id=>[id,id,id])]);
    await sql('INSERT INTO friend_list(player_id_a,player_id_b,pending,created,modified) VALUES ?',
        [peers.map((id,i)=>[...(i%2?[owner,id]:[id,owner]),'false',new Date(),new Date()])]);
}
test('friend limit counts sent requests, leaves incoming requests pending and frees a cancelled slot',async ()=>{
    await fillFriends('p',99);
    await sql("INSERT INTO users(secret,session_id,player_id) VALUES ('r','r','r')");
    assert.equal((await invite('r','p')).status,200);
    assert.equal((await invite()).status,200);
    const board=(await post('friend/list')).body;
    assert.equal(board.limit_friends,100);
    assert.equal(board.requests_received.length,1);
    assert.equal((await respond(false,'s','r')).status,200);
    assert.equal(board.friends.length+board.requests_sent.length,100);
    await sql("INSERT INTO users(secret,session_id,player_id) VALUES ('v','v','v')");
    assert.deepEqual(await invite('s','v'),{status:400,body:{error:{code:'FRIEND_LIMIT_SELF'}}});
    assert.deepEqual(await invite('v','p'),{status:400,body:{error:{code:'FRIEND_LIMIT_OTHER'}}});
    assert.equal((await removeFriend()).status,200);
    assert.equal((await invite('v','p')).status,200);
    assert.equal((await respond(true,'s','v')).status,200);
    assert.equal((await links('s'))[2].length,100);
});

test('friend approvals race for the final slot and only the winner earns challenge credit',async ()=>{
    await fillFriends('q',99);
    const {insertId}=await sql("INSERT INTO users(secret,session_id,player_id,room_id) VALUES ('r','r','r','test')");
    await friendshipBoards();
    await seed('ChallengeFriend',0,'daily',insertId);
    assert.equal((await invite()).status,200);
    assert.equal((await invite('r','q')).status,200);
    const players=['p','r'];
    const results=await Promise.all(players.map(id=>respond(true,'t',id)));
    assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
    const loser=players[results.findIndex(r=>r.status===400)];
    assert.deepEqual(results.find(r=>r.status===400).body,{error:{code:'FRIEND_LIMIT_SELF'}});
    const board=await links('t');
    assert.deepEqual(board[1],[loser]);
    assert.equal(board[2].length,100);
    assert.deepEqual(await sql("SELECT player_id FROM challenge_assignments c JOIN users u ON u.id=c.user_id WHERE c.tag='FriendAdd' AND c.progress=0"),[{player_id:loser}]);
    assert.equal((await removeFriend('t','peer0')).status,200);
    assert.equal((await respond(true,'t',loser)).status,200);
    assert.deepEqual(await progress(),[{progress:1},{progress:1},{progress:1}]);
    assert.equal(events.filter(([owner])=>owner==='q').length,1);
});

test('friend search returns only the unique public profile and Android errors',async ()=>{
    await sql("UPDATE users SET username='Finder',player_avatar_id='AvatarRickDefault' WHERE player_id='q'");
    const search=(query,session)=>post('friend/search',{query},session);
    const result=await search('Finder');
    assert.deepEqual(result,{status:200,body:{username:'Finder',player_avatar_id:'AvatarRickDefault',level:1,player_id:'q'}});
    assert.deepEqual(await search('Missing'),{status:200,body:null});
    assert.deepEqual(await search(['Finder']),{status:400,body:{error:{code:'QUERY_INVALID'}}});
    assert.deepEqual(await search('Finder','S'),{status:401,body:{error:{code:'FAILED'}}});
    assert.deepEqual(await respond('true'),{status:400,body:{error:{code:'APPROVE_INVALID'}}});
    assert.deepEqual(await invite('s','p'),{status:400,body:{error:{code:'PLAYER_ID_INVALID'}}});
    await sql("INSERT INTO users(secret,session_id,player_id,username) VALUES ('r','r','r','Finder')");
    assert.deepEqual(await search('Finder'),{status:200,body:null});
    await sql("UPDATE users SET username='Another',player_id='q' WHERE session_id='r'");
    assert.deepEqual(await search('Finder'),{status:200,body:null});
});

test('friend sender can use the final reserved slot when the recipient accepts',async ()=>{
    await fillFriends('p',99);
    await sql("INSERT INTO users(secret,session_id,player_id) VALUES ('r','r','r')");
    const attempts=await Promise.all([invite(),invite('s','r')]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,400]);
    assert.equal(attempts.find(r=>r.status===400).body.error.code,'FRIEND_LIMIT_SELF');
    assert.equal((await respond(true,attempts[0].status===200?'t':'r')).status,200);
    const [sent,,friends]=await links('s');
    assert.deepEqual(sent,[]);
    assert.equal(friends.length,100);
});

test('post-commit challenge clock outage preserves shop success and claim on reload',async t=>{
    const id=await seed('ChallengeItemPurchaseNumber',2);
    const connect=env.pool.getConnection.bind(env.pool);
    let failed=false;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await connect();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            t.mock.method(db,'query',async ()=>{
                failed=true;
                throw new Error('Clock unavailable');
            },{times:1});
        },{times:1});
        return db;
    },{times:1});
    const response=await buy();
    assert.equal(failed,true);
    assert.equal(response.status,200);
    assert.equal(response.body.coins,750);
    assert.deepEqual(events,[]);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1}]);
    const profile=(await post('player-details')).body;
    assert.equal(profile.coins,750);
    assert.equal(profile.challenge_reward,true);
    assert.equal((await claim(id)).status,200);
    assert.equal((await claim(id)).status,409);
});

// Advance only the HTTP connection's clock at the selected boundary.
// Both owners of a friendship still receive credit for the same board day.
for (const boundary of ['progress','commit'])
for (const scenario of ['daily only','weekly still live','unrelated weekly','Monday','friend approval'])
test('completion alert crossing reset during '+boundary+': '+scenario,async t=>{
    const reset=Date.parse(scenario==='Monday'?'2026-12-28T00:00:00Z':'2026-12-29T00:00:00Z')/1000;
    const friend=scenario==='friend approval';
    const daily=await seed(friend?'ChallengeFriend':'ChallengeItemPurchaseNumber',friend?0:2);
    if (friend) {
        const [{id}]=await sql("SELECT id FROM users WHERE player_id='q'");
        await seed('ChallengeFriend',0,'daily',id);
        assert.equal((await invite()).status,200);
    }
    const unrelated=scenario==='unrelated weekly';
    const weekly=unrelated ? await seed('ChallengeWildMorty75',75,'weekly') :
        await seed('ChallengeSpendGrind',scenario==='daily only'?0:4750,'weekly');
    await sql('UPDATE challenge_assignments SET ends_at=IF(is_daily,?,?)',[reset,periods(reset-1).weekly]);
    events.length=0;
    const db=await env.pool.getConnection();
    const acquire=t.mock.method(env.pool,'getConnection',async()=>db);
    const release=t.mock.method(db,'release',()=>{});
    const execute=db.execute.bind(db);
    let crossed=false;
    try {
        await db.query('SET timestamp=?',[reset-1]);
        async function crossReset() {
            crossed=true;
            await db.query('SET timestamp=?',[reset]);
        }
        if (boundary==='commit') {
            const commit=db.commit.bind(db);
            t.mock.method(db,'commit',async ()=>{
                await commit();
                await crossReset();
            },{times:1});
        } else {
            t.mock.method(db,'execute',async (statement,params)=>{
                const result=await execute(statement,params);
                if (!crossed && statement.startsWith('UPDATE challenge_assignments SET progress=')) await crossReset();
                return result;
            });
        }
        assert.equal((await (friend?respond(true):buy())).status,200);
        assert.equal(crossed,true);
        const live=scenario==='weekly still live';
        assert.deepEqual(events.filter(([,name])=>name==='challenge:complete'),live?[['p','challenge:complete','[]']]:[]);
        assert.equal((await post('player-details')).body.challenge_reward,live || unrelated);
        assert.equal((await claim(daily)).status,409);
        if (live || unrelated) assert.equal((await claim(weekly)).status,200);
        const fresh=await list();
        const nextDay=fresh.body.filter(r=>r.is_daily);
        assert.equal(nextDay.length,5);
        assert.ok(nextDay.every(r=>r.progress===0));
        assert.equal(fresh.body.some(r=>r.challenge_id===weekly),scenario!=='Monday');
    } finally {
        acquire.mock.restore();
        release.mock.restore();
        db.destroy();
    }
    if (friend) {
        assert.deepEqual(await sql('SELECT pending FROM friend_list'),[{pending:'false'}]);
        assert.equal((await sql('SELECT challenge_id FROM challenge_assignments WHERE ends_at=? AND progress=target',[reset])).length,2);
    } else {
        assert.deepEqual(await sql('SELECT coins FROM users WHERE id=?',[user_id]),[{coins:unrelated?1750:750}]);
        assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items'),[{item_id:'ItemSerum',quantity:1}]);
    }
});

// A second HTTP request can claim the reward after the server commits
// progress but before the first connection receives its acknowledgement.
for (const scenario of ['last reward','unrelated reward','weekly still due','friend sender','friend recipient'])
test('claimed before challenge alert: '+scenario,async t=>{
    const friend=scenario.startsWith('friend');
    const recipient=scenario==='friend recipient';
    let id;
    if (friend) {
        const pair=await friendshipBoards();
        id=pair[Number(recipient)];
        assert.equal((await invite()).status,200);
    } else {
        id=await seed('ChallengeItemPurchaseNumber',2);
        if (scenario==='unrelated reward') await seed('ChallengeWildMorty75',75,'weekly');
        else await seed('ChallengeSpendGrind',scenario==='weekly still due'?4750:0,'weekly');
    }
    events.length=0;
    const session=recipient?'t':'s';
    const acquire=env.pool.getConnection.bind(env.pool);
    let receipt;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            receipt=await claim(id,session);
        },{times:1});
        return db;
    },{times:1});
    const result=await (friend?respond(true):buy());
    assert.equal(result.status,200);
    assert.equal(receipt.status,200);
    const pending=['unrelated reward','weekly still due'].includes(scenario);
    assert.equal(receipt.body.challenge_reward,pending);
    const expected=friend ? [recipient?'p':'q'] : scenario==='weekly still due'?['p']:[];
    assert.deepEqual(events,expected.map(player=>[player,'challenge:complete','[]']));
    assert.equal((await claim(id,session)).status,409);
    const profile=(await post('player-details',{},session)).body;
    assert.equal(profile.challenge_reward,pending);
    if (friend) {
        assert.equal(profile.owned_items.find(row=>row.item_id==='ItemGreatSerum').quantity,2);
        assert.deepEqual(await progress(),[{progress:1},{progress:1}]);
    } else {
        assert.equal(profile.coins,950);
        assert.equal(profile.owned_items.find(row=>row.item_id==='ItemSerum').quantity,1);
    }
});

for (const day of ['2026-12-29','2027-01-04'])
test('challenge list crossing UTC reset returns the new board on '+day,async t=>{
    const reset=Date.parse(day+'T00:00:00Z')/1000;
    const db=await env.pool.getConnection();
    const acquire=t.mock.method(env.pool,'getConnection',async ()=>db);
    t.mock.method(db,'release',()=>{});
    try {
        await db.query('SET timestamp=?',[reset-1]);
        const prior=(await list()).body;
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            await db.query('SET timestamp=?',[reset]);
        },{times:1});
        const current=await list();
        assert.equal(current.status,200);
        assert.equal(current.body.length,9);
        assert.ok(current.body.every(row=>Date.parse(row.end_time+'Z')/1000===periods(reset)[row.is_daily?'daily':'weekly']));
        const retained=prior.filter(old=>current.body.some(row=>row.challenge_id===old.challenge_id));
        assert.deepEqual(retained,prior.filter(row=>Date.parse(row.end_time+'Z')/1000>reset));
        assert.deepEqual(await list(),current);
        assert.deepEqual(events,[]);
    } finally {
        acquire.mock.restore();
        db.destroy();
    }
});

for (const change of ['purchase','claim'])
test('challenge list reflects a concurrent '+change+' before its commit reply',async t=>{
    const id=await seed('ChallengeItemPurchaseNumber',change==='claim'?3:2);
    const acquire=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            const action=await (change==='claim'?claim(id):buy());
            assert.equal(action.status,200);
        },{times:1});
        return db;
    },{times:1});
    const result=await list();
    assert.equal(result.status,200);
    const row=result.body.find(r=>r.challenge_id===id);
    assert.equal(row.progress,row.target);
    assert.equal(row.cooldown_expires,change==='claim'?Date.parse(row.end_time+'Z')/1000:null);
    assert.deepEqual(await list(),result);
    assert.equal((await post('player-details')).body.challenge_reward,change==='purchase');
    assert.deepEqual(events,change==='claim'?[]:[['p','challenge:complete','[]']]);
});

test('challenge list discards private rows if login replaces the session during commit',async t=>{
    const id=await seed('ChallengeItemPurchaseNumber',3);
    const acquire=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            await sql("UPDATE users SET session_id='S' WHERE id=?",[user_id]);
        },{times:1});
        return db;
    },{times:1});
    assert.deepEqual(await list(),{status:401,body:{error:{code:'SESSION_ID_INVALID'}}});
    const replacement=await post('challenge/list',{},'S');
    assert.equal(replacement.status,200);
    assert.equal(replacement.body.find(row=>row.challenge_id===id).progress,3);
    assert.equal((await claim(id,'S')).status,200);
    assert.deepEqual(events,[]);
});

for (const recovered of [false,true]) test('delayed challenge claim follows spending and next claim, recovery='+recovered,async t=>{
    const first=await seed('ChallengeItemPurchaseNumber',3);
    const next=await seed('ChallengeWildMorty',5);
    const replies=[];
    require('./commit-fault').afterPayout(t,async ()=>{
        replies.push(await buy(),await claim(next));
    },recovered);
    const paid=await claim(first);
    assert.deepEqual(replies.map(r=>r.status),[200,200]);
    assert.equal(paid.status,200);
    assert.deepEqual(paid.body.reward,{type:'COIN',amount:200,amount_received:200,quantity:950});
    assert.equal(paid.body.challenge_reward,false);
    assert.equal((await claim(first)).status,409);
    assert.equal((await claim(next)).status,409);
    const profile=(await post('player-details')).body;
    assert.equal(profile.coins,950);
    assert.equal(profile.challenge_reward,false);
    assert.equal(profile.owned_items.find(i=>i.item_id==='ItemSerum').quantity,2);
    assert.deepEqual(events,[]);
});

for (const change of ['rotation','outage','ambiguous stock'])
test('confirmed challenge stays successful on payout refresh '+change,async t=>{
    const id=await seed('ChallengeWildMorty',5);
    let checked=false;
    require('./commit-fault').afterPayout(t,async ()=>{
        if (change==='outage') {
            t.mock.method(env.pool,'query',async ()=>{
                checked=true;
                throw new Error('Synthetic payout refresh failure');
            },{times:1});
        } else {
            await sql("UPDATE owned_items SET quantity=3 WHERE player_id='p'");
            if (change==='rotation') await sql("UPDATE users SET session_id='new' WHERE player_id='p'");
            else await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',4)");
            checked=true;
        }
    });
    const paid=await claim(id);
    assert.ok(checked);
    assert.equal(paid.status,200);
    assert.deepEqual(paid.body.reward,{type:'ITEM',item_id:'ItemSerum',quantity:1,amount:1,amount_received:1});
    assert.equal((await claim(id,change==='rotation'?'new':'s')).status,409);
    assert.deepEqual(await sql('SELECT user_id,event_id FROM ranked_payout_receipts'),[{user_id,event_id:id}]);
    assert.deepEqual(events,[]);
});
