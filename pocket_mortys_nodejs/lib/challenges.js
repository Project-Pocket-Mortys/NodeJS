'use strict';
const {createHash,randomUUID} = require('node:crypto');
const catalog = require('./challenge-boards.json');
const {Rejection,lockAccount} = require('./account');
const enabled = () => process.env.PM_NODE_GROWTH === 'campaign-v1' &&
    process.env.PM_NODE_CHALLENGES === 'rotate-v1';
const supported = new Set(['WildMorty','BattleWinPvWM','BattleCatchPvWM','PurchaseItemNumber',
    'UseItemNumber','SpendGrind','SpendPremium','EvolveMorty','MortyLevelUp','Craft',
    'BattleCompletePvP','BattleWinPvP']);
let send;
function check(ok,status=409) {
    if (!ok) throw new Rejection(status,'FAILED');
}
function periods(now) {
    const day = Math.floor(now/86400);
    const weekday = new Date(now*1000).getUTCDay();
    return {daily:(day+1)*86400,weekly:(day+7-(weekday+6)%7)*86400};
}

function draw(player,kind,end,enrolled,level) {
    const {templates,limit} = catalog[kind];
    const seed = [player,kind,new Date(end*1000).toISOString().slice(0,19).replace('T',' ')].join('|');
    const ranked = Object.keys(templates).map(id => [id,createHash('sha256').update(seed+'|'+id).digest('hex')])
        .sort((a,b) => a[1]<b[1] ? -1 : a[1]>b[1] ? 1 : 0);
    const chosen = new Map();
    for (const [id] of ranked) {
        const t = templates[id];
        if (t.tag === 'PlayerLevelUp') {
            if (!enrolled || !(level >= 1 && level <= 95)) continue;
        } else if (!supported.has(t.tag)) continue;
        if (!enrolled && ['BattleCompletePvP','BattleWinPvP'].includes(t.tag)) continue;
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
async function boards(db,user) {
    const now = await timestamp(db);
    const [rows] = await db.execute('SELECT * FROM challenge_assignments WHERE user_id=? AND ends_at>? FOR UPDATE',
        [user.id,now]);
    let enrolled;
    for (const [kind,end] of Object.entries(periods(now))) {
        const daily = Number(kind==='daily');
        if (rows.some(row=>row.is_daily===daily && row.ends_at===end)) continue;
        if (enrolled === undefined) {
            const [receipts] = await db.execute('SELECT 1 FROM trainer_growth WHERE user_id=? AND player_id=?',
                [user.id,user.player_id]);
            enrolled = receipts.length === 1;
        }
        for (const template of draw(user.player_id,kind,end,enrolled,user.level)) {
            const row = {...template,user_id:user.id,challenge_id:randomUUID(),is_daily:daily,ends_at:end,
                progress:0,claimed_at:null};
            await db.query('INSERT INTO challenge_assignments SET ?',[row]);
            rows.push(row);
        }
    }
    return rows.sort((a,b)=>a.ends_at-b.ends_at || a.challenge_id.localeCompare(b.challenge_id));
}

function wire(row) {
    const {challenge_id,tag,progress,target,reward_type,reward_id,reward_amount} = row;
    return {challenge_id,tag,tag_id:null,is_daily:!!row.is_daily,progress,target,reward_type,reward_id,reward_amount,
        end_time:new Date(row.ends_at*1000).toISOString(),cooldown_expires:row.claimed_at === null ? null : row.ends_at};
}

async function available(db,id) {
    if (!enabled()) return false;
    const [rows] = await db.execute('SELECT 1 FROM challenge_assignments WHERE user_id=? AND ends_at>UNIX_TIMESTAMP() '+
        'AND claimed_at IS NULL AND progress=target LIMIT 1',[id]);
    return rows.length > 0;
}

async function advance(db,user,actions) {
    if (!enabled() || !Object.values(actions).some(n => n>0)) return false;
    const rows = await boards(db,user);
    let completed = false;
    for (const row of rows) {
        if (row.claimed_at !== null || row.progress >= row.target || !Object.hasOwn(actions,row.tag)) continue;
        const amount = actions[row.tag];
        check(Number.isSafeInteger(amount) && amount >= 0);
        if (!amount) continue;
        const next = Math.min(row.progress+amount,row.target);
        const [result] = await db.execute('UPDATE challenge_assignments SET progress=? WHERE challenge_id=? AND user_id=? AND progress=?',
            [next,row.challenge_id,user.id,row.progress]);
        check(result.affectedRows === 1);
        if (next === row.target) completed = true;
    }
    return completed;
}

// A failed write or failed commit must never notify the client.
async function commit(db,user,actions={}) {
    const notify = await advance(db,user,actions);
    await db.commit();
    if (notify && user.room_id && user.room_id !== '0') send(user.player_id,'challenge:complete',[]);
}

async function grant(db,user,row) {
    const {reward_type:type,reward_amount:amount,reward_id:item_id} = row;
    const template = catalog[row.is_daily?'daily':'weekly'].templates[row.template_id];
    check(template && template.tag === row.tag && template.target === row.target &&
        template.reward_type === type && template.reward_amount === amount && template.reward_id === item_id);
    const result = {type,amount,amount_received:amount};
    if (type === 'ITEM') {
        const [stock] = await db.execute('SELECT id,player_id,item_id,quantity FROM owned_items '+
            'WHERE player_id=? AND item_id=? LIMIT 2 FOR UPDATE',[user.player_id,item_id]);
        const item = stock[0];
        check(!item || (stock.length === 1 && item.player_id === user.player_id && item.item_id === item_id &&
            Number.isInteger(item.quantity) && item.quantity >= 0));
        const quantity = (item?.quantity ?? 0)+amount;
        check(quantity <= 10);
        if (item) await db.execute('UPDATE owned_items SET quantity=? WHERE id=?',[quantity,item.id]);
        else await db.execute('INSERT INTO owned_items (player_id,item_id,quantity) VALUES (?,?,?)',
            [user.player_id,item_id,quantity]);
        return {...result,item_id,quantity};
    }
    check(type === 'COIN' || type === 'COUPON');
    const column = type === 'COIN' ? 'coins' : 'coupons';
    const balance = user[column];
    check(Number.isInteger(balance) && balance >= 0 && balance <= 2147483647-amount);
    const quantity = balance+amount;
    await db.execute('UPDATE users SET '+column+'=? WHERE id=?',[quantity,user.id]);
    return {...result,quantity};
}

async function claim(db,user,id) {
    const [[row]] = await db.execute('SELECT * FROM challenge_assignments WHERE user_id=? AND challenge_id=? FOR UPDATE',
        [user.id,id]);
    check(row && row.challenge_id === id,404);
    const [updated] = await db.execute('UPDATE challenge_assignments SET claimed_at=UNIX_TIMESTAMP() '+
        'WHERE user_id=? AND challenge_id=? AND claimed_at IS NULL AND progress=target AND ends_at>UNIX_TIMESTAMP()',
        [user.id,id]);
    check(updated.affectedRows === 1);
    const reward = await grant(db,user,row);
    return {challenge_reward:await available(db,user.id),challenge:wire({...row,claimed_at:true}),reward};
}

function install(app,pool,privateSend) {
    send = privateSend;
    for (const action of ['list','claim-reward']) {
        app.post('/session/challenge/'+action,async (req,res,next) => {
            if (!enabled()) return next();
            let db;
            try {
                const {session_id,challenge_id} = req.body ?? {};
                check(typeof session_id === 'string' && session_id.length,400);
                if (action !== 'list') check(typeof challenge_id === 'string' && challenge_id.length,400);
                db = await pool.getConnection();
                await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
                await db.beginTransaction();
                const user = await lockAccount(db,session_id);
                const result = action === 'list' ? (await boards(db,user)).map(wire) : await claim(db,user,challenge_id);
                await db.commit();
                return res.json(result);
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
module.exports = {install,enabled,available,advance,commit,periods,draw};
