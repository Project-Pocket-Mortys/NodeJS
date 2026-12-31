'use strict';
const assert = require('node:assert/strict');
const {clock} = require('../lib/arena');
const {eventId,health} = require('../lib/raid');

// Only run after the launcher's retreat checks, on its disposable database.
async function settle(pool,{session_id,player_id},post,read,reconnect,peer,peerRead,huntRoot) {
    const call = (path,fields={},expected=200)=>post('/'+path,{session_id,...fields},expected);
    const profile = ()=>call('session/player-details');
    const initial = await profile();
    const join = world_id=>call('session/join-room',{world_id:String(world_id)});
    const before = new Map(initial.owned_items.map(item=>[item.item_id,item.quantity]));
    const [pit] = (await call('arena/events/list')).events;
    const arena = {event_id:pit.event_id};
    const raid = {event_id:eventId};
    const hunt = await call('moving-mortys/events/list',{player_id});
    assert.equal(hunt.event_data[0].reward_morty_id,huntRoot);
    const huntRequest = {event_id:hunt.update_data.event_id,player_id};
    const rewards = [];
    const deck = initial.decks.find(d=>d.deck_id===initial.active_deck_id);
    const [lead] = deck.owned_morty_ids;
    const reserve = await require('./hunt-families').reserve(pool,player_id,huntRoot,deck.deck_id,lead,call);
    let switches=0;
    const passState = async ()=>{
        const [[pass]] = await pool.execute('SELECT remaining_hp,variant,reward_json FROM moving_passes WHERE shard_id=?',
            [hunt.update_data.shard_id]);
        return pass;
    };
    let pass = await passState();


    // Use the registered starter, actual attack rolls and the normal ready window on each turn.
    async function fight(path,request,mode,item=false) {
        await call(path,request);
        const {battle_id,battle_type,player,opponent} = await read('battle:start');
        assert.equal(battle_type,mode);
        assert.equal(player.active_owned_morty,lead);
        if (mode==='PvMM') {
            const [enemy] = opponent.owned_morties;
            assert.equal(enemy.morty_id,huntRoot);
            assert.deepEqual([enemy.hp,enemy.variant],[pass.remaining_hp,pass.variant]);
        }
        const move = {battle_id,owned_morty_id:player.active_owned_morty,type:item?'ITEM':'ATTACK',
            move_id:item?'ItemMrMeeseek':'AttackOutburst'};
        for (let i=0;i<20;i++) {
            await call('session/battle/ready',{battle_id});
            await call('session/battle/move',move);
            const turn = await read('battle:turn-result');
            assert.equal(turn.battle_id,battle_id);
            if (turn.outcome==='FORCE_SWITCH') {
                assert.ok(mode==='PvMM' && reserve && move.owned_morty_id===lead);
                await call('session/battle/ready',{battle_id});
                await call('session/battle/move',{...move,type:'SWITCH',move_id:reserve});
                const swapped=await read('battle:turn-result');
                assert.equal(swapped.battle_id,battle_id);
                assert.equal(swapped.outcome,'CONTINUE');
                assert.equal(swapped.player_datas.player.active_owned_morty,reserve);
                move.owned_morty_id=reserve;
                ++switches;
                continue;
            }
            if (turn.outcome==='CONTINUE') continue;
            await call('session/battle/move',move,404);
            assert.ok(['WIN','LOSE'].includes(turn.outcome),turn.outcome);
            return turn;
        }
        assert.fail('Event battle exceeded starter turn limit');
    }

    await join(hunt.update_data.dimension);
    for (let attempt=1;attempt<=12;attempt++) {
        if (attempt===1) await call('session/heal');
        const turn = await fight('moving-mortys/battle',huntRequest,'PvMM');
        const saved = await passState();
        assert.ok(saved.remaining_hp<=pass.remaining_hp);
        pass = saved;
        if (turn.outcome==='LOSE') {
            assert.ok(pass.remaining_hp>0);
            assert.equal(pass.reward_json,null);
            const recovered=await profile();
            for (const id of [lead,reserve].filter(Boolean)) {
                const member=recovered.owned_morties.find(m=>m.owned_morty_id===id);
                assert.equal(member.hp,member.hp_stat);
                assert.ok(member.owned_attacks.every(a=>a.pp===a.pp_stat));
            }
            continue;
        }
        assert.equal(pass.remaining_hp,0);
        assert.ok(pass.reward_json);
        const [reward] = turn.player_datas.player.rewards;
        assert.equal(reward.morty_id,huntRoot);
        assert.deepEqual(await read('moving-mortys:claimed-reward'),{});
        rewards.push(reward);
        console.log('Verified full-health Moving Mortys victory after',attempt,'attempts');
        break;
    }
    assert.equal(rewards.length,1,'No Moving Mortys reward after retries');
    assert.equal((await call('moving-mortys/events/list',{player_id})).update_data.has_claimed_reward,true);
    await call('moving-mortys/battle',huntRequest,409);
    await call('session/heal');
    if (reserve) {
        await call('session/deck/edit',{deck_id:deck.deck_id,owned_morty_ids:deck.owned_morty_ids});
        const restored=await profile();
        assert.deepEqual(restored.decks,initial.decks);
        const member=restored.owned_morties.find(m=>m.owned_morty_id===reserve);
        assert.equal(member.hp,member.hp_stat);
        console.log('Restored the original deck after',switches,'forced hunt switches');
    }
    await join(1);
    const [stock] = await pool.execute("UPDATE owned_items SET quantity=1 WHERE player_id=? AND item_id='ItemMrMeeseek'",[player_id]);
    if (!stock.affectedRows) await pool.execute("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[player_id]);
    const victory = await fight('arena/battle/bot',{...arena,use_energy:true,is_tutorial:false},'PvA',true);
    assert.equal(victory.outcome,'WIN');
    const gained = victory.player_datas.player.player_xp_datas.xp_earned;
    assert.ok(gained>0);
    const [leader] = (await call('arena/scores/list',arena)).results;
    assert.deepEqual([leader.score,leader.rank_id,leader.is_player],[25,1,true]);
    assert.equal((await call('arena/energy/fetch',arena)).energy_amount,3);

    // Represent the damage already dealt by the rest of the shard.
    const [prepared] = await pool.execute('UPDATE asteroid_events SET total_damage=? WHERE event_id=? AND total_damage=0',
        [health-1,eventId]);
    assert.equal(prepared.affectedRows,1);
    // The neighbor enters but has no hit receipt when the shard dies.
    const neighbor = (path,fields={},expected=200)=>post('/'+path,{session_id:peer.session_id,...fields},expected);
    await neighbor('session/join-room',{world_id:'1'});
    const peerBefore = await neighbor('session/player-details');
    await neighbor('session/battle-boss',{raid_boss_id:'killer_asteroid',currency:'permits'});
    const waiting = await peerRead('battle:start');
    assert.equal(waiting.battle_type,'PvRB');
    assert.equal(waiting.player.player_id,peer.player_id);
    await neighbor('session/battle/ready',{battle_id:waiting.battle_id});
    // Outburst can miss and a counter can knock out the starter. Each new entry costs a permit.
    let hit;
    for (let attempt=1;attempt<=5;attempt++) {
        if (attempt>1) await call('session/heal');
        hit = await fight('session/battle-boss',{raid_boss_id:'killer_asteroid',currency:'permits'},'PvRB');
        assert.equal((await profile()).permits,initial.permits-attempt);
        if (hit.outcome==='WIN') break;
    }
    assert.equal(hit.outcome,'WIN');
    const interrupted = await peerRead('battle:turn-result');
    assert.deepEqual([interrupted.battle_id,interrupted.outcome],[waiting.battle_id,'ABANDONED']);
    await neighbor('session/battle/move',{battle_id:waiting.battle_id,type:'RUN'},404);
    const peerAfter = await neighbor('session/player-details');
    assert.equal(peerAfter.permits,peerBefore.permits-1);
    assert.deepEqual(peerAfter.owned_morties,peerBefore.owned_morties);
    const scores = (await call('shard/scores',{range:6})).results;
    assert.equal(scores.length,1);
    assert.deepEqual([scores[0].score,scores[0].is_player],[1,true]);
    const claimPit = status=>call('arena/rewards/claim',arena,status);
    const claimRaid = status=>call('event/claimRewards',raid,status);
    for (const claim of [claimPit,claimRaid]) assert.equal((await claim(409)).error.code,'NO_REWARDS_PENDING');

    // Advance only the disposable schedules, never the process or system clock.
    const now = await clock(pool);
    await pool.execute('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=? WHERE event_id=?',
        [now,now,now,pit.event_id]);
    await pool.execute('UPDATE asteroid_events SET closes_at=?,cleanup_at=?,rewards_at=? WHERE event_id=?',
        [now,now,now,eventId]);
    const pendingPit = async ()=>(await call('arena/rewards/pending/list')).result;
    const pendingRaid = async ()=>(await call('event/pendingRewards')).result;
    const [pendingSeason] = await pendingPit();
    assert.equal(pendingSeason.rank,1);
    assert.equal(pendingSeason.event_data.current_phase,'COOLDOWN');
    const [[season]] = await pool.execute('SELECT ends_at FROM pit_events WHERE event_id=?',[pit.event_id]);
    assert.equal(Date.parse(pendingSeason.event_data.data_time)+pendingSeason.event_data.phase_time_remaining,season.ends_at);
    const [pendingBoss] = await pendingRaid();
    assert.equal(pendingBoss.did_win.did_win,true);
    assert.equal(pendingBoss.event_data.current_state,'reward');
    const [[asteroid]] = await pool.execute('SELECT ends_at FROM asteroid_events WHERE event_id=?',[eventId]);
    assert.equal(Date.parse(pendingBoss.event_data.event_state_next_timestamp),asteroid.ends_at);
    for (const path of ['/arena/rewards/pending/list','/event/pendingRewards']) {
        assert.deepEqual((await post(path,{session_id:peer.session_id})).result,[]);
    }
    assert.equal((await neighbor('event/claimRewards',raid,409)).error.code,'NO_REWARDS_PENDING');
    console.log('Verified interrupted raid entry, one permit spent and no payout without a hit');
    if (require('../lib/runtime').levelSeedFixture) {
        await clearSeedStacks(pool,player_id,call,profile,claimPit,pendingPit,reconnect);
    }
    const tier = (await claimPit()).result;
    assert.equal(tier.length,6);
    // Spend the Pit payout in the ordinary shop. The first raid tier grants two rocks.
    const rock = 'ItemPlutonicRock';
    assert.equal(before.get(rock)??0,0);

    for (let quantity=1;quantity<=9;quantity++) {
        const purchase = await call('session/buy-item',{item_id:rock});
        assert.equal(purchase.result.quantity,quantity);
        assert.equal(purchase.coins,initial.coins+12500-200*quantity);
    }
    const blocked = await profile();
    assert.equal((await claimRaid(409)).error.code,'NOT_ENOUGH_SPACE');
    await reconnect();
    const reloaded = await profile();
    for (const key of ['owned_morties','owned_items','coins','coupons','permits']) {
        assert.deepEqual(reloaded[key],blocked[key],key);
    }
    assert.equal((await pendingRaid()).length,1);
    const use = await call('session/use-item',{owned_morty_id:lead,item_id:rock});
    assert.equal(use.owned_items[0].quantity,8);
    before.set(rock,8);

    await require('./fill-storage').fillStorage(pool,player_id);
    const full = await profile();
    assert.equal(full.owned_morties.length,350);
    assert.equal((await claimRaid(409)).error.code,'NOT_ENOUGH_SPACE');
    await reconnect();
    assert.deepEqual(await profile(),full);
    assert.equal((await pendingRaid()).length,1);
    const expansion = await call('session/morty/slots/buy');
    assert.deepEqual(expansion,{morty_slots:450,coupons:full.coupons-5});
    const bracket = (await claimRaid()).result;
    assert.equal(bracket.length,12);
    for (const claim of [claimPit,claimRaid]) assert.equal((await claim(409)).error.code,'ALREADY_CLAIMED');
    assert.deepEqual(await pendingPit(),[]);
    assert.deepEqual(await pendingRaid(),[]);
    const bossReward = bracket.find(r=>r.type==='MORTY');
    assert.deepEqual([bossReward.morty_id,bossReward.variant],['MortyNoDinos','Normal']);
    rewards.push(bossReward);
    const saved = await profile();
    assert.deepEqual([saved.coins,saved.coupons,saved.xp],[initial.coins+12500-1800+2000,initial.coupons-5+36,initial.xp+gained]);
    assert.deepEqual(saved.decks,initial.decks);
    assert.deepEqual([saved.morty_slots,saved.owned_morties.length],[450,351]);
    const grantId = bossReward.owned_morty.owned_morty_id;
    assert.deepEqual(saved.owned_morties.filter(m=>m.owned_morty_id!==grantId),full.owned_morties);
    assert.deepEqual(saved.owned_morties.find(m=>m.owned_morty_id===grantId),bossReward.owned_morty);
    for (const reward of rewards) {
        assert.deepEqual([reward.amount,reward.amount_received],[1,1]);
        assert.equal(reward.added_to_active_deck,false);
        const owned = saved.owned_morties.find(m=>m.owned_morty_id===reward.owned_morty.owned_morty_id);
        assert.deepEqual([owned.morty_id,owned.level,owned.variant],[reward.morty_id,5,reward.variant]);
    }
    const totals = {};
    for (const item of [...tier,...bracket].filter(r=>r.type==='ITEM')) {
        assert.equal(item.amount_received,item.amount);
        totals[item.item_id] = (totals[item.item_id]??0)+item.amount_received;
        const quantity = (before.get(item.item_id)??0)+item.amount_received;
        assert.equal(item.quantity,quantity);
        before.set(item.item_id,quantity);
    }
    assert.deepEqual(totals,{ItemFullRecover:3,ItemPureSerum:2,ItemHalzinger:3,ItemPureHalzinger:1,
        ItemMegaSeedLevelUp:5,ItemPlutonicRock:2,ItemMortyChip:7,ItemMegaSeedSpeed:1,ItemMegaSeedDefence:1,
        ItemMegaSeedAttack:1,ItemGreatSerum:2});
    const after = new Map(saved.owned_items.map(item=>[item.item_id,item.quantity]));
    for (const [id,n] of before) assert.equal(after.get(id)??0,n,id);
    assert.equal(after.get('ItemMrMeeseek')??0,0);
    assert.equal(after.get(rock),10);
    const current = await reconnect();
    const ending = await current('arena:event-started');
    assert.deepEqual([ending.event_id,ending.current_phase],[pit.event_id,'COOLDOWN']);
    // A corrected schedule cannot reopen a paid ladder. Both clients must see the same lockout.
    const correction = await clock(pool);
    await pool.execute('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=? WHERE event_id=?',
        [correction+60000,correction+90000,correction+120000,pit.event_id]);
    const frozen = await current('arena:event-phase-change');
    assert.deepEqual([frozen.event_id,frozen.current_phase],[pit.event_id,'GRACE_KICKOUT']);
    assert.equal(frozen.phase_time_remaining,frozen.reward_time_remaining);
    for (const id of [session_id,peer.session_id]) {
        const [event] = (await call('arena/events/list',{session_id:id})).events;
        assert.deepEqual([event.event_id,event.current_phase],[pit.event_id,'GRACE_KICKOUT']);
    }
    assert.equal((await call('arena/battle/bot',{...arena,use_energy:true,is_tutorial:false},409)).error.code,'ARENA_NOT_ACTIVE');
    assert.deepEqual(await pendingPit(),[]);
    const next = {event_id:require('node:crypto').randomUUID()};
    const at = await clock(pool);
    await pool.execute('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?,ends_at=? WHERE event_id=?',
        [now,now,now,at,pit.event_id]);
    await pool.query('INSERT INTO pit_events SET ?',{...next,visible_at:at,starts_at:at,closes_at:at+3600000,
        kickout_at:at+3700000,rewards_at:at+3800000,ends_at:at+3900000});
    const ended = await current('arena:event-phase-change');
    const started = await current('arena:event-started');
    assert.deepEqual([ended.event_id,ended.current_phase,started.event_id,started.current_phase],
        [pit.event_id,'ENDED',next.event_id,'ACTIVE']);
    for (const id of [session_id,peer.session_id]) {
        const request = {...next,session_id:id};
        assert.deepEqual((await call('arena/events/list',request)).events.map(e=>e.event_id),[next.event_id]);
        assert.equal((await call('arena/energy/fetch',request)).energy_amount,5);
        assert.equal((await call('arena/scores/list',request,404)).error.code,'ARENA_UNREGISTERED_PLAYER_ERROR');
    }
    await claimPit(404);
    assert.deepEqual(await pendingPit(),[]);
    await verifyRaidRollover(pool,call,reconnect,peer);
    await require('./raid-status')(pool,player_id,call,await reconnect());
    const refreshed = await reconnect();
    assert.equal((await refreshed('arena:event-started')).event_id,next.event_id);
    const paid = await verifyPitPayments(pool,call,refreshed,reconnect,next,saved,peer);
    await verifyHardcorePass(pool,call,paid.read,reconnect,hunt.update_data,paid.profile,player_id,huntRoot);
    console.log('Verified frozen Fight Pit schedule, rollover, fresh energy and standings, expired claim and reconnect');
    console.log('Verified raid retry after clearing a full item stack and expanding 350 occupied slots to 450');
    console.log('Verified Pit and raid victories, claims, repeats, XP, wallet, inventory and both storage grants');
}

// Test a full bag without deleting paid items to unblock the ladder. Consume
// every seeded item so later checks can distinguish the actual event grants.
async function clearSeedStacks(pool,player_id,call,profile,claim,pending,reconnect) {
    const item_id='ItemMegaSeedLevelUp';
    const ingredients=['ItemMegaSeedAttack','ItemMegaSeedDefence','ItemMegaSeedSpeed'];
    const ids=[item_id,...ingredients];
    const prior=await profile();
    assert.ok(!prior.owned_items.some(item=>ids.includes(item.item_id)));
    const inputs=require('../lib/growth').initial('MortyDefault');
    const member=require('../lib/wild-combat').generate('MortyDefault','Normal',5,inputs);
    const {row}=await require('../lib/store-morty')(pool,{player_id},member,inputs);
    const {owned_morty_id}=row;
    await pool.query('INSERT INTO owned_items (player_id,item_id,quantity) VALUES ?',
        [ids.map(id=>[player_id,id,10])]);
    const craft=status=>call('session/recipe/use',{recipe_id:'RecipeMegaSeedLevelUp'},status);
    const full=await profile();
    await craft(409);
    for (let n=0;n<20;n++) {
        if (n===0 || n===14) {
            const snapshot=n===0?full:await profile();
            assert.equal((await claim(409)).error.code,'FAILED');
            assert.deepEqual(await profile(),snapshot);
            assert.equal((await pending())[0].rank,1);
        }
        const result=await call('session/use-item',{owned_morty_id,item_id});
        const [updated]=result.owned_morties;
        assert.deepEqual([updated.level,updated.xp],[6+n,(6+n)**3]);
        assert.deepEqual(result.owned_items,[{item_id,quantity:n<10?9:19-n}]);
        if (n<10) assert.equal((await craft(200)).result.quantity,10);
    }
    await reconnect();
    const saved=await profile();
    assert.deepEqual(saved.decks,prior.decks);
    assert.deepEqual([saved.coins,saved.coupons],[prior.coins,prior.coupons]);
    for (const id of ids) assert.equal(saved.owned_items.find(item=>item.item_id===id)?.quantity??0,0);
    assert.equal(saved.owned_morties.find(m=>m.owned_morty_id===owned_morty_id).level,25);
    assert.equal((await pending())[0].rank,1);
    console.log('Verified pending Fight Pit rank across four full seed stacks, ten crafts, twenty levels and reconnect');
}

async function verifyRaidRollover(pool,call,reconnect,peer) {
    const read = await reconnect();
    const changed = 'shard:raid-boss-state-changed';
    assert.equal((await read(changed)).raid_event_id,eventId);
    const now = await clock(pool);
    const next = 'RaidBossKillerAsteroid_2026';
    const shard = require('node:crypto').randomUUID();
    await pool.execute('UPDATE asteroid_events SET ends_at=? WHERE event_id=?',[now,eventId]);
    await pool.query('INSERT INTO asteroid_events SET ?',{event_id:next,shard_id:shard,visible_at:now,starts_at:now,
        closes_at:now+3600000,cleanup_at:now+3900000,rewards_at:now+3960000,ends_at:now+7560000});
    assert.equal((await read('shard:raid-boss-removed')).raid_event_id,eventId);
    const current = await read(changed);
    assert.deepEqual([current.raid_event_id,current.shard_id,current.current_health],[next,shard,health]);
    assert.equal((await call('event/claimRewards',{event_id:eventId},409)).error.code,'NO_REWARDS_PENDING');
    assert.deepEqual((await call('event/pendingRewards')).result,[]);
    assert.deepEqual(await call('shard/scores',{range:6}),{event_id:next,results:[]});
    assert.equal((await call('session/player-details')).permits,50);
    assert.equal((await call('session/player-details',{session_id:peer.session_id})).permits,50);
    console.log('Verified second raid shard, reset permits, empty scores and rejected old claim');
}

// Drive the second season using the actual energy and wallet from settlement.
async function verifyPitPayments(pool,call,read,reconnect,event,saved,peer) {
    const enter = (use_energy,status=200)=>call('arena/battle/bot',
        {...event,use_energy,is_tutorial:true},status);
    const energy = async fields=>(await call('arena/energy/fetch',{...event,...fields})).energy_amount;
    await enter(false,409);
    for (const remaining of [5,4,3,2,1,0]) {
        const receipt = await enter(true);
        assert.deepEqual([receipt.energy,receipt.used_energy],[remaining,remaining!==5]);
        const start = await read('battle:start');
        assert.equal(start.battle_type,'PvA');
        await call('session/battle/move',{battle_id:start.battle_id,type:'RUN',
            owned_morty_id:start.player.active_owned_morty});
        const result = await read('battle:turn-result');
        assert.deepEqual([result.battle_id,result.outcome],[start.battle_id,'RUN']);
    }
    assert.equal(await energy(),0);
    assert.equal((await enter(true,409)).error.code,'NOT_ENOUGH_ENERGY');
    assert.equal((await call('session/player-details')).coupons,saved.coupons);
    const receipt = await enter(false);
    assert.deepEqual([receipt.energy,receipt.used_energy],[0,false]);
    const start = await read('battle:start');
    assert.equal(start.battle_type,'PvA');
    assert.ok(!Object.hasOwn(start.player,'coupons'));
    await enter(false,409);
    await read.disconnect();
    const fresh = await reconnect();
    assert.equal((await fresh('arena:event-started')).event_id,event.event_id);
    await call('session/battle/ready',{battle_id:start.battle_id},404);
    const profile = await call('session/player-details');
    assert.deepEqual([profile.coins,profile.coupons],[saved.coins,saved.coupons-2]);
    assert.equal(await energy(),0);
    assert.equal(await energy({session_id:peer.session_id}),5);
    const [rows] = await pool.execute('SELECT payment,score_after FROM pit_matches WHERE event_id=?',[event.event_id]);
    assert.deepEqual(rows.map(row=>row.payment).sort(),['COUPONS',...Array(5).fill('ENERGY'),'TUTORIAL']);
    assert.ok(rows.every(row=>row.score_after===(row.payment==='COUPONS'?null:0)));
    console.log('Verified one free Pit tutorial, five energy debits and one paid entry retained after disconnect');
    return {read:fresh,profile};
}

// Close the completed easy hunt and spend only coupons already in the settled profile.
async function verifyHardcorePass(pool,call,read,reconnect,previous,saved,player_id,huntRoot) {
    const now = Math.floor(await clock(pool)/1000);
    const calendar = require('./hunt-calendar');
    const config = {start:new Date(now*1000).toISOString().replace('.000Z','Z'),
        activeMinutes:60,graceMinutes:60,intervalMinutes:120,count:2,rewards:[huntRoot,'MortyBaby']};
    const [current,upcoming] = calendar.plan(config);
    const next = {event_id:current.event_id,player_id};
    assert.equal((await read('moving-mortys:active')).event_id,previous.event_id);
    // The new stream restores the completed Easy pass before the next hunt.
    // Verify that private status separately from the first Hardcore waypoint.
    const completed = await read('moving-mortys:post-teleport');
    assert.equal(completed.event_id,previous.event_id);
    assert.equal(completed.shard_id,previous.shard_id);
    assert.equal(completed.has_claimed_reward,true);
    assert.deepEqual(completed,(await call('moving-mortys/events/list',{player_id})).update_data);
    await pool.execute('UPDATE moving_events SET grace_start=?,event_end=? WHERE event_id=?',[now,now,previous.event_id]);
    assert.deepEqual(await calendar.install(pool,config),{inserted:2,unchanged:0});
    assert.deepEqual(await calendar.install(pool,config),{inserted:0,unchanged:2});
    const listing = await call('moving-mortys/events/list',{player_id});
    assert.equal(listing.next_event_active,new Date(upcoming.active_start*1000).toISOString());
    assert.equal(listing.update_data,null);
    console.log('Verified repeatable Moving Mortys calendar and next event after victory');
    assert.equal((await read('moving-mortys:end')).event_id,previous.event_id);
    const event = await read('moving-mortys:active');
    assert.equal(event.event_id,next.event_id);
    assert.equal(event.hard_mode.cost_of_entry,5);
    const purchase = ()=>call('moving-mortys/purchase-pass',{...next,mode_id:event.hard_mode.mode_id});
    const paid = await purchase();
    assert.deepEqual([paid.coins,paid.coupons],[saved.coins,saved.coupons-5]);
    assert.notEqual(paid.shard_id,previous.shard_id);
    const firstLocation = await read('moving-mortys:post-teleport');
    assert.deepEqual(firstLocation,paid.update_data);
    const location = firstLocation;
    await call('session/join-room',{world_id:String(location.dimension)});
    await call('moving-mortys/battle',next);
    const first = await read('battle:start');
    const [enemy] = first.opponent.owned_morties;
    assert.equal(enemy.morty_id,huntRoot);
    assert.deepEqual([enemy.level,enemy.variant,enemy.hp],[100,'Pulsing',enemy.hp_stat]);
    await read.disconnect();
    const fresh = await reconnect();
    assert.deepEqual(await fresh('moving-mortys:post-teleport'),location);
    await call('session/battle/ready',{battle_id:first.battle_id},404);
    await call('session/join-room',{world_id:'1'});
    assert.deepEqual(await purchase(),{...paid,update_data:location});
    await call('session/join-room',{world_id:String(location.dimension)});
    await call('moving-mortys/battle',next);
    const retry = await fresh('battle:start');
    assert.notEqual(retry.battle_id,first.battle_id);
    assert.deepEqual(retry.opponent.owned_morties,[enemy]);
    // Advance whole hardcore rotations until the same dimension has a different tile.
    // Publish one calendar edit so the poll cannot observe an intermediate location.
    const db = await pool.getConnection();
    let relocated;
    try {
        await db.beginTransaction();
        const [[user]] = await db.execute('SELECT id FROM users WHERE player_id=?',[player_id]);
        for (let attempt=0;attempt<20;attempt++) {
            await db.execute('UPDATE moving_events SET active_start=active_start-2400 WHERE event_id=?',[next.event_id]);
            const {list} = await require('../lib/moving').state(db,user.id);
            relocated = list.update_data;
            if (relocated.location.x!==location.location.x || relocated.location.z!==location.location.z) break;
        }
        assert.notDeepEqual(relocated.location,location.location);
        assert.deepEqual([relocated.dimension,relocated.timestamp],[location.dimension,location.timestamp]);
        await db.commit();
    } catch (error) {
        await db.rollback();
        throw error;
    } finally { db.release(); }
    const abandoned = await fresh('battle:turn-result');
    assert.deepEqual([abandoned.battle_id,abandoned.outcome],[retry.battle_id,'ABANDONED']);
    assert.deepEqual(await fresh('moving-mortys:post-teleport'),relocated);
    await call('session/battle/ready',{battle_id:retry.battle_id},404);
    await call('moving-mortys/battle',next);
    const resumed = await fresh('battle:start');
    assert.deepEqual(resumed.opponent.owned_morties,[enemy]);
    await call('session/battle/move',{battle_id:resumed.battle_id,type:'RUN',owned_morty_id:resumed.player.active_owned_morty});
    assert.equal((await fresh('battle:turn-result')).outcome,'RUN');
    const profile = await call('session/player-details');
    assert.deepEqual([profile.coins,profile.coupons],[saved.coins,saved.coupons-5]);
    assert.deepEqual(profile.owned_morties,saved.owned_morties);
    console.log('Verified raid-funded hardcore entry, disconnect, same-world teleport, restored opponent and single five-coupon debit');
}
module.exports = {settle};
