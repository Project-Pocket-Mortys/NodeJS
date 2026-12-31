'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const raid = require('../lib/raid');
const {generate,counter} = require('../lib/raid-combat');
const env = require('./fixture').setupServer({growth:true,challenges:true,raidSeasons:true});
process.env.PM_NODE_RAID = 'asteroid-v1';
const sql = async (...args)=>(await env.pool.query(...args))[0];
const event_id = raid.eventId;
let now,shard_id;
async function post(path,body) {
    const r = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
}
async function trainer(username) {
    assert.equal((await post('user/register',{username,player_avatar_ids:['AvatarRickDefault']})).status,200);
    const [row] = await sql('SELECT * FROM users ORDER BY id DESC LIMIT 1');
    const {id,player_id} = row;
    const [{owned_morty_id}] = await sql('SELECT owned_morty_id FROM owned_morties WHERE player_id=?',[player_id]);
    const session_id = randomUUID();
    await sql("UPDATE users SET session_id=?,room_id=?,state='WORLD',permits=8,coupons=3,coins=0 WHERE id=?",
        [session_id,username,id]);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[username]);
    await sql('DELETE FROM owned_items WHERE player_id=?',[player_id]);
    const events = [];
    env.world.activeSseConnections.set(player_id,(name,data)=>events.push([name,JSON.parse(data)]));
    const last = name=>events.filter(e=>e[0]===name).at(-1)?.[1];
    const call = (path,extra={})=>post(path,{session_id,...extra});
    const start = (currency='permits')=>call('session/battle-boss',{raid_boss_id:'killer_asteroid',currency});
    const battle = ()=>last('battle:start');
    const ready = ()=>call('session/battle/ready',{battle_id:battle().battle_id});
    const move = (type='ATTACK',move_id='AttackOutburst')=>call('session/battle/move',
        {battle_id:battle().battle_id,type,move_id,owned_morty_id});
    const claim = ()=>call('event/claimRewards',{event_id});
    return {call,id,player_id,session_id,events,last,start,battle,ready,move,claim};
}
beforeEach(async ()=>{
    for (const b of env.battles.values()) clearTimeout(b.timeoutId);
    for (const map of Object.values(env.world)) map.clear();
    for (const table of ['asteroid_players','asteroid_events','wild_encounters','room_ids','owned_items','owned_morties',
        'decks','mortydex','owned_avatars','users','moving_events']) await sql('DELETE FROM '+table);
    now = await require('../lib/arena').clock(env.pool);
    shard_id = randomUUID();
    await sql('INSERT INTO asteroid_events SET ?',{event_id,shard_id,visible_at:now-20000,starts_at:now-10000,
        closes_at:now+60000,cleanup_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
});
const rewardPhase = ()=>sql('UPDATE asteroid_events SET closes_at=?,cleanup_at=?,rewards_at=?',[now,now,now]);
const deterministic = t=>t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));

test('four percentage moves, stage arithmetic and AP on miss',()=>{
    const target = {hp:103,hp_stat:103,morty_id:'MortyDefault',level:5};
    const enemy = generate({boss_id:'killer_asteroid',current_health:99,initial_health:99},target);
    assert.equal(counter(enemy,{...target},'s','p',{},{},()=>0).effect_datas[0].damage,77);
    assert.equal(counter(enemy,{...target},'s','p',{},{Defence:4},()=>0).effect_datas[0].damage,38);
    const miss = counter(enemy,{...target},'s','p',{},{},n=>n-1);
    assert.equal(miss.effect_datas[0].damage,0);
    assert.equal(miss.effect_datas[0].is_accurate,false);
    assert.equal(enemy.owned_attacks[3].pp,31999);
});

test('entry reserves one permit, rejects stale prices and keeps the legacy wallet intact',async ()=>{
    const a = await trainer('Red');
    const permits = async ()=>(await a.call('session/player-details')).body.permits;
    assert.equal(await permits(),50);
    assert.equal((await a.call('event/brackets')).body.results.length,50);
    assert.equal((await a.start('coupons')).status,409);
    const entries = await Promise.all([a.start(),a.start()]);
    assert.deepEqual(entries.map(r=>r.status).sort(),[200,409]);
    assert.equal(a.battle().battle_type,'PvRB');
    assert.equal(a.battle().player.permits,49);
    assert.equal(a.battle().opponent.player_id,shard_id);
    assert.equal(a.battle().opponent.current_health,raid.health);
    assert.equal((await a.move('RUN')).status,200);
    await a.call('event/check');
    assert.equal(await permits(),49);
    await sql('UPDATE asteroid_players SET permits=0');
    assert.equal((await a.start()).status,409);
    assert.equal((await a.start('coupons')).status,200);
    assert.equal(a.battle().player.coupons,1);
    assert.equal((await a.move('RUN')).status,200);
    assert.equal((await a.start('coupons')).status,409);
    assert.deepEqual(await sql('SELECT * FROM asteroid_hits'),[]);
    assert.equal(await permits(),0);
    await rewardPhase();
    await sql('UPDATE asteroid_events SET ends_at=?',[now+1]);
    assert.equal(await permits(),8);
});

test('legacy bot start uses the event wallet when raid mode alone is enabled',async ()=>{
    const a = await trainer('Red');
    assert.equal((await a.start()).status,200);
    assert.equal((await a.move('RUN')).status,200);
    const bot_id = randomUUID();
    env.world.livePlayerPositions.set(a.player_id,{roomId:'Red',x:2,y:2});
    env.world.SpawnedBots.set('Red',[{bot_id,level:5,state:'WORLD',username:'Bot',
        player_avatar_id:'AvatarRickDefault',placement:[2,2],owned_morties:[
            {owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:20}
        ]}]);
    assert.equal((await a.call('session/battle-bot',{bot_id})).status,200);
    assert.equal(a.battle().battle_type,'PvB');
    assert.equal(a.battle().player.permits,49);
    assert.deepEqual(await sql('SELECT permits FROM users'),[{permits:8}]);
});

test('all 50 raid permits and one coupon entry carry into private friend views until expiry',async t=>{
    const a = await trainer('Red'), b = await trainer('Blue');
    await sql("UPDATE users SET room_id='Red'");
    for (let remaining=49;remaining>=0;remaining--) {
        assert.equal((await a.start()).status,200);
        assert.equal(a.battle().player.permits,remaining);
        assert.equal(a.battle().player.coupons,3);
        assert.equal((await a.move('RUN')).status,200);
    }
    assert.equal((await a.start()).status,409);
    const attempts = await Promise.all([a.start('coupons'),a.start('coupons')]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
    assert.equal(a.battle().player.coupons,1);
    assert.equal((await a.move('RUN')).status,200);
    assert.equal((await a.start('coupons')).status,409);
    assert.deepEqual(await sql('SELECT currency,COUNT(*) AS n FROM asteroid_matches GROUP BY currency ORDER BY CAST(currency AS CHAR)'),
        [{currency:'coupons',n:1},{currency:'permits',n:50}]);
    const red = await stream(t,a.session_id), blue = await stream(t,b.session_id);
    async function checkWallets(n,expected) {
        const {body:{token}} = await a.call('session/battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id});
        assert.ok(token);
        assert.equal((await b.call('session/battle-invite/response',{token,accept:true})).status,200);
        const starts = await Promise.all([red.wait('battle:start',n),blue.wait('battle:start',n)]);
        for (const [i,owner] of [a,b].entries()) {
            const {player,opponent} = starts[i];
            const {body:profile} = await owner.call('session/player-details');
            assert.equal(player.player_id,owner.player_id);
            assert.equal(profile.permits,expected[i]);
            assert.equal(player.permits,profile.permits);
            assert.equal(player.coupons,i===0?1:3);
            for (const key of ['permits','coupons','coins','id']) assert.ok(!Object.hasOwn(opponent,key));
        }
        assert.equal((await a.call('session/battle/move',{battle_id:starts[0].battle_id,
            type:'RUN',owned_morty_id:starts[0].player.active_owned_morty})).status,200);
    }
    await checkWallets(1,[0,50]);
    await rewardPhase();
    await sql('UPDATE asteroid_events SET ends_at=?',[now+1]);
    await checkWallets(2,[8,8]);
});

test('two rooms race for one HP, one player claims all grants once after bag recovery',async t=>{
    deterministic(t);
    const players = [await trainer('Red'),await trainer('Blue')];
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    for (const a of players) {
        assert.equal((await a.start()).status,200);
        assert.equal((await a.ready()).status,200);
        assert.equal((await a.move('ITEM','ItemMortyChip')).status,409);
        assert.equal((await a.move('ITEM','ItemMrMeeseek')).status,409);
    }
    assert.notEqual(players[0].battle().opponent.active_owned_morty,players[1].battle().opponent.active_owned_morty);
    const replies = await Promise.all(players.map(a=>a.move()));
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    const winner = players[replies.findIndex(r=>r.status===200)],other = players.find(a=>a!==winner);
    assert.equal(winner.last('battle:turn-result').outcome,'WIN');
    assert.equal(other.last('battle:turn-result').outcome,'ABANDONED');
    assert.deepEqual(await sql('SELECT credited FROM asteroid_hits'),[{credited:1}]);
    assert.deepEqual(await sql('SELECT total_damage FROM asteroid_events'),[{total_damage:raid.health}]);
    assert.equal((await winner.move()).status,404);
    assert.equal((await other.start()).status,409);
    assert.equal((await winner.call('shard/scores',{range:6})).body.results[0].score,1);
    assert.equal((await winner.claim()).body.error.code,'NO_REWARDS_PENDING');
    await rewardPhase();
    assert.deepEqual((await other.call('event/pendingRewards')).body.result,[]);
    const pending = (await winner.call('event/pendingRewards')).body.result[0];
    assert.equal(pending.did_win.did_win,true);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemHalzinger',10)",[winner.player_id]);
    assert.equal((await winner.claim()).body.error.code,'NOT_ENOUGH_SPACE');
    assert.equal((await sql('SELECT * FROM owned_morties')).length,2);
    await sql('UPDATE owned_items SET quantity=0');
    const claims = await Promise.all([winner.claim(),winner.claim()]);
    assert.deepEqual(claims.map(r=>r.status).sort(),[200,409]);
    const morty = claims.find(r=>r.status===200).body.result.find(r=>r.type==='MORTY');
    assert.equal(morty.owned_morty.morty_id,'MortyNoDinos');
    assert.equal(morty.added_to_active_deck,false);
    assert.deepEqual(await sql('SELECT level,variant FROM owned_morties WHERE morty_id=?',['MortyNoDinos']),[{level:5,variant:'Normal'}]);
    assert.deepEqual(await sql('SELECT coins,coupons,xp FROM users WHERE id=?',[winner.id]),[{coins:2000,coupons:39,xp:0}]);
    assert.deepEqual((await winner.call('event/pendingRewards')).body.result,[]);
});

test('raid defeat restores the party at the Healing Center and commits one hit on retry',async t=>{
    deterministic(t);
    const a=await trainer('Red');
    await sql('UPDATE owned_morties SET hp=1');
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    const snapshot=()=>sql('SELECT hp,attacks_array,turn_number,outcome,total_damage,permits FROM owned_morties '+
        'CROSS JOIN wild_encounters CROSS JOIN asteroid_events CROSS JOIN asteroid_players');
    const before=await snapshot();
    await sql("CREATE TRIGGER reject_raid_heal BEFORE UPDATE ON owned_morties FOR EACH ROW "+
        "BEGIN IF OLD.hp=0 AND NEW.hp>0 THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try { assert.equal((await a.move()).status,500); }
    finally { await sql('DROP TRIGGER reject_raid_heal'); }
    assert.deepEqual(await snapshot(),before);
    assert.equal(a.last('battle:turn-result'),undefined);
    assert.deepEqual(await sql('SELECT * FROM asteroid_hits'),[]);
    assert.equal((await a.move()).status,200);
    const turn=a.last('battle:turn-result');
    assert.equal(turn.outcome,'LOSE');
    assert.equal(turn.turn_datas[1].effect_datas[0].defender_morty_datas[0].hp,0);
    assert.equal((await a.move()).status,404);
    const [lead]=(await a.call('session/player-details')).body.owned_morties;
    assert.equal(lead.hp,21);
    assert.equal(lead.owned_attacks[0].pp,12);
    const [saved]=await snapshot();
    assert.equal(saved.permits,49);
    assert.ok(saved.total_damage>0);
    assert.deepEqual(await sql('SELECT credited FROM asteroid_hits'),[{credited:saved.total_damage}]);
    assert.equal((await a.start()).status,200);
    assert.equal(a.battle().opponent.current_health,raid.health-saved.total_damage);
    assert.equal((await a.move('RUN')).status,200);
});

test('a late hit failure reverses HP and AP and a grace turn earns base rewards only',async t=>{
    deterministic(t);
    const a = await trainer('Red');
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    await sql('UPDATE asteroid_events SET closes_at=?',[now]);
    await sql("CREATE TRIGGER fail_hp BEFORE UPDATE ON asteroid_events FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await a.move()).status,500);
        assert.deepEqual(await sql('SELECT * FROM asteroid_hits'),[]);
        const [member] = await sql('SELECT hp,attacks_array FROM owned_morties');
        assert.equal(member.hp,21);
        assert.equal(JSON.parse(member.attacks_array)[0].pp,12);
    } finally { await sql('DROP TRIGGER fail_hp'); }
    assert.equal((await a.move()).status,200);
    const turn = a.last('battle:turn-result');
    assert.equal(turn.turn_datas[0].attacker_player_id,a.player_id);
    assert.equal(turn.turn_datas[1].effect_datas[0].type,'Percenthit');
    const [{credited}] = await sql('SELECT credited FROM asteroid_hits');
    assert.ok(credited>0);
    assert.deepEqual(await sql('SELECT total_damage FROM asteroid_events'),[{total_damage:credited}]);
    assert.equal((await a.move('RUN')).status,200);
    assert.equal((await a.start()).status,409);
    await rewardPhase();
    assert.equal((await a.claim()).status,200);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:2000,coupons:38}]);
});

