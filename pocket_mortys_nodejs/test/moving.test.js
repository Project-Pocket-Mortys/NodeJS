'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const moving = require('../lib/moving');
let interrupt;
const env = require('./fixture').setupServer({growth:true,challenges:true,beforeLoad(){
    // Match the Android launcher immediately after body parsing. Winning turns
    // leave the battle map before res.json, so response-time lookup is too late.
    const express=require('express');
    const parse=express.json;
    require('node:test').mock.method(express,'json',(...args)=>[
        parse(...args),(req,res,next)=>interrupt ? interrupt(req,res,next) : next()
    ]);
}});
process.env.PM_NODE_MOVING = 'hunt-v1';
const sql = async (...args)=>(await env.pool.query(...args))[0];
let player_id,session_id,event_id,owned_morty_id,events,foreign,now;
async function post(path,body,headers={}) {
    const response = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},
        body:JSON.stringify(body)});
    return {status:response.status,body:await response.json()};
}
const list = (fields={},headers)=>post('moving-mortys/events/list',{player_id,...fields},headers);
const buy = (mode_id=moving.easy.mode_id)=>post('moving-mortys/purchase-pass',{session_id,player_id,event_id,mode_id});
const start = ()=>post('moving-mortys/battle',{session_id,player_id,event_id});
const last = name=>events.filter(([n])=>n===name).at(-1)?.[1];
const request = ()=>({session_id,battle_id:last('battle:start').battle_id});
const ready = ()=>post('session/battle/ready',request());
const move = (type='ATTACK',move_id='AttackOutburst')=>post('session/battle/move',{...request(),owned_morty_id,type,move_id});
const world = id=>sql('UPDATE room_ids SET world_id=?',[String(id)]);
const fixed = t=>t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
beforeEach(async ()=>{
    for (const b of env.battles.values()) clearTimeout(b.timeoutId);
    for (const map of Object.values(env.world)) map.clear();
    for (const table of ['moving_passes','moving_events','wild_encounters','room_ids','owned_items','owned_morties',
        'decks','mortydex','owned_avatars','users']) await sql('DELETE FROM '+table);
    assert.equal((await post('user/register',{username:'Hunter',player_avatar_ids:['AvatarRickDefault']})).status,200);
    [{player_id,owned_morty_id}] = await sql('SELECT player_id,owned_morty_id FROM owned_morties');
    session_id = randomUUID();
    event_id = randomUUID();
    await sql("UPDATE users SET session_id=?,room_id='hunt',state='WORLD',coins=1000,coupons=5",[session_id]);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('hunt','1','1')");
    now = Math.floor(await require('../lib/arena').clock(env.pool)/1000);
    await sql('INSERT INTO moving_events SET ?',{event_id,reward_morty_id:'MortyBacterium',active_start:now-30,
        grace_start:now+3600,event_end:now+7200});
    events = [];
    foreign = [];
    env.world.activeSseConnections.set(player_id,(name,json)=>events.push([name,JSON.parse(json)]));
    env.world.activeSseConnections.set('other',name=>foreign.push(name));
});

test('public calendar never lists a rescheduled hunt as both current and upcoming',async t=>{
    assert.equal((await buy()).status,200);
    const execute = env.pool.execute.bind(env.pool);
    let moved = false;
    t.mock.method(env.pool,'execute',async (statement,...args)=>{
        const result = await execute(statement,...args);
        if (!moved && statement.includes('FROM moving_events')) {
            moved = true;
            await sql('UPDATE moving_events SET active_start=? WHERE event_id=?',[now+600,event_id]);
        }
        return result;
    });
    const first = await list();
    assert.equal(moved,true);
    assert.equal(first.status,200);
    assert.deepEqual(first.body.event_data.map(e=>e.event_id),[event_id]);
    assert.equal(first.body.update_data,null);
    assert.equal(first.body.next_event_active,null);
    const future = new Date((now+600)*1000).toISOString();
    assert.deepEqual((await list()).body,{event_data:[],update_data:null,next_event_active:future});
    await sql('DELETE FROM moving_passes');
    await sql('DELETE FROM moving_events');
    assert.deepEqual((await list()).body,{event_data:[],update_data:null,next_event_active:null});
});

test('public calendar excludes private location, credentials agree and racing purchases charge once',async ()=>{
    const initial = await list();
    assert.equal(initial.status,200);
    assert.equal(initial.body.event_data[0].phase,'ACTIVE');
    assert.equal(initial.body.event_data[0].cycle_duration,600);
    const [first,second] = await Promise.all([buy(),buy()]);
    assert.equal(first.status,200);
    assert.deepEqual(first,second);
    assert.deepEqual([first.body.coins,first.body.coupons],[0,5]);
    assert.equal((await list()).body.update_data,null);
    const update = first.body.update_data;
    assert.ok([1,2].includes(update.dimension));
    assert.equal(update.timestamp,now+570);
    assert.deepEqual((await list({session_id})).body.update_data,update);
    assert.deepEqual((await list({},{Cookie:'session_id='+session_id})).body.update_data,update);
    assert.deepEqual((await list({},{Authorization:'Bearer '+session_id})).body.update_data,update);
    assert.equal((await list({session_id},{Authorization:'Bearer invalid'})).status,401);
    assert.equal((await list({session_id,player_id:'other'})).status,403);
    assert.equal((await buy(moving.hard.mode_id)).body.error.code,'PLAYER_ALREADY_IN_EVENT');
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    assert.deepEqual(events,[]);
});

function dropHuntResponse(t,move=false) {
    interrupt=require('../tools/drop-hunt-reply')(move);
    t.after(()=>{interrupt=undefined;});
}

test('lost pass HTTP reply keeps one paid tracker on list and retry',async t=>{
    dropHuntResponse(t);
    await sql("UPDATE users SET state='OCCUPIED',coins=999");
    assert.equal((await buy()).status,409);
    await sql('UPDATE users SET coins=1000');
    await assert.rejects(buy(),/fetch failed/);
    const [paid]=await sql('SELECT shard_id FROM moving_passes');
    const current=await list({session_id});
    const retry=await buy();
    assert.equal(retry.status,200);
    assert.equal(retry.body.shard_id,paid.shard_id);
    assert.deepEqual(retry.body.update_data,current.body.update_data);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    assert.deepEqual(await sql('SELECT shard_id FROM moving_passes'),[paid]);
});

test('unsupported schedule, funds and failed pass writes leave balances unchanged',async ()=>{
    await world(2);
    assert.equal((await buy()).body.error.code,'NOT_IN_CORRECT_DIMENSION');
    await world(1);
    await sql('UPDATE users SET coupons=4');
    assert.equal((await buy(moving.hard.mode_id)).body.error.code,'NOT_ENOUGH_CURRENCY');
    await sql('UPDATE moving_events SET maintenance=1');
    assert.equal((await buy()).body.error.code,'EVENT_MAINTENANCE');
    await sql('UPDATE moving_events SET maintenance=0');
    await sql("CREATE TRIGGER no_pass BEFORE INSERT ON moving_passes FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await buy()).status,500); }
    finally { await sql('DROP TRIGGER no_pass'); }
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:4}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    await sql('INSERT INTO moving_events SET ?',{event_id:'overlap',reward_morty_id:'MortyBacterium',
        active_start:now-10,grace_start:now+200,event_end:now+300});
    assert.equal((await list()).body.error.code,'EVENT_MAINTENANCE');
});

test('easy damage persists through retreat and teleport, grace retry pays one storage grant',async t=>{
    fixed(t);
    const {dimension} = (await buy()).body.update_data;
    await world(dimension===1?2:1);
    assert.equal((await start()).body.error.code,'NOT_IN_CORRECT_DIMENSION');
    await world(dimension);
    assert.equal((await start()).status,200);
    const first = last('battle:start');
    assert.equal(first.battle_type,'PvMM');
    assert.equal(first.opponent.level,8);
    assert.equal(first.opponent.morty_id,'MortyBacterium');
    assert.equal((await ready()).status,200);
    for (const id of ['ItemMortyChip','ItemMrMeeseek']) assert.equal((await move('ITEM',id)).status,409);
    assert.equal((await move()).status,200);
    const [{remaining_hp}] = await sql('SELECT remaining_hp FROM moving_passes');
    assert.ok(remaining_hp>0 && remaining_hp<first.opponent.owned_morties[0].hp);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_events SET active_start=active_start-600,grace_start=?',[now]);
    const current = (await list({session_id})).body;
    assert.equal(current.event_data[0].phase,'GRACE');
    assert.notEqual(current.update_data.dimension,dimension);
    await world(current.update_data.dimension);
    assert.equal((await start()).status,200);
    const retry = last('battle:start').opponent;
    assert.equal(retry.owned_morties[0].hp,remaining_hp);
    assert.equal(retry.active_owned_morty,first.opponent.active_owned_morty);
    assert.ok(retry.owned_morties[0].owned_attacks.every(a=>a.pp===a.pp_stat));
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    await sql('UPDATE owned_morties SET hp=hp_stat');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    await sql("CREATE TRIGGER reject_reward BEFORE UPDATE ON moving_passes FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await move()).status,500);
        assert.deepEqual(await sql('SELECT remaining_hp,reward_json FROM moving_passes'),[{remaining_hp:1,reward_json:null}]);
        assert.equal((await sql('SELECT * FROM owned_morties')).length,1);
        assert.equal(last('moving-mortys:claimed-reward'),undefined);
    } finally { await sql('DROP TRIGGER reject_reward'); }
    assert.equal((await move()).status,200);
    assert.equal((await move()).status,404);
    const turn = last('battle:turn-result');
    assert.equal(turn.outcome,'WIN');
    assert.deepEqual(events.slice(-2).map(e=>e[0]),['battle:turn-result','moving-mortys:claimed-reward']);
    assert.deepEqual(last('moving-mortys:claimed-reward'),{});
    assert.equal(turn.player_datas.player.rewards[0].added_to_active_deck,false);
    assert.equal((await start()).status,409);
    assert.equal((await list({session_id})).body.update_data.has_claimed_reward,true);
    assert.deepEqual(await sql("SELECT level,variant,xp FROM owned_morties WHERE morty_id='MortyBacterium'"),
        [{level:5,variant:'Normal',xp:125}]);
    assert.equal((await sql('SELECT * FROM morty_growth')).length,2);
    assert.deepEqual(foreign,[]);
});

test('variant thresholds, hardcore pricing and abandonment at the jump',async ()=>{
    assert.equal(moving.variant(moving.easy,999),'Shiny');
    assert.equal(moving.variant(moving.easy,1000),'Normal');
    const paid = await buy(moving.hard.mode_id);
    assert.deepEqual([paid.body.coins,paid.body.coupons],[1000,0]);
    await world(paid.body.update_data.dimension);
    assert.equal((await start()).status,200);
    const opponent = last('battle:start').opponent;
    assert.equal(opponent.level,100);
    assert.equal(opponent.owned_morties[0].variant,'Pulsing');
    assert.equal((await ready()).status,200);
    await sql('UPDATE moving_events SET active_start=active_start-60');
    assert.equal((await move()).status,409);
    assert.equal(last('battle:turn-result').outcome,'ABANDONED');
    assert.equal((await buy(moving.hard.mode_id)).body.coupons,0);
    assert.equal((await sql('SELECT remaining_hp FROM moving_passes'))[0].remaining_hp,opponent.owned_morties[0].hp);
});

async function stream(t,session_id) {
    const token = require('jsonwebtoken').sign({session_id},'local-fixture');
    const controller = new AbortController();
    const r = await fetch(env.origin+'/sse?since=1&token='+encodeURIComponent(token),{signal:controller.signal});
    assert.equal(r.status,200);
    const messages = [];
    const done = (async ()=>{
        let pending = '';
        try {
            for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
                pending += chunk;
                const frames = pending.split('\n\n');
                pending = frames.pop();
                for (const frame of frames) {
                    const [name,data] = frame.split('\n');
                    if (/^event: (moving-mortys:|battle:)/.test(name)) messages.push([name.slice(7),JSON.parse(data.slice(6))]);
                }
            }
        } catch (err) { if (!controller.signal.aborted) throw err; }
    })();
    const close = async ()=>{controller.abort();await done;};
    t.after(close);
    const wait = async (name,n=1)=>{
        for (let i=0;i<160;i++) {
            const hits = messages.filter(([event])=>event===name);
            if (hits.length>=n) return hits[n-1][1];
            await new Promise(resolve=>setTimeout(resolve,30));
        }
        assert.fail('Missing '+name);
    };
    return {wait,messages,close};
}


test('paid hunt starting with the map open delivers one waypoint across map toggles',{timeout:20000},async t=>{
    const paid=(await buy()).body;
    await sql('UPDATE moving_events SET active_start=?',[now+600]);
    assert.deepEqual((await list()).body.event_data,[]);
    const live=await stream(t,session_id);
    const state=async state=>assert.equal((await post('session/state',{session_id,state})).status,200);
    await state('OCCUPIED');
    await sql('UPDATE moving_events SET active_start=?',[now-30]);
    assert.deepEqual(await live.wait('moving-mortys:post-teleport'),paid.update_data);
    await state('WORLD');
    await state('OCCUPIED');
    await state('WORLD');
    // Wait for a further poll without changing the waypoint.
    await sql('UPDATE moving_events SET grace_start=grace_start+1');
    await live.wait('moving-mortys:active',2);
    assert.deepEqual(live.messages.filter(([name])=>name.includes('teleport')),
        ['pre-teleport','teleport','post-teleport'].map(kind=>['moving-mortys:'+kind,paid.update_data]));
    assert.deepEqual(await sql('SELECT state,coins,coupons FROM users'),[{state:'WORLD',coins:0,coupons:5}]);
    assert.deepEqual(await sql('SELECT shard_id,reward_json FROM moving_passes'),[{shard_id:paid.shard_id,reward_json:null}]);
});

test('reopened paid hunt restores one private waypoint while a second trainer sees only the calendar',
    {timeout:20000},async t=>{
    const paid=(await buy()).body;
    const other=randomUUID();
    assert.equal((await post('user/register',{username:'Watcher',player_avatar_ids:['AvatarRickDefault']})).status,200);
    await sql("UPDATE users SET session_id=?,room_id='hunt',state='WORLD' WHERE username='Watcher'",[other]);
    const owner=await stream(t,session_id);
    const watcher=await stream(t,other);
    const phase=(name,n=1)=>Promise.all([owner,watcher].map(live=>live.wait('moving-mortys:'+name,n)));
    await phase('active');
    await owner.wait('moving-mortys:post-teleport');
    await sql('UPDATE moving_events SET active_start=?',[now+600]);
    await phase('end');
    assert.equal((await list({session_id})).body.update_data,null);
    await sql('UPDATE moving_events SET active_start=?',[now-30]);
    await phase('active',2);
    assert.deepEqual(await owner.wait('moving-mortys:post-teleport',2),paid.update_data);
    // Refresh the phase without changing the stop, as in the Android HUD check.
    await sql('UPDATE moving_events SET grace_start=grace_start+1');
    await phase('active',3);
    const names=live=>live.messages.map(([name])=>name.slice('moving-mortys:'.length));
    const stop=['active','pre-teleport','teleport','post-teleport'];
    assert.deepEqual(names(owner),[...stop,'end',...stop,'active']);
    assert.deepEqual(names(watcher),['active','end','active','active']);
    assert.ok(!JSON.stringify(watcher.messages).includes(paid.shard_id));
    assert.equal((await list()).body.update_data,null);
    assert.deepEqual((await list({session_id})).body.update_data,paid.update_data);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users WHERE player_id=?',[player_id]),[{coins:0,coupons:5}]);
});

