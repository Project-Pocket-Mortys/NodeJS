'use strict';
const combat = require('./wild-combat');
const effects = require('./wild-effects');
const legacyTurn = require('./legacy-turn');

function strike(actor,target,slot,from,to,random,stages,defending,bot) {
    const {attack_id} = slot;
    if (combat.canResolve(actor,target,attack_id))
        return combat.strike(actor,target,slot,from,to,random,stages,defending);

    // Keep the original damage allowance only for uncomputable legacy hits.
    const blocked = combat.paralysis(actor,attack_id,from,to,random);
    if (blocked) return blocked;
    const damage = Math.min(target.hp,bot ? Math.floor(random()*3)+1 : 20);
    target.hp -= damage;
    const attacker_morty_datas = [];
    if (attack_id!=='AttackStruggle') attacker_morty_datas.push({
        owned_morty_id:actor.owned_morty_id,owned_attacks:[{attack_id,pp:--slot.pp}]
    });
    delete stages.Next_attack;
    return {type:'ATTACK',attacker_player_id:from,defender_player_id:to,attack_id,element_modifier:1,
        attacker_morty_datas,defender_morty_datas:[],
        effect_datas:[{type:'Hit',is_accurate:true,to_self:false,continue_on_miss:false,is_critical:false,
            damage,defender_morty_datas:[effects.hpDelta(target)]}]};
}

// Plan against detached fighters. No room, party or status mutation before commit.
async function resolve(pool,session,battle,spawn,enemy,{type,moveId,ownedId,aiMove,random,award,project}) {
    const {player_id:player,bot_id:bot,growth_actor:lead,opponent_morties:roster} = battle;
    const team = battle.player.owned_morties;
    const switching = type==='SWITCH';
    const forced = switching && !lead.hp;
    const active = switching ? team.find(m=>m.owned_morty_id===moveId) : lead;
    const target = team.find(m=>m.owned_morty_id===ownedId);
    combat.check(battle.deadline && active?.hp>0 && enemy.hp>0 && target &&
        (switching ? target===lead && active!==lead : type==='ITEM' || target===lead));
    const actor = structuredClone(active);
    const foe = structuredClone(enemy);
    const stages = {...battle.partyStages?.get(active.owned_morty_id)};
    const botStages = {...battle.botStages};
    const actions = [];
    const update = {move_log:{cooldown:{},count:{[type]:1},cooldown_next:{ITEM:1},last_move_type:type}};
    const opponent = {};
    const next = roster.find(m=>m!==enemy && m.hp>0);
    let interrupted = false, pending = false, won = false;
    function counter() {
        actions.push(strike(foe,actor,combat.select(foe,aiMove),bot,player,random,botStages,stages,true));
    }
    function finish(snapshot) {
        pending = !actor.hp && !!foe.hp;
        if (actor.hp && foe.hp && (!forced || battle.pendingPoison)) {
            effects.poison(foe,player,bot,actions);
            if (foe.hp) effects.poison(actor,bot,player,actions);
        }
        const reserve = team.some(m=>m!==active && (m===target && snapshot ? snapshot.hp : m.hp)>0);
        won = !foe.hp && !next && (!!actor.hp || reserve);
        return actor.hp;
    }
    let item;
    if (switching) {
        update.active_owned_morty = moveId;
        actions.push({type,attacker_player_id:player,defender_player_id:bot,owned_morty_id:moveId,
            attacker_morty_datas:[{owned_morty_id:moveId,hp:actor.hp,...effects.flags(actor)}],defender_morty_datas:[]});
        if (!forced) counter();
        finish();
    } else if (type==='ITEM') {
        // Apply the counter to the locked post-treatment HP, including a cure or bench revival.
        item = {id:moveId,target,counter(hp,snapshot) {
            actor.hp = hp;
            if (snapshot && target===active) Object.assign(actor,effects.flags(snapshot));
            if (moveId==='ItemMrMeeseek') foe.hp=0;
            else counter();
            return finish(snapshot);
        }};
    } else {
        const slot = combat.select(actor,moveId);
        const first = actor.speed_stat>0 && foe.speed_stat>0 && effects.speed(foe,botStages)>effects.speed(actor,stages);
        if (first) counter();
        interrupted = !actor.hp || !foe.hp;
        if (!interrupted) {
            const action = strike(actor,foe,slot,player,bot,random,stages,botStages,false);
            actions.push(action);
            interrupted = action.type==='PARALYSED';
        }
        if (!first && actor.hp && foe.hp) counter();
        finish();
    }
    const result = await legacyTurn(pool,session,battle,spawn,active,{
        hp:actor.hp,moveId,switching,item,interrupted,enemy,project,
        award:()=>won ? award(active.owned_morty_id,actor.hp) : undefined
    });
    if (item) {
        const {stock,snapshot,effect_value} = result;
        const items = battle.player.owned_items;
        const index = items.findIndex(i=>i.item_id===moveId);
        if (index<0) items.push(stock);
        else items[index] = stock;
        update.owned_items = [stock];
        if (snapshot) Object.assign(target,snapshot);
        actions.unshift({type,owned_morty_id:ownedId,item_id:moveId,success:true,
            effect_value:snapshot ? effect_value : enemy.hp,attacker_player_id:player,defender_player_id:bot,
            attacker_morty_datas:snapshot ? [snapshot] : [],defender_morty_datas:snapshot ? [] : [effects.hpDelta(foe)]});
    }
    if (result.attacks) active.owned_attacks = result.attacks;
    if (switching) {
        battle.player.active_owned_morty = battle.player_active_morty = moveId;
        battle.growth_actor = active;
    }
    Object.assign(active,effects.flags(actor),{hp:actor.hp});
    Object.assign(enemy,foe);
    (battle.partyStages ??= new Map()).set(active.owned_morty_id,stages);
    battle.botStages = foe.hp ? botStages : {};
    battle.pendingPoison = pending;
    if (!foe.hp && next) {
        battle.opponent_active_morty = opponent.active_owned_morty = next.owned_morty_id;
        battle.opponent_morty_id = next.morty_id;
        opponent.owned_morties = roster;
        actions.push({type:'SWITCH',attacker_player_id:bot,defender_player_id:player,owned_morty_id:next.owned_morty_id},
            {type:'NONE',attacker_player_id:player,defender_player_id:bot});
    }
    const outcome = won ? 'WIN' : actor.hp ? 'CONTINUE' : team.some(m=>m.hp>0) ? 'FORCE_SWITCH' : 'LOSE';
    if (!won) update.attacks_to_learn = [];
    return {actions,update,opponent,outcome,reward:result.reward,playerHp:actor.hp,enemyHp:foe.hp || next?.hp || 0};
}

module.exports = {resolve};
