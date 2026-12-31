'use strict';
const mortyReward = require('./morty-reward');
const crypto = require('node:crypto');
const {crc32} = require('node:zlib');
const {clock,snapshotHash} = require('./arena');
const {lockAccount,Rejection,trainerEnrolled} = require('./account');
const challenges = require('./challenges');
const {readReceipt} = require('./commit-receipt');
const {generate,check} = require('./wild-combat');
const growth = require('./growth');
const {admissionParty,validateFighter} = require('./campaign-party');
const storeMorty = require('./store-morty');
const tiles = require('./moving-tiles.json');
const enabled = ()=>process.env.PM_NODE_GROWTH==='campaign-v1' && process.env.PM_NODE_MOVING==='hunt-v1';
const cycle = 600;
const easy = {mode_id:'moving-mortys-easy',currency:'coins',cost_of_entry:1000,dimensions_available:2,
    shiny_reward_chance:0.1,pulsing_reward_chance:0};
const hard = {mode_id:'moving-mortys-hard',currency:'coupons',cost_of_entry:5,dimensions_available:4,
    shiny_reward_chance:0,pulsing_reward_chance:1};
const iso = time=>new Date(time*1000).toISOString();
const fail = (code,status=409)=>{throw new Rejection(status,code);};
const decode = x=>typeof x==='string' ? JSON.parse(x) : x;
const timestamp = async db=>Math.floor(await clock(db)/1000);
const variant = (mode,roll)=>mode===hard ? 'Pulsing' : roll<1000 ? 'Shiny' : 'Normal';

function wire(event,now) {
    return {event_id:event.event_id,maintenance:!!event.maintenance,phase:now<event.grace_start?'ACTIVE':'GRACE',
        reward_morty_id:event.reward_morty_id,active_start:iso(event.active_start),grace_start:iso(event.grace_start),
        event_end:iso(event.event_end),cycle_duration:cycle,easy_mode:easy,hard_mode:hard};
}
function location(event,pass,now,next,claimed=pass.reward_json!==null) {
    const {event_id,mode_id,shard_id} = pass;
    const count = Math.floor((now-event.active_start)/cycle);
    const previous_timestamp = event.active_start+cycle*count;
    const dimension = 1+(crc32(shard_id)+count)%(mode_id===easy.mode_id?2:4);
    const points = tiles[dimension];
    const [x,z] = points[crc32(shard_id+':'+count)%points.length];
    return {event_id,mode_id,shard_id,dimension,location:{x,z},previous_timestamp,
        timestamp:Math.min(previous_timestamp+cycle,event.event_end),has_claimed_reward:claimed,
        next_event_active:next};
}
// Android requests the public calendar without a session. Read both dates
// in one snapshot so a reschedule cannot put one hunt in both slots.
async function publicList(pool) {
    const [rows] = await pool.execute(`SELECT UNIX_TIMESTAMP() AS now_sec,e.*,calendar.upcoming
        FROM (SELECT MIN(active_start) AS upcoming FROM moving_events
              WHERE active_start>UNIX_TIMESTAMP()) AS calendar
        LEFT JOIN moving_events e ON e.active_start<=UNIX_TIMESTAMP() AND e.event_end>UNIX_TIMESTAMP()
        LIMIT 2`);
    if (rows.length>1) fail('EVENT_MAINTENANCE');
    const [row] = rows;
    return {event_data:row.event_id?[wire(row,row.now_sec)]:[],update_data:null,
        next_event_active:row.upcoming ? iso(row.upcoming) : null};
}
async function state(db,id,lock=false) {
    const now = await timestamp(db);
    const [events] = await db.execute('SELECT * FROM moving_events WHERE active_start<=? AND event_end>? LIMIT 2'+
        (lock?' FOR UPDATE':''),[now,now]);
    if (events.length>1) fail('EVENT_MAINTENANCE');
    const [[{upcoming}]] = await db.execute('SELECT MIN(active_start) AS upcoming FROM moving_events WHERE active_start>?',[now]);
    const event = events[0], next = upcoming ? iso(upcoming) : null;
    let pass;
    if (event && id) {
        [[pass]] = await db.execute('SELECT * FROM moving_passes WHERE event_id=? AND user_id=?'+(lock?' FOR UPDATE':''),
            [event.event_id,id]);
        if (pass && pass.reward_morty_id!==event.reward_morty_id) fail('EVENT_MAINTENANCE');
    }
    return {now,event,next,pass,list:{event_data:event?[wire(event,now)]:[],
        update_data:pass?location(event,pass,now,next):null,next_event_active:next}};
}
async function room(db,user,action) {
    const gated=action!=='turn' && process.env.PM_NODE_DIMENSIONS==='quests-v1';
    const {lockedWorld,minimumLevel}=require('./dimensions');
    const world=await lockedWorld(db,user,{joinable:gated});
    if (world===null) fail('NOT_IN_CORRECT_DIMENSION');
    // A saved room can predate the current route or the trainer's level gate.
    if ((gated || action==='purchase') && !(user.level>=minimumLevel(world))) fail('NOT_IN_CORRECT_DIMENSION');
    return Number(world);
}
function current(event,body) {
    if (!event || event.event_id!==body.event_id) fail('EVENT_INACTIVE');
    if (event.maintenance) fail('EVENT_MAINTENANCE');
}
// A trainer can meet a world's level gate while that world has no room
// on this installation. Check the same world IDs used by join-room.
async function reachableWorlds(db,user) {
    const {minimumLevel,joinableRoom}=require('./dimensions');
    const [rooms]=await db.query(`SELECT world_id FROM room_ids r WHERE world_id IN ('1','2','3','4') AND ${joinableRoom}`);
    const eligible=new Set();
    for (const {world_id} of rooms) {
        if (user.level>=minimumLevel(String(world_id)))
            eligible.add(Number(world_id));
    }
    return eligible;
}