test('future hunt scheduling leaves combat alone until a real jump preserves damage and pass',async t=>{
    fixed(t);
    process.env.PM_NODE_DIMENSIONS='quests-v1';
    t.after(()=>{delete process.env.PM_NODE_DIMENSIONS;});
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('other','2','1')");
    const join = dimension=>post('session/join-room',{session_id,world_id:String(dimension)});
    const paid = (await buy()).body;
    const initial = paid.update_data;
    assert.equal(initial.next_event_active,null);
    const live = await stream(t,session_id);
    assert.deepEqual(await live.wait('moving-mortys:post-teleport'),initial);
    assert.equal((await join(initial.dimension)).status,200);
    assert.equal((await start()).status,200);
    const first = await live.wait('battle:start');
    const turn = {session_id,battle_id:first.battle_id};
    const nextStart = now+8000;
    await sql('INSERT INTO moving_events SET ?',{event_id:randomUUID(),reward_morty_id:'MortyBacterium',
        active_start:nextStart,grace_start:nextStart+3600,event_end:nextStart+7200});
    await sql('UPDATE moving_events SET grace_start=? WHERE event_id=?',[now,event_id]);
    await live.wait('moving-mortys:grace');
    const privateList = (await list({session_id})).body;
    assert.deepEqual((await list()).body,{...privateList,update_data:null});
    const calendar = privateList.update_data;
    assert.deepEqual(calendar,{...initial,next_event_active:new Date(nextStart*1000).toISOString()});
    assert.equal((await post('session/battle/ready',turn)).status,200);
    await live.wait('battle:move-timer-started');
    const jumps = ()=>live.messages.filter(([name])=>name.endsWith('teleport')).map(([name])=>name);
    const sequence = ['moving-mortys:pre-teleport','moving-mortys:teleport','moving-mortys:post-teleport'];
    assert.deepEqual(jumps(),sequence);
    assert.equal((await post('session/battle/move',{...turn,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'})).status,200);
    assert.equal((await live.wait('battle:turn-result')).outcome,'CONTINUE');
    const [{remaining_hp}] = await sql('SELECT remaining_hp FROM moving_passes');
    assert.ok(remaining_hp>0 && remaining_hp<first.opponent.owned_morties[0].hp);
    await sql('UPDATE moving_events SET active_start=active_start-600 WHERE event_id=?',[event_id]);
    const location = await live.wait('moving-mortys:post-teleport',2);
    assert.equal(location.shard_id,paid.shard_id);
    assert.equal(location.next_event_active,calendar.next_event_active);
    assert.notEqual(location.dimension,initial.dimension);
    assert.deepEqual(jumps(),[...sequence,...sequence]);
    assert.equal((await live.wait('battle:turn-result',2)).outcome,'ABANDONED');
    assert.equal((await post('session/battle/ready',turn)).status,404);
    assert.equal((await join(location.dimension)).status,200);
    assert.equal((await buy()).body.shard_id,paid.shard_id);
    assert.equal((await start()).status,200);
    const retry = await live.wait('battle:start',2);
    assert.notEqual(retry.battle_id,first.battle_id);
    assert.equal(retry.opponent.owned_morties[0].hp,remaining_hp);
    assert.equal(retry.opponent.active_owned_morty,first.opponent.active_owned_morty);
    assert.equal((await post('session/battle/move',{session_id,battle_id:retry.battle_id,owned_morty_id,type:'RUN'})).status,200);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    assert.deepEqual(await sql('SELECT shard_id,remaining_hp FROM moving_passes'),[{shard_id:paid.shard_id,remaining_hp}]);
    assert.equal((await live.wait('battle:turn-result',3)).outcome,'RUN');
    await live.close();
    await require('./stream').until(()=>!env.world.activeSseConnections.has(player_id));
});

test('Swap Stop rehearsal starts directly from Jerry and rotates the paid pass normally',{timeout:25000},async t=>{
    const runtime=require('../lib/runtime');
    runtime.pickHuntShard=require('../tools/android-events').swapStopShard;
    t.after(()=>{delete runtime.pickHuntShard;});
    const live=await stream(t,session_id);
    await live.wait('moving-mortys:active');
    const state=state=>post('session/state',{session_id,state});
    assert.equal((await state('OCCUPIED')).status,200);
    // Set the fixture clock window before payment. Never rewrite a paid
    // stop to simulate its expiry. The 30-second move timeout must lose.
    await sql('UPDATE moving_events SET active_start=UNIX_TIMESTAMP()-588');
    const paid=(await buy()).body;
    assert.equal(paid.update_data.dimension,1);
    assert.deepEqual(paid.update_data.location,{x:11,z:59});
    assert.deepEqual(await live.wait('moving-mortys:teleport'),paid.update_data);
    assert.deepEqual(live.messages.filter(([name])=>name.includes('teleport')),
        [['moving-mortys:teleport',paid.update_data]]);
    assert.equal((await state('WORLD')).status,200);
    assert.equal((await start()).status,200);
    const battle=await live.wait('battle:start');
    assert.equal((await post('session/battle/ready',{session_id,battle_id:battle.battle_id})).status,200);
    const deadline=paid.update_data.timestamp*1000;
    assert.equal(env.battles.get(battle.battle_id).deadline,deadline);
    assert.ok(deadline>Date.now());
    await new Promise(resolve=>setTimeout(resolve,deadline-Date.now()));
    const next=await live.wait('moving-mortys:post-teleport');
    assert.equal(next.dimension,2);
    assert.equal(next.shard_id,paid.shard_id);
    assert.equal((await live.wait('battle:turn-result')).outcome,'ABANDONED');
    assert.deepEqual(live.messages.filter(([name])=>name==='battle:turn-result' || name.endsWith(':pre-teleport'))
        .map(([name])=>name),['battle:turn-result','moving-mortys:pre-teleport']);
    assert.equal((await post('session/battle/ready',{session_id,battle_id:battle.battle_id})).status,404);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    assert.deepEqual((await buy()).body.update_data,next);
    assert.deepEqual(live.messages.filter(([name])=>name.includes('teleport')),[
        ['moving-mortys:teleport',paid.update_data],
        ...['pre-teleport','teleport','post-teleport'].map(kind=>['moving-mortys:'+kind,next])
    ]);
    assert.deepEqual(foreign,[]);
    await live.close();
});

test('real moving stream reconnects, abandons before teleport and sends end once',async t=>{
    const paid = await buy();
    await world(paid.body.update_data.dimension);
    const old = await stream(t,session_id);
    assert.deepEqual(await old.wait('moving-mortys:teleport'),paid.body.update_data);
    await old.close();
    const current = await stream(t,session_id);
    await current.wait('moving-mortys:post-teleport');
    assert.deepEqual(current.messages.map(e=>e[0]),['moving-mortys:active','moving-mortys:pre-teleport',
        'moving-mortys:teleport','moving-mortys:post-teleport']);
    assert.equal((await start()).status,200);
    await current.wait('battle:start');
    await sql('UPDATE moving_events SET active_start=active_start-660,grace_start=?',[now]);
    await current.wait('moving-mortys:post-teleport',2);
    assert.deepEqual(current.messages.slice(-5).map(e=>e[0]),['battle:turn-result','moving-mortys:grace',
        'moving-mortys:pre-teleport','moving-mortys:teleport','moving-mortys:post-teleport']);
    assert.equal(current.messages.at(-5)[1].outcome,'ABANDONED');
    assert.notEqual(current.messages.at(-1)[1].dimension,paid.body.update_data.dimension);
    await sql('UPDATE moving_events SET event_end=?',[now]);
    assert.equal((await current.wait('moving-mortys:end')).phase,'END');
    assert.equal((await list({session_id})).body.update_data,null);
    assert.equal((await buy()).status,409);
});

test('hunt defeat restores HP and AP automatically without losing pass damage',async t=>{
    fixed(t);
    const paid = await buy();
    await world(paid.body.update_data.dimension);
    assert.equal((await start()).status,200);
    const initial = last('battle:start').opponent.owned_morties[0];
    for (let i=0;i<5 && env.battles.size;i++) {
        assert.equal((await ready()).status,200);
        assert.equal((await move()).status,200);
    }
    assert.equal(last('battle:turn-result').outcome,'LOSE');
    const [{remaining_hp}] = await sql('SELECT remaining_hp FROM moving_passes');
    assert.ok(remaining_hp>0 && remaining_hp<initial.hp);
    const [lead]=(await post('session/player-details',{session_id})).body.owned_morties;
    assert.equal(lead.hp,lead.hp_stat);
    assert.equal(lead.owned_attacks[0].pp,12);
    assert.equal((await start()).status,200);
    assert.equal(last('battle:start').opponent.owned_morties[0].hp,remaining_hp);
    assert.equal((await move('RUN')).status,200);
    assert.equal((await buy()).body.coins,0);
});

test('hunt defeat rolls back damage and the final turn if recovery fails',async t=>{
    fixed(t);
    const paid=(await buy()).body;
    await world(paid.update_data.dimension);
    await sql('UPDATE owned_morties SET hp=1');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    const before=()=>sql('SELECT hp,attacks_array,remaining_hp,turn_number,outcome FROM owned_morties CROSS JOIN moving_passes CROSS JOIN wild_encounters');
    const saved=await before();
    await sql("CREATE TRIGGER reject_autoheal BEFORE UPDATE ON owned_morties FOR EACH ROW "+
        "BEGIN IF OLD.hp=0 AND NEW.hp>0 THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try { assert.equal((await move()).status,500); }
    finally { await sql('DROP TRIGGER reject_autoheal'); }
    assert.deepEqual(await before(),saved);
    assert.equal(last('battle:turn-result'),undefined);
    assert.equal((await move()).status,200);
    assert.equal(last('battle:turn-result').outcome,'LOSE');
    assert.equal((await before())[0].hp,21);
    assert.equal((await move()).status,404);
});

test('new purchases end at grace, existing pass can retry and maintenance closes readiness',async ()=>{
    await sql('UPDATE moving_events SET grace_start=?',[now]);
    assert.equal((await buy()).body.error.code,'EVENT_INACTIVE');
    await sql('UPDATE moving_events SET grace_start=?',[now+60]);
    const paid = await buy();
    await world(paid.body.update_data.dimension);
    await sql('UPDATE moving_events SET grace_start=?',[now]);
    assert.equal((await start()).status,200);
    await sql('UPDATE moving_events SET maintenance=1');
    assert.equal((await ready()).status,409);
    assert.equal(last('battle:turn-result').outcome,'ABANDONED');
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT coins FROM users'),[{coins:0}]);
});

test('new pass and final hit serialize across duplicates and full storage rolls back the turn',async t=>{
    fixed(t);
    const paid = await buy();
    await world(paid.body.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    await require('../tools/fill-storage').fillStorage(env.pool,player_id);
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,409);
    assert.deepEqual(await sql('SELECT remaining_hp,reward_json FROM moving_passes'),[{remaining_hp:1,reward_json:null}]);
    assert.equal(last('moving-mortys:claimed-reward'),undefined);
    const upgrade = await post('session/morty/slots/buy',{session_id});
    assert.deepEqual(upgrade.body,{morty_slots:450,coupons:0});
    const replies = await Promise.all([move(),move()]);
    assert.equal(replies.filter(r=>r.status===200).length,1);
    const profile = (await post('session/player-details',{session_id})).body;
    assert.deepEqual([profile.owned_morties.length,profile.morty_slots,profile.coins,profile.coupons],[351,450,0,0]);
    const [reward] = last('battle:turn-result').player_datas.player.rewards;
    assert.deepEqual(profile.owned_morties.find(m=>m.owned_morty_id===reward.owned_morty.owned_morty_id),reward.owned_morty);
    assert.equal(events.filter(([name])=>name==='moving-mortys:claimed-reward').length,1);
});

test('busy party delays teleport until abandonment without stopping subsequent stream updates',async t=>{
    const paid = await buy();
    await world(paid.body.update_data.dimension);
    const moving = require('../lib/moving');
    const subscribe = moving.subscribe;
    let release,blocked = 0;
    t.after(()=>release?.());
    t.mock.method(moving,'subscribe',(pool,user,send,drain,claimRevision)=>subscribe(pool,user,send,async (...args)=>{
        const ready = await drain(...args);
        if (!ready) {
            blocked++;
            release();
            release = null;
        }
        return ready;
    },claimRevision));
    const current = await stream(t,session_id);
    await current.wait('moving-mortys:post-teleport');
    assert.equal((await start()).status,200);
    await current.wait('battle:start');
    release = require('../lib/evolution').reserveParty(player_id);
    assert.ok(release);
    await sql('UPDATE moving_events SET active_start=active_start-660,grace_start=?',[now]);
    assert.equal((await current.wait('battle:turn-result')).outcome,'ABANDONED');
    assert.equal(blocked,1);
    await current.wait('moving-mortys:post-teleport',2);
    assert.deepEqual(current.messages.slice(-5).map(e=>e[0]),['battle:turn-result','moving-mortys:grace',
        'moving-mortys:pre-teleport','moving-mortys:teleport','moving-mortys:post-teleport']);
    await sql('UPDATE moving_events SET event_end=?',[now]);
    assert.equal((await current.wait('moving-mortys:end')).phase,'END');
});

test('missing hunt stream retains pass and does not open a hidden match',async ()=>{
    const send = env.world.activeSseConnections.get(player_id);
    const {dimension} = (await buy()).body.update_data;
    await world(dimension);
    env.world.activeSseConnections.delete(player_id);
    assert.equal((await start()).status,409);
    assert.deepEqual(await sql('SELECT * FROM moving_matches'),[]);
    assert.equal(env.battles.size,0);
    env.world.activeSseConnections.set(player_id,send);
    assert.equal((await start()).status,200);
    assert.equal(last('battle:start').battle_type,'PvMM');
    assert.deepEqual(await sql('SELECT coins FROM users'),[{coins:0}]);
});

test('a delayed calendar poll cannot abandon a battle admitted in the next hunt',{timeout:20000},async t=>{
    const previous = event_id;
    const paid = (await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    const oldBattle = request();
    const [original] = await sql('SELECT * FROM moving_passes');
    const current = await stream(t,session_id);
    await current.wait('moving-mortys:post-teleport');
    await sql('UPDATE moving_events SET grace_start=?,event_end=?',[now,now]);
    assert.equal((await current.wait('battle:turn-result')).outcome,'ABANDONED');
    assert.equal((await current.wait('moving-mortys:end')).event_id,previous);
    await current.close();
    assert.equal((await buy()).body.error.code,'EVENT_INACTIVE');

    // Hold an empty calendar snapshot until the new battle has been published.
    const subscribe = moving.subscribe;
    const sampled = Promise.withResolvers(),resume = Promise.withResolvers(),drained = Promise.withResolvers();
    t.after(()=>resume.resolve());
    t.mock.method(moving,'subscribe',(pool,user,send,drain,claimRevision)=>subscribe(pool,user,send,async (...args)=>{
        sampled.resolve(args[0]);
        await resume.promise;
        const result = await drain(...args);
        drained.resolve(result);
        return result;
    },claimRevision));
    const live = await stream(t,session_id);
    assert.equal(await sampled.promise,undefined);
    event_id = randomUUID();
    await sql('INSERT INTO moving_events SET ?',{event_id,reward_morty_id:'MortyBacterium',active_start:now,
        grace_start:now+3600,event_end:now+7200});
    assert.equal((await list({session_id})).body.update_data,null);
    await world(1);
    const second = (await buy(moving.hard.mode_id)).body;
    assert.deepEqual([second.coins,second.coupons],[0,0]);
    assert.notEqual(second.shard_id,paid.shard_id);
    await world(second.update_data.dimension);
    assert.equal((await start()).status,200);
    const battle = await live.wait('battle:start');
    assert.equal(battle.opponent.level,100);
    assert.equal(battle.opponent.owned_morties[0].variant,'Pulsing');
    resume.resolve();
    assert.equal(await drained.promise,false);
    assert.ok(env.battles.has(battle.battle_id));
    assert.equal((await live.wait('moving-mortys:active')).event_id,event_id);
    assert.deepEqual(await live.wait('moving-mortys:teleport'),second.update_data);
    assert.equal((await post('session/battle/ready',oldBattle)).status,404);
    assert.equal((await post('session/battle/ready',{session_id,battle_id:battle.battle_id})).status,200);
    assert.equal((await post('session/battle/move',{session_id,battle_id:battle.battle_id,owned_morty_id,type:'RUN'})).status,200);
    assert.equal((await live.wait('battle:turn-result')).battle_id,battle.battle_id);
    await live.close();
    assert.deepEqual(await sql('SELECT * FROM moving_passes WHERE event_id=?',[previous]),[original]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:0}]);
});

test('an interrupted hunt protects the current battle but releases it when its event ends early',async ()=>{
    const paid = (await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    const old = request();
    // Simulate losing the worker while the encounter remains ACTIVE in MariaDB.
    clearTimeout(env.battles.get(old.battle_id).timeoutId);
    env.battles.delete(old.battle_id);
    const wild_morty_id=randomUUID();
    env.world.SpawnedMorties.set('hunt',[{wild_morty_id,state:'WORLD',morty_id:'MortyScruffy',placement:[1,2]}]);
    assert.equal((await post('session/battle-wild-morty',{session_id,wild_morty_id})).status,409);
    assert.equal(env.world.SpawnedMorties.get('hunt')[0].state,'WORLD');
    assert.equal((await start()).body.error.code,'PLAYER_ALREADY_IN_EVENT');
    const [original] = await sql('SELECT * FROM moving_passes');
    assert.equal((await post('session/heal',{session_id})).status,409);
    await sql('UPDATE moving_events SET grace_start=?,event_end=?',[now,now]);
    assert.equal((await post('session/heal',{session_id})).status,200);
    event_id = randomUUID();
    await sql('INSERT INTO moving_events SET ?',{event_id,reward_morty_id:'MortyBacterium',active_start:now,
        grace_start:now+3600,event_end:now+7200});
    await world(1);
    const second = (await buy(moving.hard.mode_id)).body;
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old.battle_id]),[{outcome:'ACTIVE'}]);
    await world(second.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old.battle_id]),[{outcome:'ABANDONED'}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes WHERE shard_id=?',[paid.shard_id]),[original]);
    assert.equal((await move('RUN')).status,200);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:0}]);
});

