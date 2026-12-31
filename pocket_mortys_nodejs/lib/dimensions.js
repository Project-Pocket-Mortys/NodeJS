'use strict';
const {accountAction,inBattle} = require('./evolution');
const {checkEventParty} = require('./encounter-windows');
const avatars = require('./avatars');
const {randomUUID} = require('node:crypto');
const {readReceipt} = require('./commit-receipt');
const {Rejection,lockAccount} = require('./account');

const worlds = [1,5,15,30,5,10,15].map((min,index)=>({
    world_id:String(index+1),player_level:{min,max:50}
}));
const minimumLevel = id=>worlds.find(w=>w.world_id===id)?.player_level.min;

// The room table has no unique key on room_id. Exclude disconnect
// sentinels and IDs that resolve to multiple rows under the DB collation.
const joinableRoom = `TRIM(r.room_id) NOT IN ('','0','null') AND
    NOT EXISTS (SELECT 1 FROM room_ids other WHERE other.room_id=r.room_id AND other.id<>r.id)`;

// Callers hold the account lock. Match the saved ID exactly even when the
// database collation considers two different room names equivalent.
async function lockedWorld(db,user,{joinable=true}={}) {
    const [rows]=await db.execute(`SELECT room_id,world_id FROM room_ids r WHERE r.room_id=?
        ${joinable ? 'AND '+joinableRoom : ''} LIMIT 2 FOR UPDATE`,[user.room_id]);
    if (rows.length!==1 || rows[0].room_id!==user.room_id) return null;
    return String(rows[0].world_id);
}

const quests = new Map([
    [5,{items:['ItemDragonsTear','ItemDragonsSweat'],avatar:'AvatarFrank'}],
    [6,{items:[],avatar:'AvatarDrXenonBloom'}],
    [7,{items:['ItemSentientSwitchblade','ItemWristMountedMatterScanner'],avatar:'AvatarBethTheDestroyer'}]
]);
const owners = new Map();
for (const [id,quest] of quests) for (const item of quest.items) owners.set(item,id);
const flags = Object.fromEntries(worlds.map(w=>['dimension_'+w.world_id+'_owned',true]));
function check(ok,status=409) {
    if (!ok) throw new Rejection(status,'FAILED');
}
function dimension(id) {
    if (process.env.PM_NODE_DIMENSIONS!=='quests-v1' && typeof id==='string' && /^[1-7]$/.test(id)) id = Number(id);
    check(Number.isInteger(id) && id>=1 && id<=7,400);
    return id;
}

// All callers hold the account lock. Replaying a local checkpoint never replaces its first win.
async function parkProgress(db,user) {
    const [rows] = await db.execute('SELECT stage FROM park_wins WHERE user_id=? ORDER BY stage FOR UPDATE',[user.id]);
    check(rows.every((row,i)=>row.stage===i+1));
    return rows.length;
}

async function checkParkStage(db,user,stage) {
    const [finished] = await db.execute('SELECT 1 FROM dimension_progress WHERE user_id=? AND dimension_id=6 AND completed_at IS NOT NULL FOR UPDATE',[user.id]);
    check(!finished.length && Number.isInteger(stage) && stage>=1 && stage<=3);
    const cleared = await parkProgress(db,user);
    check(stage<=cleared+1);
    return stage===cleared+1;
}

async function recordParkWin(db,user,stage,battleId) {
    if (await checkParkStage(db,user,stage)) {
        await db.execute('INSERT INTO park_wins (user_id,stage,battle_id,won_at) VALUES (?,?,?,UTC_TIMESTAMP(6))',
            [user.id,stage,battleId]);
    }
}

async function questStock(db,player,name) {
    const [stock] = await db.execute('SELECT id,player_id,item_id,quantity FROM owned_items '+
        'WHERE player_id=? AND item_id=? LIMIT 2 FOR UPDATE',[player,name]);
    const entry = stock[0];
    if (entry) check(stock.length===1 && entry.item_id===name && entry.player_id===player &&
        Number.isInteger(entry.quantity) && entry.quantity>=0);
    return entry;
}

// The item response acknowledges ownership, including a replay. Verify the
// locked stack and any required checkpoint without executing the grant again.
async function confirmItem(pool,user,item,rowId,step) {
    const db = await pool.getConnection();
    try {
        await db.beginTransaction();
        const owner = await lockAccount(db,user.session_id);
        let valid = owner.id===user.id && owner.player_id===user.player_id;
        if (step!==undefined) {
            const [[saved]] = await db.execute('SELECT step FROM dimension_progress '+
                'WHERE user_id=? AND dimension_id=? FOR UPDATE',[owner.id,owners.get(item)]);
            valid = valid && saved?.step>=step;
        }
        const entry = await questStock(db,owner.player_id,item);
        await db.rollback();
        db.release();
        return valid && entry?.id===rowId && entry.quantity>0;
    } catch (err) {
        db.destroy();
        if (err instanceof Rejection) return false;
        throw err;
    }
}

async function acknowledgeItem(db,user,name,entry,onUncertainCommit,step) {
    let rowId = entry?.id;
    if (!entry) {
        const [created] = await db.execute('INSERT INTO owned_items (player_id,item_id,quantity) VALUES (?,?,1)',
            [user.player_id,name]);
        rowId = created.insertId;
    } else if (!entry.quantity) {
        if (step===undefined) throw new Rejection(409,'ITEM_ALREADY_OWNED');
        await db.execute('UPDATE owned_items SET quantity=1 WHERE id=?',[entry.id]);
    }
    onUncertainCommit(pool=>confirmItem(pool,user,name,rowId,step));
    return {item_id:name};
}