function validateReward(id) {
    const species = require('./growth.json')[id];
    if (!species?.learnset?.some(a=>a.level<=4) || !Object.hasOwn(require('./single-hits.json').species,id) ||
        !species.learnset.every(a=>require('./attack-ap.json')[a.attack_id])) fail('EVENT_MAINTENANCE');
    generate(id,'Normal',5,growth.initial(id));
}

async function purchase(db,user,body,busy,actions) {
    // Match battle admission before taking payment, including on older saves.
    await trainerEnrolled(db,user);
    const {event,pass,next,now} = await state(db,user.id,true);
    current(event,body);
    const mode = [easy,hard].find(m=>m.mode_id===body.mode_id);
    if (!mode) fail('INVALID_MODE',400);
    if (pass && pass.mode_id!==mode.mode_id) fail('PLAYER_ALREADY_IN_EVENT');
    const checkStart = !pass && require('./runtime').huntStartFixture===true &&
        process.env.PM_NODE_DIMENSIONS==='quests-v1';
    let saved = pass,sellerWorld;
    if (!pass) {
        if (now>=event.grace_start) fail('EVENT_INACTIVE');
        // All seven Android maps contain Jerry. The target's dimension
        // restricts battle entry, independently of the tracker seller.
        sellerWorld=await room(db,user,'purchase');
        // Unity 2.41.0 reports OCCUPIED while Jerry's tracker menu is open.
        if (!['WORLD','OCCUPIED'].includes(user.state) || busy(user.player_id)) fail('UNKNOWN');
        const encounters = await require('./encounter-windows').recent(db,user.player_id);
        if (encounters.some(row=>row.owner!==user.id || !row.expired)) fail('PLAYER_ALREADY_IN_EVENT');
        const team = await admissionParty(db,user);
        await validateFighter(db,team.find(m=>m.hp>0));
        const id = event.reward_morty_id;
        validateReward(id);
        const {currency,cost_of_entry:cost,mode_id} = mode;
        const [paid] = await db.execute('UPDATE users SET '+currency+'='+currency+'-? WHERE id=? AND '+currency+'>=?',
            [cost,user.id,cost]);
        if (paid.affectedRows!==1) fail('NOT_ENOUGH_CURRENCY');
        user[currency] -= cost;
        actions[mode===easy?'SpendGrind':'SpendPremium'] = cost;
        saved = {event_id:event.event_id,user_id:user.id,shard_id:crypto.randomUUID(),mode_id,currency,cost,
            reward_morty_id:id,variant:variant(mode,crypto.randomInt(10000)),reward_json:null};
        // Rehearse an accessible first stop without changing rotation, variant or saved passes.
        const pickShard=require('./runtime').pickHuntShard;
        if (pickShard) saved.shard_id=pickShard(shard_id=>location(event,{...saved,shard_id},now,next));
        const worlds = checkStart ? await reachableWorlds(db,user) : null;
        for (let attempt=1; worlds && !worlds.has(location(event,saved,now,next).dimension); attempt++) {
            if (attempt>=64) fail('NOT_IN_CORRECT_DIMENSION');
            saved.shard_id = crypto.randomUUID();
        }
        await db.query('INSERT INTO moving_passes SET ?',saved);
    }
    // Project the location after challenge writes so the response follows a
    // teleport during payment. Existing pass holders may still retry in grace.
    const payload = {coins:user.coins,coupons:user.coupons,shard_id:saved.shard_id};
    const beforeCommit = async ()=>{
        // Locking the seller row cannot prevent a second room with the same ID.
        if (!pass && process.env.PM_NODE_DIMENSIONS==='quests-v1' &&
            await room(db,user,'purchase')!==sellerWorld) fail('NOT_IN_CORRECT_DIMENSION');
        const worlds = checkStart ? await reachableWorlds(db,user) : null;
        const at = await timestamp(db);
        if (at>=(pass?event.event_end:event.grace_start)) fail('EVENT_INACTIVE');
        payload.update_data = location(event,saved,at,next);
        if (worlds && !worlds.has(payload.update_data.dimension)) fail('NOT_IN_CORRECT_DIMENSION');
    };
    return {payload,beforeCommit,newPass:pass ? null : saved,sellerWorld};
}