test('boss immunity and zero damage participate without moving shard HP',async t=>{
    deterministic(t);
    const a = await trainer('Green');
    for (const id of ['AttackNoxiousFumes','AttackFamilyTree']) {
        await sql('UPDATE owned_morties SET hp=hp_stat,attacks_array=?',[JSON.stringify([{
            attack_id:id,position:0,pp:1,pp_stat:require('../lib/attack-ap.json')[id]}])]);
        assert.equal((await a.start()).status,200);
        assert.equal((await a.ready()).status,200);
        assert.equal((await a.move('ATTACK',id)).status,200);
        const turn = a.last('battle:turn-result');
        assert.equal(turn.turn_datas[0].effect_datas[0].is_accurate,false);
        assert.equal((await a.move('RUN')).status,200);
    }
    assert.deepEqual(await sql('SELECT credited FROM asteroid_hits'),[{credited:0},{credited:0}]);
    assert.deepEqual(await sql('SELECT total_damage FROM asteroid_events'),[{total_damage:0}]);
    assert.equal((await a.call('shard/scores',{range:6})).body.results[0].score,0);
    await rewardPhase();
    assert.equal((await a.call('event/pendingRewards')).body.result.length,1);
});

test('wrong world, invalid currency, competing entry and failed receipt do not spend',async ()=>{
    const a = await trainer('Yellow');
    assert.equal((await a.start('coins')).status,400);
    await sql("UPDATE room_ids SET world_id='2'");
    assert.equal((await a.start()).status,409);
    await sql("UPDATE room_ids SET world_id='1'");
    await sql("CREATE TRIGGER reject_raid BEFORE INSERT ON asteroid_matches FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await a.start()).status,500);
        assert.equal(env.battles.size,0);
        assert.deepEqual(await sql('SELECT * FROM asteroid_players'),[]);
        assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
    } finally { await sql('DROP TRIGGER reject_raid'); }
    assert.equal((await a.start()).status,200);
    const id = a.battle().battle_id;
    const b = env.battles.get(id);
    env.battles.delete(id);
    try { assert.equal((await a.start()).status,409); }
    finally { env.battles.set(id,b); }
    assert.equal((await a.move('RUN')).status,200);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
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
                    if (/^event: (shard:|battle:)/.test(name)) messages.push([name.slice(7),JSON.parse(data.slice(6))]);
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

test('a reward arriving in the raid panel survives returning to WORLD and reconnecting',async t=>{
    deterministic(t);
    const a=await trainer('Panel');
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.move()).status,200);
    assert.equal(a.last('battle:turn-result').outcome,'WIN');
    const state=async state=>assert.deepEqual((await a.call('session/state',{state})).body,{state});
    const pending=async()=> (await a.call('event/pendingRewards')).body.result;
    await state('OCCUPIED');
    const changed='shard:raid-boss-state-changed';
    const panel=await stream(t,a.session_id);
    assert.equal((await panel.wait(changed)).current_state,'boss_dead');
    assert.deepEqual(await pending(),[]);
    await rewardPhase();
    const reward=await panel.wait(changed,2);
    assert.equal(reward.current_state,'reward');
    const results=await pending();
    assert.deepEqual(results.map(r=>[r.event_id,r.did_win.did_win,r.scores.results[0].score]),[[event_id,true,1]]);
    await state('WORLD');
    assert.deepEqual(await pending(),results);
    await panel.close();
    const world=await stream(t,a.session_id);
    assert.deepEqual(await world.wait(changed),reward);
    await world.close();
    assert.deepEqual(await pending(),results);
    assert.deepEqual(await sql('SELECT grants,permits FROM asteroid_players'),[{grants:null,permits:49}]);
    await state('OCCUPIED');
    assert.equal((await a.claim()).status,200);
    assert.deepEqual(await pending(),[]);
    assert.equal((await a.claim()).body.error.code,'ALREADY_CLAIMED');
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:2000,coupons:39}]);
});

test('real stream projects shared health, refreshes privately, reconnects and removes expired events',async t=>{
    deterministic(t);
    const a = await trainer('Red'), b = await trainer('Blue');
    const name = 'shard:raid-boss-state-changed';
    const observer = await stream(t,b.session_id);
    assert.equal((await observer.wait(name)).current_health,raid.health);
    assert.equal((await b.call('event/check')).status,200);
    assert.equal((await observer.wait(name,2)).current_state,'active');
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.move()).status,200);
    const changed = await observer.wait(name,3);
    assert.ok(changed.current_health<raid.health);
    assert.equal(changed.shard_id,shard_id);
    assert.doesNotMatch(JSON.stringify(observer.messages),/player_id|coupons|owned_morties|battle:|session_id/);
    await observer.close();
    const current = await stream(t,b.session_id);
    assert.equal((await current.wait(name)).current_health,changed.current_health);
    await rewardPhase();
    await sql('UPDATE asteroid_events SET ends_at=?',[now+1]);
    assert.deepEqual(await current.wait('shard:raid-boss-removed'),{raid_event_id:event_id});
    assert.equal((await a.move('RUN')).status,409);
    assert.equal(a.last('battle:turn-result').outcome,'ABANDONED');
});

test('standings expose only top three and six neighbors with stable damage ties',async ()=>{
    const a = await trainer('Red');
    await a.call('event/check');
    for (let i=1;i<=20;i++) {
        const user_id = i===15 ? a.id : (await sql("INSERT INTO users(secret,player_id,username) VALUES ('test',?,?)",
            ['player'+String(i).padStart(2,'0'),'User'+i])).insertId;
        if (i!==15) await sql('INSERT INTO asteroid_players SET ?',{event_id,user_id});
        const battle_id = randomUUID();
        await sql('INSERT INTO asteroid_matches SET ?',{battle_id,user_id,event_id,currency:'permits',start_hash:'a'.repeat(64)});
        await sql('INSERT INTO asteroid_hits SET ?',{battle_id,turn_number:1,credited:i<=3 ? 100 : 30-i,
            recorded_at:i===3 ? '2026-01-01 00:00:00' : '2026-01-02 00:00:00'});
        if (i===3) await sql('INSERT INTO asteroid_hits SET ?',{battle_id,turn_number:2,credited:0,recorded_at:'2026-01-03 00:00:00'});
    }
    assert.equal((await a.call('shard/scores',{range:7})).status,400);
    const {results} = (await a.call('shard/scores',{range:6})).body;
    assert.deepEqual(results.map(r=>r.rank_id),[1,2,3,9,10,11,12,13,14,15,16,17,18,19,20]);
    assert.deepEqual(results.slice(0,3).map(r=>r.username),['User3','User1','User2']);
    assert.equal(results.find(r=>r.is_player).rank_id,15);
});

async function seedScore(player,credited) {
    await player.call('event/check');
    const battle_id = randomUUID();
    await sql('INSERT INTO asteroid_matches SET ?',{battle_id,event_id,user_id:player.id,currency:'permits',start_hash:'a'.repeat(64)});
    await sql('INSERT INTO asteroid_hits SET ?',{battle_id,turn_number:1,credited,recorded_at:'2026-01-01 00:00:00'});
    await sql('UPDATE asteroid_events SET total_damage=total_damage+?',[credited]);
}

test('raid settlement migration preserves paid ranks even after the last ranked account leaves',async ()=>{
    const paid = await trainer('Paid'), fresh = await trainer('Newcomer');
    await seedScore(paid,50);
    await sql("UPDATE asteroid_players SET final_rank=1,grants='[]' WHERE user_id=?",[paid.id]);
    const migration = require('node:fs').readFileSync(require.resolve('../migrations/017-raid-settlement.sql'),'utf8');
    const upgrade = async ()=>{
        for (const statement of migration.split(/;\s*(?=UPDATE )/)) await sql(statement);
    };
    await upgrade();
    assert.deepEqual(await sql('SELECT final_rank,grants FROM asteroid_players'),[{final_rank:1,grants:[]}]);
    await sql('DELETE FROM users WHERE id=?',[paid.id]);
    await upgrade();
    assert.deepEqual(await sql('SELECT ranks_frozen,total_damage FROM asteroid_events'),[{ranks_frozen:1,total_damage:50}]);
    assert.equal((await fresh.start()).status,409);
    assert.deepEqual(await sql('SELECT * FROM asteroid_players'),[]);
});

