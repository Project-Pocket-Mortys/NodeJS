'use strict';
const challenges = require('./challenges');
const crypto = require('node:crypto');
const {isDeepStrictEqual:equal} = require('node:util');
const {lockAccount} = require('./shop');
const {markCaught,inBattle} = require('./evolution');
const {slots} = require('./attacks');
const {awardMorty} = require('./battle-xp');
const {Battles,SpawnedMorties} = require('./world');
const growth = require('./growth');
const combat = require('./wild-combat');
const effects = require('./wild-effects');
const items = require('./items');
const {check} = combat;
const chip = 'ItemMortyChip';
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;

async function transaction(pool,session,player,room,action) {
    const db = await pool.getConnection();
    try {
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        const user = await lockAccount(db,session);
        check(user.player_id === player && user.room_id === room);
        const actions = {};
        const result = await action(db,user,actions);
        await challenges.commit(db,user,actions);
        return result;
    } catch (error) {
        try { await db.rollback(); } catch { db.destroy(); }
        throw error;
    } finally { db.release(); }
}

async function party(db,user) {
    const [decks] = await db.execute('SELECT owned_morty_ids FROM decks WHERE player_id=? AND deck_id=? FOR UPDATE',
        [user.player_id,user.active_deck_id]);
    check(decks.length === 1);
    const ids = decode(decks[0].owned_morty_ids);
    check(Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string' && id.length) &&
        new Set(ids).size === ids.length);
    const [rows] = await db.query('SELECT * FROM owned_morties WHERE player_id=? AND owned_morty_id IN (?) FOR UPDATE',
        [user.player_id,ids]);
    const members = new Map(rows.map(row => [row.owned_morty_id,row]));
    check(rows.length === ids.length && ids.every(id => members.get(id)?.player_id === user.player_id));
    return ids.map(id => members.get(id));
}

async function start(pool,session,player,room,spawn,project) {
    check(!inBattle(Battles,player) && spawn.state === 'WORLD');
    // Reserve before awaiting SQL. Release on any failed start.
    spawn.state = 'BATTLE';
    try {
        const payload = await transaction(pool,session,player,room,async (db,user,actions) => {
            actions.WildMorty = 1;
            const team = await party(db,user);
            const lead = team.find(m => m.hp > 0);
            check(lead);
            const inputs = growth.initial(spawn.morty_id);
            const enemy = combat.generate(spawn.morty_id,spawn.is_shiny ?? spawn.variant ?? 'Normal',lead.level,inputs);
            const battle_id = crypto.randomUUID();
            const snapshot = JSON.stringify(enemy);
            await db.execute('INSERT INTO wild_encounters '+
                '(battle_id,player_id,room_id,spawn_id,opponent_json,growth_json,current_json,next_roll) VALUES (?,?,?,?,?,?,?,?)',
                [battle_id,player,room,spawn.wild_morty_id,snapshot,JSON.stringify(inputs),snapshot,crypto.randomInt(255)]);
            await db.execute('INSERT INTO wild_effects (battle_id,effects_json) VALUES (?,?)',
                [battle_id,JSON.stringify(effects.fresh(team))]);
            const [dex] = await db.execute('SELECT id FROM mortydex WHERE player_id=? AND morty_id=? FOR UPDATE',
                [player,enemy.morty_id]);
            check(dex.length <= 1);
            if (!dex.length) await db.execute("INSERT INTO mortydex (player_id,morty_id,caught) VALUES (?,?,'false')",
                [player,enemy.morty_id]);
            const [[profile]] = await db.execute('SELECT player_id,username,player_avatar_id,level,xp,streak,coins,coupons,'+
                'permits,xp_lower,xp_upper FROM users WHERE id=?',[user.id]);
            const [owned_items] = await db.execute('SELECT item_id,quantity FROM owned_items WHERE player_id=? ORDER BY item_id',[player]);
            check(SpawnedMorties.get(room)?.includes(spawn) && spawn.state === 'BATTLE');
            return {battle_id,battle_type:'PvWM',meta:{player_id:player,room_id:room,wild_morty_id:spawn.wild_morty_id},
                player:{...profile,owned_morties:team.map(project),owned_items,tags:[],active_owned_morty:lead.owned_morty_id,
                    move_log:{cooldown:{},count:{},cooldown_next:{ITEM:1},last_move_type:{}},
                    _meta:{session_id:session,isPlayerInDB:true,isControlledByAI:false,isRaidBoss:false}},
                opponent:{player_id:crypto.randomUUID(),username:'AWILDMORTY',player_avatar_id:'NOAVATAR',
                    owned_morties:[enemy],active_owned_morty:combat.model,streak:0,shiny_if_potion:!!spawn.shiny_if_potion,
                    _meta:{isPlayerInDB:false,isControlledByAI:true,isRaidBoss:false}}};
        });
        Battles.set(payload.battle_id,{...payload,player_id:player,room_id:room,state:'ACTIVE',
            campaign:true,turn:0,deadline:null});
        return payload;
    } catch (error) {
        spawn.state = 'WORLD';
        throw error;
    }
}

