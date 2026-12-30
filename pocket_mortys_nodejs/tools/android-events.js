'use strict';
const {randomUUID} = require('node:crypto');
const assert = require('node:assert/strict');
const {clock} = require('../lib/arena');
const {eventId} = require('../lib/raid');

// Only invoked after the Android launcher creates its own empty tmpfs database.
async function prepare(pool,root='MortyBacterium') {
    // Registration needs the funds before login. Asset loading and the terms
    // screen can take longer than the entire admission window.
    await pool.query('ALTER TABLE users ALTER COLUMN coins SET DEFAULT 1000, ALTER COLUMN coupons SET DEFAULT 5');
    console.log('Test accounts start with 1000 coins and 5 coupons. Events start at first valid login.');
    let start;
    return ()=>start ??= schedule(pool,root).catch(error=>{
        start=undefined;
        throw error;
    });
}

async function schedule(pool,root) {
    const db=await pool.getConnection();
    try {
        await db.beginTransaction();
        // A lost commit reply can leave all three calendars already saved.
        const [saved]=await db.execute('SELECT event_id FROM asteroid_events WHERE event_id=?',[eventId]);
        if (!saved.length) await insertCalendars(db,root);
        await db.commit();
    } catch (error) {
        db.destroy();
        throw error;
    }
    db.release();
    console.log('Three isolated events active for one hour. Hunt reward',root);
}

async function insertCalendars(db,root) {
    const now = await clock(db);
    const seconds = Math.floor(now/1000);
    const dates = {visible_at:now,starts_at:now,closes_at:now+3600000,
        rewards_at:now+3960000,ends_at:now+7560000};
    await db.query('INSERT INTO pit_events SET ?',{event_id:randomUUID(),...dates,kickout_at:now+3900000});
    await db.query('INSERT INTO asteroid_events SET ?',{event_id:eventId,shard_id:randomUUID(),
        ...dates,cleanup_at:now+3900000});
    await db.query('INSERT INTO moving_events SET ?',{event_id:randomUUID(),reward_morty_id:root,
        active_start:seconds,grace_start:seconds+3600,event_end:seconds+7200});
}

