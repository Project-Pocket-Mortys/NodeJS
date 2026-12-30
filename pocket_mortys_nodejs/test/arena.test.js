'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const arena = require('../lib/arena');
const env = require('./fixture').setupServer({growth:true,challenges:true});
process.env.PM_NODE_ARENA = 'encounter-v1';
const sql = async (...args)=>(await env.pool.query(...args))[0];
let session_id,player_id,event_id,owned_morty_id,events,foreign,now;
async function post(path,fields={}) {
    const r = await fetch(env.origin+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,event_id,...fields})});
    return {status:r.status,body:await r.json()};
}
const enter = (use_energy=true,is_tutorial=false)=>post('/arena/battle/bot',{use_energy,is_tutorial});
const energy = async ()=>(await post('/arena/energy/fetch')).body.energy_amount;
const last = name=>events.filter(e=>e[0]===name).at(-1)?.[1];
const move = (type='RUN',move_id)=>post('/session/battle/move',{battle_id:last('battle:start').battle_id,type,owned_morty_id,move_id});
const ready = ()=>post('/session/battle/ready',{battle_id:last('battle:start').battle_id});
beforeEach(async ()=>{
    for (const b of env.battles.values()) clearTimeout(b.timeoutId);
    for (const map of Object.values(env.world)) map.clear();
    for (const table of ['pit_matches','pit_players','pit_events','wild_encounters','bot_xp_awards','room_ids',
        'owned_items','owned_morties','decks','mortydex','owned_avatars','users']) await sql('DELETE FROM '+table);
    session_id = randomUUID();
    event_id = randomUUID();
    assert.equal((await post('/user/register',{username:'TestPit',player_avatar_ids:['AvatarRickDefault']})).status,200);
    [{player_id,owned_morty_id}] = await sql('SELECT player_id,owned_morty_id FROM owned_morties');
    await sql("UPDATE users SET session_id=?,room_id='pit',state='WORLD',coupons=3,coins=0",[session_id]);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('pit','1','1')");
    now = await arena.clock(env.pool);
    await sql('INSERT INTO pit_events SET ?',{event_id,visible_at:now-20000,starts_at:now-10000,closes_at:now+60000,
        kickout_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
    events = [];
    foreign = [];
    env.world.activeSseConnections.set(player_id,(name,data)=>events.push([name,JSON.parse(data)]));
    env.world.activeSseConnections.set('other',name=>foreign.push(name));
});

function checkBrackets(rows) {
    const source=require('../lib/arena-rewards.json');
    assert.equal(rows.length,48);
    const order=new Map();
    for (const [i,{rewards_name,sort_order,...component}] of rows.entries()) {
        assert.equal(rewards_name,'REWARDS_LIVE_1');
        const rank=component.bracket_start;
        order.set(rank,(order.get(rank) ?? 0)+1);
        assert.equal(sort_order,order.get(rank));
        assert.deepEqual(component,source[i]);
        assert.ok(!Object.hasOwn(source[i],'rewards_name'));
    }
    assert.equal(order.size,15);
}

test('phase boundaries, authentication, maintenance and energy catch-up',async ()=>{
    const [event] = await sql('SELECT * FROM pit_events');
    assert.deepEqual([event.visible_at,event.starts_at,event.closes_at,event.kickout_at,event.rewards_at,event.ends_at]
        .map(at=>arena.wire(event,at).current_phase),['NOT_STARTED','ACTIVE','GRACE_NO_NEW_BATTLES','GRACE_KICKOUT','COOLDOWN','ENDED']);
    assert.equal((await post('/arena/events/list',{session_id:'unknown'})).status,401);
    assert.equal((await post('/arena/events/list')).body.events[0].current_phase,'ACTIVE');
    checkBrackets((await post('/arena/rewards/list')).body.rewards);
    assert.equal((await enter(1)).status,400);
    await sql('UPDATE pit_events SET maintenance=1');
    assert.equal((await enter()).body.error.code,'ARENA_MAINTENANCE');
    assert.equal(await energy(),5);
    await sql('UPDATE pit_players SET energy=0,due=?',[now-1800000]);
    assert.equal(await energy(),2);
    assert.equal((await sql('SELECT due FROM pit_players'))[0].due,now+1800000);
    assert.equal((await enter(false)).status,409);
});

test('Android Fight Pit menu admits OCCUPIED once and rejects other busy states',async ()=>{
    for (const state of ['BATTLE',null]) {
        await sql('UPDATE users SET state=?',[state]);
        assert.equal((await enter(true,true)).status,409);
    }
    assert.deepEqual(await sql('SELECT payment FROM pit_matches'),[]);
    for (const [payment,amount] of [['TUTORIAL',5],['ENERGY',4]]) {
        assert.equal((await post('/session/state',{state:'OCCUPIED'})).status,200);
        assert.equal((await enter(true,true)).status,200);
        assert.equal((await enter(true,true)).status,409);
        assert.equal(await energy(),amount);
        assert.equal((await move()).status,200);
        assert.equal((await sql('SELECT COUNT(*) AS n FROM pit_matches WHERE payment=?',[payment]))[0].n,1);
    }
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
    assert.deepEqual(foreign,[]);
});

test('Pit forced switch and defeat allow Healing Center recovery and paid re-entry',async t=>{
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    const inputs=require('../lib/growth').initial('MortyBacterium',()=>8);
    const fighter=require('../lib/wild-combat').generate('MortyBacterium','Normal',5,inputs);
    const {row}=await require('../lib/store-morty')(env.pool,{player_id},fighter,inputs);
    const reserve=row.owned_morty_id;
    assert.equal((await post('/session/deck/edit',{deck_id:0,owned_morty_ids:[owned_morty_id,reserve]})).status,200);
    await sql('UPDATE owned_morties SET hp=1');
    const state=async state=>assert.equal((await post('/session/state',{state})).status,200);
    await state('OCCUPIED');
    assert.equal((await enter()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move('ATTACK','AttackOutburst')).status,200);
    assert.equal(last('battle:turn-result').outcome,'FORCE_SWITCH');
    assert.equal((await ready()).status,200);
    assert.equal((await move('SWITCH',reserve)).status,200);
    assert.equal((await ready()).status,200);
    const attack=()=>post('/session/battle/move',{battle_id:last('battle:start').battle_id,
        owned_morty_id:reserve,type:'ATTACK',move_id:fighter.owned_attacks[0].attack_id});
    assert.equal((await attack()).status,200);
    assert.equal(last('battle:turn-result').outcome,'LOSE');
    await state('WORLD');
    assert.equal((await attack()).status,404);
    assert.equal((await enter()).status,409);
    assert.equal(await energy(),4);
    assert.equal((await post('/session/heal')).status,200);
    await state('OCCUPIED');
    assert.equal((await enter()).status,200);
    const team=last('battle:start').player.owned_morties;
    assert.deepEqual(team.map(m=>m.owned_morty_id),[owned_morty_id,reserve]);
    for (const m of team) {
        assert.equal(m.hp,m.hp_stat);
        assert.ok(m.owned_attacks.length && m.owned_attacks.every(a=>a.pp===a.pp_stat));
    }
    assert.equal((await move()).status,200);
    assert.equal(await energy(),3);
    assert.deepEqual(await sql('SELECT payment FROM pit_matches'),[{payment:'ENERGY'},{payment:'ENERGY'}]);
    assert.deepEqual(foreign,[]);
});

test('concurrent admission, one free tutorial, retreat and timed abandonment',async ()=>{
    const replies = await Promise.all([enter(true,true),enter(true,true)]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    assert.equal(replies.find(r=>r.status===200).body.used_energy,false);
    assert.equal(await energy(),5);
    const start = last('battle:start');
    assert.equal(start.battle_type,'PvA');
    assert.equal(start.opponent.owned_morties[0].morty_id,'MortyGunk');
    assert.ok(!('coupons' in start.player));
    assert.equal((await move()).status,200);
    assert.equal((await enter(true,true)).body.energy,4);
    const b = env.battles.get(last('battle:start').battle_id);
    b.readyBy = Date.now()-1;
    assert.equal((await move()).status,409);
    assert.equal(last('battle:turn-result').outcome,'ABANDONED');
    assert.equal(await energy(),4);
    assert.deepEqual(await sql('SELECT score_after FROM pit_matches ORDER BY score_after'),[{score_after:null},{score_after:0}]);
    assert.deepEqual(foreign,[]);
});

test('Fight Pit battle fame matches signed settlement including the zero floor',async ()=>{
    assert.equal(await energy(),5);
    for (const [score,loss] of [[0,0],[5,-5],[10,-10],[25,-10]]) {
        await sql('UPDATE pit_players SET score=?,achieved_at=?',[score,now]);
        const entry=await enter();
        assert.equal(entry.status,200);
        const {battle_id,meta}=last('battle:start');
        assert.equal(meta.attacker_score,score);
        assert.equal(meta.attacker_win_delta,25);
        assert.equal(meta.attacker_lose_delta,loss);
        assert.equal(meta.defender_win_delta,0);
        assert.equal(meta.defender_lose_delta,0);
        assert.equal((await move()).status,200);
        assert.equal(last('battle:turn-result').outcome,'RUN');
        assert.deepEqual(await sql('SELECT score_after FROM pit_matches WHERE battle_id=?',[battle_id]),
            [{score_after:score+loss}]);
        assert.equal((await post('/arena/scores/list')).body.results[0].score,score+loss);
    }
    assert.equal(await energy(),1);
    assert.deepEqual(foreign,[]);
});

test('paid Fight Pit entry survives a rejected room exit and settles once',async ()=>{
    assert.equal(await energy(),5);
    await sql('UPDATE pit_players SET energy=0,due=?',[now+900000]);
    assert.equal((await enter(false)).status,200);
    const wallet = ()=>sql('SELECT room_id,coupons FROM users');
    const paid = await wallet();
    assert.deepEqual(paid,[{room_id:'pit',coupons:1}]);
    assert.equal((await post('/session/leave-room')).status,409);
    assert.deepEqual(await wallet(),paid);
    assert.equal((await move()).status,200);
    assert.equal((await move()).status,404);
    assert.deepEqual(await wallet(),paid);
    assert.deepEqual(await sql('SELECT score_after FROM pit_matches'),[{score_after:0}]);
    assert.equal((await post('/session/leave-room')).status,200);
});

test('coupon tutorial, insufficient funds, stale choice and admission rollback',async ()=>{
    assert.equal((await enter(false)).status,409);
    assert.equal(await energy(),5);
    await sql('UPDATE pit_players SET energy=0,due=?',[now+1800000]);
    assert.equal((await enter()).body.error.code,'NOT_ENOUGH_ENERGY');
    await sql("CREATE TRIGGER fail_match BEFORE INSERT ON pit_matches FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await enter(false,true)).status,500);
        assert.equal((await sql('SELECT coupons FROM users'))[0].coupons,3);
        assert.equal(env.battles.size,0);
        assert.equal(last('battle:start'),undefined);
    } finally { await sql('DROP TRIGGER fail_match'); }
    assert.equal((await enter(false,true)).status,200);
    assert.equal((await move()).status,200);
    assert.equal((await sql('SELECT coupons FROM users'))[0].coupons,1);
    assert.equal((await enter(false)).body.error.code,'NOT_ENOUGH_COUPONS');
    await sql('UPDATE pit_players SET energy=1');
    assert.equal((await enter(true,true)).body.energy,0);
    assert.equal((await move()).status,200);
});

test('Android menu spends the last energy then two coupons at zero fame and collects once',async t=>{
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    const [{id:user_id}]=await sql('SELECT id FROM users');
    const ends=require('../lib/challenges').periods(Math.floor(now/1000));
    for (const [kind,template_id,progress] of [['daily','ChallengeFightPit',3],
        ['weekly','ChallengeFightPitWin',1],['weekly','ChallengeSpendPremium',5]]) {
        const template=require('../lib/challenge-boards.json')[kind].templates[template_id];
        await sql('INSERT INTO challenge_assignments SET ?',{user_id,template_id,challenge_id:randomUUID(),
            is_daily:Number(kind==='daily'),ends_at:ends[kind],...template,progress});
    }
    const progress=async()=>Object.fromEntries((await sql(
        'SELECT tag,progress FROM challenge_assignments WHERE user_id=?',[user_id])).map(r=>[r.tag,r.progress]));
    await sql('UPDATE users SET coupons=5,coins=1000');
    await sql('UPDATE owned_morties SET hp=1');
    await energy();
    await sql('UPDATE pit_players SET score=15,achieved_at=?,energy=3,due=?',[now,now+1500000]);
    for (const [amount,score] of [[2,5],[1,0],[0,0]]) {
        assert.equal((await post('/session/state',{state:'OCCUPIED'})).status,200);
        const entry=await enter();
        assert.equal(entry.status,200);
        assert.equal(entry.body.energy,amount);
        assert.equal((await move()).status,200);
        assert.equal(last('battle:turn-result').outcome,'RUN');
        assert.equal((await post('/arena/scores/list')).body.results[0].score,score);
    }
    assert.deepEqual(await progress(),{BattleCompleteArena:3,BattleWinArena:1,SpendPremium:5});
    assert.equal((await post('/session/state',{state:'OCCUPIED'})).status,200);
    assert.equal((await enter()).body.error.code,'NOT_ENOUGH_ENERGY');
    const paid=await enter(false);
    assert.equal(paid.status,200);
    assert.equal(paid.body.used_energy,false);
    assert.equal(last('battle:start').meta.attacker_lose_delta,0);
    assert.equal((await enter(false)).status,409);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:3}]);
    for (let i=0;i<3 && env.battles.size;i++) {
        assert.equal((await ready()).status,200);
        assert.equal((await move('ATTACK','AttackOutburst')).status,200);
    }
    assert.equal(last('battle:turn-result').outcome,'LOSE');
    assert.equal((await move()).status,404);
    assert.deepEqual(await progress(),{BattleCompleteArena:4,BattleWinArena:1,SpendPremium:7});
    assert.deepEqual(await sql("SELECT score_after FROM pit_matches WHERE payment='COUPONS'"),[{score_after:0}]);
    assert.equal(await energy(),0);
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now-2,now-1,now]);
    const [pending]=(await post('/arena/rewards/pending/list')).body.result;
    assert.equal(pending.rank,1);
    checkBrackets(pending.rewards);
    const claim=()=>post('/arena/rewards/claim');
    assert.equal((await claim()).body.result.length,6);
    const replay=await claim();
    assert.equal(replay.status,409);
    assert.equal(replay.body.error.code,'ALREADY_CLAIMED');
    assert.deepEqual((await post('/arena/rewards/pending/list')).body.result,[]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:13500,coupons:3}]);
    assert.deepEqual(await sql('SELECT score,final_rank FROM pit_players'),[{score:0,final_rank:1}]);
    const stock=await sql('SELECT item_id,quantity FROM owned_items WHERE player_id=?',[player_id]);
    const bag=Object.fromEntries(stock.map(r=>[r.item_id,r.quantity]));
    assert.deepEqual([bag.ItemFullRecover,bag.ItemPureSerum,bag.ItemHalzinger,bag.ItemPureHalzinger,bag.ItemMegaSeedLevelUp],
        [2,2,1,1,5]);
    assert.deepEqual(foreign,[]);
});

