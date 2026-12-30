'use strict';
const {checkEventParty} = require('./encounter-windows');
const {createHash} = require('node:crypto');
const {lockAccount,Rejection} = require('./account');
const grant = require('./grant');
const rewards = require('./arena-rewards.json');
const enabled = () => process.env.PM_NODE_GROWTH === 'campaign-v1' && process.env.PM_NODE_ARENA === 'encounter-v1';
const refill = 1800000;
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;
const iso = ms => new Date(ms).toISOString();
const boundaries = [['starts_at','NOT_STARTED'],['closes_at','ACTIVE'],['kickout_at','GRACE_NO_NEW_BATTLES'],
    ['rewards_at','GRACE_KICKOUT'],['ends_at','COOLDOWN']];
function check(ok,code='FAILED',status=409) {
    if (!ok) throw new Rejection(status,code);
}
async function clock(db) {
    const [[row]] = await db.query('SELECT CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED) AS ms');
    return row.ms;
}
function wire(event,now) {
    // A schedule correction can postpone claims, but settlement permanently closes combat.
    const [key,current_phase] = (event.settled || event.settled_rewards) && now<event.rewards_at
        ? ['rewards_at','GRACE_KICKOUT']
        : boundaries.find(([field])=>now<event[field]) ?? [null,'ENDED'];
    return {event_id:event.event_id,current_phase,phase_time_remaining:key ? event[key]-now : 0,
        reward_time_remaining:Math.max(0,event.rewards_at-now),data_time:iso(now),starting_energy:5,
        max_regen_energy:5,energy_refill_time_minutes:30,battle_energy_cost:1,battle_premium_energy_cost:2,
        maintenance:!!event.maintenance};
}
async function visible(db,now) {
    return (await db.execute('SELECT event_id,visible_at,starts_at,closes_at,kickout_at,rewards_at,ends_at,maintenance,settled_rewards IS NOT NULL AS settled '+
        'FROM pit_events WHERE visible_at<=? AND ends_at>? ORDER BY starts_at,event_id',[now,now]))[0];
}
// Each stream starts with a fresh projection. A slow database cannot overlap polls.
function subscribe(pool,send,drain) {
    if (!enabled()) return ()=>{};
    let seen = new Map(),timer,closed = false;
    async function poll() {
        try {
            const now = await clock(pool);
            const rows = await visible(pool,now);
            // Retry a stale calendar or a busy party without changing seen.
            if (closed || (drain && !await drain(rows,now)) || closed) return;
            const current = new Map();
            for (const row of rows) {
                const data = wire(row,now);
                // Freezing ranks during cooldown does not itself change the public calendar.
                const {settled,...schedule} = row;
                const signature = JSON.stringify([data.current_phase,schedule]);
                const old = seen.get(row.event_id);
                if (old?.signature!==signature) {
                    send(old ? 'arena:event-phase-change' : 'arena:event-started',JSON.stringify(data));
                }
                current.set(row.event_id,{signature,row});
            }
            for (const [id,{row}] of seen) if (!current.has(id)) {
                send('arena:event-phase-change',JSON.stringify({...wire(row,now),current_phase:'ENDED',
                    phase_time_remaining:0,reward_time_remaining:0}));
            }
            seen = current;
        } catch (err) { if (!closed) console.error('Fight Pit stream',err.code ?? err.name); }
        finally {
            if (!closed) timer = setTimeout(poll,1000).unref();
        }
    }
    void poll();
    return ()=>{ closed = true; clearTimeout(timer); };
}

