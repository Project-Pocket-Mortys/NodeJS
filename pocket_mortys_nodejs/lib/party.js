'use strict';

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

module.exports = {parseIdList, activeParty, parseDeckArray};
