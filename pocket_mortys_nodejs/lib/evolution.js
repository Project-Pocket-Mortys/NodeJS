'use strict';
const {checkEventParty} = require('./encounter-windows');
const {parseDeckArray} = require('./party');
const {readReceipt} = require('./commit-receipt');
const challenges = require('./challenges');

const { randomUUID } = require('node:crypto');
const { lockAccount, Rejection } = require('./shop');
const catalog = new Map(Object.entries(require('./evolutions.json')));

// Cover the interval between a battle's first party read and its insertion into Battles.
const pending = new Set();
const writers = new Map();

// lockAccount serializes writers in MariaDB. The next writer can acquire the
// row before the previous COMMIT acknowledgement reaches its JS callback.
function reserveWriter(player) {
    requireValid(!pending.has(player));
    const token = Symbol();
    writers.set(player,token);
    return () => { if (writers.get(player) === token) writers.delete(player); };
}

function reserveParty(...players) {
    if (players.some(id => pending.has(id) || writers.has(id))) return null;
    for (const id of players) pending.add(id);
    return () => { for (const id of players) pending.delete(id); };
}

function inBattle(battles, player) {
    for (const battle of battles.values()) {
        if (battle.state === 'ENDED') continue;
        if ([battle.player_id, battle.player?.player_id, battle.opponent?.player_id].includes(player)) return true;
    }
    return false;
}

const text = value => typeof value === 'string' && value.trim() === value && value.length > 0;
const locked = value => ![null, false, 0, '0', 'false', ''].includes(value);
const assigned = row => !!row.fight_pit_id && row.fight_pit_id !== 'null';
const variants = new Set(['Normal','Shiny','Pulsing']);

function requireValid(condition, code = 'FAILED', status = 409) {
    if (!condition) throw new Rejection(status, code);
}

function decodeDeck(row) {
    let ids;
    try { ids = parseDeckArray(row.owned_morty_ids); }
    catch { throw new Rejection(409, 'FAILED'); }
    requireValid(Number.isInteger(row.deck_id) && Array.isArray(ids) && ids.every(text)
        && new Set(ids).size === ids.length);
    return ids;
}

// Deck rewrites match exact IDs. Check the slots that will remain using
// the database collation too, before removing or transferring any instance.
async function checkDeckReferences(db,groups,outgoing,incoming) {
    const removed = new Set(outgoing);
    const retained = new Set();
    for (const ids of groups) for (const id of ids) if (!removed.has(id)) retained.add(id);
    if (!retained.size) return;
    const affected = incoming ? [...outgoing,incoming] : outgoing;
    const [conflicts] = await db.query('SELECT id FROM owned_morties WHERE owned_morty_id IN (?) '+
        'AND owned_morty_id IN (?) LIMIT 1',[affected,[...retained]]);
    requireValid(!conflicts.length);
}

async function requireUnreserved(db,requested) {
    const [listings] = await db.query('SELECT id FROM trades WHERE morty_trade_id IN (?) LIMIT 1 FOR UPDATE',[requested]);
    const [offers] = await db.query('SELECT id FROM trade_offers WHERE morty_offer_id IN (?) LIMIT 1 FOR UPDATE',[requested]);
    requireValid(!listings.length && !offers.length);
}

async function markCaught(db, player, species) {
    const [entries] = await db.execute(
        'SELECT id,player_id,morty_id FROM mortydex WHERE player_id=? AND morty_id=? LIMIT 2 FOR UPDATE',
        [player,species]);
    if (!entries.length) {
        await db.execute("INSERT INTO mortydex (player_id,morty_id,caught) VALUES (?,?,'true')",[player,species]);
    } else {
        requireValid(entries.length === 1 && entries[0].player_id === player && entries[0].morty_id === species);
        await db.execute("UPDATE mortydex SET caught='true' WHERE id=?",[entries[0].id]);
    }
}