async function playable(db) {
    if (!enabled()) return false;
    const now = await clock(db);
    // A calendar edit cannot reopen a settled ladder for battle admission.
    const [events] = await db.execute('SELECT 1 FROM pit_events WHERE maintenance=0 AND settled_rewards IS NULL '+
        'AND visible_at<=? AND starts_at<=? AND closes_at>? LIMIT 1',[now,now,now]);
    return events.length>0;
}
async function lock(db,id,{pending=false}={}) {
    check(typeof id==='string' && id.length>0,'FAILED',400);
    const [[event]] = await db.execute('SELECT * FROM pit_events WHERE event_id=? FOR UPDATE',[id]);
    const now = await clock(db);
    // Discovery is unlocked. Recheck the reward window after waiting for this event.
    if (pending && (!event || now<event.rewards_at || now>=event.ends_at)) return null;
    check(event && event.event_id===id && event.visible_at<=now && event.ends_at>now,'FAILED',404);
    return {event,now};
}
async function energy(db,id,user,now) {
    const key = [id,user.id];
    const [[row]] = await db.execute('SELECT energy,due FROM pit_players WHERE event_id=? AND user_id=? FOR UPDATE',key);
    let amount = row?.energy ?? 5, due = row?.due ?? null;
    if (!row) await db.execute('INSERT INTO pit_players (event_id,user_id) VALUES (?,?)',key);
    if (due!==null && now>=due) {
        const count = 1+Math.floor((now-due)/refill);
        amount = Math.min(5,amount+count);
        due = amount===5 ? null : due+count*refill;
        await db.execute('UPDATE pit_players SET energy=?,due=? WHERE event_id=? AND user_id=?',[amount,due,...key]);
    }
    return {energy_amount:amount,energy_time:iso(due===null ? now : due-refill)};
}
async function standings(db,id) {
    const [rows] = await db.execute('SELECT p.*,u.player_id,u.username,u.player_avatar_id,u.level FROM pit_players p '+
        'JOIN users u ON p.user_id=u.id WHERE event_id=? AND achieved_at IS NOT NULL '+
        'ORDER BY final_rank,score DESC,achieved_at,BINARY player_id',[id]);
    return rows;
}
// Bind the original opponents and room to the admission without retaining a session token.
function snapshotHash(entry) {
    const {battle_id,player_id,room_id,spawn_id,opponent_json,growth_json} = entry;
    return createHash('sha256').update(JSON.stringify([battle_id,player_id,room_id,spawn_id,
        decode(opponent_json),decode(growth_json)])).digest('hex');
}
async function admit(db,user,request,battle,actions) {
    const {event_id:id,use_energy,is_tutorial} = request;
    check(typeof use_energy==='boolean' && typeof is_tutorial==='boolean','FAILED',400);
    // Android 2.41.0 stays OCCUPIED while the Fight Pit menu is open.
    check(['WORLD','OCCUPIED'].includes(user.state) && user.room_id && user.room_id!=='0');
    const [rooms] = await db.execute('SELECT room_id FROM room_ids WHERE room_id=? FOR UPDATE',[user.room_id]);
    check(rooms.length===1 && rooms[0].room_id===user.room_id);
    // lockAccount serializes all admissions, including those from a second worker.
    const [active] = await db.execute("SELECT w.battle_id,w.turn_number,e.kickout_at,e.settled_rewards IS NOT NULL AS settled,"+
        "UNIX_TIMESTAMP(w.updated_at)*1000 AS touched FROM pit_matches m JOIN wild_encounters w USING(battle_id) "+
        "JOIN pit_events e USING(event_id) WHERE m.user_id=? AND w.outcome='ACTIVE'",[user.id]);
    const at = await clock(db);
    for (const old of active) {
        // updated_at has second precision. Allow its last millisecond before expiring a lost worker.
        check(old.settled || at>=Math.min(old.kickout_at,Number(old.touched)+181000),'SENT_INVITE_PENDING');
        const [expired] = await db.execute("UPDATE wild_encounters SET outcome='ABANDONED' "+
            "WHERE battle_id=? AND turn_number=? AND outcome='ACTIVE'",[old.battle_id,old.turn_number]);
        check(expired.affectedRows===1,'SENT_INVITE_PENDING');
    }
    const {event,now} = await lock(db,id);
    check(!event.maintenance,'ARENA_MAINTENANCE');
    check(!event.settled_rewards && now>=event.starts_at && now<event.closes_at,'ARENA_NOT_ACTIVE');
    const rows = await standings(db,id);
    const index = rows.findIndex(r=>r.user_id===user.id);
    const score = rows[index]?.score ?? 0;
    let {energy_amount:amount} = await energy(db,id,user,now);
    let payment;
    if (use_energy) {
        check(amount>0,'NOT_ENOUGH_ENERGY');
        const [prior] = await db.execute('SELECT 1 FROM pit_matches WHERE user_id=? AND tutorial=1 LIMIT 1',[user.id]);
        payment = is_tutorial && !prior.length ? 'TUTORIAL' : 'ENERGY';
        if (payment==='ENERGY') {
            await db.execute('UPDATE pit_players SET energy=?,due=COALESCE(due,?) WHERE event_id=? AND user_id=?',
                [--amount,now+refill,id,user.id]);
        }
    } else {
        check(amount===0);
        const [debit] = await db.execute('UPDATE users SET coupons=coupons-2 WHERE id=? AND coupons>=2',[user.id]);
        check(debit.affectedRows===1,'NOT_ENOUGH_COUPONS');
        payment = 'COUPONS';
        actions.SpendPremium = 2;
    }
    const [[entry]] = await db.execute('SELECT * FROM wild_encounters WHERE battle_id=?',[battle]);
    await db.execute('INSERT INTO pit_matches (battle_id,event_id,user_id,tutorial,payment,start_hash) VALUES (?,?,?,?,?,?)',
        [battle,id,user.id,is_tutorial,payment,snapshotHash(entry)]);
    check(await clock(db)<event.closes_at,'ARENA_NOT_ACTIVE');
    return {closes:event.closes_at,kickout:event.kickout_at,response:{event_id:id,shard_id:1,target_trophy_count:score,
        attacker_score:score,defender_score:score,found_opponent:true,used_energy:payment==='ENERGY',
        energy:amount,attacker_rank:index<0 ? rows.length+1 : index+1}};
}
async function combatWindow(db,id,forUpdate=false) {
    const [[event]] = await db.execute('SELECT event_id,starts_at,kickout_at,settled_rewards IS NOT NULL AS settled '+
        'FROM pit_events WHERE event_id=?'+(forUpdate?' FOR UPDATE':''),[id]);
    const now = await clock(db);
    if (!event || event.settled || now<event.starts_at || now>=event.kickout_at) return null;
    return {event,now};
}
// Unity subtracts the signed battle delta from the total standings change
// and attributes any remainder to a separate defensive battle.
function fameDelta(score,win) {
    return win ? 25 : Math.max(0,score-10)-score;
}
async function record(db,user,battle,outcome,actions,entry,{event,now}) {
    const id = event.event_id;
    const [[match]] = await db.execute('SELECT score_after,start_hash FROM pit_matches WHERE battle_id=? AND event_id=? AND user_id=? FOR UPDATE',
        [battle.battle_id,id,user.id]);
    check(match && match.score_after===null && match.start_hash===snapshotHash(entry));
    if (!['WIN','LOSE','RUN'].includes(outcome)) return event.kickout_at;
    const win = outcome==='WIN';
    const [[row]] = await db.execute('SELECT score,achieved_at,streak FROM pit_players WHERE event_id=? AND user_id=? FOR UPDATE',
        [id,user.id]);
    const score = row.score+fameDelta(row.score,win);
    const team = battle.player.owned_morties.map(m=>({id:m.morty_id,variant:m.variant}));
    await db.execute('UPDATE pit_players SET score=?,achieved_at=?,last_battle_at=?,streak=?,team=? WHERE event_id=? AND user_id=?',
        [score,score===row.score ? row.achieved_at ?? now : now,now,win ? row.streak+1 : 0,JSON.stringify(team),id,user.id]);
    await db.execute('UPDATE pit_matches SET score_after=? WHERE battle_id=?',[score,battle.battle_id]);
    if (outcome!=='RUN') actions.BattleCompleteArena = 1;
    if (win) actions.BattleWinArena = 1;
    return event.kickout_at;
}
const tier = (catalog,rank) => catalog.filter(t=>rank>=t.bracket_start && rank<=t.bracket_end);
async function settle(db,event,rows) {
    if (event.settled_rewards) return decode(event.settled_rewards);
    // Keep the event locked through every batch and the reward catalog snapshot.
    for (let i=0;i<rows.length;i+=250) {
        const batch = rows.slice(i,i+250);
        batch.forEach((row,j)=>{ row.final_rank = i+j+1; });
        const cases = batch.map(()=>'WHEN ? THEN ?').join(' ');
        const [saved] = await db.query('UPDATE pit_players SET final_rank=CASE user_id '+cases+
            ' END WHERE event_id=? AND user_id IN (?) AND final_rank IS NULL',
            [...batch.flatMap(row=>[row.user_id,row.final_rank]),event.event_id,batch.map(row=>row.user_id)]);
        check(saved.affectedRows===batch.length);
    }
    await db.execute('UPDATE pit_events SET settled_rewards=? WHERE event_id=?',[JSON.stringify(rewards),event.event_id]);
    return rewards;
}
// Android groups all components by rewards_name, then orders items within
// each bracket. Keep display metadata out of settlement and payout records.
function rewardBrackets(catalog) {
    const order=new Map();
    return catalog.map(row=>{
        const sort_order=(order.get(row.bracket_start) ?? 0)+1;
        order.set(row.bracket_start,sort_order);
        return {...row,rewards_name:'REWARDS_LIVE_1',sort_order};
    });
}

