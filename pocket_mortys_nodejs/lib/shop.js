'use strict';

// Android mpdata blob 87c73334. Keep Sensational Serum off sale until the displayed price agrees.
const offers = new Map([
    ['ItemShinyPotion',      { level: 0, coupons: 5 }],
    ['ItemMortyChip',        { level: 0, coins: 500 }],
    ['ItemSerum',            { level: 0, coins: 250 }],
    ['ItemGreatSerum',       { level: 4, coins: 500 }],
    ['ItemPoisonCure',       { level: 0, coins: 500 }],
    ['ItemParalysisCure',    { level: 0, coins: 500 }],
    ['ItemPlutonicRock',     { level: 0, coins: 200 }],
    ['ItemPurePlutonicRock', { level: 7, coins: 800 }]
]);

class Rejection extends Error {
    constructor(status, code) {
        super(code);
        this.status = status;
    }
}

function validInt(value) {
    return Number.isInteger(value) && value >= 0 && value <= 2147483647;
}

// The dump has no unique session or player key. Resolve first, then recheck after waiting.
async function lockAccount(db, session) {
    const [found] = await db.execute('SELECT id, player_id FROM users WHERE session_id=? LIMIT 2', [session]);
    if (found.length !== 1 || !found[0].player_id) throw new Rejection(401, 'NOT_AUTHENTICATED');
    const [locked] = await db.execute(
        'SELECT id,player_id,session_id,room_id,active_deck_id,state,level,coins,coupons,morty_slots FROM users WHERE player_id=? LIMIT 2 FOR UPDATE',
        [found[0].player_id]);
    if (locked.length !== 1 || locked[0].id !== found[0].id || locked[0].session_id !== session) {
        throw new Rejection(401, 'NOT_AUTHENTICATED');
    }
    return locked[0];
}

async function purchase(db, user, item) {
    const offer = offers.get(item);
    if (!offer) throw new Rejection(409, 'ITEM_NOT_AVAILABLE');
    const level = user.level ?? 1;
    if (![level, user.coins, user.coupons].every(validInt)) throw new Rejection(409, 'FAILED');
    if (level < offer.level) throw new Rejection(409, 'PLAYER_LEVEL');

    const [rows] = await db.execute(
        'SELECT id,player_id,item_id,quantity FROM owned_items WHERE player_id=? AND item_id=? LIMIT 2 FOR UPDATE',
        [user.player_id, item]);
    const stock = rows[0];
    if (rows.length > 1 || (stock && (stock.player_id !== user.player_id ||
        stock.item_id !== item || !validInt(stock.quantity)))) throw new Rejection(409, 'FAILED');
    const quantity = (stock?.quantity ?? 0) + 1;
    if (quantity > 10) throw new Rejection(409, 'ITEM_LIMIT');
    const coins = user.coins - (offer.coins ?? 0);
    const coupons = user.coupons - (offer.coupons ?? 0);
    if (coins < 0) throw new Rejection(409, 'NO_COIN');
    if (coupons < 0) throw new Rejection(409, 'NO_COUPON');

    const [wallet] = await db.execute('UPDATE users SET coins=?,coupons=? WHERE id=?', [coins, coupons, user.id]);
    const [grant] = stock
        ? await db.execute('UPDATE owned_items SET quantity=? WHERE id=?', [quantity, stock.id])
        : await db.execute('INSERT INTO owned_items (player_id,item_id,quantity) VALUES (?,?,1)', [user.player_id,item]);
    if (wallet.affectedRows !== 1 || grant.affectedRows !== 1) throw new Error('Incomplete purchase');
    return { coins, coupons, result: { type:'ITEM', item_id:item, quantity, amount_received:1, amount:1 } };
}

async function buyStorage(db, user) {
    if (![user.morty_slots, user.coupons].every(validInt)) throw new Rejection(409, 'Invalid storage balance');
    if (user.morty_slots >= 750) throw new Rejection(400, 'Maximum Morty storage reached');
    if (user.coupons < 5) throw new Rejection(400, 'Not enough coupons');
    const morty_slots = Math.min(user.morty_slots + 100, 750);
    const coupons = user.coupons - 5;
    const [write] = await db.execute('UPDATE users SET morty_slots=?,coupons=? WHERE id=?',
        [morty_slots, coupons, user.id]);
    if (write.affectedRows !== 1) throw new Error('Storage update failed');
    return { morty_slots, coupons };
}

function handler(pool, action) {
    const storage = action === buyStorage;
    return async (req, res) => {
        res.set('Access-Control-Allow-Origin', '*');
        if (!storage) res.vary('Accept-Encoding');
        const {session_id, item_id} = req.body ?? {};
        const present = value => typeof value === 'string' && value.trim().length > 0;
        if (!present(session_id) || (!storage && !present(item_id))) {
            return res.status(400).json({error: storage ? 'Missing session_id' : {code:'BAD_REQUEST'}});
        }
        let db;
        try {
            db = await pool.getConnection();
            // No stock index in the baseline dump. Avoid locking other players' missing rows.
            await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            await db.beginTransaction();
            const user = await lockAccount(db, session_id);
            const body = await action(db, user, item_id);
            await db.commit();
            return res.json(body);
        } catch (err) {
            if (db) {
                try { await db.rollback(); }
                catch { db.destroy(); db = null; }
            }
            const known = err instanceof Rejection;
            if (!known) console.error('Purchase failed', err.code ?? err.name);
            const status = known ? err.status : 500;
            if (storage) {
                const error = status === 401 ? 'Invalid session' : known ? err.message : 'Internal server error';
                return res.status(status).json({error});
            }
            return res.status(status).json({error:{code: known ? err.message : 'SERVER_ERROR'}});
        } finally {
            db?.release();
        }
    };
}

function installShop(app, pool) {
    app.post('/session/buy-item', handler(pool, purchase));
    app.post('/session/morty/slots/buy', handler(pool, buyStorage));
}

module.exports = {installShop, lockAccount, Rejection};