test('paid tutorial and spending credit roll back together before one concurrent admission',async ()=>{
    const [{id:user_id}] = await sql('SELECT id FROM users');
    const template_id = 'ChallengeSpendPremium';
    const template = require('../lib/challenge-boards.json').weekly.templates[template_id];
    const challenge_id = randomUUID();
    await sql('INSERT INTO challenge_assignments SET ?',{user_id,template_id,challenge_id,
        is_daily:0,ends_at:require('../lib/challenges').periods(Math.floor(now/1000)).weekly,
        ...template,progress:template.target-2});
    assert.equal(await energy(),5);
    await sql('UPDATE pit_players SET energy=0,due=?',[now+1800000]);
    const snapshot = async ()=> (await sql('SELECT coupons,progress FROM users JOIN challenge_assignments '+
        'ON users.id=user_id WHERE challenge_id=?',[challenge_id]))[0];
    await sql("CREATE TRIGGER fail_paid_progress BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await enter(false,true)).status,500);
        assert.deepEqual(await snapshot(),{coupons:3,progress:template.target-2});
        assert.deepEqual(await sql('SELECT payment FROM pit_matches'),[]);
        assert.deepEqual(await sql('SELECT battle_id FROM wild_encounters'),[]);
        assert.equal(last('challenge:complete'),undefined);
        assert.equal(last('battle:start'),undefined);
    } finally { await sql('DROP TRIGGER fail_paid_progress'); }
    const attempts = await Promise.all([enter(false,true),enter(false,true)]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(await snapshot(),{coupons:1,progress:template.target});
    assert.deepEqual(await sql('SELECT payment FROM pit_matches'),[{payment:'COUPONS'}]);
    for (const name of ['challenge:complete','battle:start']) {
        assert.equal(events.filter(([event])=>event===name).length,1);
        assert.ok(!foreign.includes(name));
    }
    assert.equal((await move()).status,200);
    assert.equal((await enter(false,true)).body.error.code,'NOT_ENOUGH_COUPONS');
    assert.deepEqual(await snapshot(),{coupons:1,progress:template.target});
});

test('real win during grace, trainer XP, standings, atomic full tier and duplicate-safe claims',async ()=>{
    await sql("DELETE FROM owned_items");
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[player_id]);
    assert.equal((await enter()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move('ITEM','ItemMortyChip')).status,409);
    await sql('UPDATE pit_events SET closes_at=?',[now-1]);
    assert.equal((await move('ITEM','ItemMrMeeseek')).status,200);
    assert.equal(last('battle:turn-result').outcome,'WIN');
    assert.equal((await sql('SELECT xp FROM users'))[0].xp>0,true);
    assert.equal((await sql('SELECT xp FROM owned_morties'))[0].xp,125);
    assert.equal((await move()).status,404);
    assert.equal((await enter()).body.error.code,'ARENA_NOT_ACTIVE');
    const [row] = (await post('/arena/scores/list')).body.results;
    assert.deepEqual([row.score,row.rank_id,row.streak,row.is_player],[25,1,1,true]);
    const claim = ()=>post('/arena/rewards/claim');
    assert.equal((await claim()).body.error.code,'NO_REWARDS_PENDING');
    await sql('UPDATE pit_events SET kickout_at=?,rewards_at=?',[now,now]);
    const pending = async ()=>(await post('/arena/rewards/pending/list')).body.result;
    assert.equal((await pending())[0].rank,1);
    checkBrackets((await pending())[0].rewards);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMegaSeedLevelUp',10)",[player_id]);
    assert.equal((await claim()).status,409);
    assert.equal((await sql('SELECT * FROM owned_items')).length,2);
    assert.equal((await pending()).length,1);
    await sql("UPDATE owned_items SET quantity=0 WHERE item_id='ItemMegaSeedLevelUp'");
    const replies = await Promise.all([claim(),claim()]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    assert.equal(replies.find(r=>r.status===200).body.result.length,6);
    assert.equal(replies.find(r=>r.status===409).body.error.code,'ALREADY_CLAIMED');
    assert.equal((await sql('SELECT coins FROM users'))[0].coins,12500);
    assert.deepEqual(await pending(),[]);
});

test('late score failure reverses training, stock and progress before a single committed retry',async ()=>{
    const [{id:user_id}] = await sql('SELECT id FROM users');
    const ends = require('../lib/challenges').periods(Math.floor(now/1000));
    for (const [kind,template_id] of [['weekly','ChallengeFightPitWin'],['daily','ChallengeFightPit']]) {
        await sql('INSERT INTO challenge_assignments SET ?',{user_id,template_id,challenge_id:randomUUID(),
            is_daily:Number(kind==='daily'),ends_at:ends[kind],...require('../lib/challenge-boards.json')[kind].templates[template_id]});
    }
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[player_id]);
    assert.equal((await enter()).status,200);
    assert.equal((await ready()).status,200);
    await sql("CREATE TRIGGER fail_score BEFORE UPDATE ON pit_matches FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await move('ITEM','ItemMrMeeseek')).status,500);
        assert.equal((await sql('SELECT xp FROM users'))[0].xp,0);
        assert.equal((await sql("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"))[0].quantity,1);
        assert.deepEqual(await sql('SELECT * FROM bot_xp_awards'),[]);
        assert.equal(last('battle:turn-result'),undefined);
        assert.deepEqual(await sql('SELECT progress FROM challenge_assignments'),[{progress:0},{progress:0}]);
    } finally { await sql('DROP TRIGGER fail_score'); }
    assert.equal((await move('ITEM','ItemMrMeeseek')).status,200);
    assert.deepEqual(await sql('SELECT progress FROM challenge_assignments'),[{progress:1},{progress:1}]);
    for (const score of [15,5,0,0]) {
        assert.equal((await enter()).status,200);
        assert.equal((await move()).status,200);
        assert.equal((await sql('SELECT score FROM pit_players'))[0].score,score);
    }
    assert.deepEqual(await sql('SELECT progress FROM challenge_assignments'),[{progress:1},{progress:1}]);
});

async function cooldownBoard() {
    assert.equal(await energy(),5);
    await sql("UPDATE pit_players SET score=50,achieved_at=?,last_battle_at=?,team='[]'",[now,now]);
    for (const [id,score] of [['leader',75],['third',25],['fourth',0]]) {
        const user = await sql("INSERT INTO users(secret,session_id,player_id) VALUES ('fixture',?,?)",[randomUUID(),id]);
        await sql('INSERT INTO pit_players SET ?',{user_id:user.insertId,event_id,score,achieved_at:now,last_battle_at:now,team:'[]'});
    }
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now,now,now]);
}