async function applyChip(db,user,enemy,inputs,roll) {
    const [[{total}]] = await db.execute('SELECT COUNT(*) AS total FROM owned_morties WHERE player_id=?',[user.player_id]);
    check(total < user.morty_slots);
    const result = await items.debit(db,user.player_id,chip,32767);
    if (!combat.caught(enemy.hp_stat,enemy.hp,roll)) return result;
    const {owned_attacks,is_poisoned,is_paralysed,...fields} = enemy;
    const row = {...fields,owned_morty_id:crypto.randomUUID(),player_id:user.player_id,is_locked:0,
        is_trading_locked:'false',attacks_array:JSON.stringify(owned_attacks)};
    const [created] = await db.query('INSERT INTO owned_morties SET ?',[row]);
    await growth.record(db,created.insertId,user.player_id,enemy.morty_id,inputs);
    await markCaught(db,user.player_id,enemy.morty_id);
    return {...result,row,id:created.insertId};
}

async function move(pool,session,battle,request,spawn,project) {
    const {battle_id,player_id,room_id,turn} = battle;
    const {type,owned_morty_id,move_id} = request;
    const other = battle.opponent.player_id;
    return transaction(pool,session,player_id,room_id,async (db,user,actions) => {
        const [[entry]] = await db.execute('SELECT * FROM wild_encounters WHERE battle_id=? FOR UPDATE',[battle_id]);
        check(entry && entry.outcome === 'ACTIVE' && entry.turn_number === turn && !entry.captured_row_id &&
            entry.player_id === player_id && entry.room_id === room_id && entry.spawn_id === spawn.wild_morty_id &&
            spawn.state === 'BATTLE' && SpawnedMorties.get(room_id)?.includes(spawn));
        const enemy = decode(entry.current_json);
        const original = decode(entry.opponent_json);
        const inputs = decode(entry.growth_json);
        check(equal(original,combat.generate(spawn.morty_id,original.variant,original.level,inputs)) &&
            equal(enemy,battle.opponent.owned_morties[0]) && enemy.hp > 0);
        const team = await party(db,user);
        const currentId = battle.player.active_owned_morty;
        const current = team.find(m => m.owned_morty_id === currentId);
        check(current && equal(team.map(project),battle.player.owned_morties));
        const switching = type === 'SWITCH';
        const forced = switching && current.hp === 0;
        const row = switching ? team.find(m => m.owned_morty_id === move_id) : current;
        check(row && (!switching || move_id !== currentId));
        const active = project(row);
        const turn_datas = [];
        const player = {attacks_to_learn:[],move_log:{cooldown:{},count:{[type]:1},cooldown_next:{ITEM:1},last_move_type:type}};
        let outcome = 'CONTINUE', captured = null, bench;
        if (type === 'RUN') {
            outcome = 'RUN';
            turn_datas.push({type,attacker_player_id:player_id});
        } else {
            const restorative = type === 'ITEM' && move_id !== chip && move_id !== 'ItemMrMeeseek';
            check((restorative || owned_morty_id === currentId) && row.hp > 0 && battle.deadline > Date.now());
            const state = await effects.load(db,battle_id,team,active,forced);
            const stages = state.party[active.owned_morty_id].stages;
            let countered = false;
            const retaliate = () => {
                turn_datas.push(combat.strike(enemy,active,combat.choose(enemy,active),other,player_id,undefined,state.wild,stages));
                countered = true;
            };
            const verified = await growth.read(db,row);
            if (switching) {
                player.active_owned_morty = move_id;
                turn_datas.push({type,attacker_player_id:player_id,defender_player_id:other,owned_morty_id:move_id,
                    attacker_morty_datas:[{owned_morty_id:move_id,hp:active.hp,...effects.flags(active)}],
                    defender_morty_datas:[]});
            } else if (restorative) {
                const targetRow = team.find(m => m.owned_morty_id === owned_morty_id);
                check(targetRow);
                const target = targetRow === row ? active : project(targetRow);
                Object.assign(target,effects.flags(state.party[owned_morty_id]));
                const {effect_value,stock,snapshot} = await items.apply(db,targetRow,move_id,target);
                if (targetRow !== row) {
                    Object.assign(state.party[owned_morty_id],effects.flags(target));
                    bench = project(targetRow);
                }
                player.owned_items = [stock];
                turn_datas.push({type,owned_morty_id,item_id:move_id,success:true,effect_value,
                    attacker_player_id:player_id,defender_player_id:other,
                    attacker_morty_datas:[snapshot],defender_morty_datas:[]});
            } else if (type === 'ITEM' && move_id === 'ItemMrMeeseek') {
                player.owned_items = [await items.debit(db,player_id,move_id)];
                turn_datas.push({type,owned_morty_id,item_id:move_id,success:true,effect_value:enemy.hp,
                    attacker_player_id:player_id,defender_player_id:other,attacker_morty_datas:[],
                    defender_morty_datas:[{owned_morty_id:enemy.owned_morty_id,hp:0}]});
                enemy.hp = 0;
            } else if (type === 'ITEM') {
                check(move_id === chip);
                combat.choose(enemy,active);
                const result = await applyChip(db,user,enemy,inputs,entry.next_roll);
                player.owned_items = [{item_id:chip,quantity:result.quantity}];
                turn_datas.push({type,owned_morty_id,item_id:chip,success:!!result.id,effect_value:0,
                    attacker_player_id:player_id,defender_player_id:other,attacker_morty_datas:[],defender_morty_datas:[]});
                if (result.id) {
                    outcome = 'CAUGHT';
                    captured = result.id;
                    player.xp_datas = [];
                    player.rewards = [{type:'MORTY',morty_id:enemy.morty_id,level:enemy.level,variant:enemy.variant,
                        added_to_active_deck:false,owned_morty_limit_reached:false,owned_morty:project(result.row)}];
                }
            } else {
                check(type === 'ATTACK');
                if (verified) slots(row);
                const slot = combat.select(active,move_id);
                if (effects.speed(enemy,state.wild) > effects.speed(active,stages)) retaliate();
                if (active.hp && enemy.hp) {
                    turn_datas.push(combat.strike(active,enemy,slot,player_id,other,undefined,stages,state.wild));
                    row.attacks_array = JSON.stringify(active.owned_attacks);
                    await db.execute('UPDATE owned_morties SET attacks_array=? WHERE id=?',[row.attacks_array,row.id]);
                }
            }
            if (outcome === 'CONTINUE') {
                if (!countered && !forced && enemy.hp && active.hp) retaliate();
                const deferred = !active.hp && !!enemy.hp;
                if (enemy.hp && active.hp && (!forced || state.pending)) {
                    effects.poison(enemy,player_id,other,turn_datas);
                    if (enemy.hp) effects.poison(active,other,player_id,turn_datas);
                }
                state.pending = deferred;
                await effects.save(db,battle_id,state,active);
                await db.execute('UPDATE owned_morties SET hp=? WHERE id=?',[active.hp,row.id]);
                const reserve = team.some(m => m.id !== row.id && m.hp > 0);
                if (!enemy.hp && (active.hp || reserve)) {
                    outcome = 'WIN';
                    player.rewards = [];
                    player.xp_datas = [];
                    if (verified) {
                        Object.assign(player,await awardMorty(db,row,active,verified,enemy,true,project));
                        await db.execute('INSERT INTO wild_xp_awards (battle_id,owned_row_id,xp_earned) VALUES (?,?,?)',
                            [battle_id,row.id,player.xp_datas[0].xp_earned]);
                    }
                } else if (!active.hp) outcome = reserve ? 'FORCE_SWITCH' : 'LOSE';
            }
        }
        if (type === 'ITEM') actions.UseItemNumber = 1;
        if (outcome === 'CAUGHT') actions.BattleCatchPvWM = 1;
        if (outcome === 'WIN') {
            actions.BattleWinPvWM = 1;
            actions.MortyLevelUp = (player.xp_datas[0]?.owned_morty_datas.at(-1)?.level ?? row.level)-row.level;
        }
        const [saved] = await db.execute('UPDATE wild_encounters SET current_json=?,outcome=?,captured_row_id=?,'+
            'turn_number=turn_number+1,next_roll=? WHERE battle_id=? AND turn_number=? AND outcome=\'ACTIVE\'',
            [JSON.stringify(enemy),['CONTINUE','FORCE_SWITCH'].includes(outcome) ? 'ACTIVE' : outcome,captured,crypto.randomInt(255),battle_id,turn]);
        check(saved.affectedRows === 1);
        return {active,enemy,bench,event:{battle_id,outcome,turn_datas,player_datas:{player,opponent:{}},
            ...(outcome === 'RUN' ? {battle_abandoned:true} : {})}};
    });
}
module.exports = {start,move};