async function lockParty(db,user,requested) {
    const player = user.player_id;
    const [decks] = await db.execute(
        'SELECT * FROM decks WHERE player_id=? ORDER BY id FOR UPDATE', [player]);
    const slots = new Map();
    for (const row of decks) {
        requireValid(row.player_id === player && !slots.has(row.deck_id));
        slots.set(row.deck_id,decodeDeck(row));
    }
    const active = slots.get(user.active_deck_id);
    requireValid(active?.length);

    const ids = [...new Set([...requested,...active])];
    const [rows] = await db.query(
        'SELECT * FROM owned_morties WHERE owned_morty_id IN (?) ORDER BY id FOR UPDATE', [ids]);
    const party = new Map(rows.map(row => [row.owned_morty_id,row]));
    requireValid(party.size === rows.length && rows.every(row => ids.includes(row.owned_morty_id)));
    return {player,decks,slots,active,party};
}

async function releaseBatch(db,user,requested,confirm) {
    requireValid(Array.isArray(requested) && requested.length && requested.every(text) &&
        new Set(requested).size===requested.length,'OWNED_MORTY_ID_INVALID',400);
    const {player,decks,slots,active,party} = await lockParty(db,user,requested);
    const removed = new Set(requested);
    const rowIds = requested.map(id=>{
        const row = party.get(id);
        requireValid(row?.player_id===player,'OWNED_MORTY_ID_INVALID',404);
        requireValid(!locked(row.is_locked) && !locked(row.is_trading_locked) && !assigned(row));
        return row.id;
    });
    await requireUnreserved(db,requested);
    await checkDeckReferences(db,slots.values(),requested);
    const members = active.map(id=>party.get(id));
    requireValid(members.every(m=>m?.player_id===player && Number.isInteger(m.hp) && m.hp>=0));
    const remaining = members.filter(m=>!removed.has(m.owned_morty_id));
    requireValid(remaining.length && (!members.some(m=>m.hp>0) || remaining.some(m=>m.hp>0)));

    const result = {active_deck_id:user.active_deck_id,decks:[]};
    for (const row of decks.sort((a,b)=>a.deck_id-b.deck_id)) {
        const before = slots.get(row.deck_id);
        const ids = confirm ? before.filter(id=>!removed.has(id)) : before;
        if (ids.length!==before.length) {
            await db.execute('UPDATE decks SET owned_morty_ids=? WHERE id=?',[JSON.stringify(ids),row.id]);
        }
        result.decks.push({deck_id:row.deck_id,owned_morty_ids:ids});
    }
    if (confirm) {
        const [deleted] = await db.query('DELETE FROM owned_morties WHERE player_id=? AND id IN (?)',[player,rowIds]);
        requireValid(deleted.affectedRows===requested.length);
    }
    return result;
}

