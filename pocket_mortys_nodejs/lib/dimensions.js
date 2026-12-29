'use strict';
const {accountAction,inBattle} = require('./evolution');
const {Rejection} = require('./account');

const quests = new Map([
    [5,{level:5,items:['ItemDragonsTear','ItemDragonsSweat'],avatar:'AvatarFrank'}],
    [6,{level:10,items:[],avatar:'AvatarDrXenonBloom'}],
    [7,{level:15,items:['ItemSentientSwitchblade','ItemWristMountedMatterScanner'],avatar:'AvatarBethTheDestroyer'}]
]);
const owners = new Map();
for (const [id,quest] of quests) for (const item of quest.items) owners.set(item,id);
const flags = Object.fromEntries(Array.from({length:7},(_,i)=>['dimension_'+(i+1)+'_owned',true]));
function check(ok,status=409) {
    if (!ok) throw new Rejection(status,'FAILED');
}
function dimension(id) {
    check(Number.isInteger(id) && id>=1 && id<=7,400);
    return id;
}

async function award(db,player,avatar) {
    const [rows] = await db.execute('SELECT id,player_id,player_avatar_id FROM owned_avatars WHERE player_id=? LIMIT 2 FOR UPDATE',[player]);
    let owned = [];
    if (rows.length) {
        check(rows.length===1 && rows[0].player_id===player);
        try { owned = JSON.parse(rows[0].player_avatar_id); }
        catch { throw new Rejection(409,'FAILED'); }
        check(Array.isArray(owned) && owned.every(id=>typeof id==='string' && id && id.trim()===id));
        if (owned.includes(avatar)) return [];
    }
    owned.push(avatar);
    const json = JSON.stringify(owned);
    if (rows.length) await db.execute('UPDATE owned_avatars SET player_avatar_id=? WHERE id=?',[json,rows[0].id]);
    else await db.execute('INSERT INTO owned_avatars (player_id,player_avatar_id) VALUES (?,?)',[player,json]);
    return [{id:avatar,type:'AVATAR',amount:1,player_avatar_id:avatar}];
}

async function advance(db,user,id,item,battles) {
    const quest = quests.get(id);
    check(quest,400);
    const key = [user.id,id];
    const player = user.player_id;
    await db.execute('INSERT INTO dimension_progress (user_id,dimension_id) VALUES (?,?) ON DUPLICATE KEY UPDATE step=step',key);
    const [[row]] = await db.execute('SELECT * FROM dimension_progress WHERE user_id=? AND dimension_id=? FOR UPDATE',key);
    if (row.completed_at && !item) return {rewards:[]};
    check(user.state==='WORLD' && user.level>=quest.level && !inBattle(battles,player));
    const [rooms] = await db.execute('SELECT room_id,world_id FROM room_ids WHERE room_id=? LIMIT 2 FOR UPDATE',[user.room_id]);
    check(rooms.length===1 && rooms[0].room_id===user.room_id && String(rooms[0].world_id)===String(id));

    // Restore only a consecutive prefix. A consumed checkpoint never grants another copy.
    let step = row.step;
    for (const [index,name] of quest.items.entries()) {
        const [stock] = await db.execute('SELECT id,player_id,item_id,quantity FROM owned_items '+
            'WHERE player_id=? AND item_id=? LIMIT 2 FOR UPDATE',[player,name]);
        const entry = stock[0];
        if (entry) check(stock.length===1 && entry.item_id===name && entry.player_id===player &&
            Number.isInteger(entry.quantity) && entry.quantity>=0);
        if (name===item && !entry?.quantity) {
            check(index===step && !row.completed_at);
            if (entry) await db.execute('UPDATE owned_items SET quantity=1 WHERE id=?',[entry.id]);
            else await db.execute('INSERT INTO owned_items (player_id,item_id,quantity) VALUES (?,?,1)',[player,name]);
            ++step;
        } else if (index===step && entry?.quantity) ++step;
        if (name===item) {
            check(step>index);
            await db.execute('UPDATE dimension_progress SET step=? WHERE user_id=? AND dimension_id=?',[step,...key]);
            return {item_id:name};
        }
    }
    check(!item && step===quest.items.length);
    const rewards = await award(db,player,quest.avatar);
    const [saved] = await db.execute('UPDATE dimension_progress SET step=?,completed_at=UTC_TIMESTAMP(6),avatar_id=? '+
        'WHERE user_id=? AND dimension_id=? AND completed_at IS NULL',[step,quest.avatar,...key]);
    check(saved.affectedRows===1);
    return {rewards};
}

function install(app,pool,battles) {
    function route(path,action) {
        const handle = accountAction(pool,action,{unauthorized:'NOT_AUTHENTICATED'});
        app.post('/session/'+path,(req,res,next)=>process.env.PM_NODE_DIMENSIONS==='quests-v1' ? handle(req,res) : next());
    }
    route('dimensions/query',()=>flags);
    route('dimensions/buy',(db,user,body)=>{
        dimension(body.dimension_to_buy_id);
        throw new Rejection(409,'PLAYER_ALREADY_OWNS_DIMENSION');
    });
    route('dimensions/check-if-dimension-ftue-rewards-dispensed',async (db,user,body)=>{
        const [rows] = await db.execute('SELECT 1 FROM dimension_progress WHERE user_id=? AND dimension_id=? '+
            'AND completed_at IS NOT NULL',[user.id,dimension(body.dimension_id)]);
        return {hasFTUERewardsBeenDispensed:rows.length===1};
    });
    route('dimensions/dispense-dimension-ftue-rewards',(db,user,body)=>
        advance(db,user,dimension(body.dimension_id),null,battles));
    route('dispense-item',(db,user,body)=>advance(db,user,owners.get(body.item_id),body.item_id,battles));
}
module.exports = {install};
