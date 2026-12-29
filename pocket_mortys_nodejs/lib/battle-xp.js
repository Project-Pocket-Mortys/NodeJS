'use strict';
const challenges = require('./challenges');
const {readReceipt,UnknownCommit} = require('./commit-receipt');
const growth = require('./growth');
const {spend} = require('./attacks');
const {lockAccount,Rejection} = require('./shop');

// ============================================================
// TRAINER LEVEL-UP FORMULA
// To go from level N to N+1 requires N³ XP
// xp = running total XP ever earned (never resets)
// xp_lower = cumulative XP at the START of current level
// xp_upper = cumulative XP needed to REACH next level
//
// Cumulative sum of cubes shortcut: 1³+2³+...+n³ = [n(n+1)/2]²
// Level 1: lower=0,  upper=1
// Level 2: lower=1,  upper=9
// Level 3: lower=9,  upper=36
// Level 4: lower=36, upper=100
// Level 5: lower=100,upper=225
// ============================================================
const MAX_TRAINER_LEVEL = 50;

function cumulativeXpToReach(level) {
    if (level <= 0) return 0;
    return Math.pow(level * (level + 1) / 2, 2);
}

function getTrainerXpThresholds(level) {
    return {
        xp_lower: cumulativeXpToReach(level - 1),
        xp_upper: cumulativeXpToReach(level)
    };
}

function calculateTrainerLevelUp(currentLevel, currentXp, xpEarned) {
    let level = currentLevel;
    let xp    = currentXp + xpEarned;
    let { xp_lower, xp_upper } = getTrainerXpThresholds(level);
    let didLevelUp = false;

    while (xp >= xp_upper && level < MAX_TRAINER_LEVEL) {
        level++;
        didLevelUp = true;
        ({ xp_lower, xp_upper } = getTrainerXpThresholds(level));
    }

    return { level, xp, xp_lower, xp_upper, didLevelUp };
}

async function legacyBotTrainerXp(db,user,botLevel) {
    const [[{xp,streak}]] = await db.execute('SELECT xp,streak FROM users WHERE id=?',[user.id]);
    const playerLevel = parseInt(user.level, 10);
    if (!Number.isSafeInteger(botLevel) || botLevel<1 || !Number.isSafeInteger(xp)) throw new Rejection(409,'FAILED');

    // Trainer/bot battle formula: (Base XP * Level / 7) * LevelModifier * TrainerModifier(1.5)
    const baseXp = 64;
    const trainerModifier = 1.5;
    const rawModifier = 1.0 - 0.25 * (playerLevel - botLevel);
    const levelModifier = Math.max(0.2, Math.min(1.0, rawModifier));

    const XP_EARNED_PVB = Math.floor((baseXp * botLevel / 7.0) * levelModifier * trainerModifier);

    const { level: newLevel, xp: newXp, xp_lower: newXpLower, xp_upper: newXpUpper } = calculateTrainerLevelUp(
        playerLevel,
        xp,
        XP_EARNED_PVB
    );

    // Persist new level/xp to DB
    await db.execute(
        `UPDATE users SET level = ?, xp = ?, xp_lower = ?, xp_upper = ? WHERE id = ?`,
        [newLevel, newXp, newXpLower, newXpUpper, user.id]
    );
    return {
        streak: streak ?? 0,
        streak_old: streak ?? 0,
        xp_earned: XP_EARNED_PVB,
        xp_multiplier: 0,
        player_datas: [{
            level:     newLevel,
            xp:        newXp,
            xp_lower:  newXpLower,
            xp_upper:  newXpUpper
        }]
    };
}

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
            return {reward:result,recorded:false};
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
    return {reward:result,recorded:true};
}

// A successful unique INSERT precedes COMMIT. A retry that encounters the
// same battle ID fails at INSERT and cannot borrow this confirmation.
async function confirmAward(pool,battle,row,reward) {
    const bot = battle.battle_type==='PvB';
    const saved = await readReceipt(pool,bot
        ? 'SELECT owned_row_id,xp_earned,trainer_xp FROM bot_xp_awards WHERE battle_id=?'
        : 'SELECT owned_row_id,xp_earned FROM wild_xp_awards WHERE battle_id=?',battle.battle_id,!bot);
    if (!saved) return false;
    if (saved.owned_row_id!==row.id || saved.xp_earned!==(reward.xp_datas[0]?.xp_earned ?? 0) ||
        (bot && saved.trainer_xp!==(reward.player_xp_datas?.xp_earned ?? 0))) {
        throw new UnknownCommit(new Error('Victory receipt mismatch'),!bot);
    }
    return true;
}

async function resolveAttack(pool,battle,session,active,enemy,project,moveId,won) {
    let db = await pool.getConnection();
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
        await challenges.commit(db,user,{},null,async ()=>{
            db.destroy();
            db = null;
            return confirmAward(pool,battle,row,reward);
        });
        return {reward,attacks};
    } catch (err) {
        try { await db?.rollback(); } catch { db.destroy(); }
        if (err.code === 'ER_DUP_ENTRY') throw new Rejection(409,'FAILED');
        throw err;
    } finally {
        db?.release();
    }
}

async function awardMorty(db,row,active,inputs,enemy,wild,project) {
    const {steps,evs,unlocks} = growth.victory({...row,hp:active.hp},inputs,enemy,wild);
    const last = steps.at(-1);
    const xp_earned = last.xp-row.xp;
    const owned_morty_id = row.owned_morty_id;
    const owned_morty_datas = steps.map(step => project({...row,...step}));
    const attacks_to_learn = growth.attacksToLearn(owned_morty_id,owned_morty_datas.at(-1).owned_attacks,unlocks);
    await db.execute('UPDATE morty_growth SET evs=? WHERE owned_row_id=?',[JSON.stringify(evs),row.id]);
    await db.query('UPDATE owned_morties SET ? WHERE id=?',[last,row.id]);
    return {xp_datas:[{owned_morty_id,xp_earned,owned_morty_datas}],attacks_to_learn};
}

module.exports = {legacyBotTrainerXp,resolveAttack,settleBot,confirmAward,trainerStep,awardMorty,awardTrainer};
