'use strict';
const {randomUUID} = require('node:crypto');
const {lockAccount,Rejection} = require('./account');
const {spend} = require('./attacks');
const {spendChip} = require('./items');
const {markCaught,decodeDeck} = require('./evolution');
const {Battles,SpawnedMorties} = require('./world');

function check(ok) {
    if (!ok) throw new Rejection(409,'FAILED');
}

async function store(db,user,enemy,readParty) {
    const id = randomUUID();
    const {morty_id,level,xp,hp,hp_stat,attack_stat,defence_stat,speed_stat,variant} = enemy;
    const owned_attacks = enemy.owned_attacks.map(({attack_id,pp,pp_stat,position})=>
        ({attack_id,pp,pp_stat:pp_stat ?? pp,position}));
    const row = {player_id:user.player_id,owned_morty_id:id,morty_id,level,xp,hp,hp_stat,
        attack_stat,defence_stat,speed_stat,variant};
    await db.query('INSERT INTO owned_morties SET ?',[{...row,attacks_array:JSON.stringify(owned_attacks)}]);
    await markCaught(db,user.player_id,morty_id);

    const [decks] = await db.execute('SELECT * FROM decks WHERE player_id=? AND deck_id=? LIMIT 2 FOR UPDATE',
        [user.player_id,user.active_deck_id]);
    const result = {newMorty:{...row,owned_attacks}};
    // A missing, ambiguous or unreadable deck must stay intact. Keep the catch in storage.
    if (decks.length!==1 || decks[0].player_id!==user.player_id) return result;
    let ids;
    try { ids = decodeDeck(decks[0]); }
    catch (err) {
        if (err instanceof Rejection) return result;
        throw err;
    }
    if (ids.length>=5) return result;
    const [updated] = await db.execute('UPDATE decks SET owned_morty_ids=? WHERE id=?',
        [JSON.stringify([...ids,id]),decks[0].id]);
    check(updated.affectedRows===1);
    result.party = await readParty(db,user);
    return result;
}

module.exports = async function resolve(pool,session,battle,spawn,active,{hp,chip,caught,readParty,moveId}) {
    const db = await pool.getConnection();
    try {
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        const user = await lockAccount(db,session);
        check(user.player_id===battle.player_id && user.room_id===battle.room_id);
        const [rows] = await db.execute('SELECT * FROM owned_morties WHERE player_id=? AND owned_morty_id=? LIMIT 2 FOR UPDATE',
            [user.player_id,active.owned_morty_id]);
        const row = rows[0];
        check(rows.length===1 && row.player_id===user.player_id && row.owned_morty_id===active.owned_morty_id &&
            row.morty_id===active.morty_id && row.hp===active.hp && row.hp>0 && row.hp<=row.hp_stat);
        let result;
        if (chip) {
            await spendChip(db,user);
            result = caught ? await store(db,user,caught,readParty) : {};
            [result.ownedItems] = await db.execute('SELECT item_id,quantity FROM owned_items WHERE player_id=? ORDER BY item_id',
                [user.player_id]);
        } else {
            result = {attacks:await spend(db,row,active,moveId,{repairMaxima:true})};
        }
        if (hp!==row.hp) {
            const [updated] = await db.execute('UPDATE owned_morties SET hp=? WHERE id=?',[hp,row.id]);
            check(updated.affectedRows===1);
        }
        check(Battles.get(battle.battle_id)===battle && spawn.state==='BATTLE' &&
            SpawnedMorties.get(battle.room_id)?.includes(spawn));
        await db.commit();
        return result;
    } catch (err) {
        try { await db.rollback(); } catch { db.destroy(); }
        throw err;
    } finally { db.release(); }
};