test('direct full-bag Fight Pit claim freezes standings without paying a partial tier',async ()=>{
    await cooldownBoard();
    await sql('DELETE FROM owned_items');
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMegaSeedLevelUp',10)",[player_id]);
    const claim = ()=>post('/arena/rewards/claim');
    assert.deepEqual(await claim(),{status:409,body:{error:{code:'NOT_ENOUGH_SPACE'}}});
    assert.deepEqual(await sql('SELECT * FROM ranked_payout_receipts'),[]);
    assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items'),[{item_id:'ItemMegaSeedLevelUp',quantity:10}]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users WHERE player_id=?',[player_id]),[{coins:0,coupons:3}]);
    await sql("DELETE FROM users WHERE player_id='leader'");
    assert.equal((await post('/arena/rewards/pending/list')).body.result[0].rank,2);
    await sql('UPDATE owned_items SET quantity=7');
    const responses = await Promise.all([claim(),claim()]);
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    assert.equal(responses.find(r=>r.status===409).body.error.code,'ALREADY_CLAIMED');
    assert.deepEqual(await sql('SELECT coins FROM users WHERE player_id=?',[player_id]),[{coins:11500}]);
    assert.deepEqual(await sql("SELECT quantity FROM owned_items WHERE item_id='ItemMegaSeedLevelUp'"),[{quantity:10}]);
    assert.deepEqual((await post('/arena/rewards/pending/list')).body.result,[]);
});

test('Fight Pit wallet overflow rolls back settlement as well as earlier component writes',async ()=>{
    await cooldownBoard();
    await sql('DELETE FROM owned_items');
    await sql('UPDATE users SET coins=2147483647 WHERE player_id=?',[player_id]);
    assert.deepEqual(await post('/arena/rewards/claim'),{status:409,body:{error:{code:'FAILED'}}});
    assert.deepEqual(await sql('SELECT item_id FROM owned_items'),[]);
    assert.deepEqual(await sql('SELECT coins FROM users WHERE player_id=?',[player_id]),[{coins:2147483647}]);
    assert.deepEqual(await sql('SELECT settled_rewards FROM pit_events'),[{settled_rewards:null}]);
    assert.deepEqual(await sql('SELECT user_id FROM pit_players WHERE grants IS NOT NULL OR final_rank IS NOT NULL'),[]);
    await sql('UPDATE users SET coins=0 WHERE player_id=?',[player_id]);
    assert.equal((await post('/arena/rewards/claim')).status,200);
    assert.deepEqual(await sql('SELECT coins FROM users WHERE player_id=?',[player_id]),[{coins:11500}]);
});

test('Fight Pit trophy thresholds use frozen ranks after a scoreboard gap',async ()=>{
    await cooldownBoard();
    const scores = async ()=>(await post('/arena/scores/list')).body;
    const initial = await scores();
    assert.deepEqual([initial.promotion_trophy_amount,initial.relegation_trophy_amount],[75,25]);
    await sql("DELETE FROM users WHERE player_id='leader'");
    const saved = await scores();
    assert.deepEqual(saved.results.map(row=>row.rank_id),[2,3,4]);
    assert.deepEqual([saved.promotion_trophy_amount,saved.relegation_trophy_amount],[0,25]);
});

test('rank ties use earliest score then player ID and settlement freezes places',async ()=>{
    assert.equal(await energy(),5);
    await sql('UPDATE pit_players SET score=25,achieved_at=?,last_battle_at=?,team=?',[now,now,'[]']);
    for (const [id,at] of [['z',now-2],['a',now-1],['b',now-1]]) {
        const user = await sql("INSERT INTO users(secret,session_id,player_id) VALUES ('fixture',?,?)",[randomUUID(),id]);
        await sql('INSERT INTO pit_players SET ?',{user_id:user.insertId,event_id,score:25,achieved_at:at,last_battle_at:at,team:'[]'});
    }
    const scores = async ()=>(await post('/arena/scores/list')).body.results;
    assert.deepEqual((await scores()).map(r=>r.player_id),['z','a','b',player_id]);
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now,now,now]);
    assert.equal((await scores())[3].rank_id,4);
    await sql("DELETE FROM users WHERE player_id='z'");
    assert.equal((await scores()).at(-1).rank_id,4);
    assert.equal((await post('/arena/rewards/pending/list')).body.result[0].rank,4);
});

test('real SSE sends current event on reconnect, one phase update and one expiry',async t=>{
    const token = require('jsonwebtoken').sign({session_id},'local-fixture');
    async function stream() {
        const controller = new AbortController();
        const r = await fetch(env.origin+'/sse?since=1&token='+encodeURIComponent(token),{signal:controller.signal});
        assert.equal(r.status,200);
        const frames = [];
        const done = (async ()=>{
            let pending = '';
            try {
                for await (const part of r.body.pipeThrough(new TextDecoderStream())) {
                    pending += part;
                    const chunks = pending.split('\n\n');
                    pending = chunks.pop();
                    for (const frame of chunks) if (frame.startsWith('event: arena:')) {
                        const [name,data] = frame.split('\n');
                        frames.push([name.slice(7),JSON.parse(data.slice(6)).current_phase]);
                    }
                }
            } catch (e) { if (!controller.signal.aborted) throw e; }
        })();
        const close = async ()=>{ controller.abort(); await done; };
        t.after(close);
        const wait = async count=>{
            for (let i=0;i<150 && frames.length<count;i++) await new Promise(resolve=>setTimeout(resolve,30));
            assert.equal(frames.length,count);
        };
        await wait(1);
        return {frames,close,wait};
    }
    const first = await stream();
    await first.close();
    const current = await stream();
    await sql('UPDATE pit_events SET closes_at=?',[now]);
    await current.wait(2);
    await sql('UPDATE pit_events SET kickout_at=?,rewards_at=?,ends_at=?',[now,now,now+1]);
    await current.wait(3);
    assert.deepEqual(current.frames,[['arena:event-started','ACTIVE'],['arena:event-phase-change','GRACE_NO_NEW_BATTLES'],
        ['arena:event-phase-change','ENDED']]);
});

test('a second worker cannot charge for an active match, and mismatched admission rolls back a turn',async ()=>{
    assert.equal((await enter()).status,200);
    const id = last('battle:start').battle_id;
    const live = env.battles.get(id);
    env.battles.delete(id);
    try {
        assert.equal((await enter()).body.error.code,'SENT_INVITE_PENDING');
        const wild_morty_id=randomUUID();
        env.world.SpawnedMorties.set('pit',[{wild_morty_id,state:'WORLD',morty_id:'MortyScruffy',placement:[1,2]}]);
        assert.equal((await post('/session/battle-wild-morty',{wild_morty_id})).status,409);
        assert.equal(env.world.SpawnedMorties.get('pit')[0].state,'WORLD');
        assert.equal(await energy(),4);
        assert.equal((await sql('SELECT * FROM pit_matches')).length,1);
    } finally { env.battles.set(id,live); }
    const [{start_hash}] = await sql('SELECT start_hash FROM pit_matches');
    await sql("UPDATE pit_matches SET start_hash=REPEAT('0',64)");
    assert.equal((await ready()).status,200);
    assert.equal((await move('ATTACK','AttackOutburst')).status,409);
    assert.deepEqual(await sql('SELECT turn_number FROM wild_encounters'),[{turn_number:0}]);
    const [row] = await sql('SELECT attacks_array FROM owned_morties');
    assert.equal(JSON.parse(row.attacks_array)[0].pp,12);
    await sql('UPDATE pit_matches SET start_hash=?',[start_hash]);
    assert.equal((await move('ATTACK','AttackOutburst')).status,200);
    assert.equal((await move()).status,200);
});

for (const score of [0,30]) for (const legacy of [false,true])
test('event loss applies the floor, saves damage and awards no trainer XP from '+score+', legacy '+legacy,async t=>{
    if (legacy) await sql('DELETE FROM trainer_growth');
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    await energy();
    await sql('UPDATE pit_players SET score=?,achieved_at=?,last_battle_at=?,team=?',[score,now,now,'[]']);
    await sql('UPDATE owned_morties SET hp=1');
    assert.equal((await enter()).status,200);
    const delta=last('battle:start').meta.attacker_lose_delta;
    assert.equal(delta,score===0 ? 0 : -10);
    for (let i=0;i<3 && env.battles.size;i++) {
        assert.equal((await ready()).status,200);
        assert.equal((await move('ATTACK','AttackOutburst')).status,200);
    }
    assert.equal(last('battle:turn-result').outcome,'LOSE');
    assert.deepEqual(await sql('SELECT score,streak FROM pit_players'),[{score:score+delta,streak:0}]);
    assert.deepEqual(await sql('SELECT hp FROM owned_morties'),[{hp:0}]);
    assert.deepEqual(await sql('SELECT xp FROM users'),[{xp:0}]);
});

test('lost worker releases a stale admission without points, refunds or duplicate tutorial',async ()=>{
    assert.equal((await enter(true,true)).status,200);
    const id = last('battle:start').battle_id;
    clearTimeout(env.battles.get(id).timeoutId);
    env.battles.delete(id);
    assert.equal((await post('/session/heal')).status,409);
    await sql('UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 4 MINUTE WHERE battle_id=?',[id]);
    assert.equal((await post('/session/heal')).status,200);
    assert.equal((await enter(true,true)).body.energy,4);
    assert.equal((await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[id]))[0].outcome,'ABANDONED');
    assert.equal((await post('/arena/scores/list')).status,404);
    assert.equal((await move()).status,200);
});

test('losing the last stream during a coupon entry rolls back and allows a connected retry',async t=>{
    const {stream,until} = require('./stream');
    const first = await stream(env,t,session_id);
    assert.equal(await energy(),5);
    await sql('UPDATE pit_players SET energy=0,due=?',[now+1800000]);
    const admit = arena.admit;
    let dropped = false;
    t.mock.method(arena,'admit',async (...args)=>{
        const entry = await admit(...args);
        if (!dropped) {
            await first.close();
            await until(()=>!env.world.activeSseConnections.has(player_id));
            dropped = true;
        }
        return entry;
    });
    const rejected = await enter(false);
    assert.ok(dropped);
    assert.equal(rejected.status,409);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
    assert.deepEqual(await sql('SELECT * FROM pit_matches'),[]);
    assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
    assert.equal(env.battles.size,0);
    const replacement = await stream(env,t,session_id);
    // Keep consuming the response through admission. An unread fetch can be collected.
    global.gc?.();
    assert.equal((await enter(false)).status,200);
    await until(()=>replacement.messages.some(([name])=>name==='battle:start'));
    const starts = replacement.messages.filter(([name])=>name==='battle:start');
    assert.equal(starts.length,1);
    assert.ok(env.battles.has(starts[0][1].battle_id));
    assert.ok(!first.messages.some(([name])=>name==='battle:start'));
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:1}]);
    assert.equal(env.battles.size,1);
    const battle_id = starts[0][1].battle_id;
    assert.equal((await post('/session/battle/move',{battle_id,owned_morty_id,type:'RUN'})).status,200);
    await until(()=>replacement.messages.some(([name,data])=>name==='battle:turn-result' && data.battle_id===battle_id));
    await replacement.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
});

