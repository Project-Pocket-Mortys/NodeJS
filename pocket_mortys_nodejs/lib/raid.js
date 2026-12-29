'use strict';
const {checkEventParty} = require('./encounter-windows');
const mortyReward = require('./morty-reward');
const {clock,snapshotHash} = require('./arena');
const {Rejection,lockAccount} = require('./account');
const {check,generate} = require('./wild-combat');
const growth = require('./growth');
const originalBrackets = require('./raid-brackets.json').results;
const grant = require('./grant');
const storeMorty = require('./store-morty');
const originalEventId = 'RaidBossKillerAsteroid_2025';
const health = 30860800;
const enabled = ()=>process.env.PM_NODE_GROWTH==='campaign-v1' && process.env.PM_NODE_RAID==='asteroid-v1';
const fail = (code='FAILED',status=409)=>{ throw new Rejection(status,code); };

function phase(row,now) {
    if (!row || now<row.visible_at || now>=row.ends_at) return ['inactive'];
    if (now>=row.rewards_at) return ['reward',row.ends_at];
    // A schedule correction can postpone claims, but cannot reopen settled combat.
    if (row.ranks_frozen) return ['cleanup',row.rewards_at];
    if (now<row.starts_at) return ['build_up',row.starts_at];
    if (row.total_damage>=health) return ['boss_dead',row.rewards_at];
    if (now<row.closes_at) return ['active',row.closes_at];
    if (now<row.cleanup_at) return ['grace',row.cleanup_at];
    return ['cleanup',row.rewards_at];
}
function project(row,now) {
    const [current_state,next] = phase(row,now);
    if (!next) return null;
    return {raid_event_id:row.event_id,shard_id:row.shard_id,current_state,world_id:1,spawn_location:'37,58',
        boss_id:'killer_asteroid',asset_id:'RaidBossKillerAsteroid',threat_lvl:10,total_damage:String(row.total_damage),
        initial_health:health,current_health:health-row.total_damage,max_health_bars:60275,
        event_state_next_timestamp:new Date(next).toISOString(),has_ran:false,permit_start:50,permit_buy_in:1,ticket_buy_in:2};
}
const sampled = 'CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED)';
const visible = 'e.visible_at<='+sampled+' AND e.ends_at>'+sampled;
function sameBattle(wire,battle) {
    return ['active','grace'].includes(wire?.current_state) &&
        wire.raid_event_id===battle.opponent.raid_event_id && wire.shard_id===battle.opponent.shard_id;
}
async function event(db,lock=false) {
    // Requests identify the boss, not a season. Never choose between overlapping schedules.
    const [rows] = await db.execute('SELECT e.* FROM asteroid_events e WHERE '+visible+' LIMIT 2'+(lock?' FOR UPDATE':''));
    const row = rows.length===1 ? rows[0] : undefined;
    return {row,wire:project(row,await clock(db))};
}
async function permits(db,user) {
    if (!enabled()) return Number(user.permits);
    const {wire} = await event(db);
    if (!wire) return Number(user.permits);
    const eventId = wire.raid_event_id;
    const [[wallet]] = await db.execute('SELECT permits FROM asteroid_players WHERE event_id=? AND user_id=?',[eventId,user.id]);
    return wallet?.permits ?? 50;
}
async function wallet(db,user,eventId,refresh=false) {
    await db.execute('INSERT INTO asteroid_players (event_id,user_id,revision) VALUES (?,?,?) '+
        'ON DUPLICATE KEY UPDATE revision=revision+VALUES(revision)',[eventId,user.id,Number(refresh)]);
    const [[row]] = await db.execute('SELECT permits FROM asteroid_players WHERE event_id=? AND user_id=? FOR UPDATE',
        [eventId,user.id]);
    return row.permits;
}
async function admit(db,user,request,actions) {
    const {currency,raid_boss_id} = request;
    if (!['permits','coupons'].includes(currency) || typeof raid_boss_id!=='string' || !raid_boss_id) fail('FAILED',400);
    check(raid_boss_id==='killer_asteroid');
    check(user.state==='WORLD' && user.room_id && user.room_id!=='0');
    const [rooms] = await db.execute("SELECT room_id FROM room_ids WHERE room_id=? AND world_id='1' FOR UPDATE",[user.room_id]);
    check(rooms.length===1 && rooms[0].room_id===user.room_id);
    const [active] = await db.execute("SELECT w.battle_id,w.turn_number,e.cleanup_at,UNIX_TIMESTAMP(w.updated_at)*1000 AS touched "+
        "FROM asteroid_matches m JOIN wild_encounters w USING(battle_id) JOIN asteroid_events e USING(event_id) WHERE m.user_id=? AND w.outcome='ACTIVE'",[user.id]);
    for (const old of active) {
        check(await clock(db)>=Math.min(old.cleanup_at,Number(old.touched)+181000));
        const [expired] = await db.execute("UPDATE wild_encounters SET outcome='ABANDONED' "+
            "WHERE battle_id=? AND turn_number=? AND outcome='ACTIVE'",[old.battle_id,old.turn_number]);
        check(expired.affectedRows===1);
    }
    const {row,wire} = await event(db,true);
    check(wire?.current_state==='active' && wire.shard_id && wire.shard_id!==user.player_id);
    const eventId = wire.raid_event_id;
    let amount = await wallet(db,user,eventId);
    if (currency==='permits') {
        check(amount>0);
        await db.execute('UPDATE asteroid_players SET permits=? WHERE event_id=? AND user_id=?',[--amount,eventId,user.id]);
    } else {
        check(amount===0);
        const [paid] = await db.execute('UPDATE users SET coupons=coupons-2 WHERE id=? AND coupons>=2',[user.id]);
        check(paid.affectedRows===1);
        actions.SpendPremium = 2;
    }
    return {wire,kickout:row.cleanup_at,closes:row.closes_at,permits:amount,response:{success:true}};
}
async function receipt(db,user,battle,currency,closes,eventId) {
    const [[entry]] = await db.execute('SELECT * FROM wild_encounters WHERE battle_id=?',[battle]);
    await db.execute('INSERT INTO asteroid_matches (battle_id,event_id,user_id,currency,start_hash) VALUES (?,?,?,?,?)',
        [battle,eventId,user.id,currency,snapshotHash(entry)]);
    check(await clock(db)<closes);
}
async function refresh(db,user,entry,battle) {
    const eventId = battle.opponent.raid_event_id;
    const [[match]] = await db.execute('SELECT start_hash FROM asteroid_matches WHERE battle_id=? AND user_id=? AND event_id=?',
        [entry.battle_id,user.id,eventId]);
    check(match && match.start_hash===snapshotHash(entry));
    const {wire,row} = await event(db,true);
    if (!sameBattle(wire,battle)) return null;
    check(wire.shard_id===entry.spawn_id);
    return {hp:wire.current_health,cleanup:row.cleanup_at,eventId};
}
async function record(db,entry,before,after,eventId) {
    const credited = before-after;
    check(Number.isInteger(credited) && credited>=0 && credited<=before);
    await db.execute('INSERT INTO asteroid_hits (battle_id,turn_number,credited,recorded_at) VALUES (?,?,?,UTC_TIMESTAMP(6))',
        [entry.battle_id,entry.turn_number+1,credited]);
    const [write] = await db.execute('UPDATE asteroid_events SET total_damage=total_damage+? '+
        'WHERE event_id=? AND total_damage=? AND cleanup_at>?',[credited,eventId,health-before,await clock(db)]);
    check(write.affectedRows===1);
}
// The caller holds the event lock. Older saves may already contain ranks for
// paid players only. Keep those places and fill the rest in damage order.
async function settleRanks(db,rows,eventId) {
    const taken = new Set(rows.map(row=>row.final_rank).filter(rank=>rank!==null));
    let next = 1;
    const pending = [];
    for (const row of rows) {
        if (row.final_rank!==null) continue;
        while (taken.has(next)) ++next;
        row.final_rank = next++;
        pending.push(row);
    }
    for (let i=0;i<pending.length;i+=250) {
        const batch = pending.slice(i,i+250);
        const cases = batch.map(()=>'WHEN ? THEN ?').join(' ');
        const [saved] = await db.query('UPDATE asteroid_players SET final_rank=CASE user_id '+cases+
            ' END WHERE event_id=? AND user_id IN (?) AND final_rank IS NULL',
            [...batch.flatMap(row=>[row.id,row.final_rank]),eventId,batch.map(row=>row.id)]);
        check(saved.affectedRows===batch.length);
    }
    rows.sort((a,b)=>a.final_rank-b.final_rank);
}