async function absorb(db, user, targetId, donorIds, project) {
    const requested = [targetId,...donorIds];
    const {player,decks,slots,active,party} = await lockParty(db,user,requested);
    const target = party.get(targetId);
    requireValid(target?.player_id === player,'OWNED_MORTY_ID_INVALID',404);
    requireValid(!locked(target.is_trading_locked));
    const rule = catalog.get(target.morty_id);
    requireValid(rule,'ABSORB_NO_EVOLUTION');
    const [limit,destination] = rule;
    const points = target.evolution_points ?? 0;
    requireValid(Number.isSafeInteger(points) && points >= 0);
    const next = points + donorIds.length;
    requireValid(next <= limit,'ABSORB_TOO_MANY');
    const evolve = next === limit;
    requireValid(!evolve || !assigned(target));
    const variant = target.variant ?? 'Normal';
    for (const id of donorIds) {
        const donor = party.get(id);
        requireValid(id !== targetId && donor?.player_id === player,'ABSORB_OWNED_MORTY_IDS_INVALID');
        requireValid(!locked(donor.is_locked) && !locked(donor.is_trading_locked) && !assigned(donor));
        const other = donor.variant ?? 'Normal';
        requireValid(target.morty_id === donor.morty_id && variants.has(variant) && variants.has(other)
            && (variant === 'Normal' || other === 'Normal' || variant === other),'ABSORB_INVALID_MORTY');
    }
    const removed = new Set(donorIds);
    requireValid(active.some(id => !removed.has(id) && party.get(id)?.player_id === player && party.get(id).hp > 0));
    await requireUnreserved(db,requested);

    await checkDeckReferences(db,slots.values(),evolve ? requested : donorIds);

    // Donor growth records cascade on deletion. Check them and partial
    // targets now. A completed evolution validates its target in evolve().
    await require('./growth').validateAbsorption(db,requested.map(id=>party.get(id)),evolve);
    const newId = evolve ? randomUUID() : targetId;
    const [deleted] = await db.query('DELETE FROM owned_morties WHERE player_id=? AND id IN (?)',
        [player,donorIds.map(id => party.get(id).id)]);
    requireValid(deleted.affectedRows === donorIds.length);
    const result = {removed:[...donorIds],decks:[]};
    for (const row of decks) {
        const prior = slots.get(row.deck_id);
        const ids = prior.filter(id => !removed.has(id)).map(id => id === targetId ? newId : id);
        if (ids.length !== prior.length || (evolve && prior.includes(targetId))) {
            await db.execute('UPDATE decks SET owned_morty_ids=? WHERE id=?',[JSON.stringify(ids),row.id]);
        }
        result.decks.push({deck_id:row.deck_id,owned_morty_ids:ids});
    }
    if (evolve) {
        await require('./growth').evolve(db,target,destination);
        await db.execute('UPDATE owned_morties SET owned_morty_id=?,morty_id=?,evolution_points=0 WHERE id=?',
            [newId,destination,target.id]);
        await markCaught(db,player,destination);
        result.created = project({...target,owned_morty_id:newId,morty_id:destination,evolution_points:0});
        result.removed.push(targetId);
    } else {
        await db.execute('UPDATE owned_morties SET evolution_points=? WHERE id=?',[next,target.id]);
        result.modified = {owned_morty_id:targetId,evolution_points:next};
    }
    return result;
}

// Missing donors alone cannot distinguish this attempt from a competing request.
async function recordCollectionChange(db,user,operation) {
    const [[table]] = await db.query("SELECT t.ENGINE,c.COLUMN_TYPE FROM information_schema.TABLES t "+
        "JOIN information_schema.COLUMNS c USING (TABLE_SCHEMA,TABLE_NAME) "+
        "WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_NAME='collection_receipts' AND c.COLUMN_NAME='operation'");
    // Migration 022 supports only absorb and release. Never insert an unknown enum value.
    if (!table || !table.COLUMN_TYPE.includes("'"+operation+"'")) return null;
    if (table.ENGINE!=='InnoDB') throw new Error('Collection receipts require InnoDB');
    const id = randomUUID();
    await db.execute('INSERT INTO collection_receipts (receipt_id,user_id,operation) VALUES (?,?,?)',
        [id,user.id,operation]);
    return id;
}