async function level100Starter() {
    const growth = require('../lib/growth');
    const stats = growth.stats('MortyDefault',100,growth.initial('MortyDefault'));
    await sql('UPDATE owned_morties SET ? WHERE owned_morty_id=?',[
        {...stats,level:100,hp:stats.hp_stat,xp:1000000,xp_lower:1000000,xp_upper:1030301},owned_morty_id]);
}

async function prepareUnleashAgainstZeroIvTarget(t) {
    // Growth captures randomInt at import time, independently of combat draws.
    const growth=require('../lib/growth'),initial=growth.initial;
    t.mock.method(growth,'initial',id=>initial(id,()=>0),{times:1});
    const attacks=['AttackUnleash','AttackOutburst'].map((attack_id,position)=>{
        const pp=require('../lib/attack-ap.json')[attack_id];
        return {attack_id,position,pp,pp_stat:pp};
    });
    await sql('UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id=?',[JSON.stringify(attacks),owned_morty_id]);
}

test('Easy hunt carries a hit into world two and grants one storage reward after portal travel',async t=>{
    const runtime=require('../lib/runtime');
    runtime.pickHuntShard=require('../tools/android-events').swapStopShard;
    t.after(()=>{delete runtime.pickHuntShard;});
    fixed(t);
    await level100Starter();
    await sql('UPDATE users SET level=17,xp=14581,xp_lower=13600,xp_upper=15300');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('second','2','1')");
    const before=await sql('SELECT owned_morty_ids FROM decks');
    const paid=(await buy()).body;
    assert.equal(paid.update_data.dimension,1);
    await prepareUnleashAgainstZeroIvTarget(t);
    assert.equal((await start()).status,200);
    const original=last('battle:start').opponent;
    assert.equal((await ready()).status,200);
    assert.equal((await move('ATTACK','AttackUnleash')).status,200);
    assert.equal(last('battle:turn-result').outcome,'CONTINUE');
    assert.equal((await move('RUN')).status,200);
    const [{remaining_hp}]=await sql('SELECT remaining_hp FROM moving_passes');
    assert.ok(remaining_hp>0 && remaining_hp<original.owned_morties[0].hp);
    await sql('UPDATE moving_events SET active_start=active_start-600');
    const next=(await list({session_id})).body.update_data;
    assert.equal(next.dimension,2);
    assert.equal(next.shard_id,paid.shard_id);
    assert.equal((await start()).body.error.code,'NOT_IN_CORRECT_DIMENSION');
    assert.equal((await post('session/join-room',{session_id,world_id:'2'})).status,200);
    assert.equal((await start()).status,200);
    const retry=last('battle:start').opponent;
    assert.equal(retry.active_owned_morty,original.active_owned_morty);
    assert.equal(retry.owned_morties[0].hp,remaining_hp);
    assert.equal((await ready()).status,200);
    const finish=()=>move('ATTACK','AttackUnleash');
    assert.equal((await finish()).status,200);
    assert.equal(last('battle:turn-result').outcome,'WIN');
    assert.equal((await finish()).status,404);
    assert.equal((await start()).status,409);
    assert.equal((await list({session_id})).body.update_data.has_claimed_reward,true);
    const [{reward_json}]=await sql('SELECT reward_json FROM moving_passes');
    assert.equal(reward_json.added_to_active_deck,false);
    assert.deepEqual(await sql('SELECT level,variant,owned_morty_id FROM owned_morties WHERE morty_id=?',['MortyBacterium']),
        [{level:5,variant:'Normal',owned_morty_id:reward_json.owned_morty.owned_morty_id}]);
    assert.deepEqual(await sql('SELECT owned_morty_ids FROM decks'),before);
    assert.equal(events.filter(([key])=>key==='moving-mortys:claimed-reward').length,1);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    assert.deepEqual(foreign,[]);
});

test('hardcore victory from full health keeps damage across losses and grants one Pulsing storage Morty',async t=>{
    await level100Starter();
    fixed(t);
    const paid = (await buy(moving.hard.mode_id)).body;
    assert.equal(paid.coupons,0);
    await world(paid.update_data.dimension);
    let remaining,identity,reward;
    for (let attempt=0;attempt<12 && !reward;attempt++) {
        assert.equal((await start()).status,200);
        const [foe] = last('battle:start').opponent.owned_morties;
        identity ??= foe.owned_morty_id;
        assert.deepEqual([foe.level,foe.variant,foe.owned_morty_id,foe.hp],[100,'Pulsing',identity,remaining??foe.hp_stat]);
        for (let i=0;i<12;i++) {
            assert.equal((await ready()).status,200);
            assert.equal((await move()).status,200);
            const turn = last('battle:turn-result');
            const [saved] = await sql('SELECT remaining_hp FROM moving_passes');
            assert.ok(saved.remaining_hp<=(remaining??foe.hp_stat));
            remaining = saved.remaining_hp;
            if (turn.outcome==='CONTINUE') continue;
            if (turn.outcome==='LOSE') break;
            assert.equal(turn.outcome,'WIN');
            reward = turn.player_datas.player.rewards[0];
            break;
        }
    }
    assert.equal(remaining,0);
    assert.ok(events.some(([name,data])=>name==='battle:turn-result' && data.outcome==='LOSE'));
    assert.deepEqual([reward.morty_id,reward.level,reward.variant,reward.added_to_active_deck],
        ['MortyBacterium',5,'Pulsing',false]);
    assert.equal((await move()).status,404);
    assert.equal((await start()).status,409);
    assert.equal((await buy(moving.hard.mode_id)).body.shard_id,paid.shard_id);
    const {body} = await post('session/player-details',{session_id});
    assert.deepEqual([body.coins,body.coupons,body.owned_morties.length],[1000,0,2]);
    assert.deepEqual(body.owned_morties.find(m=>m.morty_id==='MortyBacterium'),reward.owned_morty);
    assert.deepEqual(body.decks[0].owned_morty_ids,[owned_morty_id]);
    assert.equal(events.filter(([name])=>name==='moving-mortys:claimed-reward').length,1);
});

test('Hard Unleash victory stores a separate Pulsing copy beside an earlier Normal reward',async t=>{
    fixed(t);
    const easy=(await buy()).body;
    await world(easy.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,200);
    const normal=last('battle:turn-result').player_datas.player.rewards[0].owned_morty;
    assert.equal(normal.variant,'Normal');

    await sql('UPDATE moving_events SET active_start=?,grace_start=?,event_end=?',[now-3600,now-60,now-30]);
    event_id=randomUUID();
    await sql('INSERT INTO moving_events SET ?',{event_id,reward_morty_id:normal.morty_id,
        active_start:now-10,grace_start:now+3600,event_end:now+7200});
    await world(1);
    const hard=(await buy(moving.hard.mode_id)).body;
    await world(hard.update_data.dimension);
    await level100Starter();
    await prepareUnleashAgainstZeroIvTarget(t);
    assert.equal((await start()).status,200);
    for (const outcome of ['CONTINUE','WIN']) {
        assert.equal((await ready()).status,200);
        assert.equal((await move('ATTACK','AttackUnleash')).status,200);
        assert.equal(last('battle:turn-result').outcome,outcome);
    }
    const [reward]=last('battle:turn-result').player_datas.player.rewards;
    const pulsing=reward.owned_morty;
    assert.deepEqual([reward.added_to_active_deck,reward.owned_morty_limit_reached],[false,false]);
    assert.deepEqual([pulsing.morty_id,pulsing.variant,pulsing.level],[normal.morty_id,'Pulsing',5]);
    assert.notEqual(normal.owned_morty_id,pulsing.owned_morty_id);
    assert.equal((await start()).status,409);
    const profile=(await post('session/player-details',{session_id})).body;
    assert.deepEqual([profile.coupons,profile.owned_morties.length],[0,3]);
    for (const copy of [normal,pulsing])
        assert.deepEqual(profile.owned_morties.find(m=>m.owned_morty_id===copy.owned_morty_id),copy);
    assert.deepEqual(profile.decks[0].owned_morty_ids,[owned_morty_id]);
    assert.equal(events.filter(([key])=>key==='moving-mortys:claimed-reward').length,2);
    assert.deepEqual(foreign,[]);
});