function scores(event,now,rows,user,catalog) {
    // Android iterates every leaderboard team, including missing previews.
    const results = rows.map((row,index)=>({event_id:event.event_id,player_id:row.player_id,is_player:row.user_id===user.id,
        rank_id:row.final_rank ?? index+1,reward_rank:row.final_rank ?? index+1,index:(row.final_rank ?? index+1)-1,shard_id:1,username:row.username ?? '',
        avatar:row.player_avatar_id ?? 'AvatarRickDefault',level:row.level,score:row.score,streak:row.streak,
        team:decode(row.team) ?? [],last_battle_time:iso(row.last_battle_at),current_time:iso(now)}));
    const mine = results.find(r=>r.is_player);
    check(mine,'ARENA_UNREGISTERED_PLAYER_ERROR',404);
    const [band] = tier(catalog,mine.rank_id);
    // Deleted accounts can leave gaps in the settled board.
    const scoreAt = rank=>results.find(r=>r.rank_id===rank)?.score ?? 0;
    return {id:event.event_id,results,promotion_trophy_amount:scoreAt((band?.bracket_start ?? 5001)-1),
        relegation_trophy_amount:band ? scoreAt(band.bracket_end+1) : 0};
}
// A later event lock or the rank snapshot commit can outlast an earlier
// season. Use one database instant for every countdown in the response.
async function pendingResponse(db,eligible) {
    if (!eligible.length) return {result:[]};
    const now = await clock(db);
    const result = eligible.filter(({event})=>event.rewards_at<=now && now<event.ends_at)
        .map(({event,rank,rewards})=>({event_id:event.event_id,rank,event_data:wire(event,now),rewards:rewardBrackets(rewards)}));
    return {result};
}