test('a schedule rewind after raid settlement cannot charge entry or change the standings',async t=>{
    const first = await trainer('Leader'), second = await trainer('Runner');
    await seedScore(first,50);
    await seedScore(second,10);
    await rewardPhase();
    const board = async ()=> (await second.call('shard/scores',{range:6})).body.results;
    assert.deepEqual((await board()).map(r=>r.rank_id),[1,2]);
    await sql('DELETE FROM users WHERE id=?',[first.id]);
    const fresh = await trainer('Rookie');
    await sql('UPDATE asteroid_events SET closes_at=?,cleanup_at=?,rewards_at=?',[now+60000,now+90000,now+120000]);
    assert.equal((await second.start()).status,409);
    assert.equal((await fresh.start()).status,409);
    assert.deepEqual(await sql('SELECT permits,final_rank FROM asteroid_players'),[{permits:50,final_rank:2}]);
    assert.deepEqual((await board()).map(r=>r.rank_id),[2]);
    assert.equal((await second.claim()).body.error.code,'NO_REWARDS_PENDING');
    const live = await stream(t,fresh.session_id);
    const name = 'shard:raid-boss-state-changed';
    assert.equal((await live.wait(name)).current_state,'cleanup');
    await rewardPhase();
    assert.equal((await live.wait(name,2)).current_state,'reward');
    await live.close();
    assert.equal((await second.claim()).status,200);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users WHERE id=?',[second.id]),[{coins:1450,coupons:23}]);
});

test('raid pending rank and full-bag retry keep the original tier after a leader leaves',async ()=>{
    const first = await trainer('Leader'),second = await trainer('Runner');
    await seedScore(first,100);
    await seedScore(second,80);
    const board = async ()=>(await second.call('shard/scores',{range:6})).body.results;
    const pending = async ()=>(await second.call('event/pendingRewards')).body.result[0].scores.results;
    assert.equal((await board()).find(r=>r.is_player).rank_id,2);
    assert.deepEqual(await sql('SELECT final_rank FROM asteroid_players'),[{final_rank:null},{final_rank:null}]);
    await rewardPhase();
    assert.equal((await pending()).find(r=>r.is_player).rank_id,2);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemHalzinger',10)",[second.player_id]);
    assert.equal((await second.claim()).body.error.code,'NOT_ENOUGH_SPACE');
    assert.deepEqual(await sql('SELECT * FROM ranked_payout_receipts'),[]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users WHERE id=?',[second.id]),[{coins:0,coupons:3}]);
    await sql('DELETE FROM users WHERE id=?',[first.id]);
    for (const rows of [await pending(),await board()]) {
        assert.equal(rows.length,1);
        assert.equal(rows[0].rank_id,2);
        assert.equal(rows[0].is_player,true);
    }
    await sql('UPDATE owned_items SET quantity=0 WHERE player_id=?',[second.player_id]);
    const replies = await Promise.all([second.claim(),second.claim()]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(await sql('SELECT final_rank FROM asteroid_players'),[{final_rank:2}]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users WHERE id=?',[second.id]),[{coins:1450,coupons:23}]);
    assert.deepEqual((await second.call('event/pendingRewards')).body.result,[]);
});

test('raid pending ranks survive a direct full-bag claim and respect prior paid ranks',async ()=>{
    const paid = await trainer('Paid'),waiting = await trainer('Waiting');
    await seedScore(paid,100);
    await seedScore(waiting,80);
    await rewardPhase();
    // Older servers only set final_rank for successful claims.
    await sql("UPDATE asteroid_players SET final_rank=1,grants='[]' WHERE user_id=?",[paid.id]);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemHalzinger',10)",[waiting.player_id]);
    assert.equal((await waiting.claim()).body.error.code,'NOT_ENOUGH_SPACE');
    assert.deepEqual(await sql('SELECT final_rank,grants FROM asteroid_players ORDER BY user_id'),
        [{final_rank:1,grants:[]},{final_rank:2,grants:null}]);
    assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items'),[{item_id:'ItemHalzinger',quantity:10}]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users WHERE id=?',[waiting.id]),[{coins:0,coupons:3}]);
    assert.equal((await sql('SELECT id FROM owned_morties')).length,2);
    await sql('DELETE FROM users WHERE id=?',[paid.id]);
    const [pending] = (await waiting.call('event/pendingRewards')).body.result;
    assert.deepEqual(pending.scores.results.map(r=>r.rank_id),[2]);
});

test('a defeated shard closes readiness and never spends another action',async ()=>{
    const a = await trainer('Red');
    assert.equal((await a.start()).status,200);
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health]);
    assert.equal((await a.ready()).status,409);
    assert.equal(a.last('battle:turn-result').outcome,'ABANDONED');
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
    assert.deepEqual(await sql('SELECT * FROM asteroid_hits'),[]);
});

test('readiness timeout retains the original debit and no damage receipt',async ()=>{
    const a = await trainer('Red');
    assert.equal((await a.start()).status,200);
    const b = env.battles.get(a.battle().battle_id);
    b.readyBy = Date.now()-1;
    assert.equal((await a.move('RUN')).status,409);
    assert.equal(a.last('battle:turn-result').outcome,'ABANDONED');
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
    assert.deepEqual(await sql('SELECT * FROM asteroid_hits'),[]);
});

test('missing raid stream leaves permits intact until a connected entry',async ()=>{
    const a = await trainer('Red');
    const send = env.world.activeSseConnections.get(a.player_id);
    env.world.activeSseConnections.delete(a.player_id);
    assert.equal((await a.start()).status,409);
    assert.equal((await a.call('session/player-details')).body.permits,50);
    assert.deepEqual(await sql('SELECT * FROM asteroid_matches'),[]);
    env.world.activeSseConnections.set(a.player_id,send);
    assert.equal((await a.start()).status,200);
    assert.equal(a.battle().player.permits,49);
});

test('full Morty storage keeps the raid pending through expansion and failed settlement',async t=>{
    deterministic(t);
    const a = await trainer('Full');
    await sql('UPDATE users SET coupons=5');
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.move()).status,200);
    await rewardPhase();
    await require('../tools/fill-storage').fillStorage(env.pool,a.player_id);
    const profile = async ()=>(await a.call('session/player-details')).body;
    const pending = async ()=>(await a.call('event/pendingRewards')).body.result;
    const original = await profile();
    assert.equal(original.owned_morties.length,350);
    assert.equal((await a.claim()).body.error.code,'NOT_ENOUGH_SPACE');
    assert.deepEqual(await profile(),original);
    assert.equal((await pending()).length,1);
    const upgrade = await a.call('session/morty/slots/buy');
    assert.deepEqual(upgrade.body,{morty_slots:450,coupons:0});
    const expanded = {...original,...upgrade.body};
    assert.deepEqual(await profile(),expanded);

    // Fail the receipt write after all reward components have been processed.
    await sql("CREATE TRIGGER reject_grant BEFORE UPDATE ON asteroid_players FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await a.claim()).status,500); }
    finally { await sql('DROP TRIGGER reject_grant'); }
    assert.deepEqual(await profile(),expanded);
    assert.equal((await pending()).length,1);
    assert.equal((await sql('SELECT owned_row_id FROM morty_growth')).length,1);

    const responses = await Promise.all([a.claim(),a.claim()]);
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    assert.equal(responses.find(r=>r.status===409).body.error.code,'ALREADY_CLAIMED');
    const paid = responses.find(r=>r.status===200).body.result;
    const rewards = paid.filter(row=>row.type==='MORTY');
    assert.equal(rewards.length,1);
    const saved = await profile();
    assert.deepEqual([saved.morty_slots,saved.owned_morties.length,saved.coins,saved.coupons],[450,351,2000,36]);
    assert.deepEqual(saved.decks,original.decks);
    const added = rewards[0].owned_morty;
    assert.deepEqual([rewards[0].amount,rewards[0].amount_received],[1,1]);
    assert.deepEqual(saved.owned_morties.filter(m=>m.owned_morty_id!==added.owned_morty_id),original.owned_morties);
    assert.deepEqual(saved.owned_morties.find(m=>m.owned_morty_id===added.owned_morty_id),added);
    const [row] = await sql('SELECT * FROM owned_morties WHERE owned_morty_id=?',[added.owned_morty_id]);
    const inputs = await require('../lib/growth').read(env.pool,row);
    assert.deepEqual(inputs.evs,{hp:0,attack:0,defence:0,speed:0});
    assert.equal(row.morty_id,'MortyNoDinos');
    assert.deepEqual(await pending(),[]);
});

test('a delayed build-up poll cannot abandon an entry after the raid opens',{timeout:20000},async t=>{
    const a = await trainer('Early');
    await sql('UPDATE asteroid_events SET starts_at=?',[now+30000]);
    const subscribe = raid.subscribe;
    const resume = Promise.withResolvers(),finished = Promise.withResolvers();
    t.after(()=>resume.resolve());
    t.mock.method(raid,'subscribe',(pool,user,connection,expire)=>subscribe(pool,user,connection,async ()=>{
        await resume.promise;
        await expire();
        finished.resolve();
    }));
    const live = await stream(t,a.session_id);
    const name = 'shard:raid-boss-state-changed';
    assert.equal((await live.wait(name)).current_state,'build_up');
    await sql('UPDATE asteroid_events SET starts_at=?',[now]);
    assert.equal((await a.start()).status,200);
    const {battle_id} = await live.wait('battle:start');
    resume.resolve();
    await finished.promise;
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'ACTIVE'}]);
    assert.equal((await live.wait(name,2)).current_state,'active');
    assert.equal((await a.call('session/battle/ready',{battle_id})).status,200);
    assert.equal((await a.call('session/battle/move',{battle_id,type:'RUN'})).status,200);
    await live.wait('battle:turn-result');
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
    await live.close();
    await require('./stream').until(()=>!env.world.activeSseConnections.has(a.player_id));
});

test('shared victory preserves damage from another active fighter and grants both participants one payout',async t=>{
    deterministic(t);
    const a = await trainer('First'), b = await trainer('Last');
    const live = await stream(t,a.session_id);
    const name = 'shard:raid-boss-state-changed';
    assert.equal((await live.wait(name)).current_state,'active');
    assert.equal((await a.start()).status,200);
    const {battle_id,player} = await live.wait('battle:start');
    assert.equal((await a.call('session/battle/ready',{battle_id})).status,200);
    const request = {battle_id,type:'ATTACK',move_id:'AttackOutburst',owned_morty_id:player.active_owned_morty};
    assert.equal((await a.call('session/battle/move',request)).status,200);
    assert.equal((await live.wait('battle:turn-result')).outcome,'CONTINUE');
    const [{credited}] = await sql('SELECT credited FROM asteroid_hits');
    assert.ok(credited>1);
    const before = await sql('SELECT hp,attacks_array FROM owned_morties WHERE player_id=?',[a.player_id]);
    // Stand in for damage from the rest of the shard.
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    assert.equal((await b.start()).status,200);
    assert.equal((await b.ready()).status,200);
    assert.equal((await b.move()).status,200);
    assert.equal(b.last('battle:turn-result').outcome,'WIN');
    const end = await live.wait('battle:turn-result',2);
    assert.deepEqual([end.battle_id,end.outcome],[battle_id,'ABANDONED']);
    const states = live.messages.filter(([key])=>key===name).map(([,value])=>value);
    assert.equal(states.at(-1).current_state,'boss_dead');
    assert.equal(states.at(-1).current_health,0);
    assert.equal((await a.call('session/battle/move',request)).status,404);
    assert.deepEqual(await sql('SELECT hp,attacks_array FROM owned_morties WHERE player_id=?',[a.player_id]),before);
    assert.deepEqual(await sql('SELECT credited FROM asteroid_hits ORDER BY credited DESC'),[{credited},{credited:1}]);
    await rewardPhase();
    for (const who of [a,b]) {
        const [pending] = (await who.call('event/pendingRewards')).body.result;
        assert.equal(pending.did_win.did_win,true);
        const mine = pending.scores.results.find(row=>row.is_player);
        assert.deepEqual([mine.rank_id,mine.score],who===a?[1,credited]:[2,1]);
        assert.equal((await who.claim()).body.result.length,12);
        assert.equal((await who.claim()).body.error.code,'ALREADY_CLAIMED');
    }
    assert.deepEqual(await sql('SELECT final_rank,permits FROM asteroid_players ORDER BY final_rank'),
        [{final_rank:1,permits:49},{final_rank:2,permits:49}]);
    await live.close();
    await require('./stream').until(()=>!env.world.activeSseConnections.has(a.player_id));
});