test('a finishing turn delayed until teleport rolls back the reward and retries at the next stop',async t=>{
    fixed(t);
    const {update_data} = (await buy()).body;
    await world(update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    const before = await sql('SELECT owned_morty_id,attacks_array FROM owned_morties');
    const acquire = env.pool.getConnection.bind(env.pool);
    const actual = Date.now;
    let delayed = false;
    const clock = t.mock.method(Date,'now',()=>delayed ? update_data.timestamp*1000 : actual());
    const connection = t.mock.method(env.pool,'getConnection',async ()=>{
        const db = await acquire();
        const execute = db.execute.bind(db);
        t.mock.method(db,'execute',async (statement,args)=>{
            const result = await execute(statement,args);
            if (statement.startsWith('UPDATE wild_encounters SET current_json')) delayed = true;
            return result;
        });
        return db;
    });
    const attempt = await move();
    clock.mock.restore();
    connection.mock.restore();
    assert.ok(delayed);
    assert.equal(attempt.status,409);
    assert.deepEqual(await sql('SELECT owned_morty_id,attacks_array FROM owned_morties'),before);
    assert.deepEqual(await sql('SELECT remaining_hp,reward_json FROM moving_passes'),[{remaining_hp:1,reward_json:null}]);
    assert.equal(last('moving-mortys:claimed-reward'),undefined);
    assert.equal(last('battle:turn-result').outcome,'RUN');
    await sql('UPDATE moving_events SET active_start=active_start-600');
    assert.equal((await move()).status,409);
    await world((await list({session_id})).body.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,200);
    assert.equal(last('battle:turn-result').outcome,'WIN');
    assert.equal(events.filter(([name])=>name==='moving-mortys:claimed-reward').length,1);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

for (const change of ['teleport','replacement','overlap','maintenance','calendar failure','turn write failure']) {
    test('committed Moving Mortys victory during '+change+' only notifies the current hunt',async t=>{
        fixed(t);
        const {update_data} = (await buy()).body;
        await world(update_data.dimension);
        assert.equal((await start()).status,200);
        assert.equal((await move('RUN')).status,200);
        await sql('UPDATE moving_passes SET remaining_hp=1');
        assert.equal((await start()).status,200);
        assert.equal((await ready()).status,200);
        const save = moving.save;
        const actual = Date.now;
        let committed = false;
        t.mock.method(Date,'now',()=>committed && change==='teleport' ? update_data.timestamp*1000 : actual());
        t.mock.method(moving,'save',async (db,...args)=>{
            await save(db,...args);
            const commit = db.commit.bind(db);
            t.mock.method(db,'commit',async ()=>{
                await commit();
                committed = true;
                if (change==='teleport') {
                    await sql('UPDATE moving_events SET active_start=active_start-600');
                } else if (change==='maintenance') {
                    await sql('UPDATE moving_events SET maintenance=1');
                } else if (change==='turn write failure') {
                    env.world.activeSseConnections.set(player_id,(name,json)=>{
                        events.push([name,JSON.parse(json)]);
                        return false;
                    });
                } else if (change==='replacement' || change==='overlap') {
                    if (change==='replacement') await sql('UPDATE moving_events SET grace_start=?,event_end=?',[now-1,now]);
                    await sql('INSERT INTO moving_events SET ?',{event_id:randomUUID(),reward_morty_id:'MortyBacterium',
                        active_start:now,grace_start:now+3600,event_end:now+7200});
                } else {
                    const execute = env.pool.execute.bind(env.pool);
                    t.mock.method(env.pool,'execute',async (statement,args)=>{
                        if (statement.includes('FROM moving_events')) throw new Error('fixture calendar unavailable');
                        return execute(statement,args);
                    });
                }
            },{times:1});
        });
        const offset = events.length;
        assert.equal((await move()).status,200);
        assert.ok(committed);
        const names = events.slice(offset).map(([name])=>name);
        assert.deepEqual(names,change==='teleport'
            ? ['battle:turn-result','moving-mortys:claimed-reward'] : ['battle:turn-result']);
        const result = last('battle:turn-result');
        assert.equal(result.outcome,'WIN');
        const reward = result.player_datas.player.rewards[0].owned_morty;
        assert.deepEqual(await sql('SELECT owned_morty_id FROM owned_morties WHERE owned_morty_id<>?',[owned_morty_id]),
            [{owned_morty_id:reward.owned_morty_id}]);
        assert.equal((await move()).status,404);
        assert.equal(env.battles.size,0);
        assert.deepEqual(foreign,[]);
    });
}

test('a new pass crossing grace during challenge accounting leaves no charge or board',async t=>{
    require('./late-event')(t,now+3600);
    const result = await buy();
    assert.equal(result.status,409);
    assert.equal(result.body.error.code,'EVENT_INACTIVE');
    assert.deepEqual(await sql('SELECT coins FROM users'),[{coins:1000}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    assert.deepEqual(await sql('SELECT * FROM challenge_assignments JOIN users ON users.id=user_id'),[]);
    assert.deepEqual(events,[]);
    assert.equal((await buy()).status,200);
});

for (const retry of [false,true]) test('room conflict during hunt admission preserves '+(retry?'damaged opponent':'unused pass'),async t=>{
    process.env.PM_NODE_DIMENSIONS='quests-v1';
    t.after(()=>{delete process.env.PM_NODE_DIMENSIONS;});
    fixed(t);
    t.mock.method(require('node:crypto'),'randomUUID',()=>'00000000-0000-4000-8000-000000000005',{times:1});
    const paid=await buy();
    assert.equal(paid.status,200);
    if (retry) {
        assert.equal((await start()).status,200);
        assert.equal((await ready()).status,200);
        assert.equal((await move()).status,200);
        assert.equal((await move('RUN')).status,200);
    }
    const [pass]=await sql('SELECT * FROM moving_passes');
    if (retry) assert.ok(pass.remaining_hp>0 && pass.remaining_hp<pass.enemy_json.hp_stat);
    else assert.equal(pass.enemy_json,null);
    const matches=await sql('SELECT battle_id FROM moving_matches');
    const encounters=await sql('SELECT battle_id,outcome FROM wild_encounters');
    events.length=0;
    const challenges=require('../lib/challenges');
    const commit=challenges.commit;
    t.mock.method(challenges,'commit',async (...args)=>{
        await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('hunt','4','1')");
        return commit(...args);
    },{times:1});
    const denied=await start();
    assert.equal(denied.status,409);
    assert.equal(denied.body.error.code,'NOT_IN_CORRECT_DIMENSION');
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[pass]);
    assert.deepEqual(await sql('SELECT battle_id FROM moving_matches'),matches);
    assert.deepEqual(await sql('SELECT battle_id,outcome FROM wild_encounters'),encounters);
    assert.equal(env.battles.size,0);
    assert.equal(last('battle:start'),undefined);
    await sql("DELETE FROM room_ids WHERE world_id='4'");
    assert.equal((await buy()).body.shard_id,paid.body.shard_id);
    assert.equal((await start()).status,200);
    const [enemy]=last('battle:start').opponent.owned_morties;
    if (retry) assert.equal(enemy.hp,pass.remaining_hp);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

test('a hunt crossing teleport during admission keeps the paid pass for a retry',async t=>{
    const {update_data} = (await buy()).body;
    await world(update_data.dimension);
    require('./late-event')(t,update_data.timestamp);
    assert.equal((await start()).status,409);
    assert.deepEqual(await sql('SELECT enemy_json,remaining_hp FROM moving_passes'),[{enemy_json:null,remaining_hp:null}]);
    assert.deepEqual(await sql('SELECT * FROM moving_matches'),[]);
    assert.equal(env.battles.size,0);
    assert.equal(last('battle:start'),undefined);
    await sql('UPDATE moving_events SET active_start=active_start-600');
    const next = (await list({session_id})).body.update_data;
    assert.equal(next.shard_id,update_data.shard_id);
    await world(next.dimension);
    assert.equal((await start()).status,200);
});

test('pass purchase crossing a teleport before commit returns the new location',async t=>{
    require('./late-event')(t,now+570);
    const paid = await buy();
    assert.equal(paid.status,200);
    assert.equal(paid.body.update_data.previous_timestamp,now+570);
    await sql('UPDATE moving_events SET active_start=active_start-600');
    const live = (await list({session_id})).body.update_data;
    assert.equal(paid.body.update_data.dimension,live.dimension);
    assert.deepEqual(paid.body.update_data.location,live.location);
    assert.equal(paid.body.update_data.shard_id,live.shard_id);
    assert.deepEqual(await sql('SELECT coins FROM users'),[{coins:0}]);
});

test('full storage at the final hit survives teleport, login and one paid expansion in grace',async t=>{
    fixed(t);
    const {openStream,until} = require('./stream');
    const [{secret}] = await sql('SELECT secret FROM users');
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500,morty_slots=1');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('second','2','1')");
    const paid = (await buy()).body;
    const join = dimension=>post('session/join-room',{session_id,world_id:String(dimension)});
    assert.equal((await join(paid.update_data.dimension)).status,200);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    const old = request();
    assert.equal((await move()).status,409);
    assert.equal(last('moving-mortys:claimed-reward'),undefined);
    await sql('UPDATE moving_events SET active_start=active_start-600,grace_start=?',[now]);

    async function login() {
        const auth = await post('user/login',{secret,consent_identifier:randomUUID()});
        const url = new URL(auth.body.session_url);
        const live = await openStream(env,t,url.pathname+url.search);
        session_id = live.messages.find(([key])=>key==='session:start')[1].session_id;
        return live;
    }
    const current = await login();
    const next = (await list({session_id})).body.update_data;
    assert.equal(next.shard_id,paid.shard_id);
    assert.notEqual(next.dimension,paid.update_data.dimension);
    assert.equal(next.has_claimed_reward,false);
    assert.equal((await join(next.dimension)).status,200);
    assert.equal((await buy()).body.shard_id,paid.shard_id);
    assert.equal((await post('session/battle/ready',old)).status,401);
    assert.equal((await post('session/battle/ready',{...old,session_id})).status,404);
    const upgrade = await post('session/morty/slots/buy',{session_id});
    assert.deepEqual(upgrade.body,{morty_slots:101,coupons:0});
    assert.equal((await start()).status,200);
    await until(()=>current.messages.some(([key])=>key==='battle:start'));
    const battle = current.messages.find(([key])=>key==='battle:start')[1];
    assert.equal(battle.opponent.owned_morties[0].hp,1);
    const turn = {session_id,battle_id:battle.battle_id};
    assert.equal((await post('session/battle/ready',turn)).status,200);
    const finish = ()=>post('session/battle/move',{...turn,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'});
    assert.equal((await finish()).status,200);
    assert.equal((await finish()).status,404);
    await until(()=>current.messages.some(([key])=>key==='moving-mortys:claimed-reward'));
    const result = current.messages.find(([key])=>key==='battle:turn-result')[1];
    assert.equal(result.outcome,'WIN');
    const reward = result.player_datas.player.rewards[0].owned_morty;
    assert.deepEqual([result.player_datas.player.rewards[0].amount,result.player_datas.player.rewards[0].amount_received],[1,1]);
    assert.equal(current.messages.filter(([key])=>key==='moving-mortys:claimed-reward').length,1);
    await current.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
    const final = await login();
    const saved = (await post('session/player-details',{session_id})).body;
    assert.deepEqual([saved.coins,saved.coupons,saved.morty_slots,saved.owned_morties.length],[0,0,101,2]);
    assert.deepEqual(saved.owned_morties.find(m=>m.morty_id==='MortyBacterium'),reward);
    // Android's unauthenticated list cannot carry the private completion flag.
    assert.equal((await list()).body.update_data,null);
    const completed=(await list({session_id})).body.update_data;
    assert.equal(completed.has_claimed_reward,true);
    await until(()=>final.messages.some(([name])=>name==='moving-mortys:post-teleport'));
    const completionFrames=()=>final.messages.filter(([name])=>name.endsWith('teleport') || name==='moving-mortys:claimed-reward');
    assert.deepEqual(completionFrames(),[['moving-mortys:post-teleport',completed]]);
    await sql('UPDATE moving_events SET active_start=active_start-600');
    await until(()=>final.messages.filter(([name])=>name==='moving-mortys:grace').length===2);
    assert.deepEqual(completionFrames(),[['moving-mortys:post-teleport',completed]]);
    assert.equal((await start()).status,409);
    await final.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
});

test('hunt turn crossing the database teleport deadline rolls back a storage grant',async t=>{
    fixed(t);
    const {update_data} = (await buy()).body;
    await world(update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    require('./late-event')(t,update_data.timestamp);
    assert.equal((await move()).status,409);
    assert.deepEqual(await sql('SELECT remaining_hp,reward_json FROM moving_passes'),[{remaining_hp:1,reward_json:null}]);
    assert.deepEqual(await sql('SELECT owned_morty_id FROM owned_morties'),[{owned_morty_id}]);
    assert.equal(last('moving-mortys:claimed-reward'),undefined);
    assert.equal(last('battle:turn-result').outcome,'RUN');
    assert.equal((await move()).status,200);
    assert.equal(last('battle:turn-result').outcome,'WIN');
});

test('a delayed location poll cannot restore a claimed hunt after victory',{timeout:15000},async t=>{
    fixed(t);
    const paid = (await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');

    const subscribe = moving.subscribe;
    const sampled = Promise.withResolvers(),resume = Promise.withResolvers();
    t.after(()=>resume.resolve());
    t.mock.method(moving,'subscribe',(pool,user,send,drain,claimRevision)=>subscribe(pool,user,send,async (event,update)=>{
        sampled.resolve(update);
        await resume.promise;
        return drain(event,update);
    },claimRevision));
    const live = await stream(t,session_id);
    assert.deepEqual(await sampled.promise,paid.update_data);
    assert.equal((await start()).status,200);
    const {battle_id} = await live.wait('battle:start');
    const turn = {session_id,battle_id,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'};
    assert.equal((await post('session/battle/ready',turn)).status,200);
    assert.equal((await post('session/battle/move',turn)).status,200);
    assert.equal((await live.wait('battle:turn-result')).outcome,'WIN');
    await live.wait('moving-mortys:claimed-reward');
    resume.resolve();
    // Grace acts as a barrier proving the stream completed another calendar read.
    await sql('UPDATE moving_events SET grace_start=?',[now]);
    await live.wait('moving-mortys:grace');
    assert.deepEqual(live.messages.filter(([name])=>name.includes('teleport')),[]);
    assert.equal((await list({session_id})).body.update_data.has_claimed_reward,true);
    assert.equal((await start()).status,409);
    assert.equal((await sql("SELECT id FROM owned_morties WHERE morty_id='MortyBacterium'")).length,1);
    const previous = event_id;
    await sql('UPDATE moving_events SET event_end=?',[now]);
    event_id = randomUUID();
    await sql('INSERT INTO moving_events SET ?',{event_id,reward_morty_id:'MortyBacterium',active_start:now,
        grace_start:now+3600,event_end:now+7200});
    await world(1);
    const second = await buy(moving.hard.mode_id);
    assert.equal(second.status,200);
    assert.equal((await live.wait('moving-mortys:end')).event_id,previous);
    assert.deepEqual(await live.wait('moving-mortys:post-teleport'),second.body.update_data);
    assert.notEqual(second.body.shard_id,paid.shard_id);
    assert.deepEqual(live.messages.filter(([name])=>name.includes('teleport')).map(([,data])=>data.shard_id),
        Array(3).fill(second.body.shard_id));
    await live.close();
});

for (const mode of [moving.easy,moving.hard]) test('older trainer can use a paid '+mode.mode_id+' pass without enrollment',async t=>{
    fixed(t);
    await sql('DELETE FROM trainer_growth');
    await sql('DELETE FROM morty_growth');
    const paid=await buy(mode.mode_id);
    assert.equal(paid.status,200);
    assert.equal(paid.body[mode.currency],0);
    assert.equal((await buy(mode.mode_id)).body.shard_id,paid.body.shard_id);
    await world(paid.body.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal(last('battle:start').battle_type,'PvMM');
    assert.equal((await move('RUN')).status,200);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    assert.equal((await sql('SELECT * FROM moving_passes')).length,1);
    if (mode===moving.easy) {
        await sql('UPDATE moving_passes SET remaining_hp=1');
        assert.equal((await start()).status,200);
        assert.equal((await ready()).status,200);
        assert.equal((await move()).status,200);
        assert.equal(last('battle:turn-result').outcome,'WIN');
        assert.deepEqual(last('moving-mortys:claimed-reward'),{});
        assert.equal((await start()).status,409);
        assert.deepEqual(await sql("SELECT level FROM owned_morties WHERE morty_id='MortyBacterium'"),[{level:5}]);
        assert.equal((await sql('SELECT * FROM morty_growth')).length,1);
    }
    assert.deepEqual(await sql('SELECT * FROM trainer_growth'),[]);
    assert.equal((await sql('SELECT xp FROM users'))[0].xp,0);
    assert.deepEqual(foreign,[]);
});

test('mismatched growth receipt cannot charge either Moving Mortys currency',async()=>{
    await sql("UPDATE trainer_growth SET player_id='wrong-owner'");
    for (const mode of [moving.easy,moving.hard]) assert.equal((await buy(mode.mode_id)).status,409);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    assert.deepEqual(await sql('SELECT * FROM challenge_assignments'),[]);
});

for (const [mode,item_id] of [[moving.easy,'ItemSerum'],[moving.hard,'ItemShinyPotion']]) {
    test('shop and '+mode.mode_id+' cannot spend the same wallet balance',async()=>{
        const initial=(await sql('SELECT quantity FROM owned_items WHERE item_id=?',[item_id]))[0]?.quantity??0;
        const [pass,shop]=await Promise.all([buy(mode.mode_id),post('session/buy-item',{session_id,item_id})]);
        assert.deepEqual([pass.status,shop.status].sort(),[200,409]);
        const [wallet]=await sql('SELECT coins,coupons FROM users');
        const [stock]=await sql('SELECT quantity FROM owned_items WHERE item_id=?',[item_id]);
        const passes=await sql('SELECT shard_id FROM moving_passes');
        if (pass.status===200) {
            assert.equal(wallet[mode.currency],0);
            assert.equal(shop.body.error.code,mode===moving.easy?'NO_COIN':'NO_COUPON');
            assert.equal(stock?.quantity??0,initial);
            assert.deepEqual(passes,[{shard_id:pass.body.shard_id}]);
        } else {
            assert.equal(pass.body.error.code,'NOT_ENOUGH_CURRENCY');
            assert.equal(stock.quantity,initial+1);
            assert.equal(wallet[mode.currency],mode===moving.easy?750:0);
            assert.deepEqual(passes,[]);
        }
        const winner=pass.status===200?pass.body:shop.body;
        assert.deepEqual(wallet,{coins:winner.coins,coupons:winner.coupons});
        const reload=(await post('session/player-details',{session_id})).body;
        assert.deepEqual(wallet,{coins:reload.coins,coupons:reload.coupons});
    });
}

test('same-mode replay after shopping returns fresh balances without a second debit',async()=>{
    await sql('UPDATE users SET coins=3000,coupons=15');
    const pass=await buy();
    assert.equal(pass.status,200);
    for (const item_id of ['ItemSerum','ItemShinyPotion'])
        assert.equal((await post('session/buy-item',{session_id,item_id})).status,200);
    const repeat=await buy();
    assert.equal(repeat.status,200);
    assert.equal(repeat.body.shard_id,pass.body.shard_id);
    assert.deepEqual([repeat.body.coins,repeat.body.coupons],[1750,10]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1750,coupons:10}]);
    assert.equal((await sql('SELECT * FROM moving_passes')).length,1);
});

for (const mode of [moving.easy,moving.hard]) {
    for (const outcome of ['persisted','rollback','outage']) {
        test('pass commit recovery '+mode.currency+' '+outcome,async t=>{
            const template_id = mode===moving.easy ? 'ChallengeSpendGrind' : 'ChallengeSpendPremium';
            const template = require('../lib/challenge-boards.json').weekly.templates[template_id];
            const [{id:user_id}] = await sql('SELECT id FROM users');
            const progress = template.target-mode.cost_of_entry;
            const challenge_id = randomUUID();
            await sql('INSERT INTO challenge_assignments SET ?',{...template,template_id,challenge_id,user_id,
                progress,is_daily:0,ends_at:require('../lib/challenges').periods(now).weekly});
            const readProgress = async ()=>(await sql('SELECT progress FROM challenge_assignments WHERE challenge_id=?',
                [challenge_id]))[0].progress;
            const purchase = ()=>buy(mode.mode_id);
            require('./commit-fault')(t,outcome!=='rollback',outcome==='outage' ? env.pool : undefined);
            const first = await purchase();
            assert.equal(first.status,outcome==='persisted' ? 200 : 500);
            if (outcome==='rollback') {
                assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
                assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
                assert.equal(await readProgress(),progress);
            } else {
                assert.equal(await readProgress(),template.target);
            }
            if (outcome!=='persisted') assert.deepEqual(events,[]);
            const retry = await purchase();
            assert.equal(retry.status,200);
            if (outcome==='persisted') assert.deepEqual(first,retry);
            assert.deepEqual(await sql('SELECT user_id,event_id,shard_id,mode_id,cost,currency FROM moving_passes'),
                [{user_id,event_id,shard_id:retry.body.shard_id,mode_id:mode.mode_id,cost:mode.cost_of_entry,currency:mode.currency}]);
            assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5,[mode.currency]:0}]);
            assert.equal(await readProgress(),template.target);
            assert.deepEqual(events,outcome==='outage' ? [] : [['challenge:complete',[]]]);
            assert.deepEqual(foreign,[]);
            assert.deepEqual((await list({session_id})).body.update_data,retry.body.update_data);
            assert.equal((await list()).body.update_data,null);
        });
    }
}

test('event entry protects both pass prices and preserves an existing pass during lead repair',async()=>{
    const [{attacks_array}]=await sql('SELECT attacks_array FROM owned_morties');
    await sql("UPDATE owned_morties SET attacks_array='[]'");
    for (const mode of [moving.easy,moving.hard]) assert.equal((await buy(mode.mode_id)).status,409);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    assert.deepEqual(await sql('SELECT * FROM challenge_assignments'),[]);
    await sql('UPDATE owned_morties SET attacks_array=?',[attacks_array]);
    const pass=await buy();
    assert.equal(pass.status,200);
    await world(pass.body.update_data.dimension);
    await sql('UPDATE owned_morties SET attack_stat=attack_stat+1');
    assert.equal((await buy()).body.shard_id,pass.body.shard_id);
    assert.equal((await start()).status,409);
    assert.equal(last('battle:start'),undefined);
    assert.deepEqual(await sql('SELECT enemy_json FROM moving_passes'),[{enemy_json:null}]);
    await sql('UPDATE owned_morties SET attack_stat=attack_stat-1');
    assert.equal((await start()).status,200);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

test('event switch allows retreat when the only living Moving Mortys reserve is unusable',async t=>{
    fixed(t);
    await sql('UPDATE owned_morties SET hp=1');
    const {broken,valid}=await require('./event-reserves')(sql,player_id,owned_morty_id);
    await sql('UPDATE owned_morties SET hp=0 WHERE owned_morty_id=?',[valid]);
    const pass=(await buy()).body;
    await world(pass.update_data.dimension);
    assert.equal((await start()).status,200);
    for (let i=0;i<5;i++) {
        assert.equal((await ready()).status,200);
        assert.equal((await move()).status,200);
        if (last('battle:turn-result').outcome==='FORCE_SWITCH') break;
    }
    assert.equal(last('battle:turn-result').outcome,'FORCE_SWITCH');
    assert.equal((await ready()).status,200);
    const saved=await sql('SELECT remaining_hp,shard_id FROM moving_passes');
    const count=events.length;
    assert.equal((await move('SWITCH',broken)).status,409);
    assert.equal(events.length,count);
    assert.equal((await move('RUN')).status,200);
    assert.equal(last('battle:turn-result').outcome,'RUN');
    assert.deepEqual(await sql('SELECT remaining_hp,shard_id FROM moving_passes'),saved);
    assert.equal((await buy()).body.shard_id,pass.shard_id);
});

test('corrected hunt stop releases a lost worker without clearing paid damage or admitting duplicates',async t=>{
    fixed(t);
    const paid = (await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    const old = request();
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,200);
    const [saved] = await sql('SELECT * FROM moving_passes');
    assert.ok(saved.remaining_hp>0 && saved.remaining_hp<last('battle:start').opponent.owned_morties[0].hp);
    clearTimeout(env.battles.get(old.battle_id).timeoutId);
    env.battles.delete(old.battle_id);
    await sql('UPDATE moving_events SET grace_start=?',[now]);
    assert.equal((await start()).body.error.code,'PLAYER_ALREADY_IN_EVENT');
    await sql('UPDATE moving_events SET active_start=active_start-600');
    const next = (await list({session_id})).body.update_data;
    assert.equal(next.timestamp,paid.update_data.timestamp);
    assert.notEqual(next.dimension,paid.update_data.dimension);
    await world(next.dimension);
    assert.equal((await start()).status,200);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old.battle_id]),[{outcome:'ABANDONED'}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[saved]);
    assert.equal(last('battle:start').opponent.owned_morties[0].hp,saved.remaining_hp);
    assert.equal((await move('RUN')).status,200);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

test('corrected hunt stop in the same dimension rejects a ready attack before spending AP',async t=>{
    fixed(t);
    const paid = (await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    const before = await sql('SELECT hp,attacks_array FROM owned_morties');
    const [saved] = await sql('SELECT * FROM moving_passes');
    let next;
    for (let i=0;i<20;i++) {
        await sql('UPDATE moving_events SET active_start=active_start-1200');
        next = (await list({session_id})).body.update_data;
        if (JSON.stringify(next.location)!==JSON.stringify(paid.update_data.location)) break;
    }
    assert.equal(next.timestamp,paid.update_data.timestamp);
    assert.equal(next.dimension,paid.update_data.dimension);
    assert.notDeepEqual(next.location,paid.update_data.location);
    assert.equal((await move()).status,409);
    assert.deepEqual(await sql('SELECT hp,attacks_array FROM owned_morties'),before);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[saved]);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'ABANDONED'}]);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
});

test('corrected hunt stop migration preserves an older paid match and its inactivity guard',async t=>{
    const migration = require('node:fs').readFileSync(require.resolve('../migrations/025-moving-stops.sql'),'utf8');
    await sql('ALTER TABLE moving_matches DROP COLUMN stop_key');
    t.after(async ()=>{ await sql(migration); });
    const paid = (await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    const old = request();
    await sql(migration);
    await sql(migration);
    assert.deepEqual(await sql('SELECT stop_key FROM moving_matches'),[{stop_key:null}]);
    assert.equal((await ready()).status,200);
    clearTimeout(env.battles.get(old.battle_id).timeoutId);
    env.battles.delete(old.battle_id);
    assert.equal((await start()).body.error.code,'PLAYER_ALREADY_IN_EVENT');
    await sql('UPDATE wild_encounters SET updated_at=FROM_UNIXTIME(?) WHERE battle_id=?',[now-182,old.battle_id]);
    assert.equal((await start()).status,200);
    assert.deepEqual(await sql('SELECT stop_key FROM moving_matches WHERE battle_id=?',[request().battle_id]),
        [{stop_key:moving.stopKey(paid.update_data)}]);
    assert.equal((await move('RUN')).status,200);
    assert.equal((await buy()).body.shard_id,paid.shard_id);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

test('changed party retreat preserves Moving Mortys damage and the paid pass',async t=>{
    fixed(t);
    const {dimension}=(await buy()).body.update_data;
    await world(dimension);
    assert.equal((await start()).status,200);
    await ready();
    assert.equal((await move()).status,200);
    const before=await sql('SELECT remaining_hp FROM moving_passes');
    await sql("UPDATE decks SET owned_morty_ids='[]'");
    assert.equal((await move('RUN')).status,200);
    assert.deepEqual(await sql('SELECT remaining_hp FROM moving_passes'),before);
    assert.equal(last('battle:turn-result').outcome,'RUN');
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'RUN'}]);
});

test('a saved room cannot admit a hunt below the join-room level after a jump',async t=>{
    process.env.PM_NODE_DIMENSIONS='quests-v1';
    t.after(()=>{delete process.env.PM_NODE_DIMENSIONS;});
    const crypto=require('node:crypto');
    t.mock.method(crypto,'randomUUID',()=>'00000000-0000-4000-8000-000000000005',{times:1});
    const paid=await buy();
    assert.equal(paid.status,200);
    assert.equal(paid.body.update_data.dimension,1);
    await sql('UPDATE moving_events SET active_start=active_start-600');
    await world(2);
    const join=()=>post('session/join-room',{session_id,world_id:'2'});
    assert.equal((await join()).status,409);
    const replay=await buy();
    assert.equal(replay.body.shard_id,paid.body.shard_id);
    assert.equal(replay.body.update_data.dimension,2);
    const denied=await start();
    assert.equal(denied.status,409);
    assert.equal(denied.body.error.code,'NOT_IN_CORRECT_DIMENSION');
    assert.deepEqual(await sql('SELECT enemy_json,remaining_hp FROM moving_passes'),[{enemy_json:null,remaining_hp:null}]);
    assert.deepEqual(await sql('SELECT * FROM moving_matches'),[]);
    assert.deepEqual(events,[]);
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500');
    assert.equal((await join()).status,200);
    assert.equal((await start()).status,200);
    assert.deepEqual(await sql('SELECT coins FROM users'),[{coins:0}]);
});

for (const id of ['0','null',' ']) test('disconnected room cannot sell or admit a paid hunt '+JSON.stringify(id),async t=>{
    process.env.PM_NODE_DIMENSIONS='quests-v1';
    t.after(()=>{delete process.env.PM_NODE_DIMENSIONS;});
    const set=async (room,dimension)=>{
        await sql('UPDATE room_ids SET room_id=?,world_id=?',[room,String(dimension)]);
        await sql('UPDATE users SET room_id=?',[room]);
    };
    await set(id,1);
    const denied=await buy();
    assert.equal(denied.status,409);
    assert.equal(denied.body.error.code,'NOT_IN_CORRECT_DIMENSION');
    assert.deepEqual(await sql('SELECT coins FROM users'),[{coins:1000}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    await set('hunt',1);
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500');
    const paid=await buy();
    assert.equal(paid.status,200);
    await set(id,paid.body.update_data.dimension);
    assert.equal((await start()).status,409);
    assert.equal((await buy()).body.shard_id,paid.body.shard_id);
    assert.deepEqual(await sql('SELECT * FROM moving_matches'),[]);
    assert.deepEqual(events,[]);
    await set('hunt',paid.body.update_data.dimension);
    assert.equal((await start()).status,200);
});

function gatedHunt(t) {
    const runtime=require('../lib/runtime');
    runtime.huntStartFixture=true;
    t.after(()=>{ delete runtime.huntStartFixture; });
    process.env.PM_NODE_DIMENSIONS='quests-v1';
    t.after(()=>{ delete process.env.PM_NODE_DIMENSIONS; });
}

for (const mode of [moving.easy,moving.hard]) test('last hunt stop cannot charge a new trainer for a locked world '+mode.mode_id,async t=>{
    gatedHunt(t);
    await sql('UPDATE moving_events SET grace_start=?,event_end=?',[now+120,now+180]);
    // This shard starts in world 2 on easy or 4 on hardcore. No later stop exists.
    const locked='00000000-0000-4000-8000-000000000000';
    const open='00000000-0000-4000-8000-000000000005';
    let draws=0;
    t.mock.method(require('node:crypto'),'randomUUID',()=>draws++ ? open : locked);
    const paid=await buy(mode.mode_id);
    assert.equal(paid.status,200);
    assert.equal(paid.body.update_data.dimension,1);
    assert.equal(paid.body.update_data.timestamp,now+180);
    assert.deepEqual((await buy(mode.mode_id)).body,paid.body);
    assert.deepEqual((await list({session_id})).body.update_data,paid.body.update_data);
    assert.equal((await start()).status,200);
});

test('a new pass crossing into a locked stop rolls back payment and can retry',async t=>{
    gatedHunt(t);
    t.mock.method(require('node:crypto'),'randomUUID',()=>'00000000-0000-4000-8000-000000000005');
    require('./late-event')(t,now+570);
    const failed=await buy();
    assert.equal(failed.status,409);
    assert.equal(failed.body.error.code,'NOT_IN_CORRECT_DIMENSION');
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    assert.deepEqual(events,[]);
    const paid=await buy();
    assert.equal(paid.status,200);
    assert.equal(paid.body.update_data.dimension,1);
    await sql('UPDATE moving_events SET active_start=active_start-600');
    const replay=await buy();
    assert.equal(replay.status,200);
    assert.equal(replay.body.update_data.dimension,2);
    assert.equal(replay.body.shard_id,paid.body.shard_id);
    assert.equal(replay.body.coins,0);
});

test('unlocked hunt starts preserve a higher world and fail safely on exhausted draws',async t=>{
    gatedHunt(t);
    const fourth='00000000-0000-4000-8000-000000000000';
    t.mock.method(require('node:crypto'),'randomUUID',()=>fourth);
    assert.equal((await buy(moving.hard.mode_id)).body.error.code,'NOT_IN_CORRECT_DIMENSION');
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    await sql('UPDATE users SET level=30');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('four','4','1')");
    const paid=await buy(moving.hard.mode_id);
    assert.equal(paid.status,200);
    assert.equal(paid.body.update_data.dimension,4);
    assert.equal(paid.body.coupons,0);
});

for (const mode of [moving.easy,moving.hard]) test('lost wild worker prevents an unusable new pass '+mode.mode_id,async ()=>{
    await sql('UPDATE moving_events SET grace_start=?,event_end=?',[now+60,now+120]);
    const wild_morty_id=randomUUID();
    env.world.SpawnedMorties.set('hunt',[{wild_morty_id,state:'WORLD',morty_id:'MortyScruffy',placement:[1,2]}]);
    assert.equal((await post('session/battle-wild-morty',{session_id,wild_morty_id})).status,200);
    const old=request().battle_id;
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    const count=events.length;
    const progress=()=>sql('SELECT challenge_id,progress FROM challenge_assignments ORDER BY challenge_id');
    const before=await progress();
    const denied=await buy(mode.mode_id);
    assert.equal(denied.status,409);
    assert.equal(denied.body.error.code,'PLAYER_ALREADY_IN_EVENT');
    assert.equal(events.length,count);
    assert.deepEqual(await progress(),before);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'ACTIVE'}]);
    await sql('UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 182 SECOND WHERE battle_id=?',[old]);
    const paid=await buy(mode.mode_id);
    assert.equal(paid.status,200);
    assert.deepEqual((await buy(mode.mode_id)).body,paid.body);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),
        [mode===moving.easy ? {coins:0,coupons:5} : {coins:1000,coupons:0}]);
    await world(paid.body.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]),[{outcome:'ABANDONED'}]);
});

test('oversized party cannot buy either pass or start a paid hunt until repaired',async ()=>{
    const repair=await require('./oversized-party')(sql,player_id);
    for (const mode of [moving.easy,moving.hard]) assert.equal((await buy(mode.mode_id)).status,409);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    await repair();
    const pass=await buy();
    assert.equal(pass.status,200);
    await world(pass.body.update_data.dimension);
    await require('./oversized-party')(sql,player_id);
    assert.equal((await start()).status,409);
    assert.equal(last('battle:start'),undefined);
    assert.deepEqual(await sql('SELECT enemy_json FROM moving_passes'),[{enemy_json:null}]);
    const [{owned_morty_ids}]=await sql('SELECT owned_morty_ids FROM decks WHERE player_id=? AND deck_id=0',[player_id]);
    const ids=JSON.parse(owned_morty_ids);
    assert.equal(ids.length,6);
    const repaired=ids.slice(0,5);
    assert.equal((await post('session/deck/edit',{session_id,deck_id:0,owned_morty_ids:repaired})).status,200);
    assert.equal((await start()).status,200);
    assert.deepEqual(last('battle:start').player.owned_morties.map(m=>m.owned_morty_id),repaired);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

test('cold login restores a damaged easy target without another purchase or room transfer',async t=>{
    const runtime=require('../lib/runtime');
    runtime.pickHuntShard=require('../tools/android-events').swapStopShard;
    t.after(()=>{delete runtime.pickHuntShard;});
    fixed(t);
    const {openStream,until}=require('./stream');
    const [{secret}]=await sql('SELECT secret FROM users');
    const paid=(await buy()).body;
    assert.equal(paid.update_data.dimension,1);
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,200);
    const old=request();
    assert.equal((await ready()).status,200);
    assert.equal((await move('RUN')).status,200);
    const [pass]=await sql('SELECT shard_id,remaining_hp FROM moving_passes');
    assert.ok(pass.remaining_hp>0 && pass.remaining_hp<last('battle:start').opponent.owned_morties[0].hp);
    env.world.activeSseConnections.delete(player_id);
    const auth=await post('user/login',{secret,consent_identifier:randomUUID()});
    const url=new URL(auth.body.session_url);
    const live=await openStream(env,t,url.pathname+url.search);
    const frames=name=>live.messages.filter(([key])=>key===name).map(([,body])=>body);
    session_id=frames('session:start')[0].session_id;
    assert.notEqual(session_id,old.session_id);
    await until(()=>frames('moving-mortys:post-teleport').length>0);
    const stops=live.messages.filter(([key])=>key.endsWith('teleport'));
    assert.deepEqual(stops.map(([key])=>key),['moving-mortys:pre-teleport','moving-mortys:teleport','moving-mortys:post-teleport']);
    for (const [,data] of stops) assert.deepEqual(data,paid.update_data);
    assert.equal((await start()).status,200);
    await until(()=>frames('battle:start').length>0);
    const [retry]=frames('battle:start');
    assert.notEqual(retry.battle_id,old.battle_id);
    assert.equal(retry.opponent.owned_morties[0].hp,pass.remaining_hp);
    const fields={session_id,battle_id:retry.battle_id};
    assert.equal((await post('session/battle/ready',fields)).status,200);
    assert.equal((await post('session/battle/move',{...fields,owned_morty_id,type:'RUN'})).status,200);
    assert.deepEqual(await sql('SELECT shard_id,remaining_hp FROM moving_passes'),[pass]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
});

test('lost winning hunt reply grants one stored reward through SSE and reconnect',async t=>{
    fixed(t);
    const paid=(await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    const live=await stream(t,session_id);
    await live.wait('moving-mortys:post-teleport');
    assert.equal((await start()).status,200);
    const {battle_id}=await live.wait('battle:start');
    assert.equal((await post('session/battle/ready',{session_id,battle_id})).status,200);
    dropHuntResponse(t,true);
    const finish=()=>post('session/battle/move',{session_id,battle_id,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'});
    await assert.rejects(finish(),/fetch failed/);
    const win=await live.wait('battle:turn-result');
    assert.equal(win.outcome,'WIN');
    await live.wait('moving-mortys:claimed-reward');
    const [reward]=win.player_datas.player.rewards;
    assert.equal(reward.added_to_active_deck,false);
    assert.equal((await finish()).status,404);
    assert.equal((await start()).status,409);
    assert.deepEqual(live.messages.filter(([k])=>k==='battle:turn-result' || k.endsWith(':claimed-reward'))
        .map(([k])=>k),['battle:turn-result','moving-mortys:claimed-reward']);
    const {until}=require('./stream');
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
    const next=await stream(t,session_id);
    const marker=await next.wait('moving-mortys:post-teleport');
    assert.equal(marker.shard_id,paid.shard_id);
    assert.equal(marker.has_claimed_reward,true);
    assert.equal((await buy()).body.shard_id,paid.shard_id);
    const profile=(await post('session/player-details',{session_id})).body;
    assert.deepEqual([profile.coins,profile.coupons,profile.owned_morties.length],[0,5,2]);
    assert.deepEqual(profile.owned_morties.find(m=>m.morty_id==='MortyBacterium'),reward.owned_morty);
    assert.deepEqual(await sql('SELECT COUNT(*) AS total FROM morty_growth'),[{total:2}]);
    assert.ok(!next.messages.some(([key])=>key.endsWith(':claimed-reward')));
    assert.deepEqual(foreign,[]);
    await next.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
});

test('lost hunt move HTTP reply leaves one SSE result and one debit before ready',async t=>{
    fixed(t);
    dropHuntResponse(t,true);
    const paid=(await buy()).body;
    await world(paid.update_data.dimension);
    const live=await stream(t,session_id);
    await live.wait('moving-mortys:post-teleport');
    assert.equal((await start()).status,200);
    const first=await live.wait('battle:start');
    const fields={session_id,battle_id:first.battle_id};
    const submit=(type='ATTACK')=>post('session/battle/move',{...fields,owned_morty_id,type,move_id:'AttackOutburst'});
    const arm=()=>post('session/battle/ready',fields);
    assert.equal((await arm()).status,200);
    await assert.rejects(submit(),/fetch failed/);
    assert.equal((await live.wait('battle:turn-result')).outcome,'CONTINUE');
    const snapshot=()=>sql('SELECT hp,attacks_array,remaining_hp,turn_number FROM owned_morties CROSS JOIN moving_passes CROSS JOIN wild_encounters');
    const [saved]=await snapshot();
    assert.equal(saved.turn_number,1);
    assert.ok(saved.remaining_hp>0 && saved.remaining_hp<first.opponent.owned_morties[0].hp);
    assert.equal(JSON.parse(saved.attacks_array)[0].pp,first.player.owned_morties[0].owned_attacks[0].pp-1);
    assert.equal((await submit()).status,409);
    assert.deepEqual(await snapshot(),[saved]);
    assert.equal((await arm()).status,200);
    assert.equal((await submit('RUN')).status,200);
    assert.equal((await live.wait('battle:turn-result',2)).outcome,'RUN');
    assert.deepEqual(live.messages.filter(([n])=>n==='battle:turn-result').map(([,v])=>v.outcome),['CONTINUE','RUN']);
    assert.deepEqual(await sql('SELECT remaining_hp,shard_id FROM moving_passes'),
        [{remaining_hp:saved.remaining_hp,shard_id:paid.shard_id}]);
    assert.deepEqual(foreign,[]);
    await live.close();
    await require('./stream').until(()=>!env.world.activeSseConnections.has(player_id));
});

test('easy hunt disconnect after damage preserves both fighters and one payment on retry',async t=>{
    fixed(t);
    await sql('UPDATE users SET coins=34000,coupons=144');
    const paid=(await buy()).body;
    await world(paid.update_data.dimension);
    const live=await stream(t,session_id);
    await live.wait('moving-mortys:post-teleport');
    assert.equal((await start()).status,200);
    const first=await live.wait('battle:start');
    const old={session_id,battle_id:first.battle_id};
    assert.equal((await post('session/battle/ready',old)).status,200);
    const attack={...old,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'};
    assert.equal((await post('session/battle/move',attack)).status,200);
    assert.equal((await live.wait('battle:turn-result')).outcome,'CONTINUE');
    assert.equal((await post('session/battle/ready',old)).status,200);
    const [lead]=await sql('SELECT hp,attacks_array FROM owned_morties');
    const [pass]=await sql('SELECT remaining_hp FROM moving_passes');
    assert.ok(pass.remaining_hp>0 && pass.remaining_hp<first.opponent.owned_morties[0].hp);
    assert.ok(lead.hp>0 && lead.hp<first.player.owned_morties[0].hp);
    await live.close();
    await require('./stream').until(()=>!env.battles.has(first.battle_id) && !env.world.activeSseConnections.has(player_id));
    assert.deepEqual(await sql('SELECT turn_number,outcome FROM wild_encounters WHERE battle_id=?',[old.battle_id]),
        [{turn_number:1,outcome:'ABANDONED'}]);
    const fresh=await stream(t,session_id);
    assert.equal((await fresh.wait('moving-mortys:post-teleport')).shard_id,paid.shard_id);
    const replay=await buy();
    assert.equal(replay.status,200);
    assert.deepEqual([replay.body.shard_id,replay.body.coins,replay.body.coupons],[paid.shard_id,33000,144]);
    assert.equal((await start()).status,200);
    const retry=await fresh.wait('battle:start');
    assert.notEqual(retry.battle_id,first.battle_id);
    assert.equal(retry.opponent.active_owned_morty,first.opponent.active_owned_morty);
    assert.equal(retry.opponent.owned_morties[0].hp,pass.remaining_hp);
    assert.equal(retry.player.owned_morties[0].hp,lead.hp);
    assert.deepEqual(retry.player.owned_morties[0].owned_attacks,JSON.parse(lead.attacks_array));
    assert.equal((await post('session/battle/move',attack)).status,404);
    const resumed={session_id,battle_id:retry.battle_id};
    assert.equal((await post('session/battle/ready',resumed)).status,200);
    assert.equal((await post('session/battle/move',{...resumed,owned_morty_id,type:'RUN'})).status,200);
    assert.equal((await fresh.wait('battle:turn-result')).outcome,'RUN');
    assert.deepEqual(await sql('SELECT hp,attacks_array FROM owned_morties'),[lead]);
    assert.deepEqual(await sql('SELECT remaining_hp,reward_json FROM moving_passes'),[{...pass,reward_json:null}]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:33000,coupons:144}]);
    assert.deepEqual(foreign,[]);
    await fresh.close();
    await require('./stream').until(()=>!env.world.activeSseConnections.has(player_id));
});

test('disconnect at a forced hunt switch restores the surviving reserve without another pass',async t=>{
    fixed(t);
    await sql("UPDATE moving_events SET reward_morty_id='MortyCandelabra'");
    const call=async(path,fields)=>assert.equal((await post(path,{session_id,...fields})).status,200);
    const reserve=await require('../tools/hunt-families').reserve(env.pool,player_id,'MortyCandelabra',0,owned_morty_id,call);
    const paid=(await buy()).body;
    await world(paid.update_data.dimension);
    const live=await stream(t,session_id);
    await live.wait('moving-mortys:post-teleport');
    assert.equal((await start()).status,200);
    const first=await live.wait('battle:start');
    const old={session_id,battle_id:first.battle_id};
    await call('session/battle/ready',old);
    await call('session/battle/move',{...old,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'});
    assert.equal((await live.wait('battle:turn-result')).outcome,'FORCE_SWITCH');
    await live.close();
    await require('./stream').until(()=>!env.battles.has(first.battle_id) && !env.world.activeSseConnections.has(player_id));
    const fresh=await stream(t,session_id);
    assert.equal((await fresh.wait('moving-mortys:post-teleport')).shard_id,paid.shard_id);
    assert.equal((await post('session/battle/move',{...old,owned_morty_id,type:'SWITCH',move_id:reserve})).status,404);
    assert.equal((await start()).status,200);
    const retry=await fresh.wait('battle:start');
    assert.notEqual(retry.battle_id,first.battle_id);
    assert.equal(retry.opponent.active_owned_morty,first.opponent.active_owned_morty);
    assert.equal(retry.player.active_owned_morty,reserve);
    const turn={battle_id:retry.battle_id,owned_morty_id:reserve};
    await call('session/battle/ready',turn);
    await call('session/battle/move',{...turn,type:'ATTACK',move_id:'AttackOutburst'});
    const result=await fresh.wait('battle:turn-result');
    assert.equal(result.outcome,'LOSE');
    const [saved]=await sql('SELECT * FROM moving_passes');
    assert.equal(saved.shard_id,paid.shard_id);
    assert.ok(saved.remaining_hp>0 && saved.remaining_hp<first.opponent.owned_morties[0].hp);
    assert.equal(saved.reward_json,null);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    const restored=await sql('SELECT hp,hp_stat FROM owned_morties WHERE owned_morty_id IN (?,?)',[owned_morty_id,reserve]);
    assert.equal(restored.length,2);
    assert.ok(restored.every(m=>m.hp===m.hp_stat));
    assert.equal((await start()).status,200);
    const healed=await fresh.wait('battle:start',2);
    assert.equal(healed.player.active_owned_morty,owned_morty_id);
    assert.equal(healed.opponent.owned_morties[0].hp,saved.remaining_hp);
    await call('session/battle/move',{battle_id:healed.battle_id,owned_morty_id,type:'RUN'});
    assert.equal((await fresh.wait('battle:turn-result',2)).outcome,'RUN');
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[saved]);
    await fresh.close();
    await require('./stream').until(()=>!env.world.activeSseConnections.has(player_id));
});

for (const route of ['purchase','repeat','list'])
test('hunt response crossing teleport during commit refreshes the paid location on '+route,async t=>{
    const prior=route==='purchase'?null:(await buy()).body;
    const db=await env.pool.getConnection();
    const commit=db.commit.bind(db);
    t.mock.method(env.pool,'getConnection',async ()=>db,{times:1});
    t.mock.method(db,'release',()=>{});
    try {
        await db.query('SET timestamp=?',[now+569]);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            await db.query('SET timestamp=?',[now+570]);
        });
        const response=await (route==='list'?list({session_id}):buy());
        assert.equal(response.status,200);
        const {update_data}=response.body;
        assert.equal(update_data.previous_timestamp,now+570);
        assert.equal(update_data.timestamp,now+1170);
        if (prior) {
            assert.equal(update_data.shard_id,prior.shard_id);
            assert.notEqual(update_data.dimension,prior.update_data.dimension);
        }
        assert.deepEqual(update_data,(await moving.state(db,(await sql('SELECT id FROM users'))[0].id)).list.update_data);
    } finally { db.destroy(); }
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    assert.equal((await sql('SELECT * FROM moving_passes')).length,1);
});

test('hunt stream crossing teleport during cleanup skips all expired location frames',{timeout:15000},async t=>{
    const paid=(await buy()).body;
    const [user]=await sql('SELECT id,session_id FROM users');
    const db=await env.pool.getConnection();
    const frames=[];
    const posted=Promise.withResolvers();
    await db.query('SET timestamp=?',[now+569]);
    const close=moving.subscribe(db,user,(name,json)=>{
        if (!name.includes('teleport')) return;
        frames.push([name,JSON.parse(json)]);
        if (name==='moving-mortys:post-teleport') posted.resolve();
    },async ()=>{
        await db.query('SET timestamp=?',[now+570]);
        return true;
    },()=>0);
    t.after(()=>{ close(); db.destroy(); });
    await posted.promise;
    const next=(await moving.state(db,user.id)).list.update_data;
    assert.equal(next.previous_timestamp,now+570);
    assert.equal(next.shard_id,paid.shard_id);
    assert.notEqual(next.dimension,paid.update_data.dimension);
    assert.deepEqual(frames,['pre-teleport','teleport','post-teleport'].map(name=>['moving-mortys:'+name,next]));
});

test('failed post-commit hunt clock read preserves the purchase and replay uses the original shard',async t=>{
    const acquire=env.pool.getConnection.bind(env.pool);
    let failed=false;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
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
    const paid=await buy(moving.hard.mode_id);
    assert.equal(failed,true);
    assert.equal(paid.status,200);
    assert.equal(paid.body.coupons,0);
    assert.deepEqual(await buy(moving.hard.mode_id),paid);
    assert.deepEqual(await sql('SELECT shard_id,cost FROM moving_passes'),[{shard_id:paid.body.shard_id,cost:5}]);
});

for (const level of [24,99])
test('easy hunt fixes the highest party level on first encounter across deck changes and jumps '+level,async t=>{
    fixed(t);
    const paid=(await buy()).body;
    const inputs=require('../lib/growth').initial('MortyDefault',()=>8);
    const member=require('../lib/wild-combat').generate('MortyDefault','Normal',level,inputs);
    const {row}=await require('../lib/store-morty')(env.pool,{player_id},member,inputs);
    const edit=owned_morty_ids=>post('session/deck/edit',{session_id,deck_id:0,owned_morty_ids});
    assert.equal((await edit([owned_morty_id,row.owned_morty_id])).status,200);
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    const first=last('battle:start');
    const [enemy]=first.opponent.owned_morties;
    assert.equal(first.player.active_owned_morty,owned_morty_id);
    assert.equal(enemy.level,Math.min(100,level+3));
    assert.equal((await move('RUN')).status,200);
    assert.equal((await edit([owned_morty_id])).status,200);
    await sql('UPDATE moving_events SET active_start=active_start-600');
    const retry=(await buy()).body;
    assert.equal(retry.shard_id,paid.shard_id);
    assert.notEqual(retry.update_data.dimension,paid.update_data.dimension);
    await world(retry.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.deepEqual(last('battle:start').opponent.owned_morties,[enemy]);
    assert.equal((await move('RUN')).status,200);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

for (const route of ['list','repeat'])
test('hunt victory during delayed '+route+' response keeps the claimed marker',async t=>{
    fixed(t);
    const paid=(await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);

    // Hold the HTTP reply after releasing the account lock, then finish the battle.
    const acquire=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            assert.equal((await move()).status,200);
            assert.equal(last('battle:turn-result').outcome,'WIN');
        },{times:1});
        return db;
    },{times:1});
    const delayed=await (route==='list'?list({session_id}):buy());
    assert.equal(delayed.status,200);
    assert.equal(events.filter(([name])=>name==='moving-mortys:claimed-reward').length,1);
    assert.deepEqual(delayed.body.update_data,{...paid.update_data,has_claimed_reward:true});
    assert.deepEqual((await list({session_id})).body.update_data,delayed.body.update_data);
    assert.equal((await start()).status,409);
    assert.equal((await sql("SELECT id FROM owned_morties WHERE morty_id='MortyBacterium'")).length,1);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

for (const rollover of [false,true])
test('delayed hunt reply keeps its own shard and refreshes balances after '+(rollover?'rollover':'expiry'),async t=>{
    await sql('UPDATE users SET coins=3000,coupons=15');
    const first=rollover ? (await buy()).body : null;
    const acquire=env.pool.getConnection.bind(env.pool);
    let shop,next;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            await sql('UPDATE moving_events SET grace_start=?,event_end=?',[now,now]);
            shop=await post('session/buy-item',{session_id,item_id:'ItemSerum'});
            if (rollover) {
                const id=randomUUID();
                await sql('INSERT INTO moving_events SET ?',{event_id:id,reward_morty_id:'MortyBacterium',
                    active_start:now,grace_start:now+3600,event_end:now+7200});
                next=await post('moving-mortys/purchase-pass',{session_id,player_id,event_id:id,mode_id:moving.hard.mode_id});
            }
        },{times:1});
        return db;
    },{times:1});
    const delayed=await buy();
    assert.equal(shop.status,200);
    assert.equal(delayed.status,200);
    const calendar=(await list({session_id})).body;
    const {coins,coupons,shard_id,update_data}=delayed.body;
    assert.equal(update_data.event_id,event_id);
    assert.equal(update_data.shard_id,shard_id);
    if (rollover) {
        assert.equal(next.status,200);
        assert.equal(shard_id,first.shard_id);
        assert.notEqual(shard_id,next.body.shard_id);
        assert.equal(calendar.update_data.shard_id,next.body.shard_id);
    } else assert.equal(calendar.update_data,null);
    assert.deepEqual(await sql('SELECT shard_id FROM moving_passes WHERE event_id=?',[event_id]),[{shard_id}]);
    const wallet={coins:1750,coupons:rollover?10:15};
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[wallet]);
    assert.deepEqual({coins,coupons},wallet);
});

