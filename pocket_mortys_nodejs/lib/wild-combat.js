'use strict';
const crypto = require('node:crypto');
const {Rejection} = require('./shop');
const growth = require('./growth');
const {attacks,species} = require('./single-hits.json');
const chains = require('./hit-chains.json');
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

function definition(id) {
    if (Object.hasOwn(chains,id)) return chains[id];
    if (!Object.hasOwn(attacks,id)) return null;
    const {power,accuracy,element} = attacks[id];
    return {element,effects:[{power,accuracy,continue_on_miss:false}]};
}

function exhausted(actor) {
    return actor.owned_attacks.length > 0 && actor.owned_attacks.every(a => a.pp === 0);
}
function select(actor,id) {
    if (id === 'AttackStruggle') {
        check(exhausted(actor));
        return {attack_id:id};
    }
    const slot = actor.owned_attacks.find(a => a.attack_id === id);
    check(slot && slot.pp > 0 && definition(id));
    return slot;
}

function choose(enemy,player) {
    if (exhausted(enemy)) return select(enemy,'AttackStruggle');
    let best, score = -1;
    for (const slot of enemy.owned_attacks) {
        const move = definition(slot.attack_id);
        if (!move || slot.pp <= 0) continue;
        let power = 0, reach = 1;
        for (const effect of move.effects) {
            const chance = Math.min(1,effect.accuracy ?? 1);
            if (!effect.to_self) power += reach * chance * Math.max(1,effect.power);
            if (!effect.continue_on_miss) reach *= chance;
        }
        const value = power * modifier(move.element,player.morty_id);
        if (value > score) { best = slot; score = value; }
    }
    check(best);
    return best;
}

const hpDelta = m => ({owned_morty_id:m.owned_morty_id,hp:m.hp});

// Actors are transaction-local copies. A chain spends a single AP even on a miss.
function strike(actor,target,slot,from,to,random = draw) {
    check(slot && definition(slot.attack_id));
    const {attack_id} = slot;
    const {element,effects} = definition(attack_id);
    const element_modifier = modifier(element,target.morty_id);
    const attacker_morty_datas = [], effect_datas = [];
    if (attack_id === 'AttackStruggle') {
        check(exhausted(actor));
    } else {
        check(slot.pp > 0);
        --slot.pp;
        attacker_morty_datas.push({owned_morty_id:actor.owned_morty_id,owned_attacks:[{attack_id,pp:slot.pp}]});
    }
    for (const {accuracy,power,continue_on_miss,to_self=false,type='Hit',percent} of effects) {
        if (!to_self && (!target.hp || !actor.hp)) break;
        const recipient = to_self ? actor : target;
        const is_accurate = accuracy === null || f(random()) < f(accuracy);
        const is_critical = is_accurate && !to_self && f(random()) < f(0.1);
        const lost = is_accurate ? Math.min(recipient.hp,damage(actor.level,recipient.level,actor.attack_stat,
            recipient.defence_stat,power,modifier(element,recipient.morty_id),is_critical,f(0.85+0.15*f(random())))) : 0;
        recipient.hp -= lost;
        const delta = {type,is_accurate,is_critical,to_self,continue_on_miss,damage:lost,
            attacker_morty_datas:[],defender_morty_datas:[hpDelta(recipient)]};
        if (type === 'Absorb') {
            delta.amount = Math.min(actor.hp_stat-actor.hp,Math.ceil(f(f(lost)*f(percent))));
            actor.hp += delta.amount;
            delta.attacker_morty_datas.push(hpDelta(actor));
        }
        effect_datas.push(delta);
        if (!is_accurate && !continue_on_miss) break;
    }
    return {type:'ATTACK',attacker_player_id:from,defender_player_id:to,attack_id,element_modifier,
        attacker_morty_datas,defender_morty_datas:[],effect_datas};
}

module.exports = {generate,caught,damage,choose,select,strike,check,model};