test('attack edit snapshots retain the depleted raid wallet and restore legacy permits on expiry',async ()=>{
    const a = await trainer('Red');
    const edit = async expected=>{
        const {body:profile} = await a.call('session/player-details');
        assert.equal(profile.permits,expected);
        const [lead] = profile.owned_morties;
        const attack_ids = Array(4).fill(null);
        for (const move of lead.owned_attacks) attack_ids[move.position]=move.attack_id;
        const {status,body} = await a.call('session/owned_morties/learn-attacks',{morty_labs:false,
            owned_morties:[{owned_morty_id:lead.owned_morty_id,attack_ids}]});
        assert.equal(status,200);
        assert.equal(body.permits,expected);
        assert.deepEqual(body.owned_morties,[lead]);
        assert.deepEqual(await sql('SELECT permits FROM users'),[{permits:8}]);
    };
    await edit(50);
    assert.equal((await a.start()).status,200);
    assert.equal((await a.move('RUN')).status,200);
    await edit(49);
    await sql('UPDATE asteroid_players SET permits=0');
    await edit(0);
    await rewardPhase();
    await sql('UPDATE asteroid_events SET ends_at=?',[now+1]);
    await edit(8);
});

for (const blocked of ['item stack','Morty storage','Mega Seed'])
test('raid payout survives login, frees '+blocked+' space through HTTP and reloads exactly once',async t=>{
    deterministic(t);
    const {openStream,until} = require('./stream');
    const a = await trainer('Red');
    const [{secret}] = await sql('SELECT secret FROM users WHERE id=?',[a.id]);
    const item_id = 'ItemPlutonicRock';
    const storage = blocked==='Morty storage', seeds = blocked==='Mega Seed';
    const seedIds = ['ItemMegaSeedAttack','ItemMegaSeedDefence','ItemMegaSeedSpeed'];
    const initial = storage ? [] : seeds ? [...seedIds.map(item_id=>({item_id,quantity:10})),
        {item_id:'ItemMegaSeedLevelUp',quantity:9}] : [{item_id,quantity:9}];
    for (const item of initial) await sql('INSERT INTO owned_items SET ?',{player_id:a.player_id,...item});
    if (storage) await sql('UPDATE users SET morty_slots=1,coupons=5 WHERE id=?',[a.id]);
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.move()).status,200);
    assert.equal(a.last('battle:turn-result').outcome,'WIN');
    await rewardPhase();
    assert.equal((await a.claim()).body.error.code,'NOT_ENOUGH_SPACE');

    let live,session_id;
    async function call(path,body={}) {
        const result = await post(path,{session_id,...body});
        assert.equal(result.status,200,path+' '+result.body.error?.code);
        return result.body;
    }
    async function login() {
        if (live) {
            await live.close();
            await until(()=>!env.world.activeSseConnections.has(a.player_id));
        }
        const url = new URL((await call('user/login',{secret,consent_identifier:randomUUID()})).session_url);
        live = await openStream(env,t,url.pathname+url.search);
        session_id = live.messages.find(([key])=>key==='session:start')[1].session_id;
        return call('session/player-details');
    }
    const before = await login();
    assert.equal((await a.claim()).status,401);
    assert.deepEqual([before.coins,before.coupons,before.owned_morties.length],[0,storage?5:3,1]);
    const stock = items=>Object.fromEntries(items.map(i=>[i.item_id,i.quantity]));
    assert.deepEqual(stock(before.owned_items),stock(initial));
    assert.equal((await call('event/pendingRewards')).result[0].event_id,event_id);
    await call('session/join-room',{world_id:'1'});
    const owned_morty_id = before.owned_morties[0].owned_morty_id;
    if (seeds) {
        const recipe_id = 'RecipeMegaSeedLevelUp';
        const crafted = await call('session/recipe/use',{recipe_id});
        assert.equal(crafted.result.quantity,10);
        const duplicate = await post('session/recipe/use',{session_id,recipe_id});
        assert.equal(duplicate.body.error.code,'RECIPE_ITEM_RESULT_LIMIT');
    } else if (!storage) {
        const used = await call('session/use-item',{item_id,owned_morty_id});
        assert.deepEqual(used.owned_items,[{item_id,quantity:8}]);
    } else {
        assert.deepEqual(await call('session/morty/slots/buy'),{morty_slots:101,coupons:0});
    }
    const paid = await call('event/claimRewards',{event_id});
    const reward = paid.result.find(r=>r.type==='MORTY').owned_morty;
    assert.equal(reward.morty_id,'MortyNoDinos');
    const saved = await login();
    assert.equal((await post('event/claimRewards',{session_id,event_id})).body.error.code,'ALREADY_CLAIMED');
    assert.deepEqual((await call('event/pendingRewards')).result,[]);
    assert.deepEqual([saved.coins,saved.coupons,saved.owned_morties.length],[2000,storage?36:39,2]);
    assert.equal(saved.owned_items.find(i=>i.item_id===item_id).quantity,blocked==='item stack'?10:2);
    if (seeds) {
        const quantities = stock(saved.owned_items);
        for (const item_id of [...seedIds,'ItemMegaSeedLevelUp']) {
            assert.equal(quantities[item_id],10);
            const result = await post('session/use-item',{session_id,item_id,owned_morty_id:reward.owned_morty_id});
            assert.equal(result.status,400);
            assert.equal(result.body.error.code,'FAILED');
        }
        const after = await login();
        assert.deepEqual(stock(after.owned_items),quantities);
        assert.deepEqual(after.owned_morties.find(m=>m.owned_morty_id===reward.owned_morty_id),reward);
    }
    for (const grant of paid.result.filter(r=>r.type==='ITEM')) {
        assert.equal(saved.owned_items.find(item=>item.item_id===grant.item_id)?.quantity,grant.quantity);
    }
    assert.deepEqual(saved.owned_morties.find(m=>m.morty_id==='MortyNoDinos'),reward);
    assert.deepEqual(saved.decks.find(d=>d.deck_id===saved.active_deck_id).owned_morty_ids,[owned_morty_id]);
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(a.player_id));
});

test('raid entry crossing close before commit rolls back permit and admission',async t=>{
    const a = await trainer('Red');
    require('./late-event')(t,Math.ceil(now/1000)+60);
    assert.equal((await a.start()).status,409);
    assert.deepEqual(await sql('SELECT * FROM asteroid_matches'),[]);
    assert.deepEqual(await sql('SELECT * FROM asteroid_players'),[]);
    assert.equal(env.battles.size,0);
    assert.equal(a.battle(),undefined);
    assert.equal((await a.start()).status,200);
    assert.equal(a.battle().player.permits,49);
});

test('raid turn crossing cleanup rolls back shared damage, hit credit and AP',async t=>{
    deterministic(t);
    const a = await trainer('Red');
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    await sql('UPDATE asteroid_events SET closes_at=?,cleanup_at=?',[now-1,now+45000]);
    require('./late-event')(t,Math.ceil(now/1000)+45);
    assert.equal((await a.move()).status,409);
    assert.deepEqual(await sql('SELECT total_damage FROM asteroid_events'),[{total_damage:raid.health-1}]);
    assert.deepEqual(await sql('SELECT * FROM asteroid_hits'),[]);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
    assert.equal(JSON.parse((await sql('SELECT attacks_array FROM owned_morties'))[0].attacks_array)[0].pp,12);
    assert.deepEqual(await sql('SELECT turn_number,outcome FROM wild_encounters'),[{turn_number:0,outcome:'ACTIVE'}]);
    assert.equal(a.last('battle:turn-result'),undefined);
    assert.equal((await a.move()).status,200);
    assert.deepEqual(await sql('SELECT credited FROM asteroid_hits'),[{credited:1}]);
    assert.equal(a.last('battle:turn-result').outcome,'WIN');
});

test('a delayed raid refresh cannot send a boss after room exit and reentry gets current HP',{timeout:15000},async t=>{
    const a = await trainer('Visitor');
    const live = await stream(t,a.session_id);
    const changed = 'shard:raid-boss-state-changed', removed = 'shard:raid-boss-removed';
    assert.equal((await live.wait(changed)).current_health,raid.health);
    const sampled = Promise.withResolvers(), resume = Promise.withResolvers();
    t.after(()=>resume.resolve());
    const execute = env.pool.execute.bind(env.pool);
    t.mock.method(env.pool,'execute',async (statement,...args)=>{
        const result = await execute(statement,...args);
        if (statement.includes('u.room_id,p.revision') && result[0][0]?.revision>0) {
            sampled.resolve();
            await resume.promise;
        }
        return result;
    });
    assert.equal((await a.call('event/check')).status,200);
    await sampled.promise;
    assert.equal((await a.call('session/leave-room')).status,200);
    await sql('UPDATE asteroid_events SET total_damage=75');
    resume.resolve();
    assert.deepEqual(await live.wait(removed),{raid_event_id:event_id});
    assert.deepEqual(live.messages.map(([name])=>name),[changed,removed]);
    assert.equal((await a.call('session/join-room',{world_id:'1'})).status,200);
    assert.equal((await live.wait(changed,2)).current_health,raid.health-75);
    assert.deepEqual(live.messages.map(([name])=>name),[changed,removed,changed]);
    // Rejoin before the next poll. The room ID and health are identical but the map is new.
    assert.equal((await a.call('session/leave-room')).status,200);
    assert.equal((await a.call('session/join-room',{world_id:'1'})).status,200);
    assert.equal((await live.wait(changed,3)).current_health,raid.health-75);
    await live.close();
});

test('older trainer spends one raid permit, scores and claims without changing trainer XP',async t=>{
    deterministic(t);
    const a=await trainer('Red');
    await sql('DELETE FROM trainer_growth');
    await sql('DELETE FROM morty_growth');
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    assert.equal((await a.start()).status,200);
    assert.equal(a.battle().player.permits,49);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.move()).status,200);
    assert.equal(a.last('battle:turn-result').outcome,'WIN');
    assert.deepEqual(await sql('SELECT credited FROM asteroid_hits'),[{credited:1}]);
    await rewardPhase();
    assert.equal((await a.claim()).status,200);
    assert.equal((await a.claim()).body.error.code,'ALREADY_CLAIMED');
    assert.deepEqual(await sql('SELECT xp,permits FROM users'),[{xp:0,permits:8}]);
    assert.deepEqual(await sql('SELECT * FROM trainer_growth'),[]);
    assert.equal((await sql("SELECT * FROM owned_morties WHERE morty_id='MortyNoDinos'")).length,1);
});

test('a conflicting trainer receipt blocks raid admission before the permit debit',async()=>{
    const a=await trainer('Red');
    await sql("UPDATE trainer_growth SET player_id='wrong-owner'");
    assert.equal((await a.start()).status,409);
    assert.equal(a.battle(),undefined);
    assert.equal((await a.call('session/player-details')).body.permits,50);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
    assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
});