// A whole-cycle calendar edit can change the tile without changing the deadline.
// Phase changes and announcements for the following hunt do not move the target.
function stopKey(update) {
    return [update.previous_timestamp,update.dimension,update.location.x,update.location.z].join(':');
}
function changedStop(match,update) {
    return match.event_id===update.event_id && (match.teleport_at!==update.timestamp ||
        (match.stop_key!=null && match.stop_key!==stopKey(update)));
}

async function correctedStop(db,battleId) {
    // SELECT m.* also works before migration 025, when only the deadline was recorded.
    const [[row]]=await db.execute('SELECT m.*,e.active_start,e.event_end,p.shard_id,p.mode_id,UNIX_TIMESTAMP() AS now_sec '+
        'FROM moving_matches m JOIN moving_events e ON e.event_id=m.event_id '+
        'JOIN moving_passes p ON p.event_id=m.event_id AND p.user_id=m.user_id WHERE m.battle_id=?',[battleId]);
    return !!row && row.active_start<=row.now_sec && row.now_sec<row.event_end &&
        changedStop(row,location(row,row,row.now_sec,null));
}

async function admit(db,user,body,team) {
    if (user.player_id!==body.player_id) fail('NO_SUCH_PLAYER',403);
    const {event,pass,list,now} = await state(db,user.id,true);
    current(event,body);
    if (!pass || pass.reward_json) fail('EVENT_INACTIVE');
    if (user.state!=='WORLD') fail('PLAYER_ALREADY_IN_EVENT');
    const update = list.update_data;
    const checkRoom = async ()=>{
        if (await room(db,user,'battle')!==update.dimension) fail('NOT_IN_CORRECT_DIMENSION');
    };
    await checkRoom();
    const [prior] = await db.execute("SELECT m.*,e.event_end,w.turn_number,UNIX_TIMESTAMP(w.updated_at) AS updated "+
        "FROM moving_matches m JOIN moving_events e ON e.event_id=m.event_id "+
        "JOIN wild_encounters w ON w.battle_id=m.battle_id WHERE m.user_id=? AND w.outcome='ACTIVE'",[user.id]);
    for (const old of prior) {
        const moved = changedStop(old,update);
        if (!moved && now<Math.min(old.event_end,old.teleport_at,Number(old.updated)+181)) fail('PLAYER_ALREADY_IN_EVENT');
        const [closed] = await db.execute("UPDATE wild_encounters SET outcome='ABANDONED' "+
            "WHERE battle_id=? AND turn_number=? AND outcome='ACTIVE'",[old.battle_id,old.turn_number]);
        check(closed.affectedRows===1);
    }
    let enemy = decode(pass.enemy_json);
    if (!enemy) {
        const level = pass.mode_id===hard.mode_id ? 100 : Math.min(100,Math.max(...team.map(m=>m.level))+3);
        const id = pass.reward_morty_id;
        enemy = {...generate(id,pass.variant,level,growth.initial(id)),owned_morty_id:crypto.randomUUID()};
        await db.execute('UPDATE moving_passes SET enemy_json=?,remaining_hp=? WHERE shard_id=?',
            [JSON.stringify(enemy),enemy.hp,pass.shard_id]);
    } else {
        check(enemy.morty_id===pass.reward_morty_id && enemy.variant===pass.variant &&
            pass.remaining_hp>0 && pass.remaining_hp<=enemy.hp_stat);
        enemy.hp = pass.remaining_hp;
    }
    return {enemy,update,checkRoom,userId:user.id,closes:update.timestamp*1000,kickout:update.timestamp*1000,response:{success:true}};
}
function currentStop(battle,event,update) {
    return event?.event_id===battle.huntEvent && !event.maintenance && update?.shard_id===battle.bot_id &&
        !update.has_claimed_reward && update.timestamp*1000===battle.kickout && stopKey(update)===battle.huntStop;
}
async function stillHere(db,battle) {
    const {event,list} = await state(db,battle.huntUser);
    return currentStop(battle,event,list.update_data);
}