async function scores(db,user,eventRow,rewardWindow) {
    const eventId = eventRow.event_id;
    const [rows] = await db.execute('SELECT u.id,u.username,u.player_avatar_id,p.final_rank,SUM(h.credited) AS score,'+
        'COALESCE(MAX(IF(h.credited>0,h.recorded_at,NULL)),MIN(h.recorded_at)) AS achieved '+
        'FROM asteroid_hits h JOIN asteroid_matches m USING(battle_id) JOIN asteroid_players p USING(event_id,user_id) JOIN users u ON u.id=m.user_id '+
        'WHERE m.event_id=? GROUP BY u.id,u.username,u.player_avatar_id,u.player_id,p.final_rank '+
        'ORDER BY score DESC,achieved,BINARY u.player_id',[eventId]);
    const settled = rewardWindow || eventRow.ranks_frozen;
    if (settled) await settleRanks(db,rows,eventId);
    if (rewardWindow && !eventRow.ranks_frozen) {
        await db.execute('UPDATE asteroid_events SET ranks_frozen=1 WHERE event_id=?',[eventId]);
    }
    const place = (row,i)=>settled ? row.final_rank : i+1;
    const index = rows.findIndex(row=>row.id===user.id);
    const rank = index<0 ? 0 : place(rows[index],index);
    const results = rows.map((row,i)=>({rank_id:place(row,i),username:row.username ?? '',avatar:row.player_avatar_id ?? 'AvatarRickDefault',
        score:Number(row.score),is_player:row.id===user.id})).filter(r=>r.rank_id<=3 || Math.abs(r.rank_id-(rank || 1))<=6);
    return {rank,board:{event_id:eventId,results}};
}
async function claim(db,user,tier,won,rank,projectOwned,eventId) {
    const result = [];
    for (const row of tier) for (const key of won ? ['base','bonus'] : ['base']) {
        const type = row[key+'_type'];
        if (!type) continue;
        const id = row[key+'_parameters']?.ids[0] ?? null;
        const n = row[key+'_quantity'];
        if (type==='MORTY') {
            check(id==='MortyNoDinos' && n===1);
            const [[{total}]] = await db.execute('SELECT COUNT(*) AS total FROM owned_morties WHERE player_id=?',[user.player_id]);
            if (total>=user.morty_slots) fail('NOT_ENOUGH_SPACE');
            const inputs = growth.initial(id);
            const {row:owned} = await storeMorty(db,user,generate(id,'Normal',5,inputs),inputs);
            result.push(mortyReward(projectOwned(owned)));
        } else result.push(await grant(db,user,type,n,id,'NOT_ENOUGH_SPACE'));
    }
    const [saved] = await db.execute('UPDATE asteroid_players SET grants=? WHERE event_id=? AND user_id=? AND grants IS NULL AND final_rank=?',
        [JSON.stringify(result),eventId,user.id,rank]);
    check(saved.affectedRows===1);
    return {result};
}
async function handle(db,user,route,body,projectOwned,busy) {
    const {row,wire} = await event(db,true);
    const eventId = wire?.raid_event_id;
    if (route==='event/check') {
        const [rooms] = await db.execute('SELECT room_id FROM room_ids WHERE room_id=?',[user.room_id]);
        check(rooms.length===1 && rooms[0].room_id===user.room_id && user.room_id!=='0');
        if (wire) await wallet(db,user,eventId,true);
        return {success:true};
    }
    const brackets = eventId===originalEventId ? originalBrackets :
        originalBrackets.map(r=>({...r,raid_event_id:eventId}));
    if (route==='event/brackets') return {results:wire ? brackets : []};
    if (route==='shard/scores') {
        if (!wire) fail('FAILED',404);
        if (body.range!==6) fail('FAILED',400);
        return (await scores(db,user,row,wire.current_state==='reward')).board;
    }
    const claiming = route==='event/claimRewards';
    if (!wire || (claiming && body.event_id!==eventId)) {
        if (claiming) fail('NO_REWARDS_PENDING');
        return {result:[]};
    }
    const [[player]] = await db.execute('SELECT grants FROM asteroid_players WHERE event_id=? AND user_id=?',[eventId,user.id]);
    if (wire?.current_state!=='reward' || player?.grants) {
        if (claiming) fail(player?.grants ? 'ALREADY_CLAIMED' : 'NO_REWARDS_PENDING');
        return {result:[]};
    }
    const {rank,board} = await scores(db,user,row,true);
    const tier = brackets.filter(r=>r.reward_bracket_start<=rank && rank<=r.reward_bracket_end);
    if (!tier.length) {
        if (claiming) fail('NO_REWARDS_PENDING');
        return {result:[]};
    }
    const won = wire.current_health===0;
    if (!claiming) return {result:[{event_id:eventId,scores:board,rewards:brackets,event_data:wire,did_win:{did_win:won}}]};
    check(!busy(user.player_id));
    await checkEventParty(db,user.player_id);
    return grant.rankedPayout(db,user,'raid',eventId,async ()=>{
        const result = await claim(db,user,tier,won,rank,projectOwned,eventId);
        check(await clock(db)<row.ends_at);
        return result;
    });
}