for (const mode of ['persisted','rollback','outage']) test('ranked payout commit recovery raid '+mode,async t=>{
    const owner = await trainer('Recovery');
    await seedScore(owner,30860800);
    await rewardPhase();
    const claim = owner.claim;
    const pending = ()=>owner.call('event/pendingRewards');
    const balance = async ()=>(await sql('SELECT coins FROM users WHERE id=?',[owner.id]))[0].coins;
    const expected = 2000;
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
    assert.equal(receipt.kind,'raid');
    if (mode!=='outage') {
        const [row] = await sql('SELECT grants FROM asteroid_players WHERE grants IS NOT NULL');
        assert.deepEqual(response.body,{result:typeof row.grants==='string' ? JSON.parse(row.grants) : row.grants});
    }
    assert.equal((await claim()).body.error.code,'ALREADY_CLAIMED');
    assert.deepEqual((await pending()).body.result,[]);
    assert.equal(await balance(),expected);
    assert.equal((await sql('SELECT * FROM ranked_payout_receipts')).length,1);
    assert.equal((await sql("SELECT id FROM owned_morties WHERE morty_id='MortyNoDinos'")).length,1);
});

test('ranked payout commit recovery remains optional on a pre-021 raid schema',async ()=>{
    const owner = await trainer('Baseline');
    await seedScore(owner,100);
    await rewardPhase();
    await sql('RENAME TABLE ranked_payout_receipts TO hidden_receipts');
    try {
        assert.equal((await owner.claim()).status,200);
        assert.equal((await owner.claim()).body.error.code,'ALREADY_CLAIMED');
    } finally { await sql('RENAME TABLE hidden_receipts TO ranked_payout_receipts'); }
});

test('event entry protects raid permits and coupons when a lead cannot attack',async t=>{
    deterministic(t);
    const a=await trainer('Red');
    await sql("UPDATE owned_morties SET attacks_array='[]'");
    assert.equal((await a.start()).status,409);
    assert.equal((await a.call('session/player-details')).body.permits,50);
    await sql('INSERT INTO asteroid_players(event_id,user_id,permits) VALUES (?,?,0) ON DUPLICATE KEY UPDATE permits=0',[event_id,a.id]);
    assert.equal((await a.start('coupons')).status,409);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
    assert.deepEqual(await sql('SELECT * FROM asteroid_matches'),[]);
    assert.equal(a.battle(),undefined);
    await sql('UPDATE owned_morties SET attacks_array=?',[JSON.stringify([{attack_id:'AttackOutburst',position:0,pp:0,pp_stat:12}])]);
    assert.equal((await a.start('coupons')).status,200);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.move('ATTACK','AttackStruggle')).status,200);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:1}]);
});

test('event switch rejects unusable reserve after raid knockout without spending the forced turn',async t=>{
    deterministic(t);
    const a=await trainer('Red');
    const [lead]=await sql('SELECT owned_morty_id FROM owned_morties');
    await sql('UPDATE owned_morties SET hp=1');
    const {broken,valid}=await require('./event-reserves')(sql,a.player_id,lead.owned_morty_id);
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.move()).status,200);
    assert.equal(a.last('battle:turn-result').outcome,'FORCE_SWITCH');
    assert.equal((await a.ready()).status,200);
    const hits=await sql('SELECT * FROM asteroid_hits');
    const count=a.events.length;
    assert.equal((await a.move('SWITCH',broken)).status,409);
    assert.equal(a.events.length,count);
    assert.equal((await a.move('SWITCH',valid)).status,200);
    const turn=a.last('battle:turn-result');
    assert.deepEqual(turn.turn_datas.map(d=>d.type),['SWITCH']);
    assert.equal(turn.player_datas.player.active_owned_morty,valid);
    assert.deepEqual(await sql('SELECT * FROM asteroid_hits'),hits);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.call('session/battle/move',{battle_id:a.battle().battle_id,type:'ATTACK',
        owned_morty_id:valid,move_id:'AttackStruggle'})).status,200);
    assert.equal(a.last('battle:turn-result').turn_datas[0].attack_id,'AttackStruggle');
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
});

test('changed party retreat leaves the raid permit spent without dealing damage',async()=>{
    const a=await trainer('Red');
    assert.equal((await a.start()).status,200);
    await sql('DELETE FROM decks');
    assert.equal((await a.move('RUN')).status,200);
    assert.equal(a.last('battle:turn-result').outcome,'RUN');
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
    assert.deepEqual(await sql('SELECT total_damage FROM asteroid_events'),[{total_damage:0}]);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'RUN'}]);
});

for (const currency of ['permits','coupons']) test('ambiguous raid room protects '+currency+' before admission',async ()=>{
    const a=await trainer('Red');
    if (currency==='coupons') {
        assert.equal((await a.call('event/check')).status,200);
        await sql('UPDATE asteroid_players SET permits=0');
    }
    const before=await sql('SELECT permits,revision FROM asteroid_players');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('RED','2','1')");
    assert.equal((await a.start(currency)).status,409);
    assert.equal((await a.call('event/check')).status,409);
    assert.deepEqual(await sql('SELECT permits,revision FROM asteroid_players'),before);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:3}]);
    assert.deepEqual(await sql('SELECT * FROM asteroid_matches'),[]);
    assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
    assert.equal(a.battle(),undefined);
    await sql("DELETE FROM room_ids WHERE world_id='2'");
    assert.equal((await a.start(currency)).status,200);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:currency==='permits'?49:0}]);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:currency==='permits'?3:1}]);
    assert.equal((await a.move('RUN')).status,200);
});

test('raid stream removes ambiguous rooms and resumes only for a connected ID',async t=>{
    const a=await trainer('Red');
    const live=await stream(t,a.session_id);
    const changed='shard:raid-boss-state-changed',removed='shard:raid-boss-removed';
    assert.equal((await live.wait(changed)).current_health,raid.health);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('RED','2','1')");
    assert.deepEqual(await live.wait(removed),{raid_event_id:event_id});
    await sql("UPDATE users SET room_id='null'");
    await sql("DELETE FROM room_ids WHERE world_id='2'");
    await sql("UPDATE room_ids SET room_id='null'");
    assert.equal((await a.call('event/check')).status,409);
    assert.equal((await a.start()).status,409);
    assert.deepEqual(await sql('SELECT * FROM asteroid_players'),[]);
    await sql('UPDATE asteroid_events SET total_damage=75');
    await sql("UPDATE room_ids SET room_id='Red'");
    await sql("UPDATE users SET room_id='Red'");
    assert.equal((await live.wait(changed,2)).current_health,raid.health-75);
    assert.deepEqual(live.messages.map(([name])=>name),[changed,removed,changed]);
});

test('a stale room reference removes the shard until membership is valid again',async t=>{
    const a = await trainer('Red');
    const live = await stream(t,a.session_id);
    const changed = 'shard:raid-boss-state-changed', removed = 'shard:raid-boss-removed';
    assert.equal((await live.wait(changed)).current_health,raid.health);
    await sql("DELETE FROM room_ids WHERE room_id='Red'");
    assert.equal((await a.call('event/check')).status,409);
    assert.equal((await a.start()).status,409);
    assert.deepEqual(await sql('SELECT * FROM asteroid_players'),[]);
    await sql('UPDATE asteroid_events SET total_damage=75');
    assert.deepEqual(await live.wait(removed),{raid_event_id:event_id});
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('Red','1','1')");
    assert.equal((await live.wait(changed,2)).current_health,raid.health-75);
    assert.deepEqual(live.messages.map(([name])=>name),[changed,removed,changed]);
    await live.close();
});

test('a case-only room mismatch cannot refresh or fund a raid wallet',async ()=>{
    const a = await trainer('Red');
    await sql("UPDATE room_ids SET room_id='red' WHERE room_id='Red'");
    assert.equal((await a.call('event/check')).status,409);
    assert.equal((await a.start()).status,409);
    assert.deepEqual(await sql('SELECT * FROM asteroid_players'),[]);
});

for (const [first,expiry] of [['raid','timeout'],['pit','timeout'],['raid','boss defeat']])
test('lost '+first+' worker blocks a second paid event across modes until '+expiry,async t=>{
    process.env.PM_NODE_ARENA='encounter-v1';
    t.after(()=>{ delete process.env.PM_NODE_ARENA; });
    const a=await trainer('Red');
    const pit=randomUUID();
    await sql('INSERT INTO pit_events SET ?',{event_id:pit,visible_at:now-20000,starts_at:now-10000,
        closes_at:now+60000,kickout_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
    const enterPit=()=>a.call('arena/battle/bot',{event_id:pit,use_energy:true,is_tutorial:false});
    const energy=async ()=>(await a.call('arena/energy/fetch',{event_id:pit})).body.energy_amount;
    const permits=async ()=>(await a.call('session/player-details')).body.permits;
    const [start,retry]=first==='raid' ? [a.start,enterPit] : [enterPit,a.start];
    assert.equal(await energy(),5);
    assert.equal((await start()).status,200);
    const old=a.battle().battle_id;
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    const count=a.events.length;
    assert.equal((await retry()).status,409);
    assert.equal(a.events.length,count);
    assert.deepEqual(await sql('SELECT battle_id,outcome FROM wild_encounters'),[{battle_id:old,outcome:'ACTIVE'}]);
    assert.equal(await energy(),first==='raid' ? 5 : 4);
    assert.equal(await permits(),first==='raid' ? 49 : 50);
    if (expiry==='boss defeat') {
        await sql('UPDATE asteroid_events SET total_damage=?',[raid.health]);
        // A failed replacement admission must roll back retirement of the old receipt.
        await sql('UPDATE pit_events SET maintenance=1');
        assert.equal((await retry()).status,409);
        assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'ACTIVE'}]);
        await sql('UPDATE pit_events SET maintenance=0');
        assert.equal(await energy(),5);
        assert.equal(a.events.length,count);
    } else await sql('UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 182 SECOND WHERE battle_id=?',[old]);
    assert.equal((await retry()).status,200);
    assert.equal(await energy(),4);
    assert.equal(await permits(),49);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]),[{outcome:'ABANDONED'}]);
    assert.equal(a.events.filter(([name])=>name==='battle:start').length,2);
});

test('a lost raid worker leaves the paid hunt untouched until retry',async t=>{
    process.env.PM_NODE_MOVING='hunt-v1';
    t.after(()=>{ delete process.env.PM_NODE_MOVING; });
    const a=await trainer('Red');
    const hunt=randomUUID(), at=Math.floor(now/1000);
    await sql('INSERT INTO moving_events SET ?',{event_id:hunt,reward_morty_id:'MortyBacterium',
        active_start:at-30,grace_start:at+3600,event_end:at+7200});
    await sql('UPDATE users SET coins=1000');
    const request={event_id:hunt,player_id:a.player_id};
    const paid=await a.call('moving-mortys/purchase-pass',{...request,mode_id:require('../lib/moving').easy.mode_id});
    assert.equal(paid.status,200);
    const pass=await sql('SELECT * FROM moving_passes');
    assert.equal((await a.start()).status,200);
    const old=a.battle().battle_id;
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    const replay=await a.call('moving-mortys/purchase-pass',{...request,mode_id:require('../lib/moving').easy.mode_id});
    assert.equal(replay.status,200);
    assert.deepEqual(replay.body,paid.body);
    await sql('UPDATE room_ids SET world_id=?',[String(paid.body.update_data.dimension)]);
    const enter=()=>a.call('moving-mortys/battle',request);
    assert.equal((await enter()).body.error.code,'PLAYER_ALREADY_IN_EVENT');
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),pass);
    assert.deepEqual(await sql('SELECT * FROM moving_matches'),[]);
    assert.equal(a.battle().battle_id,old);
    await sql('UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 182 SECOND WHERE battle_id=?',[old]);
    assert.equal((await enter()).status,200);
    assert.equal(a.battle().battle_type,'PvMM');
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:3}]);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
});