async function verifyEvents(db,session,post,read,reconnect) {
    const {session_id,player_id} = session;
    const call = (path,fields={})=>post(path,{session_id,...fields});
    const [pit] = (await call('/arena/events/list')).events;
    const [hunt] = (await call('/moving-mortys/events/list',{player_id})).event_data;
    assert.equal(pit.current_phase,'ACTIVE');
    assert.equal(hunt.phase,'ACTIVE');
    assert.equal((await read('arena:event-started')).event_id,pit.event_id);
    assert.deepEqual(await read('moving-mortys:active'),hunt);
    await call('/event/check');
    const raid = await read('shard:raid-boss-state-changed');
    assert.equal(raid.current_state,'active');
    assert.equal(raid.raid_event_id,eventId);
    async function battle(path,fields,mode,damagedReserve) {
        await call(path,fields);
        const start = await read('battle:start');
        assert.equal(start.battle_type,mode);
        const {battle_id,player} = start;
        if (damagedReserve) {
            const reserve = player.owned_morties.find(m=>m.owned_morty_id===damagedReserve);
            assert.ok(reserve.hp>0 && !reserve.owned_attacks.length);
            await call('/session/battle/ready',{battle_id});
            await post('/session/battle/move',{session_id,battle_id,type:'SWITCH',
                owned_morty_id:player.active_owned_morty,move_id:damagedReserve},409);
            // A repair outside this battle invalidates the admitted party snapshot.
            await db.execute('UPDATE owned_morties SET attacks_array=? WHERE id=?',[bench.attacks_array,bench.id]);
            const actor = player.owned_morties.find(m=>m.owned_morty_id===player.active_owned_morty);
            await post('/session/battle/move',{session_id,battle_id,type:'ATTACK',
                owned_morty_id:player.active_owned_morty,move_id:actor.owned_attacks[0].attack_id},409);
        }
        await call('/session/battle/move',{battle_id,type:'RUN',owned_morty_id:player.active_owned_morty});
        const turn = await read('battle:turn-result');
        assert.equal(turn.battle_id,battle_id);
        assert.equal(turn.outcome,'RUN');
    }
    const boss = {raid_boss_id:raid.boss_id,currency:'permits'};
    const arena = {event_id:pit.event_id,use_energy:true,is_tutorial:false};
    const purchase = {player_id,event_id:hunt.event_id,mode_id:hunt.easy_mode.mode_id};
    const prior = await call('/session/player-details');
    // Exercise the same trainer XP check used by the victory transaction.
    const initialEnergy = (await call('/arena/energy/fetch',{event_id:pit.event_id})).energy_amount;
    await db.execute('UPDATE users SET xp_upper=xp WHERE player_id=?',[player_id]);
    try {
        await post('/arena/battle/bot',{session_id,...arena},409);
        assert.equal((await call('/arena/energy/fetch',{event_id:pit.event_id})).energy_amount,initialEnergy);
        assert.equal((await call('/session/player-details')).coupons,prior.coupons);
    } finally {
        await db.execute('UPDATE users SET xp_upper=? WHERE player_id=?',[prior.xp_upper,player_id]);
    }
    console.log('Verified inconsistent trainer XP blocks Fight Pit before any debit');
    const active = prior.decks.find(deck=>deck.deck_id===prior.active_deck_id);
    const lead = active.owned_morty_ids.find(id=>prior.owned_morties.some(m=>m.owned_morty_id===id && m.hp>0));
    const [[saved]] = await db.execute('SELECT id,attacks_array FROM owned_morties WHERE player_id=? AND owned_morty_id=?',
        [player_id,lead]);
    await db.execute("UPDATE owned_morties SET attacks_array='[]' WHERE id=?",[saved.id]);
    try {
        await post('/session/battle-boss',{session_id,...boss},409);
        await post('/arena/battle/bot',{session_id,...arena},409);
        await post('/moving-mortys/purchase-pass',{session_id,...purchase},409);
        const after = await call('/session/player-details');
        assert.deepEqual([after.coins,after.coupons,after.permits],[prior.coins,prior.coupons,prior.permits]);
        assert.equal((await call('/arena/energy/fetch',{event_id:pit.event_id})).energy_amount,5);
        assert.equal((await call('/moving-mortys/events/list',{player_id})).update_data,null);
    } finally {
        await db.execute('UPDATE owned_morties SET attacks_array=? WHERE id=?',[saved.attacks_array,saved.id]);
    }
    console.log('Verified unusable lead preserves permits, energy and wallet before paid event entry');
    await read.disconnect();
    await post('/session/battle-boss',{session_id,...boss},409);
    await post('/arena/battle/bot',{session_id,...arena},409);
    assert.equal((await call('/session/player-details')).permits,50);
    assert.equal((await call('/arena/energy/fetch',{event_id:pit.event_id})).energy_amount,5);
    read = await reconnect();
    await battle('/session/battle-boss',boss,'PvRB');
    // Use the earlier catch as a damaged bench member on this temporary database.
    const reserve = prior.owned_morties.find(m=>m.owned_morty_id!==lead);
    const [[bench]] = await db.execute('SELECT id,attacks_array FROM owned_morties WHERE player_id=? AND owned_morty_id=?',
        [player_id,reserve.owned_morty_id]);
    await call('/session/deck/edit',{deck_id:active.deck_id,owned_morty_ids:[lead,reserve.owned_morty_id]});
    await db.execute("UPDATE owned_morties SET attacks_array='[]' WHERE id=?",[bench.id]);
    try {
        await battle('/arena/battle/bot',arena,'PvA',reserve.owned_morty_id);
    } finally {
        await db.execute('UPDATE owned_morties SET attacks_array=? WHERE id=?',[bench.attacks_array,bench.id]);
    }
    await call('/session/deck/edit',{deck_id:active.deck_id,owned_morty_ids:active.owned_morty_ids});
    const restored = await call('/session/player-details');
    assert.deepEqual(restored.owned_morties,prior.owned_morties);
    assert.deepEqual(restored.decks,prior.decks);
    console.log('Verified rejected Pit switch, stale party attack rejection, retreat and unchanged health and AP');
    assert.equal((await call('/arena/energy/fetch',{event_id:pit.event_id})).energy_amount,4);
    // Copy an encounter into the disposable DB to simulate a worker that
    // exited before it could close the battle. Keep the real retreat intact.
    const interrupted = randomUUID();
    const [copied] = await db.execute('INSERT INTO wild_encounters '+
        '(battle_id,player_id,room_id,spawn_id,opponent_json,growth_json,current_json,next_roll) '+
        'SELECT ?,player_id,room_id,spawn_id,opponent_json,growth_json,current_json,next_roll '+
        "FROM wild_encounters WHERE player_id=? AND outcome='RUN' LIMIT 1",[interrupted,player_id]);
    assert.equal(copied.affectedRows,1);
    for (const mode of [hunt.easy_mode,hunt.hard_mode]) {
        const denied = await post('/moving-mortys/purchase-pass',{session_id,...purchase,mode_id:mode.mode_id},409);
        assert.equal(denied.error.code,'PLAYER_ALREADY_IN_EVENT');
    }
    const blocked = await call('/session/player-details');
    assert.deepEqual([blocked.coins,blocked.coupons],[prior.coins,prior.coupons]);
    assert.equal((await call('/moving-mortys/events/list',{player_id})).update_data,null);
    await db.execute('UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 182 SECOND WHERE battle_id=?',[interrupted]);
    const paid = await call('/moving-mortys/purchase-pass',purchase);
    assert.deepEqual(await call('/moving-mortys/purchase-pass',purchase),paid);
    for (const phase of ['pre-teleport','teleport','post-teleport']) {
        assert.deepEqual(await read('moving-mortys:'+phase),paid.update_data);
    }
    const location = paid.update_data;
    await call('/session/join-room',{world_id:String(location.dimension)});
    await read.disconnect();
    await post('/moving-mortys/battle',{session_id,...purchase},409);
    read = await reconnect();
    await battle('/moving-mortys/battle',purchase,'PvMM');
    const [[old]] = await db.execute('SELECT outcome FROM wild_encounters WHERE battle_id=?',[interrupted]);
    assert.equal(old.outcome,'ABANDONED');
    console.log('Verified interrupted encounters protect hunt payments until a successful retry');
    console.log('Verified disconnected event starts roll back and all three retries reach the new stream');
    const profile = await call('/session/player-details');
    assert.deepEqual([profile.permits,profile.coins,profile.coupons],[49,0,5]);
    console.log('Verified Fight Pit, raid and Moving Mortys listings, live events, entries, retreats and persisted balances');
}
// Rehearse a fresh purchase on the tile verified in Unity. Use ordinary
// shard IDs so subsequent stops and reconnects need no fixture logic.
function swapStopShard(project) {
    for (let i=0;i<16384;i++) {
        const id=randomUUID();
        const {dimension,location}=project(id);
        if (dimension===1 && location.x===11 && location.z===59) return id;
    }
    throw new Error('No Swap Stop waypoint found');
}
module.exports = {prepare,verifyEvents,swapStopShard};
