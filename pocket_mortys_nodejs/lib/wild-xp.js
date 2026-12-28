'use strict';
const growth = require('./growth');
const {lockAccount,Rejection} = require('./shop');

async function wildXp(pool,battle,session,active,enemy,project) {
    const db = await pool.getConnection();
    try {
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        const user = await lockAccount(db,session);
        if (user.player_id !== battle.player.player_id || user.room_id !== battle.room_id ||
            battle.state !== 'ACTIVE' || battle.player.active_owned_morty !== active.owned_morty_id) {
            throw new Rejection(409,'FAILED');
        }
        const [rows] = await db.execute(
            'SELECT * FROM owned_morties WHERE player_id=? AND owned_morty_id=? LIMIT 2 FOR UPDATE',
            [user.player_id,active.owned_morty_id]);
        const row = rows[0];
        if (rows.length !== 1 || row.player_id !== user.player_id || row.owned_morty_id !== active.owned_morty_id ||
            row.morty_id !== active.morty_id || row.level !== active.level || row.xp !== active.xp ||
            !(active.hp > 0 && active.hp <= row.hp)) throw new Rejection(409,'FAILED');
        const inputs = await growth.read(db,row);
        if (!inputs) {
            await db.rollback();
            return null;
        }
        const {steps,evs,unlocks} = growth.victory({...row,hp:active.hp},inputs,enemy,true);
        const last = steps.at(-1);
        const xp_earned = last.xp-row.xp;
        const owned_morty_id = row.owned_morty_id;
        const owned_morty_datas = steps.map(step => project({...row,...step}));
        const known = new Set(owned_morty_datas.at(-1).owned_attacks.map(a => a.attack_id));
        const available = [...new Set(unlocks.map(a => a.attack_id))].filter(id => !known.has(id));
        const attacks_to_learn = available.length
            ? [{owned_morty_id,attacks_available:available.map(attack_id => ({attack_id}))}] : [];
        await db.execute('INSERT INTO wild_xp_awards (battle_id,owned_row_id,xp_earned) VALUES (?,?,?)',
            [battle.battle_id,row.id,xp_earned]);
        await db.execute('UPDATE morty_growth SET evs=? WHERE owned_row_id=?',[JSON.stringify(evs),row.id]);
        await db.query('UPDATE owned_morties SET ? WHERE id=?',[last,row.id]);
        await db.commit();
        return {xp_datas:[{owned_morty_id,xp_earned,owned_morty_datas}],attacks_to_learn};
    } catch (err) {
        try { await db.rollback(); } catch { db.destroy(); }
        if (err.code === 'ER_DUP_ENTRY') throw new Rejection(409,'FAILED');
        throw err;
    } finally {
        db.release();
    }
}

module.exports = {wildXp};