for (const mode of [moving.easy,moving.hard]) for (const stage of ['purchase','replay','claimed'])
test('delayed '+mode.currency+' hunt '+stage+' follows later shop debits',async t=>{
    await sql('UPDATE users SET coins=3000,coupons=15');
    const original=stage==='purchase' ? null : (await buy(mode.mode_id)).body;
    if (stage==='claimed') {
        if (mode===moving.hard) await level100Starter();
        fixed(t);
        await world(original.update_data.dimension);
        assert.equal((await start()).status,200);
        assert.equal((await move('RUN')).status,200);
        await sql('UPDATE moving_passes SET remaining_hp=1');
        assert.equal((await start()).status,200);
        assert.equal((await ready()).status,200);
        assert.equal((await move()).status,200);
        assert.equal(last('battle:turn-result').outcome,'WIN');
    }
    const acquire=env.pool.getConnection.bind(env.pool);
    let shopping;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            // Both transactions finish after payment but before the pass reply.
            shopping=[];
            for (const item_id of ['ItemSerum','ItemShinyPotion'])
                shopping.push(await post('session/buy-item',{session_id,item_id}));
        },{times:1});
        return db;
    },{times:1});
    const delayed=await buy(mode.mode_id);
    assert.deepEqual(shopping.map(r=>r.status),[200,200]);
    const wallet=mode===moving.easy ? {coins:1750,coupons:10} : {coins:2750,coupons:5};
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[wallet]);
    assert.equal(delayed.status,200);
    const {coins,coupons,shard_id}=delayed.body;
    assert.deepEqual({coins,coupons},wallet);
    if (original) assert.equal(shard_id,original.shard_id);
    assert.equal(delayed.body.update_data.has_claimed_reward,stage==='claimed');
    assert.deepEqual(await sql('SELECT shard_id,cost FROM moving_passes'),[{shard_id,cost:mode.cost_of_entry}]);
    assert.deepEqual(await buy(mode.mode_id),delayed);
    const calendar=await list({session_id});
    assert.equal(calendar.body.update_data.shard_id,shard_id);
    for (const key of ['coins','coupons']) assert.ok(!Object.hasOwn(calendar.body,key));
});