test('an old session stream cannot receive or authorize a paid start',async ()=>{
    const send = env.world.activeSseConnections.get(player_id);
    env.world.activeSseConnections.set(player_id,{sessionHex:'old',sseSend:send});
    assert.equal((await enter()).status,409);
    assert.equal(last('battle:start'),undefined);
    assert.equal(await energy(),5);
    env.world.activeSseConnections.set(player_id,send);
    assert.equal((await enter()).body.energy,4);
});

test('same-session stream handoff during entry receives one start and one debit',async t=>{
    const admit = arena.admit;
    const received = [];
    t.mock.method(arena,'admit',async (...args)=>{
        const entry = await admit(...args);
        env.world.activeSseConnections.set(player_id,{
            sessionHex:session_id.replaceAll('-',''),sseSend:(name,json)=>received.push([name,JSON.parse(json)])
        });
        return entry;
    });
    assert.equal((await enter()).status,200);
    assert.equal(last('battle:start'),undefined);
    const starts = received.filter(([name])=>name==='battle:start');
    assert.equal(starts.length,1);
    assert.ok(env.battles.has(starts[0][1].battle_id));
    assert.equal(await energy(),4);
});

test('stream loss at commit releases the private battle without undoing a committed payment',async t=>{
    const admit = arena.admit;
    t.mock.method(arena,'admit',async (db,...args)=>{
        const entry = await admit(db,...args);
        const commit = db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            env.world.activeSseConnections.delete(player_id);
        },{times:1});
        return entry;
    });
    assert.equal((await enter()).status,200);
    assert.equal(last('battle:start'),undefined);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'ABANDONED'}]);
    assert.equal(env.battles.size,0);
    assert.equal(await energy(),4);
    assert.deepEqual(await sql('SELECT score_after FROM pit_matches'),[{score_after:null}]);
});

test('a failed start write clears the committed encounter before the next request',async ()=>{
    env.world.activeSseConnections.set(player_id,()=>false);
    assert.equal((await enter()).body.energy,4);
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'ABANDONED'}]);
    assert.equal(await energy(),4);
});

test('a new login abandons the previous Pit entry without a fee, refund or score change',async ()=>{
    assert.equal((await enter()).body.energy,4);
    const [{secret}] = await sql('SELECT secret FROM users');
    assert.equal((await post('/user/login',{secret})).status,200);
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'ABANDONED'}]);
    assert.deepEqual(await sql('SELECT score_after FROM pit_matches'),[{score_after:null}]);
    assert.deepEqual(await sql('SELECT energy FROM pit_players'),[{energy:4}]);
    assert.equal(last('battle:turn-result'),undefined);
});

for (const change of ['expires','reopens']) {
    test('pending rewards skip a season that '+change+' before its lock',async t=>{
        const previous = event_id;
        assert.equal((await enter(true,true)).body.used_energy,false);
        assert.equal((await move()).status,200);
        await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now-3000,now-2000,now-1000]);
        event_id = randomUUID();
        await sql('INSERT INTO pit_events SET ?',{event_id,visible_at:now-1000,starts_at:now-900,closes_at:now+60000,
            kickout_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
        assert.equal(await energy(),5);
        assert.equal((await enter(true,true)).body.energy,4);
        assert.equal((await move()).status,200);
        await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=? WHERE event_id=?',[now,now,now,event_id]);

        // Commit a schedule change on another connection between discovery and FOR UPDATE.
        const acquire = env.pool.getConnection.bind(env.pool);
        let changed = false;
        t.mock.method(env.pool,'getConnection',async ()=>{
            const db = await acquire();
            const execute = db.execute.bind(db);
            t.mock.method(db,'execute',async (statement,args)=>{
                const result = await execute(statement,args);
                if (!changed && statement.startsWith('SELECT p.event_id FROM pit_players')) {
                    changed = true;
                    assert.equal(result[0].length,2);
                    if (change==='expires') await sql('UPDATE pit_events SET ends_at=? WHERE event_id=?',[now,previous]);
                    else await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=? WHERE event_id=?',
                        [now+60000,now+90000,now+120000,previous]);
                }
                return result;
            });
            return db;
        });
        const pending = await post('/arena/rewards/pending/list');
        assert.ok(changed);
        assert.equal(pending.status,200);
        assert.deepEqual(pending.body.result.map(r=>[r.event_id,r.rank]),[[event_id,1]]);
        assert.deepEqual(await sql('SELECT settled_rewards,final_rank FROM pit_events JOIN pit_players USING(event_id) WHERE event_id=?',
            [previous]),[{settled_rewards:null,final_rank:null}]);
        assert.equal((await post('/arena/rewards/claim',{event_id:previous})).status,change==='expires'?404:409);
        assert.equal((await post('/arena/rewards/claim')).status,200);
        assert.equal((await post('/arena/rewards/claim')).body.error.code,'ALREADY_CLAIMED');
        assert.deepEqual((await post('/arena/rewards/pending/list')).body.result,[]);
    });
}

test('Fight Pit freezes a large tied board in batches and rolls back a late failure',async t=>{
    await cooldownBoard();
    const ids = Array.from({length:500},(_,i)=>'pit-'+String(i).padStart(3,'0'));
    await sql('INSERT INTO users(secret,session_id,player_id) VALUES ?',
        [ids.map(id=>['fixture',randomUUID(),id]).reverse()]);
    await sql("INSERT INTO pit_players(event_id,user_id,score,achieved_at,last_battle_at,team) "+
        "SELECT ?,id,60,?,?,'[]' FROM users WHERE player_id LIKE 'pit-%'",[event_id,now,now]);
    const scores = ()=>post('/arena/scores/list');
    await sql("CREATE TRIGGER fail_rank BEFORE UPDATE ON pit_players FOR EACH ROW "+
        "BEGIN IF NEW.final_rank=501 THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try {
        assert.equal((await scores()).status,500);
        assert.deepEqual(await sql('SELECT final_rank FROM pit_players WHERE final_rank IS NOT NULL'),[]);
        assert.equal((await sql('SELECT settled_rewards FROM pit_events'))[0].settled_rewards,null);
    } finally { await sql('DROP TRIGGER fail_rank'); }

    const acquire = env.pool.getConnection.bind(env.pool);
    let writes = 0;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db = await acquire();
        for (const method of ['execute','query']) {
            const run = db[method].bind(db);
            t.mock.method(db,method,async (statement,args)=>{
                if (statement.startsWith('UPDATE pit_players SET final_rank')) ++writes;
                return run(statement,args);
            });
        }
        return db;
    });
    const {status,body} = await scores();
    assert.equal(status,200);
    assert.deepEqual(body.results.map(r=>r.player_id),['leader',...ids,player_id,'third','fourth']);
    assert.deepEqual(body.results.map(r=>r.rank_id),Array.from({length:504},(_,i)=>i+1));
    assert.equal((await post('/arena/rewards/pending/list')).body.result[0].rank,502);
    assert.equal(writes,3);
});

test('a player leaving during Fight Pit settlement cancels the stale snapshot',async t=>{
    await cooldownBoard();
    const acquire = env.pool.getConnection.bind(env.pool);
    let departed = false;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db = await acquire();
        const execute = db.execute.bind(db);
        t.mock.method(db,'execute',async (statement,args)=>{
            const result = await execute(statement,args);
            if (!departed && statement.includes('ORDER BY final_rank,score DESC')) {
                departed = true;
                await sql("DELETE FROM users WHERE player_id='leader'");
            }
            return result;
        });
        return db;
    });
    const claim = ()=>post('/arena/rewards/claim');
    assert.deepEqual(await claim(),{status:409,body:{error:{code:'FAILED'}}});
    assert.ok(departed);
    assert.deepEqual(await sql('SELECT final_rank FROM pit_players WHERE final_rank IS NOT NULL OR grants IS NOT NULL'),[]);
    assert.equal((await sql('SELECT settled_rewards FROM pit_events'))[0].settled_rewards,null);
    assert.equal((await post('/arena/rewards/pending/list')).body.result[0].rank,1);
    assert.equal((await claim()).status,200);
    assert.equal((await claim()).body.error.code,'ALREADY_CLAIMED');
});

test('Fight Pit entry crossing close before commit rolls back energy and admission',async t=>{
    require('./late-event')(t,Math.ceil(now/1000)+60);
    assert.equal((await enter()).status,409);
    assert.equal(await energy(),5);
    assert.deepEqual(await sql('SELECT * FROM pit_matches'),[]);
    assert.equal(env.battles.size,0);
    assert.equal(last('battle:start'),undefined);
    assert.equal((await enter()).status,200);
    assert.equal(await energy(),4);
});

test('Fight Pit turn crossing kickout rolls back the finishing item, score and XP',async t=>{
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[player_id]);
    assert.equal((await enter()).status,200);
    assert.equal((await ready()).status,200);
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?',[now-1,now+45000]);
    require('./late-event')(t,Math.ceil(now/1000)+45);
    assert.equal((await move('ITEM','ItemMrMeeseek')).status,409);
    assert.deepEqual(await sql("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"),[{quantity:1}]);
    assert.deepEqual(await sql('SELECT xp FROM users'),[{xp:0}]);
    assert.deepEqual(await sql('SELECT score_after FROM pit_matches'),[{score_after:null}]);
    assert.deepEqual(await sql('SELECT score,energy FROM pit_players'),[{score:0,energy:4}]);
    assert.deepEqual(await sql('SELECT turn_number,outcome FROM wild_encounters'),[{turn_number:0,outcome:'ACTIVE'}]);
    assert.equal(last('battle:turn-result'),undefined);
    assert.equal(last('challenge:complete'),undefined);
    assert.equal((await move('ITEM','ItemMrMeeseek')).status,200);
    assert.deepEqual(await sql('SELECT score,energy FROM pit_players'),[{score:25,energy:4}]);
});

