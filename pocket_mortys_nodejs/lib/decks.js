'use strict';
const {checkEventParty} = require('./encounter-windows');
const {profileDeck,maxPartySize} = require('./party');
const {lockAccount,Rejection} = require('./account');
const {reserveParty,inBattle,tradeLocked,decodeDeck,requireUnreserved} = require('./evolution');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function requireValid(ok,code='FAILED',status=409) {
    if (!ok) throw new Rejection(status,code);
}

function editList(list) {
    requireValid(Array.isArray(list),'OWNED_MORTY_IDS_INVALID',400);
    requireValid(list.every(id=>typeof id==='string' && uuid.test(id.trim())),'OWNED_MORTY_IDS_INVALID');
    const ids = [...new Set(list.map(id=>id.trim()))];
    requireValid(ids.length<=maxPartySize,'OWNED_MORTY_IDS_LENGTH');
    return ids;
}

async function snapshot(db,user,editing) {
    const [[profile]] = await db.execute(
        'SELECT username,player_avatar_id,xp,streak,xp_lower,xp_upper,tags FROM users WHERE id=?',[user.id]);
    const [rows] = await db.execute('SELECT deck_id,owned_morty_ids FROM decks WHERE player_id=? ORDER BY deck_id',
        [user.player_id]);
    const decks = [];
    for (const row of rows) {
        let ids;
        try { ids = await profileDeck(db,user.player_id,row.owned_morty_ids); }
        catch (err) {
            if (err instanceof Rejection) continue;
            throw err;
        }
        if (Array.isArray(ids) && ids.length) decks.push({deck_id:row.deck_id,owned_morty_ids:ids});
    }
    let tags = [];
    try { tags = JSON.parse(profile.tags); } catch {}
    const bound = value=>parseInt(editing ? value : value || 0,10);
    return {player_id:user.player_id,username:profile.username,player_avatar_id:profile.player_avatar_id,
        level:parseInt(user.level,10),xp:parseInt(profile.xp,10),streak:parseInt(profile.streak,10),
        active_deck_id:user.active_deck_id,decks_owned:user.decks_owned,decks,
        xp_lower:bound(profile.xp_lower),xp_upper:bound(profile.xp_upper),tags:Array.isArray(tags)?tags:[]};
}

function handler(pool,battles,editing) {
    return async (req,res)=>{
        res.set('Access-Control-Allow-Origin','*');
        res.vary('Accept-Encoding');
        let db,release;
        try {
            const {session_id:session,deck_id:deckId,owned_morty_ids:list} = req.body ?? {};
            requireValid(typeof session==='string' && session.length,'FAILED',401);
            requireValid(Number.isInteger(deckId),'DECK_ID_INVALID',400);
            const edited = editing ? editList(list) : undefined;
            db = await pool.getConnection();
            await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            await db.beginTransaction();
            const user = await lockAccount(db,session);
            const player = user.player_id;
            release = reserveParty(player);
            requireValid(release && user.state!=='BATTLE' && !inBattle(battles,player));
            await checkEventParty(db,player);
            requireValid(Number.isInteger(user.decks_owned) && deckId>=0 && deckId<user.decks_owned,'DECK_ID_INVALID');
            const [rows] = await db.execute(
                'SELECT * FROM decks WHERE player_id=? AND deck_id=? LIMIT 2 FOR UPDATE',[player,deckId]);
            const [slot] = rows;
            requireValid(rows.length<=1 && (!slot || slot.player_id===player));
            if (edited?.length===0) {
                if (slot) await db.execute('DELETE FROM decks WHERE id=?',[slot.id]);
            } else {
                requireValid(edited!==undefined || slot);
                const ids = edited ?? decodeDeck(slot);
                requireValid(ids.length>0 && ids.length<=maxPartySize);
                const [members] = await db.query(
                    'SELECT player_id,owned_morty_id,hp,is_trading_locked FROM owned_morties '+
                    'WHERE owned_morty_id IN (?) ORDER BY id FOR UPDATE',[ids]);
                const found = new Set(members.map(m=>m.owned_morty_id));
                requireValid(members.length===ids.length && ids.every(id=>found.has(id)));
                requireValid(members.every(m=>m.player_id===player && !tradeLocked(m.is_trading_locked)));
                requireValid(members.some(m=>m.hp>0));
                await requireUnreserved(db,ids);
                if (edited!==undefined) {
                    if (slot) await db.execute('UPDATE decks SET owned_morty_ids=? WHERE id=?',[JSON.stringify(ids),slot.id]);
                    else await db.execute('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,?,?)',
                        [player,deckId,JSON.stringify(ids)]);
                }
                await db.execute('UPDATE users SET active_deck_id=? WHERE id=?',[deckId,user.id]);
                user.active_deck_id = deckId;
            }
            const result = await snapshot(db,user,editing);
            await db.commit();
            return res.json(result);
        } catch (error) {
            if (db) {
                try { await db.rollback(); } catch { db.destroy(); db = null; }
            }
            const status = error instanceof Rejection ? error.status : 500;
            if (status===500) console.error('Deck write failed',error.code ?? error.name);
            const code = status===401 || status===500 ? 'FAILED' : error.message;
            return res.status(status).json({success:false,error:{code}});
        } finally {
            release?.();
            db?.release();
        }
    };
}

function installDecks(app,pool,battles) {
    app.post('/session/deck/edit',handler(pool,battles,true));
    app.post('/session/deck/set-active',handler(pool,battles,false));
}

module.exports = {installDecks};