test('scheduled hunt rollover preserves a won Morty and charges only the new pass',async t=>{
    const calendar=require('../tools/hunt-calendar');
    const config={start:new Date((now-30)*1000).toISOString().replace('.000Z','Z'),
        activeMinutes:60,graceMinutes:60,intervalMinutes:120,count:2,rewards:['MortyBacterium','MortyBaby']};
    await sql('DELETE FROM moving_events');
    await calendar.install(env.pool,config);
    const [first,second]=calendar.plan(config);
    event_id=first.event_id;
    fixed(t);
    const paid=(await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,200);
    const won=last('battle:turn-result').player_datas.player.rewards[0].owned_morty;
    const stored=await sql('SELECT * FROM moving_passes');
    assert.equal(won.morty_id,first.reward_morty_id);
    assert.deepEqual(await calendar.install(env.pool,config),{inserted:0,unchanged:2});
    await world(1);
    // Advance a single MariaDB connection across both boundaries without
    // editing the calendar or changing the host clock.
    const db=await env.pool.getConnection();
    t.mock.method(env.pool,'getConnection',async ()=>db);
    t.mock.method(db,'release',()=>{});
    try {
        await db.query('SET timestamp=?',[first.grace_start]);
        const grace=(await list({session_id})).body;
        assert.equal(grace.event_data[0].phase,'GRACE');
        assert.equal(grace.update_data.has_claimed_reward,true);
        assert.equal(grace.next_event_active,new Date(second.active_start*1000).toISOString());
        await db.query('SET timestamp=?',[second.active_start]);
        const current=(await list({session_id})).body;
        assert.equal(current.event_data[0].reward_morty_id,second.reward_morty_id);
        assert.equal(current.update_data,null);
        assert.equal((await buy()).body.error.code,'EVENT_INACTIVE');
        event_id=second.event_id;
        const next=await buy(moving.hard.mode_id);
        assert.equal(next.status,200);
        assert.notEqual(next.body.shard_id,paid.shard_id);
        assert.deepEqual(await buy(moving.hard.mode_id),next);
        assert.deepEqual(await sql('SELECT * FROM moving_passes WHERE event_id=?',[first.event_id]),stored);
        const profile=(await post('session/player-details',{session_id})).body;
        assert.deepEqual([profile.coins,profile.coupons],[0,0]);
        assert.deepEqual(profile.owned_morties.filter(m=>m.morty_id===first.reward_morty_id),[won]);
        assert.equal(events.filter(([key])=>key==='moving-mortys:claimed-reward').length,1);
        assert.deepEqual(foreign,[]);
    } finally { db.destroy(); }
});