function subscribe(pool,user,connection,expire) {
    if (!enabled()) return ()=>{};
    const {sseSend} = connection;
    let closed = false,timer,previous,previousId;
    async function poll() {
        try {
            const revision = connection.roomRevision;
            // Membership, the private refresh counter and shared HP belong to one snapshot.
            const [members] = await pool.execute('SELECT u.room_id,p.revision,e.*,EXISTS(SELECT 1 FROM room_ids r WHERE r.room_id=u.room_id '+
                'AND BINARY r.room_id=BINARY u.room_id) AS valid_room,'+
                'CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED) AS sampled_at '+
                'FROM users u LEFT JOIN asteroid_events e ON '+visible+' '+
                'LEFT JOIN asteroid_players p ON p.user_id=u.id AND p.event_id=e.event_id '+
                'WHERE u.id=? AND u.session_id=? LIMIT 2',[user.id,user.session_id]);
            const [member] = members;
            if (closed || !member) { closed = true; return; }
            if (revision!==connection.roomRevision) return;
            const wire = members.length===1 && member.event_id ? project(member,member.sampled_at) : null;
            const currentId = member.valid_room && member.room_id && member.room_id!=='0' && wire?.raid_event_id;
            if (previousId && previousId!==currentId) {
                sseSend('shard:raid-boss-removed',JSON.stringify({raid_event_id:previousId}));
                previous = undefined;
            }
            previousId = currentId;
            if (currentId) {
                const key = JSON.stringify([revision,member.room_id,member.revision,wire]);
                if (key!==previous) sseSend('shard:raid-boss-state-changed',JSON.stringify(wire));
                previous = key;
            }
            await expire(wire);
        } catch (err) { if (!closed) console.error('Raid stream',err.code ?? err.name); }
        finally { if (!closed) timer = setTimeout(poll,1000).unref(); }
    }
    void poll();
    return ()=>{ closed = true; clearTimeout(timer); };
}

