'use strict';
const {accountAction} = require('./evolution');
const {refreshPurchase} = require('./shop');
const {Rejection} = require('./account');
// Quest grants and other avatar writes must share the same account lock.
const validateRegistration = ()=>process.env.PM_NODE_DIMENSIONS==='quests-v1' || require('./growth').enabled();
const catalog = new Set(require('./avatars.json'));
const check = ok=>{ if (!ok) throw new Rejection(409,'FAILED'); };

// All callers hold the account lock before reading the JSON ownership list.
async function inventory(db,player) {
    const [rows] = await db.execute('SELECT id,player_id,player_avatar_id FROM owned_avatars WHERE player_id=? LIMIT 2 FOR UPDATE',[player]);
    if (!rows.length) return {owned:[]};
    const [row] = rows;
    check(rows.length===1 && row.player_id===player);
    let owned;
    try { owned = JSON.parse(row.player_avatar_id); }
    catch { throw new Rejection(409,'FAILED'); }
    check(Array.isArray(owned) && owned.every(id=>typeof id==='string' && id && id.trim()===id));
    check(new Set(owned).size===owned.length);
    return {row,owned};
}

async function append(db,player,{row,owned},...additions) {
    const json = JSON.stringify([...owned,...additions]);
    const [write] = row
        ? await db.execute('UPDATE owned_avatars SET player_avatar_id=? WHERE id=? AND player_id=?',[json,row.id,player])
        : await db.execute('INSERT INTO owned_avatars (player_id,player_avatar_id) VALUES (?,?)',[player,json]);
    check(write.affectedRows===1);
}

async function award(db,player,avatar) {
    check(catalog.has(avatar));
    const list = await inventory(db,player);
    if (list.owned.includes(avatar)) return [];
    await append(db,player,list,avatar);
    return [{id:avatar,type:'AVATAR',amount:1,amount_received:1,player_avatar_id:avatar}];
}

function validList(ids) {
    return Array.isArray(ids) && ids.length>0 && ids.length<=catalog.size &&
        ids.every(id=>catalog.has(id)) && new Set(ids).size===ids.length;
}

function migration(pool) {
    return accountAction(pool,async (db,user,{player_avatar_ids:ids})=>{
        if (Array.isArray(ids) && (!ids.length || ids.length>catalog.size))
            throw new Rejection(400,'PLAYER_AVATAR_IDS_LENGTH');
        if (!validList(ids)) throw new Rejection(400,'PLAYER_AVATAR_IDS_INVALID');
        const list = await inventory(db,user.player_id);
        const missing = ids.filter(id=>!list.owned.includes(id));
        if (missing.length) await append(db,user.player_id,list,...missing);
        // SetAvatars merges this array. Return acknowledged IDs even on a retry.
        return ids.map(player_avatar_id=>({player_avatar_id}));
    },{unauthorized:'FAILED'});
}

function install(app,pool,questRewards) {
    for (const action of ['buy','set-active']) {
        const handle = accountAction(pool,async (db,user,{player_avatar_id:avatar})=>{
            if (!catalog.has(avatar)) throw new Rejection(400,'PLAYER_AVATAR_ID_INVALID');
            const list = await inventory(db,user.player_id);
            if (!list.owned.includes(avatar)) {
                if (action==='set-active') throw new Rejection(409,'PLAYER_AVATAR_NOT_OWNED');
                if (process.env.PM_NODE_DIMENSIONS==='quests-v1' && questRewards.has(avatar))
                    throw new Rejection(409,'INVALID_PLAYER_AVATAR');
                await append(db,user.player_id,list,avatar);
            }
            await db.execute('UPDATE users SET player_avatar_id=? WHERE id=?',[avatar,user.id]);
            if (action==='set-active') return {success:true};
            check([user.coins,user.coupons].every(value=>Number.isSafeInteger(value) && value>=0));
            return {coins:user.coins,coupons:user.coupons,coins_deducted:0,result:{type:'AVATAR',player_avatar_id:avatar}};
        },{unauthorized:'FAILED',refresh:action==='buy' ? refreshPurchase : undefined});
        app.post('/session/player-avatar/'+action,handle);
    }
}
module.exports = {validateRegistration,install,award,validList,migration};
