'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const startWorker = require('./start-worker');
const {openStream,until} = require('./stream');
const env = require('./fixture').setupServer({growth:true});
const sql = async (...args)=>(await env.pool.query(...args))[0];

test('Fight Pit survives lost entry, victory and payout responses',async t=>{
    let origin = env.origin, session_id = randomUUID();
    const event_id = randomUUID(), room = 'pit';
    async function post(path,body={},expected=200) {
        const res = await fetch(origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,event_id,...body}),signal:AbortSignal.timeout(5000)});
        const data = await res.json();
        assert.equal(res.status,expected,path+' '+JSON.stringify(data.error));
        return data;
    }
    await post('user/register',{username:'Pit',player_avatar_ids:['AvatarRickDefault']});
    const [{player_id:player,owned_morty_id}] = await sql('SELECT player_id,owned_morty_id FROM owned_morties');
    const [{id:user_id,secret}] = await sql('SELECT id,secret FROM users');
    await sql("UPDATE users SET session_id=?,room_id=?,state='WORLD',coupons=5,coins=0",[session_id,room]);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await sql('DELETE FROM owned_items');
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[player]);
    const start = await require('../lib/arena').clock(env.pool);
    // Keep the staged challenge board within a single UTC day across the time jumps.
    const offset = start%86400000>85800000 ? 600 : 0;
    const now = start+offset*1000;
    await sql('INSERT INTO pit_events SET ?',{event_id,visible_at:now-20000,starts_at:now-10000,
        closes_at:now+360000,kickout_at:now+390000,rewards_at:now+420000,ends_at:now+900000});
    await sql('INSERT INTO pit_players SET ?',{event_id,user_id,energy:0,due:now+1800000});
    const ends = require('../lib/challenges').periods(Math.floor(now/1000));
    for (const [period,template_id] of [['daily','ChallengeFightPit'],['weekly','ChallengeFightPitWin'],
        ['weekly','ChallengeSpendPremium']]) {
        const template = require('../lib/challenge-boards.json')[period].templates[template_id];
        await sql('INSERT INTO challenge_assignments SET ?',{user_id,challenge_id:randomUUID(),template_id,
            ...template,progress:0,is_daily:Number(period==='daily'),ends_at:ends[period]});
    }
    const launch = async (crash,advanceSeconds=0)=>{
        const worker = await startWorker(t,env,{room,player,pit:true,crash,advanceSeconds:offset+advanceSeconds});
        origin = worker.origin;
        return worker;
    };
    const lost = async (worker,request,code)=>{
        await assert.rejects(request,{name:'TypeError'});
        assert.equal((await worker.exit)[0],code);
    };
    const enter = status=>post('arena/battle/bot',{use_energy:false,is_tutorial:true},status);
    const checkBalance = async (coupons,xp,coins=0)=>{
        assert.deepEqual(await sql('SELECT coupons,xp,coins FROM users'),[{coupons,xp,coins}]);
        assert.deepEqual(await sql('SELECT energy FROM pit_players'),[{energy:0}]);
    };
    const first = await launch('entry');
    await lost(first,enter(),77);
    await checkBalance(3,0);
    const [{battle_id:old}] = await sql('SELECT battle_id FROM pit_matches');
    process.env.PM_NODE_ARENA = 'encounter-v1';
    t.after(()=>{delete process.env.PM_NODE_ARENA;});
    origin = env.origin;
    env.world.activeSseConnections.set(player,()=>true);
    assert.equal((await enter(409)).error.code,'SENT_INVITE_PENDING');
    await checkBalance(3,0);
    const second = await launch('victory',185);
    await enter();
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]),[{outcome:'ABANDONED'}]);
    const [{battle_id}] = await sql("SELECT battle_id FROM wild_encounters WHERE outcome='ACTIVE'");
    await post('session/battle/ready',{battle_id});
    const finish = status=>post('session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMrMeeseek'},status);
    await lost(second,finish(),78);
    await checkBalance(1,203);
    const third = await launch('payout',450);
    await finish(404);
    const [{rank}] = (await post('arena/rewards/pending/list')).result;
    assert.equal(rank,1);
    const claim = status=>post('arena/rewards/claim',{},status);
    await lost(third,claim(),79);
    await launch('reload',450);
    const url = new URL((await post('user/login',{secret,consent_identifier:randomUUID()})).session_url);
    const live = await openStream({origin},t,url.pathname+url.search);
    session_id = live.messages.find(([name])=>name==='session:start')[1].session_id;
    await until(()=>live.messages.some(([name,data])=>name==='arena:event-started' && data.current_phase==='COOLDOWN'));
    assert.equal((await claim(409)).error.code,'ALREADY_CLAIMED');
    assert.deepEqual((await post('arena/rewards/pending/list')).result,[]);
    const [score] = (await post('arena/scores/list')).results;
    assert.deepEqual([score.score,score.rank_id,score.streak],[25,1,1]);
    await checkBalance(1,203,12500);
    assert.deepEqual(await sql('SELECT payment,score_after FROM pit_matches ORDER BY score_after'),
        [{payment:'COUPONS',score_after:null},{payment:'COUPONS',score_after:25}]);
    const progress = await sql('SELECT tag,progress FROM challenge_assignments');
    assert.deepEqual(Object.fromEntries(progress.map(row=>[row.tag,row.progress])),
        {BattleCompleteArena:1,BattleWinArena:1,SpendPremium:4});
    assert.deepEqual(await sql('SELECT trainer_xp FROM bot_xp_awards'),[{trainer_xp:203}]);
    const profile = await post('session/player-details');
    assert.deepEqual([profile.coins,profile.coupons,profile.xp,profile.owned_morties[0].xp],[12500,1,203,125]);
    assert.deepEqual(Object.fromEntries(profile.owned_items.filter(m=>m.quantity).map(m=>[m.item_id,m.quantity])),
        {ItemFullRecover:2,ItemPureSerum:2,ItemHalzinger:1,ItemPureHalzinger:1,ItemMegaSeedLevelUp:5});
    const rejected = await post('session/use-item',{owned_morty_id,item_id:'ItemMegaSeedLevelUp'},400);
    assert.equal(rejected.error.code,'FAILED');
    const after = await post('session/player-details');
    assert.deepEqual(after.owned_items,profile.owned_items);
    assert.deepEqual(after.owned_morties,profile.owned_morties);
    assert.ok(!live.messages.some(([name])=>name==='battle:turn-result'));
    await live.close();

    // Only this disposable worker enables the campaign seed rule. Lose its HTTP response.
    const seedWorker = await launch('seed',450);
    await lost(seedWorker,post('session/use-item',{owned_morty_id,item_id:'ItemMegaSeedLevelUp'}),82);
    await launch('reload',450);
    const next = new URL((await post('user/login',{secret,consent_identifier:randomUUID()})).session_url);
    const reopened = await openStream({origin},t,next.pathname+next.search);
    session_id = reopened.messages.find(([name])=>name==='session:start')[1].session_id;
    const saved = await post('session/player-details');
    assert.equal(saved.owned_items.find(m=>m.item_id==='ItemMegaSeedLevelUp').quantity,4);
    const starter = saved.owned_morties.find(m=>m.owned_morty_id===owned_morty_id);
    assert.deepEqual([starter.level,starter.xp,starter.xp_upper],[6,216,343]);
    assert.deepEqual(starter.owned_attacks,profile.owned_morties[0].owned_attacks);
    await checkBalance(1,203,12500);
    assert.equal((await claim(409)).error.code,'ALREADY_CLAIMED');
    await reopened.close();
});