// Android clears its current hunt on an unkeyed claim frame. A teleport can
// occur during commit, so check the live event and winning pass in one read.
async function currentClaim(pool,battle) {
    try {
        const [rows] = await pool.execute('SELECT e.event_id,e.event_end,e.maintenance,p.shard_id,'+
            'p.reward_json IS NOT NULL AS claimed FROM moving_events e LEFT JOIN moving_passes p '+
            'ON p.event_id=e.event_id AND p.user_id=? AND p.reward_morty_id=e.reward_morty_id '+
            'WHERE e.active_start<=UNIX_TIMESTAMP() AND e.event_end>UNIX_TIMESTAMP() LIMIT 2',[battle.huntUser]);
        const [row] = rows;
        return rows.length===1 && row.event_id===battle.huntEvent && row.shard_id===battle.bot_id &&
            !row.maintenance && row.claimed===1 && Date.now()<row.event_end*1000;
    } catch (err) {
        // The reward is already durable. Preserve the turn result and HTTP success.
        console.error('Moving claim notification',err.code ?? err.name);
        return false;
    }
}

async function receipt(db,user,battle,update) {
    const [[entry]] = await db.execute('SELECT * FROM wild_encounters WHERE battle_id=?',[battle]);
    const [[column]] = await db.query("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() "+
        "AND TABLE_NAME='moving_matches' AND COLUMN_NAME='stop_key'");
    const row = {battle_id:battle,user_id:user.id,event_id:update.event_id,teleport_at:update.timestamp,start_hash:snapshotHash(entry)};
    if (column) row.stop_key = stopKey(update);
    await db.query('INSERT INTO moving_matches SET ?',row);
    if (await timestamp(db)>=update.timestamp) fail('EVENT_INACTIVE');
}
async function validate(db,user,entry,enemy,battle) {
    const [[match]] = await db.execute('SELECT * FROM moving_matches WHERE battle_id=? AND user_id=?',[entry.battle_id,user.id]);
    check(match && match.start_hash===snapshotHash(entry));
    const {event,pass,list} = await state(db,user.id,true);
    if (!currentStop(battle,event,list.update_data) || event.event_id!==match.event_id || !pass ||
        (match.stop_key!=null && match.stop_key!==battle.huntStop) ||
        list.update_data.timestamp!==match.teleport_at || await room(db,user,'turn')!==list.update_data.dimension) return null;
    check(pass.shard_id===entry.spawn_id && !pass.reward_json && enemy.hp===pass.remaining_hp &&
        enemy.owned_morty_id===decode(pass.enemy_json).owned_morty_id);
    return pass;
}
async function save(db,user,pass,enemy,player,projectOwned,kickout) {
    let reward = null;
    if (enemy.hp===0) {
        const [[{total}]] = await db.execute('SELECT COUNT(*) AS total FROM owned_morties WHERE player_id=?',[user.player_id]);
        if (total>=user.morty_slots) fail('NOT_ENOUGH_SPACE');
        const id = pass.reward_morty_id,inputs = growth.initial(id);
        const {row} = await storeMorty(db,user,generate(id,pass.variant,5,inputs),inputs);
        reward = mortyReward(projectOwned(row));
        player.rewards = [reward];
    }
    if (await clock(db)>=kickout) fail('EVENT_INACTIVE');
    const [saved] = await db.execute('UPDATE moving_passes SET remaining_hp=?,reward_json=? WHERE shard_id=? AND reward_json IS NULL',
        [enemy.hp,reward?JSON.stringify(reward):null,pass.shard_id]);
    check(saved.affectedRows===1);
}