function accountAction(pool, action, {collectionOperation,unauthorized = 'SESSION_ID_INVALID',failure = 'FAILED',progress = () => ({})} = {}) {
    return async (req,res) => {
        res.set('Access-Control-Allow-Origin','*');
        const fields = req.body ?? {};
        const {session_id} = fields;
        let db, release;
        try {
            requireValid(text(session_id),'SESSION_ID_INVALID',401);
            db = await pool.getConnection();
            await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            await db.beginTransaction();
            const user = await lockAccount(db,session_id);
            release = reserveWriter(user.player_id);
            let confirm;
            const result = await action(db,user,fields,verify=>{ confirm = verify; });
            const operation = typeof collectionOperation==='function' ? collectionOperation(result) : collectionOperation;
            const receipt = operation && await recordCollectionChange(db,user,operation);
            const verify = async () => {
                db.destroy();
                db = null;
                if (confirm) return confirm(pool);
                const saved = await readReceipt(pool,
                    'SELECT user_id,operation FROM collection_receipts WHERE receipt_id=?',receipt);
                return saved?.user_id === user.id && saved.operation === operation;
            };
            await challenges.commit(db,user,progress(result),undefined,receipt || confirm ? verify : undefined);
            return res.json(result);
        } catch (err) {
            if (db) {
                try { await db.rollback(); }
                catch { db.destroy(); db = null; }
            }
            const status = err instanceof Rejection ? err.status : 500;
            if (status === 500) console.error('Party update failed',err.code ?? err.name);
            const code = status === 401 ? unauthorized : status === 500 ? failure : err.message;
            return res.status(status).json({error:{code}});
        } finally {
            release?.();
            db?.release();
        }
    };
}

function installEvolution(app,pool,battles,project,projectLockProfile) {
    for (const [path,confirm] of [['attempt-release-multiple',false],['release-multiple',true]]) {
        const handle = accountAction(pool,async (db,user,fields)=>{
            requireValid(user.state!=='BATTLE' && !inBattle(battles,user.player_id));
            await checkEventParty(db,user.player_id);
            return releaseBatch(db,user,fields.owned_morty_ids,confirm);
        },{unauthorized:'FAILED',collectionOperation:confirm ? 'release' : undefined});
        app.post('/session/owned_morties/'+path,(req,res,next)=>
            require('./growth').enabled() ? handle(req,res) : next());
    }

    app.post('/session/owned_morties/absorb', accountAction(pool, async (db,user,fields) => {
        const {owned_morty_id,absorb_owned_morty_ids:ids} = fields;
        requireValid(text(owned_morty_id),'OWNED_MORTY_ID_INVALID',400);
        requireValid(Array.isArray(ids) && ids.length && ids.every(text),'ABSORB_OWNED_MORTY_IDS_INVALID',400);
        requireValid(user.state !== 'BATTLE' && !inBattle(battles,user.player_id));
        await checkEventParty(db,user.player_id);
        return absorb(db,user,owned_morty_id,[...new Set(ids)],project);
    },{collectionOperation:'absorb',progress:result => result.created ? {EvolveMorty:1} : {}}));

    app.post('/session/owned_morties/lock', accountAction(pool, async (db,user,fields) => {
        const {player_id,owned_morty_id,is_locked} = fields;
        requireValid(player_id == null || player_id === user.player_id,'SESSION_ID_INVALID',401);
        if (owned_morty_id !== undefined || is_locked !== undefined) {
            requireValid(text(owned_morty_id) && typeof is_locked === 'boolean','FAILED',400);
            const [rows] = await db.execute(
                'SELECT id,player_id,owned_morty_id FROM owned_morties WHERE owned_morty_id=? LIMIT 2 FOR UPDATE',
                [owned_morty_id]);
            requireValid(rows.length === 1 && rows[0].player_id === user.player_id &&
                rows[0].owned_morty_id === owned_morty_id,'OWNED_MORTY_ID_INVALID',404);
            await db.execute('UPDATE owned_morties SET is_locked=? WHERE id=?',[Number(is_locked),rows[0].id]);
        }
        const [[profile]] = await db.execute(
            'SELECT player_id,username,player_avatar_id,level,xp,xp_lower,xp_upper,streak,active_deck_id,decks_owned,tags FROM users WHERE id=?',
            [user.id]);
        const [decks] = await db.execute('SELECT deck_id,owned_morty_ids FROM decks WHERE player_id=? ORDER BY id',
            [user.player_id]);
        return projectLockProfile(profile,decks);
    }));
}

module.exports = {installEvolution,tradeLocked:locked,decodeDeck,checkDeckReferences,requireUnreserved,reserveParty,reserveWriter,accountAction,inBattle,markCaught};