for (const stage of ['ready','move','stream'])
test('shortened Pit schedule releases the party at kickout during '+stage,async t=>{
    const {stream,until} = require('./stream');
    const live = stage==='stream' ? await stream(env,t,session_id) : null;
    assert.equal((await enter()).status,200);
    if (live) await until(()=>live.messages.some(([name])=>name==='battle:start'));
    const [battle_id] = env.battles.keys();
    if (stage==='move') assert.equal((await ready()).status,200);
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?',[now-2000,now-1000]);
    if (stage==='ready') assert.equal((await ready()).status,409);
    if (stage==='move') assert.equal((await move('ATTACK','AttackOutburst')).status,409);
    const messages = live?.messages ?? events;
    if (live) await until(()=>messages.some(([name])=>name==='battle:turn-result'));
    assert.equal(env.battles.has(battle_id),false);
    assert.deepEqual(messages.filter(([key])=>key==='battle:turn-result').map(([,data])=>data.outcome),['ABANDONED']);
    assert.equal((await post('/session/battle/ready',{battle_id})).status,404);
    assert.deepEqual(await sql('SELECT outcome,turn_number FROM wild_encounters'),[{outcome:'ABANDONED',turn_number:0}]);
    assert.deepEqual(await sql('SELECT score,energy,achieved_at FROM pit_players'),[{score:0,energy:4,achieved_at:null}]);
    assert.equal((await post('/session/heal')).status,200);
    if (live) {
        await live.close();
        await until(()=>!env.world.activeSseConnections.has(player_id));
    }
});

test('a stale Fight Pit poll cannot end a live match or announce a false expiry',async t=>{
    const {stream,until} = require('./stream');
    const live = await stream(env,t,session_id);
    await until(()=>live.messages.some(([key])=>key==='arena:event-started'));
    assert.equal((await enter()).status,200);
    const execute = env.pool.execute.bind(env.pool);
    let stale = false;
    t.mock.method(env.pool,'execute',async (statement,args)=>{
        if (!stale && statement.includes('FROM pit_events WHERE visible_at')) {
            stale = true;
            return [[],[]];
        }
        return execute(statement,args);
    });
    await until(()=>stale);
    await sql('UPDATE pit_events SET closes_at=?',[now]);
    await until(()=>live.messages.some(([key,data])=>key.startsWith('arena:') && data.current_phase==='GRACE_NO_NEW_BATTLES'));
    assert.deepEqual(live.messages.filter(([key])=>key.startsWith('arena:')).map(([,data])=>data.current_phase),
        ['ACTIVE','GRACE_NO_NEW_BATTLES']);
    assert.equal(env.battles.size,1);
    const [battle_id] = env.battles.keys();
    assert.equal((await post('/session/battle/ready',{battle_id})).status,200);
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id) && !env.battles.size);
});

test('a rescheduled settled Pit cannot supply new challenges while another playable Pit can',async ()=>{
    const {periods,draw} = require('../lib/challenges');
    const ends = periods(Math.floor(now/1000));
    const pitTags = ['BattleCompleteArena','BattleWinArena'];
    async function eligibleTrainer(prefix) {
        for (let i=0;i<500;i++) {
            const player = prefix+i;
            if (!['daily','weekly'].every((kind,index)=>draw(player,kind,ends[kind],true,1,true)
                .some(row=>row.tag===pitTags[index]))) continue;
            const key = randomUUID();
            const user = await sql("INSERT INTO users(secret,session_id,player_id,level,xp,xp_lower,xp_upper) VALUES ('fixture',?,?,1,0,0,100)",[key,player]);
            await sql('INSERT INTO trainer_growth(user_id,player_id) VALUES (?,?)',[user.insertId,player]);
            return async ()=>{
                const response = await post('/session/challenge/list',{session_id:key});
                assert.equal(response.status,200);
                assert.equal(response.body.length,9);
                return response.body;
            };
        }
        assert.fail('No trainer selected for both Pit objectives');
    }
    const original = await eligibleTrainer('existing');
    const fresh = await eligibleTrainer('fresh');
    const next = await eligibleTrainer('next');
    const objectives = rows=>rows.filter(row=>pitTags.includes(row.tag)).map(row=>row.tag).sort();
    const initial = await original();
    assert.deepEqual(objectives(initial),pitTags);
    const [schedule] = await sql('SELECT * FROM pit_events');
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now-3000,now-2000,now-1000]);
    assert.equal((await post('/arena/rewards/list')).status,200);
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',
        [schedule.closes_at,schedule.kickout_at,schedule.rewards_at]);
    assert.equal((await enter()).body.error.code,'ARENA_NOT_ACTIVE');
    assert.deepEqual(await original(),initial);
    const withoutPit = await fresh();
    assert.deepEqual(objectives(withoutPit),[]);
    await sql('INSERT INTO pit_events SET ?',{...schedule,event_id:randomUUID()});
    assert.deepEqual(objectives(await next()),pitTags);
    assert.deepEqual(await fresh(),withoutPit);
});

test('Fight Pit retreat waiting on a locked turn cannot score after timeout',async t=>{
    assert.equal((await enter()).status,200);
    const {battle_id} = last('battle:start');
    assert.equal((await ready()).status,200);
    const battle = env.battles.get(battle_id);
    const acquire = env.pool.getConnection.bind(env.pool);
    const blocker = await acquire();
    await blocker.beginTransaction();
    const reached = Promise.withResolvers();
    try {
        await blocker.execute('SELECT battle_id FROM wild_encounters WHERE battle_id=? FOR UPDATE',[battle_id]);
        t.mock.method(env.pool,'getConnection',async ()=>{
            const connection = await acquire();
            const execute = connection.execute.bind(connection);
            t.mock.method(connection,'execute',(sql,...args)=>{
                const result = execute(sql,...args);
                if (sql.startsWith('SELECT * FROM wild_encounters WHERE battle_id=? FOR UPDATE')) reached.resolve();
                return result;
            });
            return connection;
        });
        const retreat = move('RUN');
        await Promise.race([reached.promise,retreat.then(()=>assert.fail('Expected blocked turn'))]);
        const expired = battle.deadline+1;
        t.mock.method(Date,'now',()=>expired);
        await blocker.commit();
        assert.equal((await retreat).status,409);
    } finally {
        await blocker.rollback();
        blocker.release();
    }
    assert.equal(last('battle:turn-result').outcome,'ABANDONED');
    assert.deepEqual(await sql('SELECT score_after FROM pit_matches'),[{score_after:null}]);
    assert.deepEqual(await sql('SELECT score,energy FROM pit_players'),[{score:0,energy:4}]);
    assert.deepEqual(await sql('SELECT turn_number,outcome FROM wild_encounters'),[{turn_number:0,outcome:'ABANDONED'}]);
});

test('Fight Pit retreat before READY rolls back a staged penalty when readiness expires',async t=>{
    assert.equal((await enter()).status,200);
    const battle = env.battles.get(last('battle:start').battle_id);
    await sql('UPDATE pit_players SET score=25,achieved_at=?,last_battle_at=?,team=?',[now,now,'[]']);
    const challenges = require('../lib/challenges');
    const commit = challenges.commit;
    let staged;
    t.mock.method(challenges,'commit',async (db,...args)=>{
        const [[row]] = await db.execute('SELECT score_after FROM pit_matches');
        staged = row.score_after;
        battle.readyBy = Date.now();
        return commit(db,...args);
    },{times:1});
    const response = await move('RUN');
    assert.equal(staged,15);
    assert.equal(response.status,409);
    assert.equal(last('battle:turn-result').outcome,'ABANDONED');
    assert.deepEqual(await sql('SELECT score_after FROM pit_matches'),[{score_after:null}]);
    assert.deepEqual(await sql('SELECT score,energy FROM pit_players'),[{score:25,energy:4}]);
    assert.deepEqual(await sql('SELECT turn_number,outcome FROM wild_encounters'),[{turn_number:0,outcome:'ABANDONED'}]);
});

test('Fight Pit claim crossing event end during receipt write rolls back the whole tier',async t=>{
    await cooldownBoard();
    await sql('DELETE FROM owned_items');
    const pending = async ()=>(await post('/arena/rewards/pending/list')).body.result;
    assert.equal((await pending())[0].rank,2);
    const acquire = env.pool.getConnection.bind(env.pool);
    let marked = false;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db = await acquire();
        const execute = db.execute.bind(db);
        const query = db.query.bind(db);
        t.mock.method(db,'execute',async (statement,...args)=>{
            const result = await execute(statement,...args);
            if (statement.startsWith('UPDATE pit_players SET grants=')) marked = true;
            return result;
        });
        t.mock.method(db,'query',async (statement,...args)=>{
            if (marked && statement.includes('UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))'))
                return query('SELECT ends_at AS ms FROM pit_events WHERE event_id=?',[event_id]);
            return query(statement,...args);
        });
        return db;
    },{times:1});
    const reply = await post('/arena/rewards/claim');
    assert.ok(marked);
    assert.equal(reply.status,409);
    assert.deepEqual(await sql('SELECT * FROM owned_items'),[]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users WHERE player_id=?',[player_id]),[{coins:0,coupons:3}]);
    assert.deepEqual(await sql('SELECT final_rank,grants FROM pit_players WHERE final_rank=2'),[{final_rank:2,grants:null}]);
});