for (const [level,destination] of [[1,1],[4,1],[5,2],[14,2],[15,3],[29,3],[30,4]]) {
    test('first hardcore waypoint at trainer level '+level+' admits the trainer through join-room',async t=>{
        gatedHunt(t);
        await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('two','2','1'),('three','3','1'),('four','4','1')");
        await sql('UPDATE users SET level=?,xp=?,xp_lower=?,xp_upper=?',
            [level,50*level*(level-1),50*level*(level-1),50*level*(level+1)]);
        // Each draw proposes the next lower world, beginning at world 4.
        const draws=[0,4,1,5].map(i=>'00000000-0000-4000-8000-00000000000'+i);
        const crypto=require('node:crypto');
        const real=crypto.randomUUID;
        t.mock.method(crypto,'randomUUID',()=>draws.shift()??real());
        const paid=await buy(moving.hard.mode_id);
        assert.equal(paid.status,200);
        assert.equal(paid.body.update_data.dimension,destination);
        const join=world_id=>post('session/join-room',{session_id,world_id:String(world_id)});
        if (destination<4) assert.equal((await join(destination+1)).status,409);
        assert.equal((await join(destination)).status,200);
        assert.equal((await start()).status,200);
        const [enemy]=last('battle:start').opponent.owned_morties;
        assert.deepEqual([enemy.level,enemy.variant],[100,'Pulsing']);
        assert.equal((await move('RUN')).status,200);
        assert.deepEqual(await buy(moving.hard.mode_id),paid);
        assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:0}]);
    });
}

test('first waypoint skips unlocked dimensions without a room and keeps the original variant',async t=>{
    gatedHunt(t);
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500');
    const draws=['00000000-0000-4000-8000-000000000000','00000000-0000-4000-8000-000000000005'];
    const crypto=require('node:crypto');
    const real=crypto.randomUUID;
    t.mock.method(crypto,'randomUUID',()=>draws.shift()??real());
    let variants=0;
    const roll=crypto.randomInt;
    t.mock.method(crypto,'randomInt',n=>n===10000 ? (variants++===0 ? 0 : 9999) : roll(n));
    const paid=await buy();
    assert.equal(paid.status,200);
    assert.equal(paid.body.update_data.dimension,1);
    assert.equal(variants,1);
    assert.deepEqual(await sql('SELECT variant,cost FROM moving_passes'),[{variant:'Shiny',cost:1000}]);
    assert.equal((await start()).status,200);
    assert.equal(last('battle:start').opponent.owned_morties[0].variant,'Shiny');
});

test('first waypoint losing its room before commit rolls back the sale',async t=>{
    gatedHunt(t);
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('two','2','1')");
    t.mock.method(require('node:crypto'),'randomUUID',()=>'00000000-0000-4000-8000-000000000000',{times:1});
    const challenges=require('../lib/challenges');
    const commit=challenges.commit;
    t.mock.method(challenges,'commit',async (...args)=>{
        await args[0].query("DELETE FROM room_ids WHERE room_id='two'");
        return commit(...args);
    },{times:1});
    const failed=await buy();
    assert.equal(failed.status,409);
    assert.equal(failed.body.error.code,'NOT_IN_CORRECT_DIMENSION');
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    assert.deepEqual(await sql('SELECT * FROM challenge_assignments'),[]);
    assert.deepEqual(events,[]);
});

test('a conflicting seller room inserted during pass payment cannot strand a trainer',async t=>{
    process.env.PM_NODE_DIMENSIONS='quests-v1';
    t.after(()=>{delete process.env.PM_NODE_DIMENSIONS;});
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('other','1','1')");
    t.mock.method(require('node:crypto'),'randomUUID',()=>'00000000-0000-4000-8000-000000000005',{times:1});
    const challenges=require('../lib/challenges');
    const commit=challenges.commit;
    t.mock.method(challenges,'commit',async (...args)=>{
        await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('hunt','4','1')");
        return commit(...args);
    },{times:1});
    const failed=await buy();
    assert.equal(failed.status,409);
    assert.equal(failed.body.error.code,'NOT_IN_CORRECT_DIMENSION');
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    assert.deepEqual(await sql('SELECT * FROM challenge_assignments'),[]);
    assert.deepEqual(events,[]);
});

