'use strict';
const {createHash,randomUUID} = require('node:crypto');
const payout = require('./grant');
const catalog = require('./challenge-boards.json');
const {Rejection,lockAccount,trainerRecord,validTrainerXp} = require('./account');
const enabled = () => process.env.PM_NODE_GROWTH === 'campaign-v1' &&
    process.env.PM_NODE_CHALLENGES === 'rotate-v1';
const supported = new Set(['WildMorty','BattleWinPvWM','BattleCatchPvWM','PurchaseItemNumber',
    'UseItemNumber','SpendGrind','SpendPremium','EvolveMorty','MortyLevelUp','Craft','FriendAdd',
    'BattleCompletePvP','BattleWinPvP']);
let send,recoveryPool;
function check(ok,status=409) {
    if (!ok) throw new Rejection(status,'FAILED');
}
function periods(now) {
    const day = Math.floor(now/86400);
    const weekday = new Date(now*1000).getUTCDay();
    return {daily:(day+1)*86400,weekly:(day+7-(weekday+6)%7)*86400};
}

function draw(player,kind,end,enrolled,level,pit=false,trainerBattles=true) {
    const {templates,limit} = catalog[kind];
    const seed = [player,kind,new Date(end*1000).toISOString().slice(0,19).replace('T',' ')].join('|');
    const ranked = Object.keys(templates).map(id => [id,createHash('sha256').update(seed+'|'+id).digest('hex')])
        .sort((a,b) => a[1]<b[1] ? -1 : a[1]>b[1] ? 1 : 0);
    const chosen = new Map();
    for (const [id] of ranked) {
        const t = templates[id];
        if (t.tag === 'PlayerLevelUp') {
            if (!enrolled || !(level >= 1 && level <= 95)) continue;
        } else if (['BattleCompleteArena','BattleWinArena'].includes(t.tag)) {
            if (!pit) continue;
        } else if (!supported.has(t.tag)) continue;
        if (!trainerBattles && ['BattleCompletePvP','BattleWinPvP'].includes(t.tag)) continue;
        if (!chosen.has(t.tag)) chosen.set(t.tag,{template_id:id,...t});
        if (chosen.size === limit) break;
    }
    return [...chosen.values()];
}

async function timestamp(db) {
    const [[{now}]] = await db.query('SELECT UNIX_TIMESTAMP() AS now');
    return Number(now);
}

// The caller holds the authenticated user lock. One transaction inserts a complete cadence.
async function boards(db,user,now) {
    now ??= await timestamp(db);
    const [rows] = await db.execute('SELECT * FROM challenge_assignments WHERE user_id=? AND ends_at>? FOR UPDATE',
        [user.id,now]);
    let enrolled,pit,trainerBattles;
    for (const [kind,end] of Object.entries(periods(now))) {
        const daily = Number(kind==='daily');
        if (rows.some(row=>row.is_daily===daily && row.ends_at===end)) continue;
        if (enrolled === undefined) {
            const receipt = await trainerRecord(db,user);
            enrolled = !!receipt && receipt.player_id===user.player_id && validTrainerXp(receipt);
            // Older accounts can compete without a trainer XP record. A mismatched
            // record blocks admission, so do not assign an unreachable objective.
            trainerBattles = enrolled || !receipt;
            pit = trainerBattles && await require('./arena').playable(db);
        }
        for (const template of draw(user.player_id,kind,end,enrolled,user.level,pit,trainerBattles)) {
            const row = {...template,user_id:user.id,challenge_id:randomUUID(),is_daily:daily,ends_at:end,
                progress:0,claimed_at:null};
            await db.query('INSERT INTO challenge_assignments SET ?',[row]);
            rows.push(row);
        }
    }
    return rows;
}

