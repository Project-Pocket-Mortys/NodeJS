'use strict';
const {parseDeckArray} = require('./party');
const {Rejection} = require('./account');
const {slots} = require('./attacks');
const growth = require('./growth');
const {check,canAttack} = require('./wild-combat');

async function party(db,user) {
    const [decks] = await db.execute('SELECT owned_morty_ids FROM decks WHERE player_id=? AND deck_id=? FOR UPDATE',
        [user.player_id,user.active_deck_id]);
    check(decks.length === 1);
    let ids;
    try { ids = parseDeckArray(decks[0].owned_morty_ids); } catch { throw new Rejection(409,'FAILED'); }
    check(Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string' && id.length) &&
        new Set(ids).size === ids.length);
    const [rows] = await db.query('SELECT * FROM owned_morties WHERE player_id=? AND owned_morty_id IN (?) FOR UPDATE',
        [user.player_id,ids]);
    const members = new Map(rows.map(row => [row.owned_morty_id,row]));
    check(rows.length === ids.length && ids.every(id => members.get(id)?.player_id === user.player_id));
    return ids.map(id => members.get(id));
}

// Check the same locked lead that will take the first turn, before committing a debit.
async function validateEventLead(db,lead) {
    check(lead && lead.hp<=lead.hp_stat && lead.level>=1 && lead.level<=100 &&
        lead.attack_stat>0 && lead.defence_stat>0);
    const legacy = !await growth.read(db,lead);
    const moves = slots(lead,{legacyPositions:legacy,repairMaxima:legacy});
    check(canAttack(lead.morty_id,moves));
}

module.exports = {party,validateEventLead};