test('Fight Pit recovery clears four full stacks through healing and revivals before one payout',async ()=>{
    await cooldownBoard();
    await sql('UPDATE pit_players SET score=100 WHERE score=50');
    await sql('DELETE FROM owned_items');
    const stock = {ItemFullRecover:10,ItemPureSerum:10,ItemHalzinger:10,ItemPureHalzinger:10};
    for (const item_id of Object.keys(stock))
        await sql('INSERT INTO owned_items SET ?',{player_id,item_id,quantity:10});
    const targets = [randomUUID(),randomUUID(),randomUUID(),randomUUID(),randomUUID()];
    for (const [i,id] of targets.entries())
        await sql('INSERT INTO owned_morties SET ?',{player_id,owned_morty_id:id,morty_id:'MortyDefault',
            level:5,hp:i<2?0:1,hp_stat:21,variant:'Normal',attacks_array:'[]'});
    const pending = async ()=>(await post('/arena/rewards/pending/list')).body.result;
    const claim = ()=>post('/arena/rewards/claim');
    const profile = async ()=>(await post('/session/player-details')).body;
    const quantities = data=>Object.fromEntries(data.owned_items.map(i=>[i.item_id,i.quantity]));
    const steps = [['ItemHalzinger',0,10],['ItemPureHalzinger',1,21],['ItemPureSerum',0,21],
        ['ItemPureSerum',2,21],['ItemFullRecover',3,21],['ItemFullRecover',4,21]];
    for (const [item_id,index,hp] of steps) {
        assert.equal((await pending())[0].rank,1);
        assert.deepEqual(await claim(),{status:409,body:{error:{code:'NOT_ENOUGH_SPACE'}}});
        const before = await profile();
        assert.deepEqual([before.coins,before.coupons],[0,3]);
        assert.deepEqual(quantities(before),stock);
        const use = await post('/session/use-item',{item_id,owned_morty_id:targets[index]});
        assert.equal(use.status,200);
        assert.equal(use.body.owned_morties[0].hp,hp);
        assert.deepEqual(use.body.owned_items,[{item_id,quantity:--stock[item_id]}]);
    }
    const replies = await Promise.all([claim(),claim()]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    assert.equal(replies.find(r=>r.status===409).body.error.code,'ALREADY_CLAIMED');
    const saved = await profile();
    assert.deepEqual([saved.coins,saved.coupons],[12500,3]);
    assert.deepEqual(quantities(saved),{ItemFullRecover:10,ItemPureSerum:10,
        ItemHalzinger:10,ItemPureHalzinger:10,ItemMegaSeedLevelUp:5});
    for (const id of targets) assert.equal(saved.owned_morties.find(m=>m.owned_morty_id===id).hp,21);
    assert.deepEqual(await pending(),[]);
});

test('a conflicting trainer receipt blocks Fight Pit before spending energy',async()=>{
    await sql("UPDATE trainer_growth SET player_id='wrong-owner'");
    const before=await energy();
    assert.equal((await enter()).status,409);
    assert.equal(await energy(),before);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
    assert.deepEqual(await sql('SELECT * FROM pit_matches'),[]);
    assert.equal(last('battle:start'),undefined);
});

test('older trainer can score, reload and claim a Pit tier without changing either XP record',async()=>{
    await sql('DELETE FROM trainer_growth');
    await sql('DELETE FROM morty_growth');
    await sql('UPDATE users SET level=5,xp=148,xp_lower=100,xp_upper=225');
    await sql('DELETE FROM owned_items');
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[player_id]);
    assert.equal(await energy(),5);
    assert.equal((await enter()).status,200);
    assert.equal(await energy(),4);
    assert.equal((await ready()).status,200);
    assert.equal((await move('ITEM','ItemMrMeeseek')).status,200);
    const result=last('battle:turn-result');
    assert.equal(result.outcome,'WIN');
    assert.equal(result.player_datas.player.player_xp_datas,undefined);
    assert.deepEqual(result.player_datas.player.xp_datas,[]);
    assert.equal((await move()).status,404);
    assert.deepEqual(await sql('SELECT xp_earned,trainer_xp FROM bot_xp_awards'),[{xp_earned:0,trainer_xp:0}]);
    const [score]=(await post('/arena/scores/list')).body.results;
    assert.deepEqual([score.score,score.rank_id],[25,1]);
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now,now,now]);
    const claims=await Promise.all([post('/arena/rewards/claim'),post('/arena/rewards/claim')]);
    assert.deepEqual(claims.map(r=>r.status).sort(),[200,409]);
    const profile=(await post('/session/player-details')).body;
    assert.deepEqual([profile.level,profile.xp,profile.xp_lower,profile.xp_upper],[5,148,100,225]);
    assert.equal(profile.owned_morties[0].xp,125);
    assert.equal(profile.coins,12500);
    assert.deepEqual(await sql('SELECT * FROM trainer_growth'),[]);
    assert.deepEqual(await sql('SELECT * FROM morty_growth'),[]);
    assert.ok(!foreign.includes('battle:turn-result'));
});

test('older trainer receives playable Pit challenges and a paid tutorial credits each once',async()=>{
    const {draw,periods}=require('../lib/challenges');
    const ends=periods(Math.floor(now/1000));
    const tags=['BattleCompleteArena','BattleWinArena'];
    const id=Array.from({length:500},(_,i)=>'legacy'+i).find(candidate=>
        ['daily','weekly'].every((kind,i)=>draw(candidate,kind,ends[kind],false,1,true).some(r=>r.tag===tags[i])) &&
        draw(candidate,'weekly',ends.weekly,false,1,true).some(r=>r.tag==='BattleWinPvP'));
    assert.ok(id);
    await sql('DELETE FROM trainer_growth');
    await sql('DELETE FROM morty_growth');
    for (const table of ['users','owned_morties','decks','owned_items','owned_avatars'])
        await sql('UPDATE '+table+' SET player_id=? WHERE player_id=?',[id,player_id]);
    env.world.activeSseConnections.set(id,env.world.activeSseConnections.get(player_id));
    const board=async()=>(await post('/session/challenge/list')).body;
    const progress=async()=>(await board()).filter(r=>tags.includes(r.tag)).map(r=>r.progress);
    assert.deepEqual(await progress(),[0,0]);
    assert.ok(!(await board()).some(r=>r.tag==='PlayerLevelUp'));
    const botWins = async ()=>(await board()).find(r=>r.tag==='BattleWinPvP').progress;
    assert.equal(await botWins(),0);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[id]);
    await energy();
    await sql('UPDATE pit_players SET energy=0,due=?',[now+1800000]);
    assert.equal((await enter(false,true)).status,200);
    assert.equal((await ready()).status,200);
    await sql("CREATE TRIGGER fail_legacy_score BEFORE UPDATE ON pit_matches FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await move('ITEM','ItemMrMeeseek')).status,500);
        assert.deepEqual(await progress(),[0,0]);
        assert.deepEqual(await sql('SELECT score FROM pit_players'),[{score:0}]);
        assert.deepEqual(await sql('SELECT * FROM bot_xp_awards'),[]);
        assert.deepEqual(await sql("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"),[{quantity:1}]);
        assert.equal(last('battle:turn-result'),undefined);
    } finally { await sql('DROP TRIGGER fail_legacy_score'); }
    assert.equal((await move('ITEM','ItemMrMeeseek')).status,200);
    assert.equal((await move('ITEM','ItemMrMeeseek')).status,404);
    assert.equal(await botWins(),0);
    assert.deepEqual(await progress(),[1,1]);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:1}]);
});

for (const persisted of [false,true]) test('uncertain Fight Pit admission commit, persisted '+persisted,async t=>{
    require('./commit-fault')(t,persisted);
    const response = await enter();
    assert.equal(response.status,persisted?200:500);
    if (!persisted) {
        assert.equal(last('battle:start'),undefined);
        assert.deepEqual(await sql('SELECT * FROM pit_matches'),[]);
        assert.equal(await energy(),5);
        assert.equal((await enter()).status,200);
    }
    assert.equal((await enter()).status,409);
    assert.equal(await energy(),4);
    const {battle_id} = last('battle:start');
    assert.deepEqual(await sql('SELECT battle_id FROM pit_matches'),[{battle_id}]);
    assert.equal(events.filter(([name])=>name==='battle:start').length,1);
    assert.equal((await move()).status,200);
    assert.deepEqual(await sql('SELECT battle_id,outcome FROM wild_encounters'),[{battle_id,outcome:'RUN'}]);
});

for (const mode of ['persisted','rollback','outage']) test('ranked payout commit recovery arena '+mode,async t=>{
    await cooldownBoard();
    const claim = ()=>post('/arena/rewards/claim');
    const pending = ()=>post('/arena/rewards/pending/list');
    const balance = async ()=>(await sql('SELECT coins FROM users WHERE player_id=?',[player_id]))[0].coins;
    const expected = 11500;
    require('./commit-fault').payout(t,mode,env.pool);
    let response = await claim();
    assert.equal(response.status,mode==='persisted' ? 200 : 500);
    if (mode==='rollback') {
        assert.equal(await balance(),0);
        assert.equal((await pending()).body.result.length,1);
        response = await claim();
        assert.equal(response.status,200);
    }
    const [receipt] = await sql('SELECT * FROM ranked_payout_receipts');
    assert.equal(receipt.event_id,event_id);
    assert.equal(receipt.kind,'arena');
    if (mode!=='outage') {
        const [row] = await sql('SELECT grants FROM pit_players WHERE grants IS NOT NULL');
        assert.deepEqual(response.body,{result:typeof row.grants==='string' ? JSON.parse(row.grants) : row.grants});
    }
    assert.equal((await claim()).body.error.code,'ALREADY_CLAIMED');
    assert.deepEqual((await pending()).body.result,[]);
    assert.equal(await balance(),expected);
    assert.equal((await sql('SELECT * FROM ranked_payout_receipts')).length,1);
});

test('ranked payout commit recovery never attributes another winning claim to the failed attempt',async t=>{
    await cooldownBoard();
    const claim = ()=>post('/arena/rewards/claim');
    const grant = require('../lib/grant');
    const ranked = grant.rankedPayout;
    let competing;
    t.mock.method(grant,'rankedPayout',async (db,...args)=>{
        const staged = await ranked(db,...args);
        const get = env.pool.getConnection.bind(env.pool);
        t.mock.method(db,'commit',async ()=>{
            // The retry wins immediately after the failed connection is discarded.
            t.mock.method(env.pool,'getConnection',async ()=>{
                competing = await claim();
                return get();
            },{times:1});
            throw new Error('Synthetic rollback');
        },{times:1});
        return staged;
    },{times:1});
    assert.equal((await claim()).status,500);
    assert.equal(competing.status,200);
    assert.equal((await sql('SELECT * FROM ranked_payout_receipts')).length,1);
    assert.deepEqual(await sql('SELECT coins FROM users WHERE player_id=?',[player_id]),[{coins:11500}]);
});

test('event entry refuses damaged lead slots before tutorial, energy or coupon use',async()=>{
    assert.equal(await energy(),5);
    await sql('UPDATE owned_morties SET attacks_array=?',[JSON.stringify([{attack_id:'AttackOutburst',pp:1,pp_stat:12}])]);
    assert.equal((await enter(true,true)).status,409);
    assert.equal((await enter()).status,409);
    assert.equal(await energy(),5);
    await sql('UPDATE pit_players SET energy=0,due=?',[now+1800000]);
    assert.equal((await enter(false)).status,409);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
    assert.deepEqual(await sql('SELECT * FROM pit_matches'),[]);
    assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
    assert.equal(last('battle:start'),undefined);
    await sql('DELETE FROM morty_growth');
    assert.equal((await enter(false)).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move('ATTACK','AttackOutburst')).status,200);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:1}]);
});

test('event entry follows the first living member of the selected deck before charging',async()=>{
    const damaged=randomUUID();
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attack_stat,defence_stat,speed_stat,attacks_array) "+
        "VALUES (?,?,'MortyDefault',5,1,21,11,11,10,'[]')",[player_id,damaged]);
    await sql("INSERT INTO decks (player_id,deck_id,owned_morty_ids) VALUES (?,1,?)",
        [player_id,JSON.stringify([damaged,owned_morty_id])]);
    await sql('UPDATE users SET active_deck_id=1,decks_owned=2');
    assert.equal((await enter()).status,409);
    assert.equal(await energy(),5);
    assert.equal(last('battle:start'),undefined);
    await sql('UPDATE owned_morties SET hp=0 WHERE owned_morty_id=?',[damaged]);
    assert.equal((await enter()).status,200);
    assert.equal(last('battle:start').player.active_owned_morty,owned_morty_id);
    assert.equal(await energy(),4);
    assert.equal((await move()).status,200);
    assert.deepEqual(await sql('SELECT hp,attacks_array FROM owned_morties WHERE owned_morty_id=?',[damaged]),
        [{hp:0,attacks_array:'[]'}]);
});

