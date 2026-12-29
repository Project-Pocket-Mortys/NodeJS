'use strict';
class Rejection extends Error {
    constructor(status, code) {
        super(code);
        this.status = status;
    }
}

// The dump has no unique session or player key. Resolve first, then recheck after waiting.
async function lockAccount(db, session) {
    const [found] = await db.execute('SELECT id, player_id FROM users WHERE session_id=? LIMIT 2', [session]);
    if (found.length !== 1 || !found[0].player_id) throw new Rejection(401, 'NOT_AUTHENTICATED');
    const [locked] = await db.execute(
        'SELECT id,player_id,session_id,room_id,active_deck_id,decks_owned,state,level,coins,coupons,morty_slots FROM users WHERE player_id=? LIMIT 2 FOR UPDATE',
        [found[0].player_id]);
    if (locked.length !== 1 || locked[0].id !== found[0].id || locked[0].session_id !== session) {
        throw new Rejection(401, 'NOT_AUTHENTICATED');
    }
    return locked[0];
}

const trainerThreshold = level => 50 * level * (level-1);

function validTrainerXp({level,xp,xp_lower,xp_upper}) {
    return Number.isInteger(level) && level>=1 && level<=100 &&
        xp_lower===trainerThreshold(level) && xp_upper===trainerThreshold(level+1) &&
        Number.isInteger(xp) && xp>=xp_lower && xp<xp_upper && xp<=trainerThreshold(100);
}

async function trainerRecord(db,user,lock=false) {
    const [[row]] = await db.execute(
        'SELECT t.player_id,u.level,u.xp,u.xp_lower,u.xp_upper,u.streak FROM trainer_growth t JOIN users u '+
        'ON t.user_id=u.id WHERE u.id=?'+(lock?' FOR UPDATE':''),[user.id]);
    return row;
}

// Only battles which award trainer XP need a usable XP interval.
async function trainerEnrolled(db,user,awardsXp=false) {
    const receipt = await trainerRecord(db,user,true);
    if (receipt && (receipt.player_id!==user.player_id || (awardsXp && !validTrainerXp(receipt))))
        throw new Rejection(409,'FAILED');
    return !!receipt;
}

module.exports = {Rejection,lockAccount,trainerEnrolled,trainerRecord,trainerThreshold,validTrainerXp};
