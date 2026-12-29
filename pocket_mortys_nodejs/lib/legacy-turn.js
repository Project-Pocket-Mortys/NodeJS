'use strict';
const challenges = require('./challenges');
const {readReceipt,UnknownCommit} = require('./commit-receipt');
const growth = require('./growth');
const {settleBot,confirmAward} = require('./battle-xp');
const {randomUUID} = require('node:crypto');
const {lockAccount,Rejection} = require('./account');
const {activeParty,maxPartySize} = require('./party');
const {battleSlots,spend} = require('./attacks');
const {spendChip,apply,debit} = require('./items');
const {markCaught,decodeDeck} = require('./evolution');
const {Battles,SpawnedMorties,SpawnedBots} = require('./world');
const {canReceiveBattle} = require('./battle-stream');

function check(ok) {
    if (!ok) throw new Rejection(409,'FAILED');
}

async function store(db,user,enemy,readParty,project,battle) {
    const id = randomUUID();
    const {morty_id,level,xp,xp_lower,xp_upper,hp,hp_stat,attack_stat,defence_stat,speed_stat,variant} = enemy;
    const owned_attacks = enemy.owned_attacks.map(({attack_id,pp,pp_stat,position})=>
        ({attack_id,pp,pp_stat:pp_stat ?? pp,position}));
    const row = {player_id:user.player_id,owned_morty_id:id,morty_id,level,xp,xp_lower,xp_upper,hp,hp_stat,
        attack_stat,defence_stat,speed_stat,variant,evolution_points:0,attacks_array:JSON.stringify(owned_attacks)};
    const [insert] = await db.query('INSERT INTO owned_morties SET ?',[row]);
    await markCaught(db,user.player_id,morty_id);

    const result = {capturedRowId:insert.insertId,newMorty:project(row)};
    const {captureDeck,player:{owned_morties:team}} = battle;
    if (!captureDeck || captureDeck.slot!==user.active_deck_id) return result;
    const [decks] = await db.execute('SELECT * FROM decks WHERE player_id=? AND deck_id=? LIMIT 2 FOR UPDATE',
        [user.player_id,user.active_deck_id]);
    // Only append to the same deck and ordered party that entered combat.
    if (decks.length!==1 || decks[0].id!==captureDeck.row || decks[0].player_id!==user.player_id) return result;
    let ids;
    try { ids = decodeDeck(decks[0]); }
    catch (err) {
        if (err instanceof Rejection) return result;
        throw err;
    }
    if (ids.length>=maxPartySize || ids.length!==team.length || ids.some((id,i)=>id!==team[i].owned_morty_id)) return result;
    const [members] = await db.query('SELECT id,player_id,owned_morty_id,morty_id FROM owned_morties '+
        'WHERE player_id=? AND owned_morty_id IN (?) FOR UPDATE',[user.player_id,ids]);
    if (members.length!==ids.length || !team.every(m=>members.some(row=>
        row.id===battle.partyRows.get(m.owned_morty_id) && row.player_id===user.player_id &&
        row.owned_morty_id===m.owned_morty_id && row.morty_id===m.morty_id))) return result;
    const [updated] = await db.execute('UPDATE decks SET owned_morty_ids=? WHERE id=?',
        [JSON.stringify([...ids,id]),decks[0].id]);
    check(updated.affectedRows===1);
    result.party = await readParty(db,user);
    return result;
}

// A forced switch is only useful if the saved party still has the same reserves.
async function checkParty(db,user,battle) {
    const team = battle.player.owned_morties;
    const ids = await activeParty(db,user.player_id,user.active_deck_id);
    check(ids.length===team.length && new Set(ids).size===ids.length);
    const [rows] = await db.query('SELECT * FROM owned_morties '+
        'WHERE player_id=? AND owned_morty_id IN (?) FOR UPDATE',[user.player_id,ids]);
    check(rows.length===ids.length && team.every(m=>rows.some(row=>row.player_id===user.player_id &&
        row.id===battle.partyRows.get(m.owned_morty_id) && row.owned_morty_id===m.owned_morty_id &&
        row.morty_id===m.morty_id && row.hp===m.hp)));
    return rows;
}

