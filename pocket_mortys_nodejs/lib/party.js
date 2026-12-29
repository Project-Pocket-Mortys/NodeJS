'use strict';
const {Rejection} = require('./account');

const tradeLocked = value => ![null, false, 0, '0', 'false', ''].includes(value);

async function requireUnreserved(db,requested) {
    const [listings] = await db.query('SELECT id FROM trades WHERE morty_trade_id IN (?) LIMIT 1 FOR UPDATE',[requested]);
    const [offers] = await db.query('SELECT id FROM trade_offers WHERE morty_offer_id IN (?) LIMIT 1 FOR UPDATE',[requested]);
    if (listings.length || offers.length) throw new Rejection(409,'FAILED');
}

// A stale saved slot or an older account's first-owned fallback can
// bypass the deck editor. Check the entire roster before reserving it.
async function requireBattleParty(db,team) {
    if (team.some(m=>tradeLocked(m.is_trading_locked))) throw new Rejection(409,'FAILED');
    await requireUnreserved(db,team.map(m=>m.owned_morty_id));
}

// Some legacy TEXT columns hold one extra JSON string layer, sometimes
// without its outer quotes. Decode one layer only. Never split IDs for writes.
function parseDeckArray(value) {
    if (Array.isArray(value)) return value;
    const raw = String(value).trim();
    const parsed = JSON.parse(/^\[\s*\\"/.test(raw) ? '"' + raw + '"' : raw);
    const ids = typeof parsed === 'string' ? JSON.parse(parsed) : parsed;
    if (!Array.isArray(ids)) throw new TypeError('Expected deck array');
    return ids;
}

const maxPartySize = 5;

// Syntax only. Callers must verify exact ownership before using these IDs.
// Do not use this fallback to authorize battle entry or rewrite deck references.
function legacyDeckIds(value) {
    const raw = String(value).trim();
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const ids = raw.startsWith('"') && raw.endsWith('"')
        ? [raw.slice(1,-1)] : raw.split(',').map(id=>id.trim());
    if (ids.length>maxPartySize || ids.some(id=>!uuid.test(id)) || new Set(ids).size!==ids.length)
        throw new Rejection(409,'FAILED');
    return ids;
}

async function profileDeck(db,player,value) {
    try { return parseDeckArray(value); } catch {}
    const ids = legacyDeckIds(value);
    const [members] = await db.query('SELECT player_id,owned_morty_id FROM owned_morties WHERE owned_morty_id IN (?)',[ids]);
    const found = new Set(members.map(m=>m.owned_morty_id));
    if (members.length!==ids.length || members.some(m=>m.player_id!==player) || ids.some(id=>!found.has(id)))
        throw new Rejection(409,'FAILED');
    return ids;
}

const parseIdList = (value) => {
    if (!value) return [];

    if (Array.isArray(value)) {
        return value.map(id => String(id).trim()).filter(Boolean);
    }

    const str = String(value).trim();

    if (!str) return [];

    try {
        return parseDeckArray(str).map(id => String(id).trim()).filter(Boolean);
    } catch (err) {
        // Legacy read-only projections also accept single and comma-separated IDs.
        try {
            const id = JSON.parse(str);
            if (typeof id === 'string') return [id.trim()].filter(Boolean);
        } catch {}
    }

    return str.split(",").map(id => id.trim()).filter(Boolean);
};

async function activeParty(db, playerId, deckId) {
    const [rows] = await db.execute(
        'SELECT owned_morty_ids FROM decks WHERE player_id = ? AND deck_id = ? LIMIT 1',
        [playerId, deckId ?? 0]);
    return parseIdList(rows[0]?.owned_morty_ids);
}

// Public owned IDs can survive an import that replaced the underlying row.
function partyRows(team) {
    return new Map(team.map(m=>[m.owned_morty_id,m.id]));
}

// Default wild and trainer battles must expose the same order as the saved deck.
async function legacyBattleParty(db,playerId,deckId,{allowFallback=true}={}) {
    const [decks] = await db.execute(
        'SELECT owned_morty_ids,id,player_id FROM decks WHERE player_id=? AND deck_id=? LIMIT 2',[playerId,deckId ?? 0]);
    if (decks.length>1 || (decks.length && decks[0].player_id!==playerId)) throw new Rejection(409,'FAILED');
    const ids = parseIdList(decks[0]?.owned_morty_ids);
    if ((!allowFallback && !ids.length) || ids.length>maxPartySize || new Set(ids).size!==ids.length) throw new Rejection(409,'FAILED');
    const fields = 'SELECT id,player_id,owned_morty_id,morty_id,level,xp,hp,variant,hp_stat,attack_stat,defence_stat,speed_stat,xp_lower,xp_upper,'+
        'is_locked,is_trading_locked,fight_pit_id,evolution_points,attacks_array FROM owned_morties WHERE player_id=?';
    // Preserve the original first-owned fallback on accounts with no configured team.
    const [rows] = ids.length
        ? await db.query(fields+' AND owned_morty_id IN (?)',[playerId,ids])
        : await db.execute(fields+' ORDER BY created_at,id LIMIT 1',[playerId]);
    const members = new Map(rows.map(m=>[m.owned_morty_id,m]));
    if (!rows.length || rows.some(m=>m.player_id!==playerId) || rows.length!==members.size ||
        (ids.length && (rows.length!==ids.length || ids.some(id=>!members.has(id))))) {
        throw new Rejection(409,'FAILED');
    }
    const team = ids.length ? ids.map(id=>members.get(id)) : rows;
    await requireBattleParty(db,team);
    const lead = team.find(m=>m.hp>0);
    if (!lead) throw new Rejection(409,'FAILED');
    // Keep database identities private. A fallback lead does not prove deck membership.
    const captureDeck = ids.length ? {row:decks[0].id,slot:deckId} : null;
    return {team,activeOwnedMorty:lead.owned_morty_id,captureDeck,partyRows:partyRows(team)};
}

module.exports = {tradeLocked,requireUnreserved,requireBattleParty,maxPartySize, parseIdList, activeParty, parseDeckArray, legacyDeckIds, profileDeck, partyRows, legacyBattleParty};