test('first waypoint made ambiguous by a concurrent room edit rolls back and retries',async t=>{
    gatedHunt(t);
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('two','2','1')");
    t.mock.method(require('node:crypto'),'randomUUID',()=>'00000000-0000-4000-8000-000000000000',{times:1});
    const challenges=require('../lib/challenges');
    const commit=challenges.commit;
    t.mock.method(challenges,'commit',async (...args)=>{
        // The saved seller room is locked, but another connection can
        // insert a conflicting destination ID under READ COMMITTED.
        const editor=await env.pool.getConnection();
        try {
            await editor.beginTransaction();
            await assert.rejects(editor.query("SELECT id FROM room_ids WHERE room_id='hunt' FOR UPDATE NOWAIT"),
                {code:'ER_LOCK_WAIT_TIMEOUT'});
        } finally {
            await editor.rollback();
            editor.release();
        }
        await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('two','3','1')");
        return commit(...args);
    },{times:1});
    const failed=await buy();
    assert.equal(failed.status,409);
    assert.equal(failed.body.error.code,'NOT_IN_CORRECT_DIMENSION');
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[]);
    assert.deepEqual(await sql('SELECT * FROM challenge_assignments'),[]);
    assert.deepEqual(events,[]);
    assert.equal((await sql("SELECT id FROM room_ids WHERE room_id='two'")).length,2);
    const retry=await buy();
    assert.equal(retry.status,200);
    assert.equal(retry.body.update_data.dimension,1);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    assert.equal((await start()).status,200);
});

test('evolving a Moving Mortys prize keeps the hunt claimed after reconnect and pass retry',async t=>{
    fixed(t);
    const paid=(await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,200);
    assert.equal(last('battle:turn-result').outcome,'WIN');
    const [pass]=await sql('SELECT * FROM moving_passes');
    const prize=pass.reward_json.owned_morty;
    const donors=[];
    const growth=require('../lib/growth');
    for(let i=0;i<3;i++){
        const genes=growth.initial(prize.morty_id);
        const member=require('../lib/wild-combat').generate(prize.morty_id,'Normal',5,genes);
        const {row}=await require('../lib/store-morty')(env.pool,{player_id},member,genes);
        donors.push(row.owned_morty_id);
    }
    const evolved=await post('session/owned_morties/absorb',{session_id,owned_morty_id:prize.owned_morty_id,
        absorb_owned_morty_ids:donors});
    assert.equal(evolved.status,200);
    const fish=evolved.body.created;
    assert.equal(fish.morty_id,'MortyLandFish');
    assert.notEqual(fish.owned_morty_id,prize.owned_morty_id);
    const live=await stream(t,session_id);
    const claimed={...paid.update_data,has_claimed_reward:true};
    assert.deepEqual(await live.wait('moving-mortys:post-teleport'),claimed);
    assert.deepEqual((await buy()).body.update_data,claimed);
    assert.equal((await start()).body.error.code,'EVENT_INACTIVE');
    const profile=(await post('session/player-details',{session_id})).body;
    assert.deepEqual(profile.owned_morties.map(m=>m.owned_morty_id),[owned_morty_id,fish.owned_morty_id]);
    assert.deepEqual([profile.coins,profile.coupons],[0,5]);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),[pass]);
    assert.ok(!live.messages.some(([name])=>name==='moving-mortys:claimed-reward'));
    await live.close();
    await require('./stream').until(()=>!env.world.activeSseConnections.has(player_id));
    assert.deepEqual(foreign,[]);
});

test('a completed hunt reconnecting during maintenance restores status once on reopening',{timeout:20000},async t=>{
    fixed(t);
    const paid=(await buy()).body;
    await world(paid.update_data.dimension);
    assert.equal((await start()).status,200);
    assert.equal((await move('RUN')).status,200);
    await sql('UPDATE moving_passes SET remaining_hp=1');
    assert.equal((await start()).status,200);
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,200);
    assert.equal(last('battle:turn-result').outcome,'WIN');
    const completed=(await list({session_id})).body.update_data;
    assert.equal(completed.has_claimed_reward,true);
    await sql('UPDATE moving_events SET maintenance=1');
    const live=await stream(t,session_id);
    assert.equal((await live.wait('moving-mortys:maintenance')).maintenance,true);
    const status=()=>live.messages.filter(([name])=>name.endsWith('teleport') || name==='moving-mortys:claimed-reward');
    assert.deepEqual(status(),[]);
    await sql('UPDATE moving_events SET active_start=active_start-600,maintenance=0');
    const reopened=(await list({session_id})).body.update_data;
    assert.equal(reopened.shard_id,completed.shard_id);
    assert.notEqual(reopened.dimension,completed.dimension);
    assert.equal((await live.wait('moving-mortys:maintenance',2)).maintenance,false);
    assert.deepEqual(await live.wait('moving-mortys:post-teleport'),reopened);
    await sql('UPDATE moving_events SET maintenance=1');
    await live.wait('moving-mortys:maintenance',3);
    await sql('UPDATE moving_events SET maintenance=0');
    await live.wait('moving-mortys:maintenance',4);
    await sql('UPDATE moving_events SET grace_start=UNIX_TIMESTAMP()');
    await live.wait('moving-mortys:grace');
    assert.deepEqual(status(),[['moving-mortys:post-teleport',reopened]]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    assert.equal((await sql("SELECT * FROM owned_morties WHERE morty_id='MortyBacterium'")).length,1);
    await live.close();
    await require('./stream').until(()=>!env.world.activeSseConnections.has(player_id));
});

test('maintenance during a delayed hunt poll suppresses the obsolete waypoint until reopening',{timeout:15000},async t=>{
    const paid=(await buy()).body;
    const subscribe=moving.subscribe;
    const sampled=Promise.withResolvers(), resume=Promise.withResolvers();
    t.after(()=>resume.resolve());
    t.mock.method(moving,'subscribe',(pool,user,send,drain,revision)=>subscribe(pool,user,send,async (event,update)=>{
        sampled.resolve(update);
        await resume.promise;
        return drain(event,update);
    },revision));
    const live=await stream(t,session_id);
    assert.deepEqual(await sampled.promise,paid.update_data);
    await sql('UPDATE moving_events SET maintenance=1');
    resume.resolve();
    assert.equal((await live.wait('moving-mortys:maintenance')).maintenance,true);
    assert.deepEqual(live.messages.map(([name])=>name),['moving-mortys:active','moving-mortys:maintenance']);
    assert.equal(live.messages[0][1].maintenance,true);
    await sql('UPDATE moving_events SET maintenance=0');
    assert.deepEqual(await live.wait('moving-mortys:post-teleport'),paid.update_data);
    assert.deepEqual(live.messages.slice(2).map(([name])=>name),
        ['active','maintenance','pre-teleport','teleport','post-teleport'].map(kind=>'moving-mortys:'+kind));
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

test('extending a hunt during stream cleanup cancels a stale end frame',{timeout:15000},async t=>{
    const subscribe=moving.subscribe;
    const sampled=Promise.withResolvers(), resume=Promise.withResolvers();
    t.after(()=>resume.resolve());
    t.mock.method(moving,'subscribe',(pool,user,send,drain,revision)=>subscribe(pool,user,send,async (event,update)=>{
        if (!event) {
            sampled.resolve();
            await resume.promise;
        }
        return drain(event,update);
    },revision));
    const live=await stream(t,session_id);
    await live.wait('moving-mortys:active');
    await sql('UPDATE moving_events SET grace_start=?,event_end=?',[now,now]);
    await sampled.promise;
    await sql('UPDATE moving_events SET event_end=?',[now+3600]);
    resume.resolve();
    assert.equal((await live.wait('moving-mortys:grace')).event_id,event_id);
    assert.deepEqual(live.messages.map(([name])=>name),['moving-mortys:active','moving-mortys:grace']);
    await sql('UPDATE moving_events SET event_end=?',[now]);
    assert.equal((await live.wait('moving-mortys:end')).event_id,event_id);
    assert.equal(live.messages.length,3);
});

test('first waypoint and join-room skip ambiguous and disconnected room IDs',async t=>{
    gatedHunt(t);
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES "+
        "('double','2','1'),('DOUBLE','4','1'),('NULL','2','1'),('0','2','1'),('','2','1')");
    const draws=['00000000-0000-4000-8000-000000000000','00000000-0000-4000-8000-000000000005'];
    const crypto=require('node:crypto'),real=crypto.randomUUID;
    t.mock.method(crypto,'randomUUID',()=>draws.shift()??real());
    const paid=await buy();
    assert.equal(paid.status,200);
    assert.equal(paid.body.update_data.dimension,1);
    const join=()=>post('session/join-room',{session_id,world_id:'2'});
    assert.equal((await join()).status,400);
    assert.equal((await start()).status,200);
});

for (const mode of [moving.easy,moving.hard]) test('Jerry menu admits one pass while occupied '+mode.mode_id,async ()=>{
    const state=state=>post('session/state',{session_id,state});
    assert.equal((await state('BATTLE')).status,200);
    assert.equal((await buy(mode.mode_id)).status,409);
    assert.equal((await state('OCCUPIED')).status,200);
    await world(8);
    assert.equal((await buy(mode.mode_id)).status,409);
    await world(1);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:1000,coupons:5}]);
    const paid=await buy(mode.mode_id);
    assert.equal(paid.status,200);
    assert.equal((await buy(mode.mode_id)).body.shard_id,paid.body.shard_id);
    assert.deepEqual(await sql('SELECT state,coins,coupons FROM users'),
        [{state:'OCCUPIED',coins:mode===moving.easy?0:1000,coupons:mode===moving.hard?0:5}]);
    assert.equal((await list({session_id})).body.update_data.shard_id,paid.body.shard_id);
});

test('Jerry purchase interrupted before first poll restores the waypoint after END',{timeout:20000},async t=>{
    // Keep the first paid poll from publishing until the calendar closes.
    const subscribe=moving.subscribe;
    let hold=true;
    t.mock.method(moving,'subscribe',(pool,user,send,drain,revision)=>
        subscribe(pool,user,send,(event,update)=>hold && update ? false : drain(event,update),revision));
    const live=await stream(t,session_id);
    await live.wait('moving-mortys:active');
    assert.equal((await post('session/state',{session_id,state:'OCCUPIED'})).status,200);
    const paid=(await buy()).body;
    assert.ok(paid.update_data);
    await sql('UPDATE moving_events SET active_start=?',[now+600]);
    await live.wait('moving-mortys:end');
    hold=false;
    await sql('UPDATE moving_events SET active_start=?',[now-30]);
    await live.wait('moving-mortys:active',2);
    await sql('UPDATE moving_events SET grace_start=grace_start+1');
    await live.wait('moving-mortys:active',3);
    assert.deepEqual(live.messages.filter(([name])=>name.includes('teleport')),
        ['pre-teleport','teleport','post-teleport'].map(kind=>['moving-mortys:'+kind,paid.update_data]));
    assert.equal((await buy()).body.shard_id,paid.shard_id);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
});

test('Jerry menu skips the first cross-world stop and the next real jump still reaches the stream',{timeout:15000},async t=>{
    const runtime=require('../lib/runtime');
    runtime.pickHuntShard=require('../tools/android-events').swapStopShard;
    t.after(()=>{delete runtime.pickHuntShard;});
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500');
    await world(2);
    const live=await stream(t,session_id);
    await live.wait('moving-mortys:active');
    assert.equal((await post('session/state',{session_id,state:'OCCUPIED'})).status,200);
    const paid=(await buy()).body;
    assert.ok(paid.update_data);
    await sql('UPDATE moving_events SET grace_start=?',[now]);
    await live.wait('moving-mortys:grace');
    assert.equal((await post('session/state',{session_id,state:'WORLD'})).status,200);
    await sql('UPDATE moving_events SET active_start=active_start-600');
    const next=(await list({session_id})).body.update_data;
    assert.notEqual(next.dimension,paid.update_data.dimension);
    await live.wait('moving-mortys:post-teleport');
    assert.deepEqual(live.messages.filter(([name])=>name.includes('teleport')),
        ['pre-teleport','teleport','post-teleport'].map(kind=>['moving-mortys:'+kind,next]));
    await live.close();
    const fresh=await stream(t,session_id);
    assert.deepEqual(await fresh.wait('moving-mortys:post-teleport'),next);
});

for (const [index,level] of [1,5,15,30,5,10,15].entries()) {
    test('Jerry sells a tracker in unlocked Android dimension '+(index+1),async t=>{
        process.env.PM_NODE_DIMENSIONS='quests-v1';
        t.after(()=>{delete process.env.PM_NODE_DIMENSIONS;});
        await world(index+1);
        await sql("UPDATE users SET state='OCCUPIED',level=?",[level-1]);
        assert.equal((await buy(moving.hard.mode_id)).body.error.code,'NOT_IN_CORRECT_DIMENSION');
        assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:5}]);
        await sql('UPDATE users SET level=?,xp=?,xp_lower=?,xp_upper=?',
            [level,50*level*(level-1),50*level*(level-1),50*level*(level+1)]);
        const paid=await buy(moving.hard.mode_id);
        assert.equal(paid.status,200);
        assert.equal(paid.body.coupons,0);
        assert.equal((await buy(moving.hard.mode_id)).body.shard_id,paid.body.shard_id);
        await sql("UPDATE users SET state='WORLD'");
        await world(paid.body.update_data.dimension===1?2:1);
        assert.equal((await start()).body.error.code,'NOT_IN_CORRECT_DIMENSION');
    });
}

for (const route of ['list','purchase','repeat'])
test('calendar correction before '+route+' reply updates the stop without moving its deadline',async t=>{
    if (route!=='purchase') assert.equal((await buy()).status,200);
    const acquire=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            // A whole cycle changes the path index without changing the next jump.
            await sql('UPDATE moving_events SET active_start=active_start-600');
        },{times:1});
        return db;
    },{times:1});
    const reply=await (route==='list'?list({session_id}):buy());
    assert.equal(reply.status,200);
    const fresh=await list({session_id});
    assert.equal(fresh.status,200);
    assert.equal(reply.body.update_data.timestamp,now+570);
    assert.deepEqual(reply.body.update_data,fresh.body.update_data);
    if (route==='list') assert.deepEqual(reply.body,fresh.body);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:5}]);
    assert.deepEqual(await sql('SELECT shard_id FROM moving_passes'),[{shard_id:fresh.body.update_data.shard_id}]);
});

test('calendar correction during cleanup suppresses the old tile at the same deadline',{timeout:15000},async t=>{
    const paid=(await buy()).body;
    const [user]=await sql('SELECT id,session_id FROM users');
    const frames=[];
    const posted=Promise.withResolvers();
    let corrected=false;
    const close=moving.subscribe(env.pool,user,(name,json)=>{
        if (name.includes('teleport')) frames.push([name,JSON.parse(json)]);
        if (name==='moving-mortys:post-teleport') posted.resolve();
    },async ()=>{
        if (!corrected) {
            corrected=true;
            await sql('UPDATE moving_events SET active_start=active_start-600');
        }
        return true;
    },()=>0);
    t.after(close);
    await posted.promise;
    const next=(await list({session_id})).body.update_data;
    assert.equal(next.timestamp,paid.update_data.timestamp);
    assert.notEqual(next.dimension,paid.update_data.dimension);
    assert.deepEqual(frames,['pre-teleport','teleport','post-teleport'].map(name=>['moving-mortys:'+name,next]));
});