test('event switch rejects unusable Pit reserve before retaliation and preserves the move window',async t=>{
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    const {broken,valid}=await require('./event-reserves')(sql,player_id,owned_morty_id);
    assert.equal((await enter()).status,200);
    assert.equal((await ready()).status,200);
    const before=await sql('SELECT hp,attacks_array FROM owned_morties ORDER BY id');
    assert.equal((await move('SWITCH',broken)).status,409);
    assert.equal(last('battle:turn-result'),undefined);
    assert.deepEqual(await sql('SELECT hp,attacks_array FROM owned_morties ORDER BY id'),before);
    assert.equal((await move('SWITCH',valid)).status,200);
    const turn=last('battle:turn-result');
    assert.equal(turn.player_datas.player.active_owned_morty,valid);
    assert.deepEqual(turn.turn_datas.map(d=>d.type),['SWITCH','ATTACK']);
    assert.equal(await energy(),4);
    assert.equal((await move()).status,200);
});

async function postponeSettledPit() {
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now,now,now]);
    assert.equal((await post('/arena/rewards/list')).status,200);
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now+60000,now+90000,now+120000]);
}

test('postponed settlement keeps the frozen catalog and rank beside a new active season',async t=>{
    const {stream,until} = require('./stream');
    await cooldownBoard();
    await postponeSettledPit();
    const next = randomUUID();
    await sql('INSERT INTO pit_events SET ?',{event_id:next,visible_at:now-5000,starts_at:now-1000,
        closes_at:now+60000,kickout_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
    const phases = rows=>rows.map(e=>[e.event_id,e.current_phase]);
    const listing = (await post('/arena/events/list')).body.events;
    assert.deepEqual(phases(listing),[[event_id,'GRACE_KICKOUT'],[next,'ACTIVE']]);
    assert.equal(listing[0].phase_time_remaining,listing[0].reward_time_remaining);
    assert.equal((await enter()).body.error.code,'ARENA_NOT_ACTIVE');
    assert.deepEqual((await post('/arena/rewards/pending/list')).body.result,[]);
    assert.equal((await post('/arena/rewards/claim')).body.error.code,'NO_REWARDS_PENDING');
    // Simulate a catalog change between settlement and a later server release.
    const frozen = (await post('/arena/rewards/list')).body.rewards.slice(0,-1);
    await sql('UPDATE pit_events SET settled_rewards=? WHERE event_id=?',[JSON.stringify(frozen),event_id]);
    assert.deepEqual((await post('/arena/rewards/list')).body.rewards,frozen);
    const live = await stream(env,t,session_id);
    const frames = ()=>live.messages.filter(([name])=>name.startsWith('arena:')).map(([,data])=>data);
    await until(()=>frames().length>=2);
    assert.deepEqual(phases(frames()),phases(listing));
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=? WHERE event_id=?',[now,now,now,event_id]);
    await until(()=>frames().length>=3);
    assert.deepEqual(phases(frames()).slice(2),[[event_id,'COOLDOWN']]);
    const [pending] = (await post('/arena/rewards/pending/list')).body.result;
    assert.deepEqual([pending.event_id,pending.rank,pending.rewards],[event_id,2,frozen]);
    await sql('DELETE FROM owned_items');
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMegaSeedLevelUp',10)",[player_id]);
    assert.equal((await post('/arena/rewards/claim')).status,409);
    const available = async ()=>(await post('/arena/energy/fetch',{event_id:next})).body.energy_amount;
    assert.equal(await available(),5);
    assert.equal((await post('/arena/battle/bot',{event_id:next,use_energy:true,is_tutorial:false})).status,200);
    await until(()=>live.messages.some(([key])=>key==='battle:start'));
    const {battle_id} = live.messages.find(([key])=>key==='battle:start')[1];
    assert.equal((await post('/session/battle/move',{battle_id,type:'RUN',owned_morty_id})).status,200);
    assert.deepEqual((await post('/arena/rewards/pending/list')).body.result.map(r=>r.event_id),[event_id]);
    await sql("UPDATE owned_items SET quantity=7 WHERE item_id='ItemMegaSeedLevelUp'");
    assert.equal((await post('/arena/rewards/claim')).status,200);
    assert.equal(await available(),4);
    assert.deepEqual(await sql('SELECT coins FROM users WHERE player_id=?',[player_id]),[{coins:11500}]);
    assert.equal((await post('/arena/rewards/claim')).body.error.code,'ALREADY_CLAIMED');
    await live.close();
});

test('postponed settlement drains a live Pit match before the next stream projection',async t=>{
    const {stream,until} = require('./stream');
    const live = await stream(env,t,session_id);
    await until(()=>live.messages.some(([key])=>key==='arena:event-started'));
    assert.equal((await enter()).status,200);
    await postponeSettledPit();
    await until(()=>live.messages.some(([key,data])=>key==='arena:event-phase-change' && data.current_phase==='GRACE_KICKOUT'));
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'ABANDONED'}]);
    assert.equal(await energy(),4);
    await live.close();
});

test('postponed settlement cannot strand a lost worker match across seasons',async ()=>{
    assert.equal((await enter()).status,200);
    const battle = last('battle:start').battle_id;
    clearTimeout(env.battles.get(battle).timeoutId);
    env.battles.delete(battle);
    await postponeSettledPit();
    const next = randomUUID();
    await sql('INSERT INTO pit_events SET ?',{event_id:next,visible_at:now-5000,starts_at:now-1000,
        closes_at:now+60000,kickout_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
    const admission = await post('/arena/battle/bot',{event_id:next,use_energy:true,is_tutorial:false});
    assert.equal(admission.status,200);
    assert.equal(admission.body.energy,4);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[battle]),[{outcome:'ABANDONED'}]);
    assert.equal((await move()).status,200);
});

for (const useEnergy of [true,false]) test('disconnected Pit room protects payment, energy '+useEnergy,async ()=>{
    assert.equal(await energy(),5);
    if (!useEnergy) await sql('UPDATE pit_players SET energy=0,due=?',[now+1800000]);
    const before=await sql('SELECT energy,due FROM pit_players');
    for (const room of ['null',' ']) {
        await sql('UPDATE users SET room_id=?',[room]);
        await sql('UPDATE room_ids SET room_id=?',[room]);
        assert.equal((await enter(useEnergy)).status,409);
        assert.deepEqual(await sql('SELECT energy,due FROM pit_players'),before);
        assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
        assert.deepEqual(await sql('SELECT * FROM pit_matches'),[]);
        assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
        assert.equal(last('battle:start'),undefined);
    }
    await sql("UPDATE users SET room_id='pit'");
    await sql("UPDATE room_ids SET room_id='pit'");
    assert.equal((await enter(useEnergy)).status,200);
    assert.equal(await energy(),useEnergy?4:0);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:useEnergy?3:1}]);
    assert.equal((await move()).status,200);
});

test('ranked Pit entries with missing team previews return an empty list without changing the save',async ()=>{
    await energy();
    const team=[{id:'MortyDefault',variant:'Normal'}];
    for (const [raw,expected] of [[null,[]],['null',[]],['[]',[]],[JSON.stringify(team),team]]) {
        await sql('UPDATE pit_players SET score=35,achieved_at=?,streak=2,team=?',[now,raw]);
        const board=await post('/arena/scores/list');
        assert.equal(board.status,200);
        const [row]=board.body.results;
        assert.deepEqual([row.score,row.streak,row.rank_id],[35,2,1]);
        assert.deepEqual(row.team,expected);
        assert.deepEqual(await sql('SELECT CAST(team AS CHAR) AS team FROM pit_players'),[{team:raw}]);
    }
});

for (const useEnergy of [true,false]) test('rejected Pit attack keeps one entry charge on timeout, energy '+useEnergy,async t=>{
    await energy();
    await sql('UPDATE pit_players SET score=35,achieved_at=?,streak=2,energy=?,due=?',
        [now,useEnergy?5:0,useEnergy?null:now+1800000]);
    assert.equal((await enter(useEnergy)).status,200);
    const battle=env.battles.get(last('battle:start').battle_id);
    const schedule=globalThis.setTimeout;
    let expire;
    t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{
        if (callback.name==='expireCampaignBattle' && args[0]===battle) expire=()=>callback(...args);
        return schedule(callback,delay,...args);
    });
    assert.equal((await ready()).status,200);
    const {deadline,timeoutId}=battle;
    await sql('UPDATE owned_morties SET hp=hp-1');
    const party=()=>sql('SELECT hp,attacks_array FROM owned_morties');
    const before=await party();
    assert.equal((await move('ATTACK','AttackOutburst')).status,409);
    assert.equal(battle.deadline,deadline);
    assert.equal(battle.timeoutId,timeoutId);
    assert.equal(last('battle:turn-result'),undefined);
    battle.deadline=Date.now()-1;
    await expire();
    await expire();
    assert.equal((await move()).status,404);
    assert.deepEqual(events.filter(([n])=>n==='battle:turn-result').map(([,m])=>m.outcome),['ABANDONED']);
    assert.deepEqual(await sql('SELECT payment FROM pit_matches'),[{payment:useEnergy?'ENERGY':'COUPONS'}]);
    assert.equal(await energy(),useEnergy?4:0);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:useEnergy?3:1}]);
    assert.deepEqual(await party(),before);
    assert.deepEqual(foreign,[]);
});

test('changed party retreat before ready settles the Fight Pit penalty exactly once',async()=>{
    await energy();
    await sql('UPDATE pit_players SET score=35');
    assert.equal((await enter()).status,200);
    await sql('DELETE FROM decks');
    const statuses=await Promise.all([move(),move()]);
    assert.equal(statuses.filter(r=>r.status===200).length,1);
    assert.deepEqual(await sql('SELECT score FROM pit_players'),[{score:25}]);
    assert.deepEqual(await sql('SELECT score_after FROM pit_matches'),[{score_after:25}]);
    assert.equal(await energy(),4);
    assert.deepEqual(await sql('SELECT * FROM decks'),[]);
    assert.equal(last('battle:turn-result').outcome,'RUN');
    assert.deepEqual(foreign,[]);
});