function install(app,pool,start,projectOwned,busy) {
    for (const route of ['event/check','event/brackets','shard/scores','event/pendingRewards','event/claimRewards','session/battle-boss']) {
        app.post('/'+route,async (req,res,next)=>{
            if (!enabled()) return next();
            let db;
            try {
                const {session_id} = req.body ?? {};
                if (typeof session_id!=='string' || !session_id) fail('FAILED',400);
                if (route==='session/battle-boss') return res.json(await start(req.body));
                db = await pool.getConnection();
                await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
                await db.beginTransaction();
                const user = await lockAccount(db,session_id);
                const payload = await handle(db,user,route,req.body,projectOwned,busy);
                if (route==='event/claimRewards' && !(payload instanceof Rejection)) {
                    const payoutDb = db;
                    db = null;
                    return res.json(await grant.commitPayout(pool,payoutDb,payload));
                }
                await db.commit();
                // Freezing the standings can span the last instant of the claim window.
                if (route==='event/pendingRewards' && payload.result.length) {
                    const {wire:current} = await event(db);
                    const [pending] = payload.result;
                    if (current?.current_state!=='reward' || current.raid_event_id!==pending.event_id ||
                        current.shard_id!==pending.event_data.shard_id) return res.json({result:[]});
                    pending.event_data = current;
                }
                if (payload instanceof Rejection) return res.status(payload.status).json({error:{code:payload.message}});
                return res.json(payload);
            } catch (err) {
                if (db) {
                    try { await db.rollback(); } catch { db.destroy(); db=null; }
                }
                const status = err instanceof Rejection ? err.status : 500;
                if (status===500) console.error('Raid',err.code ?? err.name);
                return res.status(status).json({error:{code:status===500 || status===401 ? 'FAILED' : err.message}});
            } finally { db?.release(); }
        });
    }
}
module.exports = {subscribe,sameBattle,eventId:originalEventId,health,enabled,event,phase,permits,install,admit,receipt,refresh,record};
