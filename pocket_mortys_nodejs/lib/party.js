'use strict';

const parseIdList = (value) => {
    if (!value) return [];

    if (Array.isArray(value)) {
        return value.map(id => String(id).trim()).filter(Boolean);
    }

    const str = String(value).trim();

    if (!str) return [];

    try {
        const parsed = JSON.parse(str);

        if (Array.isArray(parsed)) {
            return parsed.map(id => String(id).trim()).filter(Boolean);
        }

        if (typeof parsed === "string") {
            return [parsed.trim()].filter(Boolean);
        }
    } catch (err) {
        // Fall back to comma-separated IDs.
    }

    return str.split(",").map(id => id.trim()).filter(Boolean);
};

async function activeParty(db, playerId, deckId) {
    const [rows] = await db.execute(
        'SELECT owned_morty_ids FROM decks WHERE player_id = ? AND deck_id = ? LIMIT 1',
        [playerId, deckId ?? 0]);
    return parseIdList(rows[0]?.owned_morty_ids);
}

module.exports = {parseIdList, activeParty};
