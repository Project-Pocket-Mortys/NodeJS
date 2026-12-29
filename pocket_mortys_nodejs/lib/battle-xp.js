'use strict';
const {Battles,SpawnedBots} = require('./world');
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
        'SELECT u.level,u.xp,u.xp_lower,u.xp_upper,u.streak FROM trainer_growth t JOIN users u '+
        'ON t.user_id=u.id AND t.player_id=u.player_id WHERE u.id=? FOR UPDATE',[user.id]);
    if (trainer) {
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

async function resolveAttack(pool,battle,session,active,enemy,project,moveId,won,bot) {
    const db = await pool.getConnection();
    try {
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        const user = await lockAccount(db,session);
        const wild = battle.battle_type === 'PvWM';
        const player = wild ? battle.player.player_id : battle.player_id;
        const actor = wild ? battle.player.active_owned_morty : battle.player_active_morty;
        if (!enemy || user.player_id !== player || user.room_id !== battle.room_id ||
            battle.state !== 'ACTIVE' || actor !== active.owned_morty_id) {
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
        const validateBot = wild ? undefined : ()=>{
            if (Battles.get(battle.battle_id)!==battle || !(battle.deadline>Date.now()) ||
                bot.spawn.state!=='BATTLE' || !SpawnedBots.get(battle.room_id)?.includes(bot.spawn))
                throw new Rejection(409,'FAILED');
        };
        if (!wild && row.hp!==active.hp) throw new Rejection(409,'FAILED');
        const attacks = inputs || !wild ? await spend(db,row,active,moveId,{repairMaxima:!inputs}) : null;
        if (!wild && bot.hp!==row.hp)
            await db.execute('UPDATE owned_morties SET hp=? WHERE id=?',[bot.hp,row.id]);
        if (wild && !inputs && moveId === 'AttackStruggle') throw new Rejection(409,'FAILED');
        if (!won) {
            await challenges.commit(db,user,!wild && bot.hp===0 && inputs ? {BattleCompletePvP:1} : {},validateBot);
            return {attacks};
        }
        const result = {xp_datas:[],attacks_to_learn:[]};
        if (!wild && !await awardTrainer(db,user,row,enemy,result)) {
            // Pre-enrollment accounts keep legacy progression inside this same turn.
            if (inputs) throw new Rejection(409,'FAILED');
            const reward = await bot.award(db,user);
            validateBot();
            await db.commit();
            return {reward,attacks};
        }
        if (inputs) Object.assign(result,await awardMorty(db,row,active,inputs,enemy,wild,project));
        if (wild && !inputs) {
            await db.rollback();
            return {};
        }
        const amount = result.xp_datas[0]?.xp_earned ?? 0;
        if (wild) {
            await db.execute('INSERT INTO wild_xp_awards (battle_id,owned_row_id,xp_earned) VALUES (?,?,?)',
                [battle.battle_id,row.id,amount]);
        } else {
            await db.execute('INSERT INTO bot_xp_awards (battle_id,owned_row_id,xp_earned,trainer_xp) VALUES (?,?,?,?)',
                [battle.battle_id,row.id,amount,result.player_xp_datas?.xp_earned ?? 0]);
        }
        await challenges.commit(db,user,wild ? {} : {
            BattleCompletePvP:1,BattleWinPvP:1,
            PlayerLevelUp:(result.player_xp_datas?.player_datas[0]?.level ?? user.level)-user.level,
            MortyLevelUp:(result.xp_datas[0]?.owned_morty_datas.at(-1)?.level ?? row.level)-row.level
        },validateBot);
        return {reward:result,attacks};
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

module.exports = {resolveAttack,trainerStep,awardMorty,awardTrainer};