for (const currency of ['energy','coupons']) test('invalid trainer XP protects Pit '+currency+' before entry',async ()=>{
    assert.equal(await energy(),5);
    const useEnergy=currency==='energy';
    if (!useEnergy) await sql('UPDATE pit_players SET energy=0,due=?',[now+1800000]);
    const before=await energy();
    for (const [xp,lower,upper] of [[0,0,64],[27,27,64],[100,0,100],[0,1,100]]) {
        await sql('UPDATE users SET xp=?,xp_lower=?,xp_upper=?',[xp,lower,upper]);
        assert.equal((await enter(useEnergy)).status,409);
        assert.equal(await energy(),before);
        assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
        assert.deepEqual(await sql('SELECT * FROM pit_matches'),[]);
        assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
        assert.equal(last('battle:start'),undefined);
    }
    await sql('UPDATE users SET xp=0,xp_lower=0,xp_upper=100');
    assert.equal((await enter(useEnergy)).status,200);
    assert.equal(await energy(),useEnergy ? 4 : 0);
    assert.equal((await move()).status,200);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:useEnergy ? 3 : 1}]);
});

test('invalid trainer XP excludes unreachable new objectives without changing existing boards',async ()=>{
    const {draw,periods}=require('../lib/challenges');
    const {weekly}=periods(Math.floor(now/1000));
    const id=Array.from({length:500},(_,i)=>'xp'+i).find(candidate=>{
        const picks=draw(candidate,'weekly',weekly,true,1,true).map(r=>r.tag);
        return ['PlayerLevelUp','BattleWinArena','BattleWinPvP'].every(tag=>picks.includes(tag));
    });
    assert.ok(id);
    await sql('UPDATE users SET player_id=?,xp_upper=64',[id]);
    await sql('UPDATE trainer_growth SET player_id=?',[id]);
    const list=async()=>(await post('/session/challenge/list')).body;
    const board=await list();
    assert.equal(board.length,9);
    assert.deepEqual(board.filter(r=>/Arena|PvP|PlayerLevelUp/.test(r.tag)),[]);
    await sql('UPDATE users SET xp_upper=100');
    assert.deepEqual(await list(),board);
    await sql('DELETE FROM challenge_assignments');
    const tags=(await list()).map(r=>r.tag);
    assert.ok(['PlayerLevelUp','BattleWinArena','BattleWinPvP'].every(tag=>tags.includes(tag)));
});

test('oversized party preserves Fight Pit coupons until repaired',async ()=>{
    const repair=await require('./oversized-party')(sql,player_id);
    assert.equal(await energy(),5);
    await sql('UPDATE pit_players SET energy=0,due=?',[now+900000]);
    assert.equal((await enter(false)).status,409);
    assert.equal(last('battle:start'),undefined);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
    await repair();
    assert.equal((await enter(false)).status,200);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:1}]);
    assert.equal(last('battle:start').player.owned_morties.length,5);
});

test('a pending Pit victory survives four full seed stacks, crafting and six level gains',async t=>{
    const runtime=require('../lib/runtime');
    runtime.levelSeedFixture=true;
    t.after(()=>{delete runtime.levelSeedFixture;});
    await sql('DELETE FROM owned_items');
    const add=(item_id,quantity)=>sql('INSERT INTO owned_items SET ?',{player_id,item_id,quantity});
    const item_id='ItemMegaSeedLevelUp';
    const ingredients=['ItemMegaSeedAttack','ItemMegaSeedDefence','ItemMegaSeedSpeed'];
    for (const id of [...ingredients,item_id]) await add(id,10);
    await add('ItemMrMeeseek',1);
    assert.equal((await enter()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move('ITEM','ItemMrMeeseek')).status,200);
    assert.equal(last('battle:turn-result').outcome,'WIN');
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now,now,now]);
    const claim=()=>post('/arena/rewards/claim');
    const pending=async()=>(await post('/arena/rewards/pending/list')).body.result;
    const craft=()=>post('/session/recipe/use',{recipe_id:'RecipeMegaSeedLevelUp'});
    const use=()=>post('/session/use-item',{item_id,owned_morty_id});
    const profile=async()=>(await post('/session/player-details')).body;
    const seedCount=(p,id)=>p.owned_items.find(m=>m.item_id===id).quantity;
    const before=await profile();
    assert.equal((await craft()).status,409);
    assert.equal((await claim()).status,409);
    assert.deepEqual(await profile(),before);
    const unlocks=[];
    for (let n=1;n<=6;n++) {
        const result=await use();
        assert.equal(result.status,200);
        const [member]=result.body.owned_morties;
        assert.deepEqual([member.level,member.xp,member.xp_upper],[5+n,(5+n)**3,(6+n)**3]);
        assert.deepEqual(result.body.owned_items,[{item_id,quantity:n===1?9:11-n}]);
        unlocks.push(...result.body.attacks_to_learn.flatMap(m=>m.attacks_available.map(a=>a.attack_id)));
        if (n===1) {
            const made=await craft();
            assert.equal(made.status,200);
            assert.equal(made.body.result.quantity,10);
        }
        if (n<6) {
            assert.equal((await claim()).status,409);
            assert.equal((await pending())[0].rank,1);
            assert.deepEqual(await sql('SELECT coins FROM users'),[{coins:0}]);
        }
    }
    assert.deepEqual(unlocks,['AttackCry','AttackFlail','AttackBelch']);
    const claims=await Promise.all([claim(),claim()]);
    assert.deepEqual(claims.map(c=>c.status).sort(),[200,409]);
    const saved=await profile();
    assert.deepEqual([saved.coins,saved.coupons,seedCount(saved,item_id)],[12500,3,10]);
    assert.deepEqual(ingredients.map(id=>seedCount(saved,id)),[9,9,9]);
    assert.equal(saved.owned_morties[0].level,11);
    assert.deepEqual(await pending(),[]);
    assert.equal((await sql('SELECT * FROM ranked_payout_receipts')).length,1);
});

test('overlapping cooldowns use one pending countdown after all rank snapshots commit',async t=>{
    const base=Math.floor(now/1000);
    const ids=['a','b','c','d'].map(prefix=>prefix+event_id.slice(1));
    const [{id:user_id}]=await sql('SELECT id FROM users WHERE player_id=?',[player_id]);
    await sql('DELETE FROM pit_events');
    for (const [i,id] of ids.entries()) {
        await sql('INSERT INTO pit_events SET ?',{event_id:id,visible_at:now-50000,starts_at:now-40000,
            closes_at:now-30000,kickout_at:now-20000,rewards_at:now-10000,ends_at:(base+(i+1)*10)*1000});
        await sql('INSERT INTO pit_players SET ?',{event_id:id,user_id,score:25,achieved_at:now-35000,
            last_battle_at:now-35000,team:'[]'});
    }
    const db=await env.pool.getConnection();
    const execute=db.execute.bind(db),commit=db.commit.bind(db);
    t.mock.method(env.pool,'getConnection',async ()=>db,{times:1});
    t.mock.method(db,'release',()=>{});
    try {
        await db.query('SET timestamp=?',[base]);
        t.mock.method(db,'execute',async (query,params)=>{
            if (query.startsWith('SELECT * FROM pit_events') && params[0]===ids[2]) {
                await db.query('SET timestamp=?',[base+10]);
            }
            return execute(query,params);
        });
        t.mock.method(db,'commit',async ()=>{
            await commit();
            await db.query('SET timestamp=?',[base+20]);
        });
        const response=await post('/arena/rewards/pending/list');
        assert.equal(response.status,200);
        const {result}=response.body;
        assert.deepEqual(result.map(row=>row.event_id),ids.slice(2));
        for (const [i,row] of result.entries()) {
            assert.equal(row.rank,1);
            assert.equal(row.event_data.current_phase,'COOLDOWN');
            assert.equal(row.event_data.data_time,new Date((base+20)*1000).toISOString());
            assert.equal(row.event_data.phase_time_remaining,(i+1)*10000);
        }
    } finally { db.destroy(); }
    assert.equal((await sql('SELECT * FROM pit_players WHERE final_rank=1 AND grants IS NULL')).length,4);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:3}]);
});

for (const legacy of [true,false])
test('a changed trainer receipt rolls back a Pit loss and preserves the paid entry, legacy '+legacy,async t=>{
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    const toggle=present=>sql(present
        ?'INSERT INTO trainer_growth(user_id,player_id) SELECT id,player_id FROM users'
        :'DELETE FROM trainer_growth');
    if (legacy) await toggle(false);
    const [{id:user_id}]=await sql('SELECT id FROM users');
    const ends=require('../lib/challenges').periods(Math.floor(now/1000));
    for (const [kind,template_id] of [['daily','ChallengeFightPit'],['weekly','ChallengePvPComplete50']]) {
        await sql('INSERT INTO challenge_assignments SET ?',{user_id,template_id,challenge_id:randomUUID(),
            is_daily:Number(kind==='daily'),ends_at:ends[kind],
            ...require('../lib/challenge-boards.json')[kind].templates[template_id]});
    }
    await energy();
    await sql('UPDATE pit_players SET score=30,achieved_at=?,last_battle_at=?,team=?',[now,now,'[]']);
    await sql('UPDATE owned_morties SET hp=1');
    assert.equal((await enter()).status,200);
    assert.equal((await ready()).status,200);
    const attack=()=>move('ATTACK','AttackOutburst');
    const snapshot=()=>Promise.all(['pit_players','pit_matches','owned_morties','wild_encounters','challenge_assignments']
        .map(table=>sql('SELECT * FROM '+table)));
    const before=await snapshot();
    await toggle(legacy);
    assert.equal((await attack()).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.equal(last('battle:turn-result'),undefined);
    await toggle(!legacy);
    assert.equal((await attack()).status,200);
    assert.equal(last('battle:turn-result').outcome,'LOSE');
    assert.equal((await attack()).status,404);
    assert.deepEqual(await sql('SELECT energy,score FROM pit_players'),[{energy:4,score:20}]);
    assert.deepEqual(await sql('SELECT tag,progress FROM challenge_assignments ORDER BY tag'),[
        {tag:'BattleCompleteArena',progress:1},{tag:'BattleCompletePvP',progress:legacy?0:1}]);
    assert.deepEqual(await sql('SELECT hp FROM owned_morties'),[{hp:0}]);
    assert.deepEqual(foreign,[]);
});

test('delayed Fight Pit payout reflects spending without changing the saved grant',async t=>{
    await cooldownBoard();
    let shop;
    require('./commit-fault').afterPayout(t,async ()=>{
        shop=await post('/session/buy-item',{item_id:'ItemSerum'});
    });
    const paid=await post('/arena/rewards/claim');
    assert.equal(shop.status,200);
    assert.equal(paid.status,200);
    const [{grants}]=await sql('SELECT grants FROM pit_players WHERE grants IS NOT NULL');
    const original=typeof grants==='string'?JSON.parse(grants):grants;
    const coins=original.find(r=>r.type==='COIN');
    assert.equal(coins.quantity,11500);
    assert.deepEqual(paid.body.result.find(r=>r.type==='COIN'),{...coins,quantity:11250});
    assert.equal((await post('/session/player-details')).body.coins,11250);
    assert.equal((await post('/arena/rewards/claim')).status,409);
});
