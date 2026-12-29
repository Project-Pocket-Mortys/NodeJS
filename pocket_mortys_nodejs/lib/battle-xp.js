'use strict';
const challenges = require('./challenges');
const growth = require('./growth');
const {spend} = require('./attacks');
const {lockAccount,Rejection} = require('./shop');

const threshold = level => 50 * level * (level-1);

function trainerStep(user,amount) {
    let level = user.level;
    if (!Number.isInteger(level) || level < 1 || level > 100 ||
        user.xp_lower !== threshold(level) || user.xp_upper !== threshold(level+1) ||
        !Number.isInteger(user.xp) || user.xp < user.xp_lower || user.xp >= user.xp_upper ||
        user.xp > threshold(100)) throw new Rejection(409,'FAILED');
    const xp = Math.min(threshold(100),user.xp+amount);
    if (xp === user.xp) return null;
    while (level < 100 && xp >= threshold(level+1)) ++level;
    return {level,xp,xp_lower:threshold(level),xp_upper:threshold(level+1)};
}

async function awardTrainer(db,user,row,enemy,result) {
    const [[trainer]] = await db.execute(
        'SELECT t.player_id,u.level,u.xp,u.xp_lower,u.xp_upper,u.streak FROM trainer_growth t JOIN users u '+
        'ON t.user_id=u.id WHERE u.id=? FOR UPDATE',[user.id]);
    if (trainer) {
        if (trainer.player_id!==user.player_id) throw new Rejection(409,'FAILED');
        const step = trainerStep(trainer,growth.earned(row.level,enemy,false));
        if (step) {
            await db.query('UPDATE users SET ? WHERE id=?',[step,user.id]);
            result.player_xp_datas = {streak:trainer.streak,streak_old:trainer.streak,
                xp_earned:step.xp-trainer.xp,player_datas:[step]};
        }
        return true;
    }
    return false;
}

// The caller owns the transaction, inventory and HP writes, and final deadline check.
async function settleBot(db,user,row,active,inputs,battle,enemy,project,award,actions) {
    const result = {xp_datas:[],attacks_to_learn:[]};
    // Older trainers can own verified catches. Choose progression per recipient.
    const enrolled = await awardTrainer(db,user,row,enemy,result);
    if (!enrolled) {
        result.player_xp_datas = await award.trainer(db,user);
        if (!inputs) {
            result.xp_datas = await award.morty(db);
            return result;
        }
    }
    if (inputs) Object.assign(result,await awardMorty(db,row,active,inputs,enemy,false,project));
    await db.execute('INSERT INTO bot_xp_awards (battle_id,owned_row_id,xp_earned,trainer_xp) VALUES (?,?,?,?)',
        [battle.battle_id,row.id,result.xp_datas[0]?.xp_earned ?? 0,result.player_xp_datas?.xp_earned ?? 0]);
    if (enrolled) Object.assign(actions,{
        BattleCompletePvP:1,BattleWinPvP:1,
        PlayerLevelUp:(result.player_xp_datas?.player_datas[0]?.level ?? user.level)-user.level
    });
    actions.MortyLevelUp = (result.xp_datas[0]?.owned_morty_datas.at(-1)?.level ?? row.level)-row.level;
    return result;
}

async function resolveAttack(pool,battle,session,active,enemy,project,moveId,won) {
    const db = await pool.getConnection();
    try {
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        const user = await lockAccount(db,session);
        if (!enemy || battle.battle_type!=='PvWM' || user.player_id!==battle.player.player_id ||
            user.room_id!==battle.room_id || battle.player.active_owned_morty!==active.owned_morty_id ||
            battle.state !== 'ACTIVE') {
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
        const attacks = inputs ? await spend(db,row,active,moveId) : null;
        if (!inputs && moveId === 'AttackStruggle') throw new Rejection(409,'FAILED');
        if (!won) {
            await challenges.commit(db,user);
            return {attacks};
        }
        if (!inputs) {
            await db.rollback();
            return {};
        }
        const reward = await awardMorty(db,row,active,inputs,enemy,true,project);
        await db.execute('INSERT INTO wild_xp_awards (battle_id,owned_row_id,xp_earned) VALUES (?,?,?)',
            [battle.battle_id,row.id,reward.xp_datas[0].xp_earned]);
        await challenges.commit(db,user);
        return {reward,attacks};
    } catch (err) {
        try { await db.rollback(); } catch { db.destroy(); }
        if (err.code === 'ER_DUP_ENTRY') throw new Rejection(409,'FAILED');
        throw err;
    } finally {
        db.release();
    }
}

async function awardMorty(db,row,active,inputs,enemy,wild,project) {
    const {steps,evs,unlocks} = growth.victory({...row,hp:active.hp},inputs,enemy,wild);
    const last = steps.at(-1);
    const xp_earned = last.xp-row.xp;
    const owned_morty_id = row.owned_morty_id;
    const owned_morty_datas = steps.map(step => project({...row,...step}));
    const known = new Set(owned_morty_datas.at(-1).owned_attacks.map(a => a.attack_id));
    const available = [...new Set(unlocks.map(a => a.attack_id))].filter(id => !known.has(id));
    const attacks_to_learn = available.length
        ? [{owned_morty_id,attacks_available:available.map(attack_id => ({attack_id}))}] : [];
    await db.execute('UPDATE morty_growth SET evs=? WHERE owned_row_id=?',[JSON.stringify(evs),row.id]);
    await db.query('UPDATE owned_morties SET ? WHERE id=?',[last,row.id]);
    return {xp_datas:[{owned_morty_id,xp_earned,owned_morty_datas}],attacks_to_learn};
}

module.exports = {resolveAttack,settleBot,trainerStep,awardMorty,awardTrainer};
