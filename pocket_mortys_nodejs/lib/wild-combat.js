'use strict';
const crypto = require('node:crypto');
const {Rejection} = require('./shop');
const growth = require('./growth');
const {attacks,species} = require('./single-hits.json');
const ap = require('./attack-ap.json');
const catalog = require('./growth.json');
const model = '00000000-0000-0000-0000-000000000002';
const f = Math.fround;
const draw = () => f(crypto.randomInt(16777216)/16777215);
const check = ok => { if (!ok) throw new Rejection(409,'FAILED'); };

function generate(morty_id,variant,level,inputs) {
    check(Object.hasOwn(catalog,morty_id) && ['Normal','Shiny','Pulsing'].includes(variant));
    const {ivs,evs} = inputs;
    check(ivs.hp === Math.floor((ivs.attack+ivs.defence+ivs.speed)/3));
    check(['hp','attack','defence','speed'].every(k => evs[k] === 0));
    const stats = growth.stats(morty_id,level,inputs);
    const owned_attacks = catalog[morty_id].learnset.filter(m => m.level <= level)
        .sort((a,b) => a.level-b.level).slice(-4).map(({attack_id},position) => {
            check(ap[attack_id] > 0);
            return {attack_id,position,pp:ap[attack_id],pp_stat:ap[attack_id]};
        });
    check(owned_attacks.length > 0);
    return {owned_morty_id:model,morty_id,variant,level,xp:level**3,xp_lower:level**3,xp_upper:(level+1)**3,
        ...stats,hp:stats.hp_stat,evolution_points:0,is_locked:false,is_trading_locked:false,
        is_poisoned:false,is_paralysed:false,fight_pit_id:null,owned_attacks};
}

function caught(max,hp,roll) {
    check(Number.isInteger(max) && max > 0 && max <= Math.floor(2147483647/1020));
    check(Number.isInteger(hp) && hp >= 1 && hp <= max && Number.isInteger(roll) && roll >= 0 && roll < 255);
    return roll <= Math.floor(f(f(max*1020)/f(12*hp)));
}

function modifier(element,name) {
    check(Object.hasOwn(species,name));
    const target = species[name];
    if (!element || !target || element === target) return 1;
    return {Rock:'Scissors',Scissors:'Paper',Paper:'Rock'}[element] === target ? 1.75 : 0.75;
}

function damage(level,other,attack,defence,power,element,critical,variance) {
    check([level,other].every(n => Number.isInteger(n) && n >= 1 && n <= 100));
    check([attack,defence].every(n => Number.isInteger(n) && n >= 1 && n <= 2147483647));
    let effective = critical ? level*1.75 : level;
    if (effective < other) {
        const difference = other-effective;
        effective = f(effective + f(difference/(difference+0.5)));
    }
    const ratio = f(f(attack)/f(defence));
    const scale = f(ratio+f(1-ratio*0.5));
    const factor = f(f(2*effective+10)/250);
    const base = f(f(f(scale*factor)*power)+2);
    return Math.max(1,Math.floor(f(element*f(f(variance)*base))));
}

function choose(enemy,player) {
    let best, score = -1;
    for (const slot of enemy.owned_attacks) {
        const hit = attacks[slot.attack_id];
        if (!hit || slot.pp <= 0) continue;
        const value = hit.power * modifier(hit.element,player.morty_id);
        if (value > score) { best = slot; score = value; }
    }
    check(best);
    return best;
}

// Actors are transaction-local copies. Decrement the selected slot even on a miss.
function strike(actor,target,slot,from,to,random = draw) {
    check(slot && slot.pp > 0 && Object.hasOwn(attacks,slot.attack_id));
    const {attack_id} = slot;
    const {power,element,accuracy} = attacks[attack_id];
    const element_modifier = modifier(element,target.morty_id);
    const is_accurate = random() < f(accuracy);
    const is_critical = is_accurate && random() < f(0.1);
    const lost = is_accurate ? Math.min(target.hp,damage(actor.level,target.level,actor.attack_stat,
        target.defence_stat,power,element_modifier,is_critical,f(0.85+0.15*random()))) : 0;
    target.hp -= lost;
    slot.pp--;
    return {type:'ATTACK',attacker_player_id:from,defender_player_id:to,attack_id,element_modifier,
        attacker_morty_datas:[{owned_morty_id:actor.owned_morty_id,owned_attacks:[{attack_id,pp:slot.pp}]}],
        defender_morty_datas:[],effect_datas:[{type:'Hit',is_accurate,is_critical,to_self:false,
            continue_on_miss:false,damage:lost,defender_morty_datas:[{owned_morty_id:target.owned_morty_id,hp:target.hp}]}]};
}

module.exports = {generate,caught,damage,choose,strike,check,model};