function credentials(req,list) {
    const values = [];
    const auth = req.headers.authorization;
    if (auth!==undefined) values.push(/^Bearer (\S+)$/i.exec(auth)?.[1]);
    for (const field of (req.headers.cookie ?? '').split(';')) {
        if (field.trim().startsWith('session_id=')) values.push(field.trim().slice(11));
    }
    if (!list || Object.hasOwn(req.body ?? {},'session_id')) values.push(req.body?.session_id);
    if (values.some(v=>typeof v!=='string' || !v || v!==values[0])) fail('NO_SUCH_PLAYER',401);
    return values[0];
}
// Scheduling the next hunt changes next_event_active without moving this target.
function sameStop(a,b) {
    return b && a.event_id===b.event_id && a.shard_id===b.shard_id &&
        a.timestamp===b.timestamp && stopKey(a)===stopKey(b);
}

// A whole-cycle schedule correction can move a stop without changing its
// deadline. Read calendar, wallet and pass in the same MariaDB snapshot.
async function currentSnapshot(db,user) {
    const [rows]=await db.query(`SELECT UNIX_TIMESTAMP() AS now_sec,e.*,u.coins,u.coupons,
        p.shard_id,p.mode_id,p.reward_morty_id AS pass_reward,p.reward_json IS NOT NULL AS claimed,
        (SELECT MIN(active_start) FROM moving_events WHERE active_start>UNIX_TIMESTAMP()) AS upcoming
        FROM users u LEFT JOIN moving_events e
        ON e.active_start<=UNIX_TIMESTAMP() AND e.event_end>UNIX_TIMESTAMP()
        LEFT JOIN moving_passes p ON p.user_id=u.id AND p.event_id=e.event_id
        WHERE u.id=? AND u.session_id=? LIMIT 2`,[user.id,user.session_id]);
    if (!rows.length) fail('NO_SUCH_PLAYER',401);
    const [row]=rows;
    if (rows.length!==1 || (row.shard_id && row.pass_reward!==row.reward_morty_id)) fail('EVENT_MAINTENANCE');
    const next = row.upcoming ? iso(row.upcoming) : null;
    const event = row.event_id ? wire(row,row.now_sec) : null;
    const update = row.shard_id ? location(row,row,row.now_sec,next,!!row.claimed) : null;
    return {coins:row.coins,coupons:row.coupons,event,update,next,now:row.now_sec};
}

