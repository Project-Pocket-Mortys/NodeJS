'use strict';

const {randomUUID} = require('node:crypto');
const {readReceipt} = require('./commit-receipt');
const offers = require('./shop-catalog');
const {Rejection,lockAccount} = require('./account');
const challenges = require('./challenges');

function validInt(value) {
    return Number.isInteger(value) && value >= 0 && value <= 2147483647;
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

const storageConfig = Object.freeze({
    config_id:'MP',starting_morty_slots:350,max_morty_slots:750,increment_slot_count:100,cost_additional_slot:5
});
const expandedCapacity = slots=>Math.min(slots+storageConfig.increment_slot_count,storageConfig.max_morty_slots);

async function buyStorage(db, user) {
    if (![user.morty_slots, user.coupons].every(validInt)) throw new Rejection(409, 'Invalid storage balance');
    if (user.morty_slots >= storageConfig.max_morty_slots) throw new Rejection(400, 'Maximum Morty storage reached');
    if (user.coupons < storageConfig.cost_additional_slot) throw new Rejection(400, 'Not enough coupons');
    const morty_slots = expandedCapacity(user.morty_slots);
    const coupons = user.coupons - storageConfig.cost_additional_slot;
    const [write] = await db.execute('UPDATE users SET morty_slots=?,coupons=? WHERE id=?',
        [morty_slots, coupons, user.id]);
    if (write.affectedRows !== 1) throw new Error('Storage update failed');
    return { morty_slots, coupons };
}

const deckSlotConfig = Object.freeze({
    config_id:'MP',starting_deck_slots:3,max_deck_slots:9,cost_additional_slot:10
});

async function buyDeckSlot(db,user) {
    if (!validInt(user.decks_owned) || user.decks_owned<1 || !validInt(user.coupons))
        throw new Rejection(409,'FAILED');
    if (user.decks_owned>=deckSlotConfig.max_deck_slots) throw new Rejection(400,'MAX_DECK_SLOTS');
    if (user.coupons<deckSlotConfig.cost_additional_slot) throw new Rejection(400,'NOT_ENOUGH_COUPONS');
    const deck_slots = user.decks_owned+1;
    const coupons = user.coupons-deckSlotConfig.cost_additional_slot;
    const [write] = await db.execute('UPDATE users SET decks_owned=?,coupons=? WHERE id=?',[deck_slots,coupons,user.id]);
    if (write.affectedRows!==1) throw new Error('Deck slot update failed');
    return {deck_slots,coupons};
}

// Android sends no purchase nonce. Each accepted request gets a distinct
// receipt, even if the same player buys the same item twice in one second.
async function recordPurchase(db,user,product,coins,coupons) {
    const [[table]] = await db.query("SELECT ENGINE FROM information_schema.TABLES "+
        "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shop_receipts'");
    if (!table) return null; // Unmigrated baseline schema.
    if (table.ENGINE!=='InnoDB') throw new Error('Shop receipts require InnoDB');
    const id = randomUUID();
    await db.execute('INSERT INTO shop_receipts (receipt_id,user_id,product,coins_spent,coupons_spent) VALUES (?,?,?,?,?)',
        [id,user.id,product,coins,coupons]);
    return async pool=>{
        const saved = await readReceipt(pool,
            'SELECT user_id,product FROM shop_receipts WHERE receipt_id=?',id);
        return saved?.user_id===user.id && saved.product===product;
    };
}

// Android assigns absolute balances, capacity and stock. A second request
// can finish while the first waits for COMMIT, receipt recovery or SSE.
// Keep the original grant amounts and sample the totals in one statement.
async function refreshPurchase(db,user,body) {
    try {
        const item = body.result?.item_id;
        const [rows] = item
            ? await db.execute('SELECT u.player_id,u.session_id,u.coins,u.coupons,i.player_id AS owner,i.item_id,i.quantity '+
                'FROM users u JOIN owned_items i ON i.player_id=u.player_id AND i.item_id=? WHERE u.id=? LIMIT 2',
                [item,user.id])
            : await db.execute('SELECT player_id,session_id,coins,coupons,morty_slots,decks_owned FROM users WHERE id=?',[user.id]);
        const [row] = rows;
        if (rows.length!==1 || row.player_id!==user.player_id || row.session_id!==user.session_id ||
            !validInt(row.coupons)) return body;
        if (item) {
            if (row.owner!==user.player_id || row.item_id!==item || !validInt(row.coins) ||
                !validInt(row.quantity) || row.quantity>10) return body;
            return {coins:row.coins,coupons:row.coupons,result:{...body.result,quantity:row.quantity}};
        }
        if (body.result?.type==='AVATAR') {
            return validInt(row.coins) ? {...body,coins:row.coins,coupons:row.coupons} : body;
        }
        if ('morty_slots' in body) {
            if (validInt(row.morty_slots) && row.morty_slots>=body.morty_slots && row.morty_slots<=storageConfig.max_morty_slots)
                return {morty_slots:row.morty_slots,coupons:row.coupons};
        } else if (validInt(row.decks_owned) && row.decks_owned>=body.deck_slots && row.decks_owned<=deckSlotConfig.max_deck_slots) {
            return {deck_slots:row.decks_owned,coupons:row.coupons};
        }
    } catch (error) {
        // The debit already committed. Never report failure and encourage another purchase.
        console.error('Purchase refresh failed',error.code ?? error.name);
    }
    return body;
}

function handler(pool, action) {
    const storage = action === buyStorage;
    return async (req, res) => {
        res.set('Access-Control-Allow-Origin', '*');
        if (!storage) res.vary('Accept-Encoding');
        const {session_id, item_id} = req.body ?? {};
        const present = value => typeof value === 'string' && value.trim().length > 0;
        if (action===buyDeckSlot && !present(session_id)) return res.status(401).json({error:{code:'FAILED'}});
        if (!present(session_id) || (action===purchase && !present(item_id))) {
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
            const actions = {SpendPremium:user.coupons-body.coupons};
            if (action===purchase) {
                actions.PurchaseItemNumber = 1;
                actions.SpendGrind = user.coins-body.coins;
            }
            const product = action===purchase ? item_id : storage ? 'MORTY_SLOTS' : 'DECK_SLOT';
            const confirm = await recordPurchase(db,user,product,actions.SpendGrind ?? 0,actions.SpendPremium);
            const verify = async ()=>{
                db.destroy();
                db = null;
                return confirm(pool);
            };
            await challenges.commit(db,user,actions,undefined,confirm ? verify : undefined);
            return res.json(await refreshPurchase(db ?? pool,user,body));
        } catch (err) {
            if (db) {
                try { await db.rollback(); }
                catch { db.destroy(); db = null; }
            }
            const known = err instanceof Rejection;
            if (!known) console.error('Purchase failed', err.code ?? err.name);
            const status = known ? err.status : 500;
            if (action===buyDeckSlot && (!known || status===401)) {
                return res.status(status).json({error:{code:'FAILED'}});
            }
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
    app.post('/session/decks/slots/buy', handler(pool, buyDeckSlot));
    app.post('/session/morty/slots/buy', handler(pool, buyStorage));
}

module.exports = {installShop, refreshPurchase, recordPurchase, lockAccount, Rejection, deckSlotConfig, storageConfig, expandedCapacity};