for (const expiry of ['timeout','cleanup','boss defeat'])
for (const mode of ['wild','campaign bot','legacy bot']) test('interrupted raid reserves the party against '+mode+' until '+expiry,async t=>{
    if (mode==='campaign bot') {
        process.env.PM_NODE_BOTS='campaign-v1';
        t.after(()=>{ delete process.env.PM_NODE_BOTS; });
    }
    const a=await trainer('Red');
    assert.equal((await a.start()).status,200);
    const old=a.battle().battle_id;
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    const bot=mode!=='wild';
    const id=randomUUID();
    const spawn={state:'WORLD',placement:[2,2],...(bot ? {bot_id:id,level:5,username:'Bot',
        player_avatar_id:'AvatarRickDefault',owned_morties:[
            {owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:20}
        ]} : {wild_morty_id:id,morty_id:'MortyScruffy'})};
    env.world.livePlayerPositions.set(a.player_id,{roomId:'Red',x:2,y:2});
    (bot ? env.world.SpawnedBots : env.world.SpawnedMorties).set('Red',[spawn]);
    const start=()=>bot ? a.call('session/battle-bot',{bot_id:id}) :
        a.call('session/battle-wild-morty',{wild_morty_id:id});
    if (expiry==='boss defeat') await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    const count=a.events.length;
    assert.equal((await start()).status,409);
    assert.equal(a.events.length,count);
    assert.equal(spawn.state,'WORLD');
    assert.deepEqual(await sql('SELECT battle_id,outcome FROM wild_encounters'),[{battle_id:old,outcome:'ACTIVE'}]);
    if (expiry==='cleanup') await sql('UPDATE asteroid_events SET closes_at=?,cleanup_at=?',[now,now]);
    else if (expiry==='boss defeat') await sql('UPDATE asteroid_events SET total_damage=?',[raid.health]);
    else await sql('UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 182 SECOND WHERE battle_id=?',[old]);
    assert.equal((await start()).status,200);
    if (expiry!=='timeout' && mode!=='legacy bot') assert.deepEqual(
        await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]),[{outcome:'ABANDONED'}]);
    assert.equal(a.battle().battle_type,bot ? 'PvB' : 'PvWM');
    assert.equal(a.battle().player.permits,49);
    assert.equal(a.events.filter(([name])=>name==='battle:start').length,2);
});

test('another trainer raid and an interrupted ordinary wild battle allow an immediate wild retry',async ()=>{
    const a=await trainer('Red'), b=await trainer('Blue');
    assert.equal((await a.start()).status,200);
    const wild=async ()=>{
        const wild_morty_id=randomUUID();
        env.world.SpawnedMorties.set('Blue',[{wild_morty_id,state:'WORLD',morty_id:'MortyScruffy',placement:[1,2]}]);
        assert.equal((await b.call('session/battle-wild-morty',{wild_morty_id})).status,200);
        return b.battle().battle_id;
    };
    const first=await wild();
    clearTimeout(env.battles.get(first).timeoutId);
    env.battles.delete(first);
    assert.notEqual(await wild(),first);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
});

test('a second raid on the same account starts fresh and isolates both payouts',async t=>{
    deterministic(t);
    const a=await trainer('Red');
    const next='RaidBossKillerAsteroid_2026';
    const play=async id=>{
        await sql('UPDATE asteroid_events SET total_damage=? WHERE event_id=?',[raid.health-1,id]);
        assert.equal((await a.start()).status,200);
        assert.equal(a.battle().opponent.raid_event_id,id);
        assert.equal(a.battle().player.permits,49);
        assert.equal((await a.ready()).status,200);
        assert.equal((await a.move()).status,200);
        await sql('UPDATE asteroid_events SET closes_at=?,cleanup_at=?,rewards_at=? WHERE event_id=?',[now,now,now,id]);
        const [pending]=(await a.call('event/pendingRewards')).body.result;
        assert.equal(pending.event_id,id);
        assert.equal(pending.scores.event_id,id);
        assert.equal(pending.event_data.raid_event_id,id);
        assert.ok(pending.rewards.length && pending.rewards.every(r=>r.raid_event_id===id));
    };
    await play(event_id);
    assert.equal((await a.claim()).status,200);
    // Preserve the first payout. Its seven chips leave too little space for another seven.
    const inventory=()=>sql('SELECT item_id,quantity FROM owned_items ORDER BY item_id');
    const previous=await inventory();
    assert.equal(previous.find(r=>r.item_id==='ItemMortyChip').quantity,7);
    const [prior]=await sql('SELECT * FROM asteroid_players');
    await sql('UPDATE asteroid_events SET ends_at=?',[now+1]);
    await sql('INSERT INTO asteroid_events SET ?',{event_id:next,shard_id:randomUUID(),visible_at:now-20000,
        starts_at:now-10000,closes_at:now+60000,cleanup_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
    assert.equal((await a.call('session/player-details')).body.permits,50);
    assert.deepEqual((await a.call('shard/scores',{range:6})).body,{event_id:next,results:[]});
    assert.ok((await a.call('event/brackets')).body.results.every(r=>r.raid_event_id===next));
    await play(next);
    assert.equal((await a.claim()).body.error.code,'NO_REWARDS_PENDING');
    const claim=()=>a.call('event/claimRewards',{event_id:next});
    assert.equal((await claim()).body.error.code,'NOT_ENOUGH_SPACE');
    assert.deepEqual(await inventory(),previous);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:2000,coupons:39}]);
    const pending=(await a.call('event/pendingRewards')).body.result;
    assert.deepEqual(pending.map(r=>[r.event_id,r.did_win.did_win]),[[next,true]]);
    await sql("UPDATE owned_items SET quantity=3 WHERE item_id='ItemMortyChip'");
    const paid=await claim();
    assert.equal(paid.status,200);
    assert.equal(paid.body.result.length,12);
    assert.equal((await claim()).body.error.code,'ALREADY_CLAIMED');
    assert.deepEqual((await a.call('event/pendingRewards')).body.result,[]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:4000,coupons:75}]);
    const stock=Object.fromEntries((await inventory()).map(r=>[r.item_id,r.quantity]));
    assert.equal(stock.ItemMortyChip,10);
    for (const stat of ['Attack','Defence','Speed']) assert.equal(stock['ItemMegaSeed'+stat],2);
    assert.equal((await sql("SELECT id FROM owned_morties WHERE morty_id='MortyNoDinos'")).length,2);
    assert.deepEqual(await sql('SELECT * FROM asteroid_players WHERE event_id=?',[event_id]),[prior]);
    assert.deepEqual(await sql("SELECT event_id FROM ranked_payout_receipts WHERE kind='raid' ORDER BY event_id"),
        [{event_id},{event_id:next}]);
    // Day Care can release the two historical rewards in one batch.
    const grants=await sql('SELECT event_id,grants FROM asteroid_players ORDER BY event_id');
    const ids=(await sql("SELECT owned_morty_id FROM owned_morties WHERE morty_id='MortyNoDinos'"))
        .map(m=>m.owned_morty_id);
    const release=()=>a.call('session/owned_morties/release-multiple',{owned_morty_ids:ids});
    assert.equal((await release()).status,200);
    assert.equal((await release()).status,404);
    assert.equal((await claim()).body.error.code,'ALREADY_CLAIMED');
    assert.equal((await a.claim()).body.error.code,'NO_REWARDS_PENDING');
    assert.deepEqual((await a.call('event/pendingRewards')).body.result,[]);
    const profile=(await a.call('session/player-details')).body;
    assert.deepEqual(profile.owned_morties.map(m=>m.morty_id),['MortyDefault']);
    assert.deepEqual([profile.coins,profile.coupons],[4000,75]);
    assert.deepEqual(await sql('SELECT event_id,grants FROM asteroid_players ORDER BY event_id'),grants);
    assert.deepEqual(await sql("SELECT caught FROM mortydex WHERE morty_id='MortyNoDinos'"),[{caught:'true'}]);
});

