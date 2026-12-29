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

module.exports = {Rejection,lockAccount};
