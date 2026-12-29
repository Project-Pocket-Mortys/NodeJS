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
    await sql('DELETE FROM friend_list');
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
        const rows = draw('p'+i,kind,monday,false);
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
    assert.ok(a.body.every(r=>r.progress===0 && r.cooldown_expires===null && r.end_time.endsWith('Z')));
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
    assert.equal(paid.challenge.cooldown_expires,Date.parse(paid.challenge.end_time)/1000);
    assert.equal((await claim(weekly)).body.reward.quantity,7);
    assert.deepEqual(await sql("SELECT coins,coupons FROM users WHERE player_id='p'"),[{coins:700,coupons:7}]);
    assert.equal((await post('player-details')).body.challenge_reward,false);
});

test('a full stack keeps the grant pending and a later retry credits exactly one',async ()=>{
    const id = await seed('ChallengeWildMorty',5);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemSerum',10)");
    assert.equal((await claim(id)).status,409);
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