test('raid rollover removes the old shard before showing the replacement and ends stale combat',async t=>{
    const a=await trainer('Red');
    const live=await stream(t,a.session_id);
    const changed='shard:raid-boss-state-changed', removed='shard:raid-boss-removed';
    assert.equal((await live.wait(changed)).raid_event_id,event_id);
    assert.equal((await a.start()).status,200);
    const old=await live.wait('battle:start');
    const next='RaidBossKillerAsteroid_2027', shard=randomUUID();
    const db=await env.pool.getConnection();
    try {
        await db.beginTransaction();
        await db.execute('UPDATE asteroid_events SET closes_at=?,cleanup_at=?,rewards_at=?,ends_at=?',
            [now-400,now-300,now-200,now-100]);
        await db.query('INSERT INTO asteroid_events SET ?',{event_id:next,shard_id:shard,visible_at:now,starts_at:now,
            closes_at:now+60000,cleanup_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
        await db.commit();
    } catch (err) { await db.rollback(); throw err; }
    finally { db.release(); }
    assert.deepEqual(await live.wait(removed),{raid_event_id:event_id});
    assert.equal((await live.wait(changed,2)).shard_id,shard);
    assert.deepEqual(live.messages.map(([name])=>name).filter(n=>n.startsWith('shard:')),[changed,removed,changed]);
    assert.equal((await live.wait('battle:turn-result')).outcome,'ABANDONED');
    assert.equal((await a.call('session/battle/ready',{battle_id:old.battle_id})).status,404);
    assert.deepEqual(await sql('SELECT * FROM asteroid_hits'),[]);
    assert.equal((await a.start()).status,200);
    const current=await live.wait('battle:start',2);
    assert.equal(current.opponent.raid_event_id,next);
    assert.equal(current.player.permits,49);
    assert.equal((await a.call('session/battle/move',{battle_id:current.battle_id,type:'RUN'})).status,200);
    await live.close();
});

test('overlapping raid calendars never select an arbitrary wallet or opponent',async ()=>{
    const a=await trainer('Red');
    await sql('INSERT INTO asteroid_events SET ?',{event_id:'RaidBossKillerAsteroid_2026',shard_id:randomUUID(),
        visible_at:now,starts_at:now,closes_at:now+60000,cleanup_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
    assert.equal((await a.start()).status,409);
    assert.deepEqual((await a.call('event/brackets')).body.results,[]);
    assert.deepEqual((await a.call('event/pendingRewards')).body.result,[]);
    assert.deepEqual(await sql('SELECT * FROM asteroid_players'),[]);
    assert.deepEqual(await sql('SELECT * FROM asteroid_matches'),[]);
    assert.equal(a.battle(),undefined);
});

test('oversized party preserves raid permits until repaired',async ()=>{
    const owner=await trainer('LargeParty');
    const repair=await require('./oversized-party')(sql,owner.player_id);
    assert.equal((await owner.start()).status,409);
    assert.equal(owner.battle(),undefined);
    assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
    await repair();
    assert.equal((await owner.start()).status,200);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
    assert.equal(owner.battle().player.owned_morties.length,5);
});

for (const first of ['raid','pit']) test('expired '+first+' releases a recent lost worker across event modes',async t=>{
    process.env.PM_NODE_ARENA='encounter-v1';
    t.after(()=>{delete process.env.PM_NODE_ARENA;});
    const a=await trainer('Red');
    const pit=randomUUID();
    await sql('INSERT INTO pit_events SET ?',{event_id:pit,visible_at:now-20000,starts_at:now-10000,
        closes_at:now+60000,kickout_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
    const fight=()=>a.call('arena/battle/bot',{event_id:pit,use_energy:true,is_tutorial:false});
    const [start,retry]=first==='raid'?[a.start,fight]:[fight,a.start];
    assert.equal((await start()).status,200);
    const old=a.battle().battle_id;
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    const table=first==='raid'?'asteroid_events':'pit_events';
    const deadline=first==='raid'?'cleanup_at':'kickout_at';
    await sql('UPDATE '+table+' SET closes_at=?',[now]);
    assert.equal((await retry()).status,409); // existing turns may still finish in grace
    await sql('UPDATE '+table+' SET '+deadline+'=?',[now]);
    const prior=()=>sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]);
    await sql("CREATE TRIGGER fail_replacement BEFORE INSERT ON wild_encounters FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await retry()).status,500);
        assert.deepEqual(await prior(),[{outcome:'ACTIVE'}]);
    } finally {await sql('DROP TRIGGER fail_replacement');}
    assert.equal((await retry()).status,200);
    assert.deepEqual(await prior(),[{outcome:'ABANDONED'}]);
    assert.deepEqual(await sql('SELECT energy,score FROM pit_players'),[{energy:4,score:0}]);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
    assert.equal(a.events.filter(([name])=>name==='battle:start').length,2);
});

test('expired raid permits a hunt purchase without changing the raid until admission',async t=>{
    process.env.PM_NODE_MOVING='hunt-v1';
    t.after(()=>{delete process.env.PM_NODE_MOVING;});
    const a=await trainer('Red');
    const hunt=randomUUID(), at=Math.floor(now/1000);
    await sql('INSERT INTO moving_events SET ?',{event_id:hunt,reward_morty_id:'MortyBacterium',
        active_start:at-30,grace_start:at+3600,event_end:at+7200});
    await sql('UPDATE users SET coins=1000');
    assert.equal((await a.start()).status,200);
    const old=a.battle().battle_id;
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    const request={event_id:hunt,player_id:a.player_id};
    const buy=()=>a.call('moving-mortys/purchase-pass',{...request,mode_id:require('../lib/moving').easy.mode_id});
    assert.equal((await buy()).status,409);
    await sql('UPDATE asteroid_events SET closes_at=?,cleanup_at=?',[now,now]);
    const paid=await buy();
    assert.equal(paid.status,200);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]),[{outcome:'ACTIVE'}]);
    await sql('UPDATE room_ids SET world_id=?',[String(paid.body.update_data.dimension)]);
    assert.equal((await a.call('moving-mortys/battle',request)).status,200);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]),[{outcome:'ABANDONED'}]);
    assert.deepEqual(await sql('SELECT coins FROM users'),[{coins:0}]);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
});

for (const [reason,defeat] of [
    ['teleport'],['calendar correction'],['postponement'],['maintenance'],
    ['postponement',true],['maintenance',true]
])
test('expired hunt releases the party for a raid at '+reason+(defeat?' with Android defeat recovery':''),async t=>{
    process.env.PM_NODE_MOVING='hunt-v1';
    t.after(()=>{delete process.env.PM_NODE_MOVING;});
    const a=await trainer('Red');
    const hunt=randomUUID(), at=Math.floor(now/1000);
    await sql('INSERT INTO moving_events SET ?',{event_id:hunt,reward_morty_id:'MortyBacterium',
        active_start:at-30,grace_start:at+3600,event_end:at+7200});
    await sql('UPDATE users SET coins=1000');
    const request={event_id:hunt,player_id:a.player_id};
    const buy=()=>a.call('moving-mortys/purchase-pass',{...request,mode_id:require('../lib/moving').easy.mode_id});
    const paid=await buy();
    assert.equal(paid.status,200);
    await sql('UPDATE room_ids SET world_id=?',[String(paid.body.update_data.dimension)]);
    assert.equal((await a.call('moving-mortys/battle',request)).status,200);
    const old=a.battle().battle_id;
    const interrupted=reason==='postponement' || reason==='maintenance';
    if (interrupted) {
        deterministic(t);
        assert.equal((await a.ready()).status,200);
        assert.equal((await a.move()).status,200);
    }
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    await sql("UPDATE room_ids SET world_id='1'");
    assert.equal((await a.start()).status,409);
    const saved=await sql('SELECT * FROM moving_passes');
    const suspend=()=>reason==='postponement' ? sql('UPDATE moving_events SET active_start=?',[at+600]) :
        sql('UPDATE moving_events SET maintenance=1');
    const reopen=()=>sql('UPDATE moving_events SET maintenance=0,active_start=?',[at-30]);
    if (reason==='teleport') await sql('UPDATE moving_matches SET teleport_at=? WHERE battle_id=?',[at,old]);
    else if (interrupted) {
        assert.ok(saved[0].remaining_hp>0 && saved[0].remaining_hp<a.battle().opponent.owned_morties[0].hp);
        await suspend();
    } else {
        await sql('UPDATE moving_events SET grace_start=?',[at]);
        assert.equal((await a.start()).status,409);
        await sql('UPDATE moving_events SET active_start=active_start-600');
        const [{stop_key}]=await sql('SELECT stop_key FROM moving_matches WHERE battle_id=?',[old]);
        assert.equal(stop_key,require('../lib/moving').stopKey(paid.body.update_data));
        await sql('UPDATE moving_matches SET stop_key=NULL WHERE battle_id=?',[old]);
        assert.equal((await a.start()).status,409);
        await sql('UPDATE moving_matches SET stop_key=? WHERE battle_id=?',[stop_key,old]);
    }
    if (interrupted) {
        const acquire=env.pool.getConnection.bind(env.pool);
        let reopened=false;
        t.mock.method(env.pool,'getConnection',async ()=>{
            const db=await acquire();
            const execute=db.execute.bind(db);
            t.mock.method(db,'execute',async (statement,...params)=>{
                const result=await execute(statement,...params);
                if (!reopened && statement.includes('moving.battle_id AS hunt_id')) {
                    reopened=true;
                    await reopen();
                }
                return result;
            });
            return db;
        });
        assert.equal((await a.start()).status,409);
        assert.equal(reopened,true);
        await suspend();
        await sql("CREATE TRIGGER reject_entry BEFORE INSERT ON asteroid_matches FOR EACH ROW SIGNAL SQLSTATE '45000'");
        try { assert.equal((await a.start()).status,500); }
        finally { await sql('DROP TRIGGER reject_entry'); }
        assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]),[{outcome:'ACTIVE'}]);
        assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[]);
        assert.deepEqual(await sql('SELECT * FROM moving_passes'),saved);
    }
    assert.equal((await a.start()).status,200);
    assert.deepEqual(await sql('SELECT * FROM moving_passes'),saved);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]),[{outcome:'ABANDONED'}]);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
    if (interrupted) {
        if (defeat) {
            // Android 2.41.0 disables raid retreat. Play through the knockout.
            for (let turn=0;turn<10;turn++) {
                assert.equal((await a.ready()).status,200);
                assert.equal((await a.move()).status,200);
                if (a.last('battle:turn-result').outcome==='LOSE') break;
            }
            assert.equal(a.last('battle:turn-result').outcome,'LOSE');
            const [lead]=(await a.call('session/player-details')).body.owned_morties;
            assert.equal(lead.hp,21);
            assert.equal(lead.owned_attacks[0].pp,12);
            const [{total_damage}]=await sql('SELECT total_damage FROM asteroid_events');
            assert.ok(total_damage>0);
            assert.deepEqual(await sql('SELECT SUM(credited) AS credited FROM asteroid_hits'),
                [{credited:String(total_damage)}]);
            assert.deepEqual(await sql('SELECT * FROM moving_passes'),saved);
        } else assert.equal((await a.move('RUN')).status,200);
        await reopen();
        await sql('UPDATE room_ids SET world_id=?',[String(paid.body.update_data.dimension)]);
        assert.equal((await buy()).body.shard_id,paid.body.shard_id);
        assert.equal((await a.call('moving-mortys/battle',request)).status,200);
        assert.equal(a.battle().opponent.owned_morties[0].hp,saved[0].remaining_hp);
        assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:3}]);
        assert.equal((await a.move('RUN')).status,200);
        assert.deepEqual(await sql('SELECT * FROM moving_passes'),saved);
        assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
    }
});

for (const first of ['shop','raid']) test('Great Serum shop and raid share the last two spaces, '+first+' first',async t=>{
    deterministic(t);
    const a=await trainer('First');
    const item_id='ItemGreatSerum';
    await sql('UPDATE users SET coins=500,level=4,xp=600,xp_lower=600,xp_upper=1000');
    await sql('UPDATE owned_morties SET hp=1');
    await sql('INSERT INTO owned_items SET ?',{player_id:a.player_id,item_id,quantity:8});
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.move()).status,200);
    assert.equal(a.last('battle:turn-result').outcome,'WIN');
    await rewardPhase();
    const buy=()=>a.call('session/buy-item',{item_id});
    const profile=async()=>(await a.call('session/player-details')).body;
    const pending=async()=>(await a.call('event/pendingRewards')).body.result;
    const snapshot=p=>[p.coins,p.coupons,p.owned_items.find(i=>i.item_id===item_id).quantity,
        p.owned_morties.filter(m=>m.morty_id==='MortyNoDinos').length];
    const before=await profile();
    assert.deepEqual(snapshot(before),[500,3,8,0]);

    // Hold the first transaction just before commit until the other request
    // has submitted its account lock. Both requests use real MariaDB writes.
    const staged=Promise.withResolvers(),queued=Promise.withResolvers();
    const timeout=setTimeout(()=>queued.resolve(false),10000);
    t.after(()=>clearTimeout(timeout));
    const source=first==='shop'?require('../lib/challenges'):require('../lib/grant');
    const key=first==='shop'?'commit':'commitPayout';
    const finish=source[key];
    t.mock.method(source,key,async (...args)=>{
        staged.resolve();
        await queued.promise;
        return finish(...args);
    },{times:1});
    const earlier=first==='shop'?buy():a.claim();
    await Promise.race([staged.promise,earlier.then(r=>assert.fail(JSON.stringify(r)))]);
    assert.deepEqual(snapshot(await profile()),snapshot(before));
    const acquire=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const execute=db.execute.bind(db);
        t.mock.method(db,'execute',(statement,...params)=>{
            const result=execute(statement,...params);
            if (/FROM users .*FOR UPDATE/i.test(statement)) queued.resolve(true);
            return result;
        });
        return db;
    },{times:1});
    const later=first==='shop'?a.claim():buy();
    later.then(()=>queued.resolve(false),()=>queued.resolve(false));
    const [success,rejected,overlap]=await Promise.all([earlier,later,queued.promise]);
    assert.equal(overlap,true,'second account lock submitted before the first commit');
    assert.equal(success.status,200);
    assert.equal(rejected.status,409);
    if (first==='shop') {
        assert.equal(rejected.body.error.code,'NOT_ENOUGH_SPACE');
        assert.deepEqual([success.body.coins,success.body.coupons,success.body.result.quantity],[0,3,9]);
        const saved=await profile();
        assert.deepEqual(snapshot(saved),[0,3,9,0]);
        assert.equal(saved.owned_items.length,1);
        assert.deepEqual(await sql("SELECT caught FROM mortydex WHERE morty_id='MortyNoDinos'"),[]);
        assert.equal((await sql('SELECT owned_row_id FROM morty_growth')).length,1);
        assert.equal((await pending()).length,1);
        assert.deepEqual(await sql('SELECT final_rank,grants FROM asteroid_players'),[{final_rank:1,grants:null}]);
        assert.deepEqual(await sql('SELECT * FROM ranked_payout_receipts'),[]);
        const healed=await a.call('session/use-item',{item_id,owned_morty_id:before.owned_morties[0].owned_morty_id});
        assert.equal(healed.status,200);
        assert.equal(healed.body.owned_items[0].quantity,8);
        assert.equal((await a.claim()).status,200);
    } else assert.equal(rejected.body.error.code,'ITEM_LIMIT');
    assert.deepEqual(await pending(),[]);
    assert.equal((await a.claim()).body.error.code,'ALREADY_CLAIMED');
    assert.deepEqual(snapshot(await profile()),[first==='shop'?2000:2500,39,10,1]);
    assert.equal((await sql('SELECT * FROM ranked_payout_receipts')).length,1);
    assert.deepEqual(await sql("SELECT caught FROM mortydex WHERE morty_id='MortyNoDinos'"),[{caught:'true'}]);
    assert.equal((await sql('SELECT owned_row_id FROM morty_growth')).length,2);
    assert.deepEqual(await sql('SELECT product,coins_spent FROM shop_receipts'),
        first==='shop'?[{product:item_id,coins_spent:500}]:[]);
});