async function read(db,user,route,id) {
    if (route==='events/list') {
        const now = await clock(db);
        return {events:(await visible(db,now)).map(e=>wire(e,now))};
    }
    if (route==='rewards/pending/list') {
        const now = await clock(db);
        const [pending] = await db.execute('SELECT p.event_id FROM pit_players p JOIN pit_events e USING(event_id) '+
            'WHERE user_id=? AND achieved_at IS NOT NULL AND grants IS NULL AND rewards_at<=? AND ends_at>? ORDER BY event_id',
            [user.id,now,now]);
        const eligible = [];
        for (const row of pending) {
            const candidate = await lock(db,row.event_id,{pending:true});
            if (!candidate) continue;
            const {event} = candidate;
            const rows = await standings(db,event.event_id);
            const catalog = await settle(db,event,rows);
            const rank = rows.find(r=>r.user_id===user.id)?.final_rank;
            if (tier(catalog,rank).length) eligible.push({event,rank,rewards:catalog});
        }
        return eligible;
    }
    const {event,now} = await lock(db,id);
    if (route==='energy/fetch') return energy(db,id,user,now);
    const rows = await standings(db,id);
    const cooldown = now>=event.rewards_at;
    const catalog = cooldown || event.settled_rewards ? await settle(db,event,rows) : rewards;
    if (route==='rewards/list') return {rewards:rewardBrackets(catalog)};
    if (route==='scores/list') return scores(event,now,rows,user,catalog);
    const row = rows.find(r=>r.user_id===user.id);
    check(cooldown && row?.final_rank,'NO_REWARDS_PENDING');
    check(!row.grants,'ALREADY_CLAIMED');
    const components = tier(catalog,row.final_rank);
    check(components.length,'NO_REWARDS_PENDING');
    return grant.rankedPayout(db,user,'arena',id,async ()=>{
        const result = [];
        for (const c of components) result.push(await grant(db,user,c.base_type,c.base_quantity,
            c.base_parameters?.ids[0] ?? null,'NOT_ENOUGH_SPACE'));
        const [mark] = await db.execute('UPDATE pit_players SET grants=? WHERE event_id=? AND user_id=? AND grants IS NULL',
            [JSON.stringify(result),id,user.id]);
        check(mark.affectedRows===1);
        check(await clock(db)<event.ends_at);
        return {result};
    });
}