// A claim or a UTC reset can overtake the acknowledgement of the board
// transaction. Read the current assignments and their clock in one snapshot.
async function listBoard(db,user) {
    for (let attempt=0; attempt<2; attempt++) {
        await boards(db,user);
        await db.commit();
        const [rows] = await db.execute('SELECT c.*,UNIX_TIMESTAMP() AS sampled_at FROM users u '+
            'LEFT JOIN challenge_assignments c ON c.user_id=u.id AND c.ends_at>UNIX_TIMESTAMP() '+
            'WHERE u.id=? AND BINARY u.player_id=? AND BINARY u.session_id=?',
            [user.id,user.player_id,user.session_id]);
        check(rows.length,401);
        const {daily,weekly}=periods(rows[0].sampled_at);
        if (rows.some(r=>r.is_daily===1 && r.ends_at===daily) &&
            rows.some(r=>r.is_daily===0 && r.ends_at===weekly)) {
            return rows.sort((a,b)=>a.ends_at-b.ends_at || a.challenge_id.localeCompare(b.challenge_id)).map(wire);
        }
        // Only redraw under the original account's lock. A concurrent
        // request may already have created the missing daily or weekly rows.
        if (attempt===1) break;
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        const owner=await lockAccount(db,user.session_id);
        check(owner.id===user.id && owner.player_id===user.player_id,401);
        user=owner;
    }
    throw new Rejection(409,'FAILED');
}

function wire(row) {
    const {challenge_id,tag,progress,target,reward_type,reward_id,reward_amount} = row;
    // Android Convert.ToDateTime localizes a trailing Z, then the countdown
    // compares those wall-clock ticks directly with UtcNow. Keep UTC fields.
    return {challenge_id,tag,tag_id:null,is_daily:!!row.is_daily,progress,target,reward_type,reward_id,reward_amount,
        end_time:new Date(row.ends_at*1000).toISOString().slice(0,-1),cooldown_expires:row.claimed_at === null ? null : row.ends_at};
}

async function available(db,id) {
    if (!enabled()) return false;
    const [rows] = await db.execute('SELECT 1 FROM challenge_assignments WHERE user_id=? AND ends_at>UNIX_TIMESTAMP() '+
        'AND claimed_at IS NULL AND progress=target LIMIT 1',[id]);
    return rows.length > 0;
}

async function advanceAndGetCompletions(db,user,actions,now) {
    if (!enabled() || !Object.values(actions).some(n => n>0)) return [];
    const rows = await boards(db,user,now);
    const ids = [];
    for (const row of rows) {
        if (row.claimed_at !== null || row.progress >= row.target || !Object.hasOwn(actions,row.tag)) continue;
        const amount = actions[row.tag];
        check(Number.isSafeInteger(amount) && amount >= 0);
        if (!amount) continue;
        const next = Math.min(row.progress+amount,row.target);
        const [result] = await db.execute('UPDATE challenge_assignments SET progress=? WHERE challenge_id=? AND user_id=? AND progress=?',
            [next,row.challenge_id,user.id,row.progress]);
        check(result.affectedRows === 1);
        if (next === row.target) ids.push(row.challenge_id);
    }
    return ids;
}

// Android sets the reward flag on receipt. A claim or reset can finish
// before COMMIT returns, so only signal still-pending completions from this action.
async function notifyCompleted(db,completed) {
    if (!completed.length) return;
    let pending;
    try {
        const ids = completed.flatMap(entry=>entry.ids);
        [pending] = await db.query('SELECT user_id,challenge_id FROM challenge_assignments '+
            'WHERE challenge_id IN (?) AND ends_at>UNIX_TIMESTAMP() AND claimed_at IS NULL AND progress=target',[ids]);
    } catch (error) {
        // The original action is durable even when this read is unavailable.
        console.error('Challenge notification check unavailable',error.code ?? error.name);
        return;
    }
    for (const {member,ids} of completed) {
        if (pending.some(row=>row.user_id===member.id && ids.includes(row.challenge_id))) alertOwner(member);
    }
}

// A failed write or failed commit must never notify the client.
async function commit(db,user,actions={},beforeCommit,verifyCommit) {
    const ids = await advanceAndGetCompletions(db,user,actions);
    if (beforeCommit) await beforeCommit();
    try {
        await db.commit();
    } catch (error) {
        if (!verifyCommit || !await verifyCommit()) throw error;
        // Receipt verification discards the uncertain transaction connection.
        db = recoveryPool;
    }
    if (ids.length) await notifyCompleted(db,[{member:user,ids}]);
}