async function refreshResponse(db,user,payload,list) {
    try {
        const {coins,coupons,event,update,next,now}=await currentSnapshot(db,user);
        if (list) return {event_data:event?[event]:[],update_data:update,next_event_active:next};
        // The wallet belongs to the trainer across seasons. Only refresh the
        // waypoint for the paid shard, without rewinding it on a clock rollback.
        const samePass=update?.event_id===payload.update_data.event_id && update.shard_id===payload.shard_id;
        return {...payload,coins,coupons,update_data:samePass && now>=payload.update_data.previous_timestamp ?
            update : payload.update_data};
    } catch (error) {
        if (list) throw error;
        console.error('Moving pass refresh',error.code ?? error.name);
    }
    return payload;
}

// Cleanup can wait for a battle write while the calendar changes.
async function currentFrames(db,user,event,update) {
    const current=await currentSnapshot(db,user);
    if (!event) return !current.event;
    if (JSON.stringify(current.event)!==JSON.stringify(event)) return false;
    if (!update) return !current.update;
    return sameStop(update,current.update) && current.update.mode_id===update.mode_id &&
        current.update.has_claimed_reward===update.has_claimed_reward &&
        current.next===update.next_event_active;
}

// The purchase callback sets the tracker. Replaying post-teleport on the
// same stream flips the new node's battleEnabled flag off (ARM64 0x1619ae0).
// Bind only this first stop to the current stream, never to a later login.
const menuStops = new WeakMap();
function subscribe(pool,user,send,drain,claimRevision) {
    if (!enabled()) return ()=>{};
    let closed = false,timer,old,previous,pendingClaimShard;
    const emit = (kind,value)=>send('moving-mortys:'+kind,JSON.stringify(value));
    async function poll() {
        try {
            const [[owner]] = await pool.execute('SELECT id FROM users WHERE id=? AND session_id=?',[user.id,user.session_id]);
            if (!owner) { closed = true; return; }
            const revision = claimRevision();
            const {list} = await state(pool,user.id);
            const [event] = list.event_data;
            const update = list.update_data;
            if (closed || !await drain(event,update) || closed) return;
            // Android has already cleared this hunt. Retry the calendar rather than
            // publishing a pre-victory location after the private reward frame.
            // Cleanup may have waited for a turn or a party writer across a jump.
            // Retry the poll with a fresh calendar before advancing either cursor.
            const changed = event && JSON.stringify(event)!==JSON.stringify(old);
            const teleport = update && !update.has_claimed_reward && !event.maintenance && !sameStop(update,previous);
            const ended = old && old.event_id!==event?.event_id;
            if ((changed || teleport || ended) && !await currentFrames(pool,user,event,update)) return;
            if (closed || revision!==claimRevision()) return;
            if (ended) {
                // Stop suppressing the menu waypoint at END. A replacement
                // event may already have sold its own pass on this stream.
                if (menuStops.get(send)?.update.event_id===old.event_id) menuStops.delete(send);
                emit('end',{...old,phase:'END'});
                old = null;
            }
            if (changed) {
                emit(event.phase.toLowerCase(),event);
                if (event.maintenance || old?.maintenance) emit('maintenance',event);
            }
            const menuStop=menuStops.get(send);
            // Android reloads the public list without a session. Remember only
            // a completed pass seen at stream startup. Maintenance defers its
            // private status until reopening, without replaying victory.
            if (!old && revision===0 && update?.has_claimed_reward) pendingClaimShard=update.shard_id;
            if (pendingClaimShard && (revision!==0 || !update?.has_claimed_reward ||
                pendingClaimShard!==update.shard_id)) pendingClaimShard=undefined;
            if (pendingClaimShard && !event.maintenance) {
                emit('post-teleport',update);
                pendingClaimShard=undefined;
            } else if (teleport && menuStop && sameStop(update,menuStop.update)) {
                if (update.dimension===menuStop.sellerWorld) emit('teleport',update);
            } else if (teleport) {
                for (const part of ['pre-teleport','teleport','post-teleport']) emit(part,update);
            }
            if (update && menuStop) menuStops.delete(send);
            old = event;
            previous = event?.maintenance ? null : update;
        } catch (err) { if (!closed) console.error('Moving stream',err.code ?? err.name); }
        finally {
            // Battle cleanup can be deferred by a party write. Retry with fresh state.
            if (!closed) timer = setTimeout(poll,1000).unref();
        }
    }
    void poll();
    return ()=>{closed=true;clearTimeout(timer);};
}