function install(app,pool,start,busy) {
    for (const route of ['events/list','energy/fetch','scores/list','rewards/list','rewards/pending/list','rewards/claim','battle/bot']) {
        app.post('/arena/'+route,async (req,res,next)=>{
            if (!enabled()) return next();
            let db;
            try {
                const {session_id,event_id} = req.body ?? {};
                check(typeof session_id==='string' && session_id.length,'FAILED',400);
                if (route==='battle/bot') return res.json(await start(req.body));
                db = await pool.getConnection();
                await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
                await db.beginTransaction();
                const user = await lockAccount(db,session_id);
                if (route==='rewards/claim') {
                    check(!busy(user.player_id));
                    await checkEventParty(db,user.player_id);
                }
                const payload = await read(db,user,route,event_id);
                if (route==='rewards/claim' && !(payload instanceof Rejection)) {
                    const payoutDb = db;
                    db = null;
                    return res.json(await grant.commitPayout(pool,payoutDb,payload));
                }
                await db.commit();
                if (route==='rewards/pending/list') return res.json(await pendingResponse(db,payload));
                // Settlement is durable even when the pending tier exceeds item capacity.
                if (payload instanceof Rejection) return res.status(payload.status).json({error:{code:payload.message}});
                return res.json(payload);
            } catch (err) {
                if (db) {
                    try { await db.rollback(); } catch { db.destroy(); db = null; }
                }
                const status = err instanceof Rejection ? err.status : 500;
                if (status===500) console.error('Fight Pit',err.code ?? err.name);
                const code = status===401 ? (route==='battle/bot' ? 'SESSION_ID_INVALID' : 'FAILED')
                    : status===500 ? 'FAILED' : err.message;
                return res.status(status).json({error:{code}});
            } finally { db?.release(); }
        });
    }
}
module.exports = {enabled,wire,clock,snapshotHash,subscribe,playable,admit,combatWindow,fameDelta,record,install};
