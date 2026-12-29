'use strict';
const {parseDeckArray,maxPartySize,requireBattleParty} = require('./party');
const {Rejection} = require('./account');
const {slots} = require('./attacks');
const growth = require('./growth');
const {check,canAttack} = require('./wild-combat');

async function party(db,user) {
    const [decks] = await db.execute('SELECT player_id,owned_morty_ids FROM decks WHERE player_id=? AND deck_id=? FOR UPDATE',
        [user.player_id,user.active_deck_id]);
    check(decks.length === 1 && decks[0].player_id===user.player_id);
    let ids;
    try { ids = parseDeckArray(decks[0].owned_morty_ids); } catch { throw new Rejection(409,'FAILED'); }
    check(Array.isArray(ids) && ids.length && ids.length<=maxPartySize && ids.every(id => typeof id === 'string' && id.length) &&
        new Set(ids).size === ids.length);
    const [rows] = await db.query('SELECT * FROM owned_morties WHERE player_id=? AND owned_morty_id IN (?) FOR UPDATE',
        [user.player_id,ids]);
    const members = new Map(rows.map(row => [row.owned_morty_id,row]));
    check(rows.length === ids.length && ids.every(id => members.get(id)?.player_id === user.player_id));
    return ids.map(id => members.get(id));
}

async function admissionParty(db,user) {
    const team = await party(db,user);
    await requireBattleParty(db,team);
    return team;
}

// Entry and switches must agree on whether the locked fighter can take a turn.
async function validateFighter(db,fighter) {
    check(fighter && fighter.hp<=fighter.hp_stat && fighter.level>=1 && fighter.level<=100 &&
        fighter.attack_stat>0 && fighter.defence_stat>0);
    const inputs = await growth.read(db,fighter);
    const legacy = !inputs;
    const moves = slots(fighter,{legacyPositions:legacy,repairMaxima:legacy});
    check(canAttack(fighter.morty_id,moves));
    return inputs;
}

module.exports = {party,admissionParty,validateFighter};