// Evaluate both boards against one UTC instant even if the second write crosses midnight.
async function commitFriendship(db,members) {
    const now = await timestamp(db);
    const completed = [];
    for (const member of members) {
        const ids = await advanceAndGetCompletions(db,member,{FriendAdd:1},now);
        if (ids.length) completed.push({member,ids});
    }
    await db.commit();
    await notifyCompleted(db,completed);
}

function alertOwner(user) {
    if (user.room_id && user.room_id !== '0') send(user.player_id,'challenge:complete',[]);
}

async function grant(db,user,row) {
    const {reward_type:type,reward_amount:amount,reward_id:item_id} = row;
    const template = catalog[row.is_daily?'daily':'weekly'].templates[row.template_id];
    check(template && template.tag === row.tag && template.target === row.target &&
        template.reward_type === type && template.reward_amount === amount && template.reward_id === item_id);
    return payout(db,user,type,amount,item_id);
}

async function claim(db,user,id) {
    const [[row]] = await db.execute('SELECT * FROM challenge_assignments WHERE user_id=? AND challenge_id=? FOR UPDATE',
        [user.id,id]);
    check(row && row.challenge_id === id,404);
    const [updated] = await db.execute('UPDATE challenge_assignments SET claimed_at=UNIX_TIMESTAMP() '+
        'WHERE user_id=? AND challenge_id=? AND claimed_at IS NULL AND progress=target AND ends_at>UNIX_TIMESTAMP()',
        [user.id,id]);
    check(updated.affectedRows === 1);
    const receipt = await payout.stageReceipt(db,user,row.is_daily ? 'daily' : 'weekly',id);
    const reward = await grant(db,user,row);
    const challenge_reward = await available(db,user.id);
    // A grant can wait for an inventory lock across daily or weekly rollover.
    check(await timestamp(db) < row.ends_at);
    return {receipt,user,payload:{challenge_reward,challenge:wire({...row,claimed_at:true}),reward}};
}

function install(app,pool,privateSend) {
    send = privateSend;
    recoveryPool = pool;
    for (const action of ['list','claim-reward']) {
        app.post('/session/challenge/'+action,async (req,res) => {
            const rotating = enabled();
            if (!rotating) {
                res.set('Access-Control-Allow-Origin','*');
                res.vary('Accept-Encoding');
            }
            let db;
            try {
                const session_id = req.body?.session_id ?? (rotating ? undefined : req.headers.session_id);
                const challenge_id = req.body?.challenge_id ?? (rotating ? undefined : req.headers.challenge_id);
                check(typeof session_id === 'string' && session_id.length,400);
                if (action !== 'list') check(typeof challenge_id === 'string' && challenge_id.length,400);
                db = await pool.getConnection();
                await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
                await db.beginTransaction();
                const user = await lockAccount(db,session_id);
                // Shared dump rows have no owner or claim receipt. Never present them
                // as personal assignments, even if they appear complete.
                if (action === 'list' && rotating) return res.json(await listBoard(db,user));
                if (action !== 'list') {
                    check(rotating,404);
                    const staged = await claim(db,user,challenge_id);
                    const payoutDb = db;
                    db = null;
                    return res.json(await payout.commitPayout(pool,payoutDb,staged));
                }
                await db.commit();
                return res.json([]);
            } catch (error) {
                if (db) {
                    try { await db.rollback(); } catch { db.destroy(); db = null; }
                }
                const status = error instanceof Rejection ? error.status : 500;
                if (status === 500) console.error('Challenge failed',error.code ?? error.name);
                return res.status(status).json({error:{code:status===401?'SESSION_ID_INVALID':'FAILED'}});
            } finally { db?.release(); }
        });
    }
}
module.exports = {install,enabled,available,commit,commitFriendship,periods,draw};
