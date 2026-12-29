'use strict';
const {Rejection} = require('./account');
const challenges = require('./challenges');

const limit = 100;

async function viewer(db,session_id) {
    const [actors] = await db.execute('SELECT player_id,session_id FROM users WHERE session_id=? LIMIT 2',[session_id]);
    if (actors.length!==1 || actors[0].session_id!==session_id || !actors[0].player_id)
        throw new Rejection(401,'FAILED');
    const {player_id} = actors[0];
    const [owners] = await db.execute('SELECT id FROM users WHERE player_id=? LIMIT 2',[player_id]);
    if (owners.length!==1) throw new Rejection(401,'FAILED');
    return player_id;
}

// Match the Android list count: accepted friends in either direction plus
// outgoing requests. Pair writers already hold both account locks.
async function full(db,player) {
    const [[{count}]] = await db.execute(
        "SELECT COUNT(*) AS count FROM friend_list f JOIN users u ON u.player_id="+
        "CASE WHEN f.player_id_a=? THEN f.player_id_b ELSE f.player_id_a END "+
        "WHERE (f.player_id_a=? AND f.pending IS NOT NULL) OR (f.player_id_b=? AND f.pending!='true')",
        [player,player,player]);
    return count>=limit;
}

// Resolve the actor before locking, then lock both accounts in the same order as trades.
async function pair(db,session,target) {
    const [sessions] = await db.execute('SELECT id,player_id FROM users WHERE session_id=? LIMIT 2',[session]);
    if (sessions.length!==1 || !sessions[0].player_id) throw new Rejection(401,'NOT_AUTHENTICATED');
    const actor = sessions[0].player_id;
    if (actor===target) throw new Rejection(400,'FRIEND_SELF');
    const accounts = new Map();
    for (const player of [actor,target].sort()) {
        const [rows] = await db.execute('SELECT id,player_id,session_id,wins,level,room_id FROM users '+
            'WHERE player_id=? LIMIT 2 FOR UPDATE',[player]);
        if (rows.length!==1 || rows[0].player_id!==player) throw new Rejection(404,'PLAYER_NOT_FOUND');
        accounts.set(player,rows[0]);
    }
    const user = accounts.get(actor);
    if (user.id!==sessions[0].id || user.session_id!==session) throw new Rejection(401,'NOT_AUTHENTICATED');
    const [links] = await db.execute('SELECT id,player_id_a,player_id_b,pending FROM friend_list WHERE '+
        '(player_id_a=? AND player_id_b=?) OR (player_id_a=? AND player_id_b=?) LIMIT 2 FOR UPDATE',
        [actor,target,target,actor]);
    return {user,peer:accounts.get(target),members:[...accounts.values()],links};
}

async function withPair(pool,session,target,action) {
    const db = await pool.getConnection();
    try {
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        return await action(db,await pair(db,session,target));
    } catch (error) {
        try { await db.rollback(); } catch { db.destroy(); }
        throw error;
    } finally { db.release(); }
}

function change(pool,session,target,approve) {
    return withPair(pool,session,target,async (db,{user,peer,members,links})=>{
        const date = new Date().toISOString();
        if (approve===undefined) {
            if (links.length) throw new Rejection(400,'FRIEND_DUPLICATE');
            if (await full(db,user.player_id)) throw new Rejection(400,'FRIEND_LIMIT_SELF');
            if (await full(db,target)) throw new Rejection(400,'FRIEND_LIMIT_OTHER');
            await db.execute('INSERT INTO friend_list (player_id_a,player_id_b,pending,direction,created,modified) '+
                "VALUES (?,?,'true','false',?,?)",[user.player_id,target,date,date]);
            await db.commit();
            return {player_id_a:user.player_id,player_id_b:target,wins_a:parseInt(user.wins,10),
                wins_b:parseInt(peer.wins,10),pending:true,direction:false,_created:date,_modified:date};
        }
        const [row] = links;
        if (links.length!==1 || row.pending!=='true' || row.player_id_a!==target || row.player_id_b!==user.player_id)
            throw new Rejection(400,'No pending friend request found');
        // The sender already reserved a slot with the outgoing request.
        if (approve && await full(db,user.player_id)) throw new Rejection(400,'FRIEND_LIMIT_SELF');
        const [result] = approve
            ? await db.execute("UPDATE friend_list SET pending='false',modified=? WHERE id=? AND pending='true'",[date,row.id])
            : await db.execute("DELETE FROM friend_list WHERE id=? AND pending='true'",[row.id]);
        if (result.affectedRows!==1) throw new Rejection(400,'No pending friend request found');
        if (approve && challenges.enabled()) await challenges.commitFriendship(db,members);
        else await db.commit();
    });
}

function remove(pool,session,target,trading) {
    return withPair(pool,session,target,async (db,{user,links})=>{
        if (!links.length) throw new Rejection(404,'PLAYER_ID_INVALID');
        const [row] = links;
        const actor = user.player_id;
        if (links.length!==1 || !((row.player_id_a===actor && row.player_id_b===target) ||
            (row.player_id_a===target && row.player_id_b===actor))) throw new Rejection(409,'FAILED');
        if (trading) {
            // Losing board visibility would hide a bidder's still-reserved Morty.
            const [offers] = await db.execute('SELECT o.id FROM trades t JOIN trade_offers o ON o.trade_id=t.trade_id '+
                'WHERE (t.player_id=? AND o.player_id=?) OR (t.player_id=? AND o.player_id=?) LIMIT 1 FOR UPDATE',
                [actor,target,target,actor]);
            if (offers.length) throw new Rejection(409,'FAILED');
        }
        const [deleted] = await db.execute('DELETE FROM friend_list WHERE id=?',[row.id]);
        if (deleted.affectedRows!==1) throw new Rejection(409,'FAILED');
        await db.commit();
        return {success:true,message:'Friend removed successfully',removed_friend_id:target};
    });
}

module.exports = {change,remove,limit,viewer};