// A standalone installation can add migration 012 without enabling growth.
// An explicitly configured quest profile must never silently lose its checkpoints.
async function checkpoints(db) {
    if (process.env.PM_NODE_DIMENSIONS==='quests-v1') return true;
    const [[table]] = await db.query("SELECT ENGINE FROM information_schema.TABLES "+
        "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='dimension_progress'");
    if (!table) return false;
    check(table.ENGINE==='InnoDB',500);
    return true;
}

async function advance(db,user,id,item,battles,parkEnabled,onUncertainCommit) {
    const quest = quests.get(id);
    check(quest,400);
    const key = [user.id,id];
    const player = user.player_id;
    const tracked = await checkpoints(db);
    if (!tracked && item) return acknowledgeItem(db,user,item,await questStock(db,player,item),onUncertainCommit);
    let row = {step:0};
    if (tracked) {
        await db.execute('INSERT INTO dimension_progress (user_id,dimension_id) VALUES (?,?) ON DUPLICATE KEY UPDATE step=step',key);
        [[row]] = await db.execute('SELECT * FROM dimension_progress WHERE user_id=? AND dimension_id=? FOR UPDATE',key);
        if (row.completed_at && !item) return {rewards:[]};
    }
    check(user.state==='WORLD' && user.level>=minimumLevel(String(id)) && !inBattle(battles,player));
    await checkEventParty(db,player);
    // A row lock cannot stop another connection inserting a duplicate
    // room ID. Check again after the inventory and checkpoint writes.
    const checkRoom = async ()=>check(await lockedWorld(db,user)===String(id));
    await checkRoom();

    // Restore only a consecutive prefix. A consumed checkpoint never grants another copy.
    let step = row.step;
    let requestedEntry;
    for (const [index,name] of quest.items.entries()) {
        const entry = await questStock(db,player,name);
        if (name===item && !entry?.quantity) {
            check(index===step && !row.completed_at);
            ++step;
        } else if (index===step && entry?.quantity) ++step;
        if (name===item) {
            check(step>index);
            // Continue through later legacy stock before saving the checkpoint.
            requestedEntry = entry;
        }
    }
    if (item) {
        const response = await acknowledgeItem(db,user,item,requestedEntry,onUncertainCommit,step);
        await db.execute('UPDATE dimension_progress SET step=? WHERE user_id=? AND dimension_id=?',[step,...key]);
        await checkRoom();
        return response;
    }
    check(step===quest.items.length);
    if (id===6 && parkEnabled) check(await parkProgress(db,user)===3);
    const rewards = await avatars.award(db,player,quest.avatar);
    if (!tracked) {
        await checkRoom();
        return {rewards};
    }
    // A previously owned avatar or a concurrent retry cannot identify this transaction.
    const receipt = Object.hasOwn(row,'completion_receipt') ? randomUUID() : null;
    const [saved] = await db.execute('UPDATE dimension_progress SET step=?,completed_at=UTC_TIMESTAMP(6),avatar_id=?'+
        (receipt ? ',completion_receipt=?' : '')+' WHERE user_id=? AND dimension_id=? AND completed_at IS NULL',
        [step,quest.avatar,...(receipt ? [receipt] : []),...key]);
    check(saved.affectedRows===1);
    await checkRoom();
    if (receipt) onUncertainCommit(async pool=>{
        const confirmed = await readReceipt(pool,'SELECT user_id,dimension_id,avatar_id FROM dimension_progress '+
            'WHERE completion_receipt=? AND completed_at IS NOT NULL',receipt);
        return confirmed?.user_id===user.id && confirmed.dimension_id===id && confirmed.avatar_id===quest.avatar;
    });
    return {rewards};
}

function install(app,pool,battles,parkEnabled=false) {
    avatars.install(app,pool,new Set([...quests.values()].map(quest=>quest.avatar)));
    function route(path,action) {
        const handle = accountAction(pool,action,{unauthorized:'NOT_AUTHENTICATED'});
        app.post('/session/'+path,handle);
    }
    route('dimensions/query',()=>flags);
    route('dimensions/buy',(db,user,body)=>{
        dimension(body.dimension_to_buy_id);
        throw new Rejection(409,'PLAYER_ALREADY_OWNS_DIMENSION');
    });
    route('dimensions/check-if-dimension-ftue-rewards-dispensed',async (db,user,body)=>{
        const id = dimension(body.dimension_id);
        if (!quests.has(id) || !await checkpoints(db)) return {hasFTUERewardsBeenDispensed:false};
        const [rows] = await db.execute('SELECT 1 FROM dimension_progress WHERE user_id=? AND dimension_id=? '+
            'AND completed_at IS NOT NULL',[user.id,id]);
        return {hasFTUERewardsBeenDispensed:rows.length===1};
    });
    route('dimensions/dispense-dimension-ftue-rewards',(db,user,body,onUncertainCommit)=>
        advance(db,user,dimension(body.dimension_id),null,battles,parkEnabled,onUncertainCommit));
    const dispense = accountAction(pool,(db,user,body,onUncertainCommit)=>
        advance(db,user,owners.get(body.item_id),body.item_id,battles,false,onUncertainCommit),
        {unauthorized:'NOT_AUTHENTICATED',failure:process.env.PM_NODE_DIMENSIONS==='quests-v1'?'FAILED':'SERVER_ERROR'});
    app.post('/session/dispense-item',(req,res)=>{
        if (process.env.PM_NODE_DIMENSIONS!=='quests-v1' && (!req.body?.session_id || !req.body.item_id))
            return res.status(400).json({error:{code:'BAD_REQUEST'}});
        return dispense(req,res);
    });
}
module.exports = {joinableRoom,lockedWorld,install,worlds,minimumLevel,checkParkStage,recordParkWin};