test('raid pending list drops a reward expiring during rank settlement commit',async t=>{
    const owner=await trainer('LateRaid');
    await seedScore(owner,100);
    await rewardPhase();
    const end=Math.ceil(now/1000)+60;
    await sql('UPDATE asteroid_events SET ends_at=?',[end*1000]);
    const db=await env.pool.getConnection();
    const commit=db.commit.bind(db);
    t.mock.method(env.pool,'getConnection',async ()=>db,{times:1});
    t.mock.method(db,'release',()=>{});
    try {
        await db.query('SET timestamp=?',[end-1]);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            await db.query('SET timestamp=?',[end]);
        });
        const response=await owner.call('event/pendingRewards');
        assert.equal(response.status,200);
        assert.deepEqual(response.body.result,[]);
    } finally { db.destroy(); }
    assert.deepEqual(await sql('SELECT final_rank,grants FROM asteroid_players'),[{final_rank:1,grants:null}]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:0,coupons:3}]);
});

for (const miss of ['neither','player','boss'])
test('raid status chains credit direct hits and force one replacement, first miss by '+miss,async t=>{
    let missed=false;
    t.mock.method(require('node:crypto'),'randomInt',n=>{
        if (!missed && ((miss==='player' && n===16777216) || (miss==='boss' && n===1000000))) {
            missed=true;
            return n-1;
        }
        return Math.floor(n/2);
    });
    const owner=await trainer('Immune');
    const call=async (path,fields)=>{
        const result=await owner.call(path,fields);
        assert.equal(result.status,200,path+' '+JSON.stringify(result.body.error));
        return result.body;
    };
    await require('../tools/raid-status')(env.pool,owner.player_id,call,owner.last);
    const expected=miss==='neither'?2:3;
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:50-expected}]);
    const hits=await sql('SELECT credited FROM asteroid_hits');
    assert.equal(hits.length,expected);
    assert.equal(hits.filter(h=>h.credited===0).length,miss==='player'?1:0);
    assert.deepEqual(await sql('SELECT total_damage FROM asteroid_events'),
        [{total_damage:hits.reduce((sum,h)=>sum+h.credited,0)}]);
});

test('recorded zero AP restores a raid reserve that can switch and use Struggle',async t=>{
    deterministic(t);
    const a=await trainer('Repair');
    const [lead]=await sql('SELECT owned_morty_id FROM owned_morties');
    await sql('UPDATE owned_morties SET hp=1');
    const inputs=require('../lib/growth').initial('MortyBandanaJerry',()=>8);
    const fighter=require('../lib/wild-combat').generate('MortyBandanaJerry','Normal',5,inputs);
    fighter.owned_attacks.find(m=>m.attack_id==='AttackFanArt').pp=0;
    const {row,id}=await require('../lib/store-morty')(env.pool,a,fighter,inputs);
    const owned_morty_id=row.owned_morty_id;
    const edit=attack_ids=>a.call('session/owned_morties/learn-attacks',{owned_morties:[{owned_morty_id,attack_ids}]});
    assert.equal((await edit(['AttackSoCold'])).status,200);
    await sql("UPDATE owned_morties SET attacks_array='[]' WHERE id=?",[id]);
    assert.equal((await edit(['AttackSoCold'])).status,409);
    const restored=await edit([null,'AttackFanArt']);
    assert.equal(restored.status,200);
    const slots=[{attack_id:'AttackFanArt',pp:0,pp_stat:5,position:1}];
    assert.deepEqual(restored.body.owned_morties[0].owned_attacks,slots);
    assert.equal((await a.call('session/deck/edit',{deck_id:0,
        owned_morty_ids:[lead.owned_morty_id,owned_morty_id]})).status,200);
    assert.equal((await a.start()).status,200);
    assert.equal((await edit(['AttackSoCold'])).status,409);
    await a.ready();
    assert.equal((await a.move()).status,200);
    assert.equal(a.last('battle:turn-result').outcome,'FORCE_SWITCH');
    await a.ready();
    assert.equal((await a.move('SWITCH',owned_morty_id)).status,200);
    const equipped=async()=>JSON.parse((await sql('SELECT attacks_array FROM owned_morties WHERE id=?',[id]))[0].attacks_array);
    assert.deepEqual(await equipped(),slots);
    await a.ready();
    assert.equal((await a.call('session/battle/move',{battle_id:a.battle().battle_id,
        owned_morty_id,type:'ATTACK',move_id:'AttackStruggle'})).status,200);
    assert.equal(a.last('battle:turn-result').turn_datas[0].attack_id,'AttackStruggle');
    assert.equal(a.last('battle:turn-result').outcome,'LOSE');
    assert.deepEqual(await equipped(),[{...slots[0],pp:5}]);
    assert.deepEqual(await sql('SELECT hp FROM owned_morties WHERE hp<>hp_stat'),[]);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
});

for (const action of ['deck/edit','heal','use-item','owned_morties/learn-attacks','owned_morties/absorb',
    'owned_morties/attempt-release-multiple','owned_morties/release-multiple'])
test('event reservation protects '+action+' across worker loss',async ()=>{
    const a=await trainer('Red');
    const [user]=await sql('SELECT * FROM users');
    const [{owned_morty_id,attacks_array}]=await sql('SELECT * FROM owned_morties');
    const attack_ids=Array(4).fill(null);
    for (const move of JSON.parse(attacks_array)) attack_ids[move.position]=move.attack_id;
    const extras=[];
    for (let i=0;i<2;i++) {
        const inputs=require('../lib/growth').initial('MortyScruffy');
        const enemy=require('../lib/wild-combat').generate('MortyScruffy','Normal',8,inputs);
        const {row}=await require('../lib/store-morty')(env.pool,user,enemy,inputs);
        extras.push(row.owned_morty_id);
    }
    await sql('UPDATE owned_morties SET hp=hp-1 WHERE owned_morty_id=?',[owned_morty_id]);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemSerum',1)",[a.player_id]);
    const fields={
        'deck/edit':{deck_id:user.active_deck_id,owned_morty_ids:[extras[0]]},
        'use-item':{owned_morty_id,item_id:'ItemSerum'},
        'owned_morties/learn-attacks':{morty_labs:false,owned_morties:[{owned_morty_id,attack_ids}]},
        'owned_morties/absorb':{owned_morty_id:extras[0],absorb_owned_morty_ids:[extras[1]]}
    }[action] ?? {owned_morty_ids:[extras[1]]};
    const write=()=>a.call('session/'+action,fields);
    assert.equal((await a.start()).status,200);
    const old=a.battle().battle_id;
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    const snapshot=()=>Promise.all(['owned_morties','decks','owned_items','wild_encounters','asteroid_players']
        .map(table=>sql('SELECT * FROM '+table)));
    const before=await snapshot(), count=a.events.length;
    assert.equal((await write()).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.equal(a.events.length,count);
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health]);
    assert.equal((await write()).status,200);
    assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits:49}]);
});

test('heal sees a shared defeat committed between session lookup and the account lock',async t=>{
    const a=await trainer('Red');
    await sql('UPDATE owned_morties SET hp=1');
    assert.equal((await a.start()).status,200);
    const old=a.battle().battle_id;
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    const acquire=env.pool.getConnection.bind(env.pool);
    let defeated=false;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const execute=db.execute.bind(db);
        t.mock.method(db,'execute',async (statement,...params)=>{
            if (!defeated && /FROM users .*FOR UPDATE/i.test(statement)) {
                await sql('UPDATE asteroid_events SET total_damage=?',[raid.health]);
                defeated=true;
            }
            return execute(statement,...params);
        });
        return db;
    });
    const healed=await a.call('session/heal');
    assert.equal(defeated,true);
    assert.equal(healed.status,200);
    const [{hp,hp_stat}]=await sql('SELECT hp,hp_stat FROM owned_morties');
    assert.equal(hp,hp_stat);
});

test('delayed raid payout follows shop stock and coupon debits without replacing the stored Morty',async t=>{
    deterministic(t);
    const a=await trainer('First');
    await sql('UPDATE users SET coins=500,level=4,xp=600,xp_lower=600,xp_upper=1000');
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health-1]);
    assert.equal((await a.start()).status,200);
    assert.equal((await a.ready()).status,200);
    assert.equal((await a.move()).status,200);
    await rewardPhase();
    const replies=[];
    require('./commit-fault').afterPayout(t,async ()=>{
        for (const item_id of ['ItemGreatSerum','ItemShinyPotion']) replies.push(await a.call('session/buy-item',{item_id}));
    },true);
    const paid=await a.claim();
    assert.deepEqual(replies.map(r=>r.status),[200,200]);
    assert.equal(paid.status,200);
    const [{grants}]=await sql('SELECT grants FROM asteroid_players');
    const original=typeof grants==='string'?JSON.parse(grants):grants;
    const profile=(await a.call('session/player-details')).body;
    const expected=original.map((r,index)=>{
        if (original.slice(index+1).some(next=>next.type===r.type && next.item_id===r.item_id)) return r;
        if (r.type==='COIN') return {...r,quantity:profile.coins};
        if (r.type==='COUPON') return {...r,quantity:profile.coupons};
        if (r.type==='ITEM') return {...r,quantity:profile.owned_items.find(i=>i.item_id===r.item_id).quantity};
        return r;
    });
    assert.notDeepEqual(expected,original);
    assert.deepEqual(paid.body.result,expected);
    assert.equal(profile.owned_morties.filter(m=>m.morty_id==='MortyNoDinos').length,1);
    assert.equal((await a.claim()).status,409);
});