function install(app,pool,start,busy) {
    for (const route of ['events/list','purchase-pass','battle']) {
        app.post('/moving-mortys/'+route,async (req,res,next)=>{
            if (!enabled()) return next();
            let db;
            try {
                const list = route==='events/list';
                const session = credentials(req,list);
                const player = req.body?.player_id;
                if (!player || typeof player!=='string') fail('NO_SUCH_PLAYER',400);
                if (!session) return res.json(await publicList(pool));
                if (route==='battle') return res.json(await start(req.body));
                db = await pool.getConnection();
                await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
                await db.beginTransaction();
                const user = await lockAccount(db,session);
                if (user.player_id!==player) fail('NO_SUCH_PLAYER',403);
                const actions = {};
                const {payload,beforeCommit,newPass,sellerWorld} = list ? {payload:(await state(db,user.id)).list}
                    : await purchase(db,user,req.body,busy,actions);
                // Only a freshly generated shard proves this transaction paid for the pass.
                const verify = async ()=>{
                    db.destroy();
                    db = null;
                    const saved = await readReceipt(pool,
                        'SELECT user_id,event_id,mode_id,currency,cost,variant,reward_morty_id FROM moving_passes WHERE shard_id=?',
                        newPass.shard_id);
                    return saved && saved.user_id===newPass.user_id && saved.event_id===newPass.event_id &&
                        saved.mode_id===newPass.mode_id && saved.currency===newPass.currency && saved.cost===newPass.cost &&
                        saved.variant===newPass.variant && saved.reward_morty_id===newPass.reward_morty_id;
                };
                let prepare=beforeCommit;
                if (newPass && user.state==='OCCUPIED') {
                    const stream=require('./world').activeSseConnections.get(player);
                    if (stream?.sseSend && stream.sessionHex===session.replaceAll('-','')) {
                        prepare=async ()=>{
                            await beforeCommit();
                            // Mark before COMMIT makes the row visible to the poller.
                            // A rollback leaves no pass matching this random shard.
                            menuStops.set(stream.sseSend,{update:payload.update_data,sellerWorld});
                        };
                    }
                }
                await challenges.commit(db,user,actions,prepare,newPass ? verify : undefined);
                return res.json(await refreshResponse(db ?? pool,user,payload,list));
            } catch (err) {
                if (db) {
                    try { await db.rollback(); } catch { db.destroy(); db=null; }
                }
                const status = err instanceof Rejection ? err.status : 500;
                if (status===500) console.error('Moving Mortys',err.code ?? err.name);
                return res.status(status).json({error:{code:status===401?'NO_SUCH_PLAYER':status===500?'UNKNOWN':err.message}});
            } finally { db?.release(); }
        });
    }
}
module.exports = {validateReward,correctedStop,stopKey,currentStop,currentClaim,stillHere,subscribe,install,enabled,state,admit,receipt,validate,save,variant,easy,hard,cycle};