module.exports = async function resolve(pool,session,battle,spawn,active,{hp,chip,caught,readParty,moveId,interrupted,switching,item,award,enemy,project}) {
    let db = await pool.getConnection();
    try {
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        const user = await lockAccount(db,session);
        check(user.player_id===battle.player_id && user.room_id===battle.room_id);
        const [rows] = await db.execute('SELECT * FROM owned_morties WHERE player_id=? AND owned_morty_id=? LIMIT 2 FOR UPDATE',
            [user.player_id,active.owned_morty_id]);
        const row = rows[0];
        check(rows.length===1 && row.id===battle.partyRows.get(active.owned_morty_id) &&
            row.player_id===user.player_id && row.owned_morty_id===active.owned_morty_id &&
            row.morty_id===active.morty_id && row.hp===active.hp && row.hp>0 && row.hp<=row.hp_stat);
        if (battle.battle_type==='PvB' || (battle.battle_type==='PvWM' && !growth.enabled())) {
            check(Object.is(parseInt(row.level,10),active.level) &&
                row.hp_stat===active.hp_stat && row.speed_stat===active.speed_stat &&
                row.attack_stat===active.attack_stat && row.defence_stat===active.defence_stat);
        }
        if (switching || (hp===0 && battle.player.owned_morties.length>1))
            await checkParty(db,user,battle);
        const mixed = battle.battle_type==='PvB' && growth.enabled();
        if (!mixed && battle.battle_type==='PvB') await growth.requireLegacy(db,[row],user.id);
        const inputs = mixed ? await growth.read(db,row) : null;
        if (mixed) check(row.level===active.level && (row.xp ?? 0)===active.xp);
        // A switch must not spend the turn on a reserve whose saved moves no longer match.
        if (switching) battleSlots(row,active,{repairMaxima:!inputs,legacyPositions:!inputs});
        const actions = {};
        let result = {};
        if (item) {
            const team = await checkParty(db,user,battle);
            if (item.id==='ItemMrMeeseek') {
                check(item.target===active);
                result.stock = await debit(db,user.player_id,item.id);
            } else {
                const target = item.target===active ? row : team.find(m=>m.owned_morty_id===item.target.owned_morty_id);
                check(target && target.hp_stat===item.target.hp_stat);
                if (item.id==='ItemPlutonicRock' || item.id==='ItemPurePlutonicRock') {
                    battleSlots(target,item.target,{repairMaxima:true,legacyPositions:true});
                }
                // Keep the live party untouched until both the item and counterattack commit.
                result = await apply(db,target,item.id,{...item.target});
            }
            if (mixed) actions.UseItemNumber = 1;
            hp = result.hp = item.counter ? item.counter(row.hp,result.snapshot) : Math.max(0,row.hp-item.damage);
        } else if (chip) {
            await spendChip(db,user);
            result = caught ? await store(db,user,caught,readParty,project,battle) : {};
            [result.ownedItems] = await db.execute('SELECT item_id,quantity FROM owned_items WHERE player_id=? ORDER BY item_id',
                [user.player_id]);
        } else if (interrupted) {
            // An interrupted move still requires a legal selection, but costs no player AP.
            const moves = battleSlots(row,active,{repairMaxima:true,legacyPositions:true});
            check(moveId==='AttackStruggle' ? moves.every(m=>m.pp===0) :
                moves.some(m=>m.attack_id===moveId && m.pp>0));
        } else if (!switching) {
            result = {attacks:await spend(db,row,active,moveId,{repairMaxima:!inputs,legacyPositions:!inputs})};
        }
        if (hp!==row.hp) {
            const [updated] = await db.execute('UPDATE owned_morties SET hp=? WHERE id=?',[hp,row.id]);
            check(updated.affectedRows===1);
        }
        if (typeof award==='function') award = award();
        let recorded = false;
        if (award) {
            if (mixed) {
                const win = await settleBot(db,user,row,{...active,hp},inputs,battle,enemy,project,award,actions);
                result.reward = win.reward;
                recorded = win.recorded;
            } else result.reward = {xp_datas:await award.morty(db),player_xp_datas:await award.trainer(db,user)};
            const final = result.reward.xp_datas[0]?.owned_morty_datas.at(-1);
            if (!inputs && final && final.level>row.level) {
                const moves = growth.levelUnlocks(row.morty_id,row.level,final.level);
                result.reward.attacks_to_learn = growth.attacksToLearn(row.owned_morty_id,active.owned_attacks,moves);
            }
        } else if (mixed && hp===0) {
            // Completion belongs to the trainer even when the last fighter predates growth records.
            const reserve = battle.player.owned_morties.some(m=>m!==active &&
                (m===item?.target ? result.snapshot.hp : m.hp)>0);
            if (!reserve) {
                const [[trainer]] = await db.execute('SELECT player_id FROM trainer_growth WHERE user_id=? FOR UPDATE',[user.id]);
                if (!trainer || trainer.player_id===user.player_id) actions.BattleCompletePvP = 1;
            }
        }
        const validate = ()=>{
            const spawns = battle.battle_type==='PvB' ? SpawnedBots : SpawnedMorties;
            check(canReceiveBattle(user.player_id,session));
            check(Battles.get(battle.battle_id)===battle && spawn.state==='BATTLE' &&
                spawns.get(battle.room_id)?.includes(spawn) && battle.deadline>Date.now());
        };
        // The default schema has no turn ledger. A successful capture does
        // have a new row with both a database key and a server-generated UUID.
        const verify = async ()=>{
            db.destroy();
            db = null;
            if (award) {
                // Fully legacy wins have no durable identifier. Never replay a
                // possibly paid turn or announce an unconfirmed victory.
                if (!recorded) throw new UnknownCommit(new Error('No victory receipt'),false);
                return confirmAward(pool,battle,row,result.reward);
            }
            const saved = await readReceipt(pool,
                'SELECT player_id,owned_morty_id FROM owned_morties WHERE id=?',result.capturedRowId,true);
            return saved?.player_id===user.player_id && saved.owned_morty_id===result.newMorty.owned_morty_id;
        };
        await challenges.commit(db,user,actions,validate,result.newMorty || award ? verify : undefined);
        return result;
    } catch (err) {
        try { await db?.rollback(); } catch { db.destroy(); }
        if (err.code==='ER_DUP_ENTRY' && battle.battle_type==='PvB') throw new Rejection(409,'FAILED');
        throw err;
    } finally { db?.release(); }
};
