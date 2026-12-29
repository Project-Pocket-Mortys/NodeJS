'use strict';
const crypto = require('node:crypto');
const {Rejection} = require('./shop');
const growth = require('./growth');
const {step,change,hpDelta,flags} = require('./wild-effects');
const {attacks,species} = require('./single-hits.json');
const chains = require('./hit-chains.json');
const ap = require('./attack-ap.json');
const catalog = require('./growth.json');
const model = '00000000-0000-0000-0000-000000000002';
const f = Math.fround;
const draw = () => f(crypto.randomInt(16777216)/16777215);
const check = ok => { if (!ok) throw new Rejection(409,'FAILED'); };

function learnedAttacks(morty_id,level) {
    check(Object.hasOwn(catalog,morty_id));
    const owned_attacks = catalog[morty_id].learnset.filter(m => m.level <= level)
        .sort((a,b) => a.level-b.level).slice(-4).map(({attack_id},position) => {
            check(ap[attack_id] > 0);
            return {attack_id,position,pp:ap[attack_id],pp_stat:ap[attack_id]};
        });
    check(owned_attacks.length > 0);
    return owned_attacks;
}

function generate(morty_id,variant,level,inputs) {
    check(Object.hasOwn(catalog,morty_id) && ['Normal','Shiny','Pulsing'].includes(variant));
    const {ivs,evs} = inputs;
    check(ivs.hp === Math.floor((ivs.attack+ivs.defence+ivs.speed)/3));
    check(['hp','attack','defence','speed'].every(k => evs[k] === 0));
    const stats = growth.stats(morty_id,level,inputs);
    const owned_attacks = learnedAttacks(morty_id,level);
    return {owned_morty_id:model,morty_id,variant,level,...growth.startingXp(level),
        ...stats,hp:stats.hp_stat,evolution_points:0,is_locked:false,is_trading_locked:false,
        is_poisoned:false,is_paralysed:false,fight_pit_id:null,owned_attacks};
}

function caught(max,hp,roll) {
    check(Number.isInteger(max) && max > 0 && max <= Math.floor(2147483647/1020));
    check(Number.isInteger(hp) && hp >= 1 && hp <= max && Number.isInteger(roll) && roll >= 0 && roll < 255);
    return roll <= Math.floor(f(f(max*1020)/f(12*hp)));
}

function modifier(element,name) {
    check(name==='killer_asteroid' || Object.hasOwn(species,name));
    const target = name==='killer_asteroid' ? 'Rock' : species[name];
    if (!element || !target || element === target) return 1;
    return {Rock:'Scissors',Scissors:'Paper',Paper:'Rock'}[element] === target ? 1.75 : 0.75;
}

function damage(level,other,attack,defence,power,element,critical,variance,attackStage=0,defenceStage=0) {
    check([level,other].every(n => Number.isInteger(n) && n >= 1 && n <= 100));
    check([attack,defence].every(n => Number.isInteger(n) && n >= 1 && n <= 2147483647));
    let effective = critical ? level*1.75 : level;
    if (effective < other) {
        const difference = other-effective;
        effective = f(effective + f(difference/(difference+0.5)));
    }
    const ratio = f(f(attack)/f(defence));
    const scale = f(ratio+f(1-ratio*0.5));
    const factor = f(f(f(2*effective+10)/250)*f(step(attackStage)/step(defenceStage)));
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
function canAttack(id,moves) {
    return Object.hasOwn(species,id) && (exhausted({owned_attacks:moves}) ||
        moves.some(slot=>slot.pp>0 && definition(slot.attack_id)));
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
            if (!effect.to_self && ['Hit','Absorb'].includes(effect.type ?? 'Hit')) {
                power += reach * chance * Math.max(1,effect.power);
            }
            if (!effect.continue_on_miss) reach *= chance;
        }
        const value = power * modifier(move.element,player.morty_id);
        if (value > score) { best = slot; score = value; }
    }
    check(best);
    return best;
}

function applyEffect(effect,actor,target,actorStages,targetStages,random) {
    const {type='Hit',stat,to_self=false,power,accuracy,continue_on_miss,percent} = effect;
    const recipient = to_self ? actor : target;
    const stages = to_self ? actorStages : targetStages;
    const difference = (actorStages.Accuracy ?? 0)-(stages.Evade ?? 0);
    const adjusted = to_self && type === 'Stat' ? f(accuracy) : f(f(accuracy)*step(difference,15));
    const is_accurate = accuracy === null || f(random()) < adjusted;
    const delta = {type,is_accurate,is_critical:false,to_self,continue_on_miss,damage:0,
        attacker_morty_datas:[],defender_morty_datas:[]};
    if (type === 'Stat') {
        if (is_accurate) change(stages,stat,power);
        return {...delta,stat,amount:power};
    }
    if (type === 'Poison' || type === 'Paralyse') {
        if (recipient.morty_id==='killer_asteroid') return {...delta,is_accurate:false};
        if (is_accurate) {
            const key = type === 'Poison' ? 'is_poisoned' : 'is_paralysed';
            recipient[key] = true;
            delta.defender_morty_datas.push({owned_morty_id:recipient.owned_morty_id,[key]:true});
        }
        return delta;
    }

    const threshold = f(f(f(0.1)*(actorStages.Crit ?? 1))+(actorStages.Current_move_crit ?? 0));
    delta.is_critical = is_accurate && !to_self && f(random()) < threshold;
    if (is_accurate) {
        const amount = damage(actor.level,recipient.level,actor.attack_stat,recipient.defence_stat,power,
            modifier(effect.element,recipient.morty_id),delta.is_critical,f(0.85+0.15*f(random())),
            actorStages.Attack,stages.Defence);
        delta.damage = Math.min(recipient.hp,amount*(actorStages.Next_attack ?? 1));
        recipient.hp -= delta.damage;
    }
    delta.defender_morty_datas.push(hpDelta(recipient));
    if (type === 'Absorb') {
        delta.amount = Math.min(actor.hp_stat-actor.hp,Math.ceil(f(f(delta.damage)*f(percent))));
        actor.hp += delta.amount;
        delta.attacker_morty_datas.push(hpDelta(actor));
    }
    return delta;
}

function paralysis(actor,attack_id,from,to,random=draw) {
    if (actor.is_paralysed && f(random()) < f(0.2)) {
        return {type:'PARALYSED',attack_id,attacker_player_id:from,defender_player_id:to,
            attacker_morty_datas:[],defender_morty_datas:[]};
    }
}

// Actors are transaction-local copies. A chain spends a single AP even on a miss.
function strike(actor,target,slot,from,to,random = draw,actorStages={},targetStages={}) {
    check(slot && definition(slot.attack_id));
    const {attack_id} = slot;
    const skipped = paralysis(actor,attack_id,from,to,random);
    if (skipped) return skipped;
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
    for (const effect of effects) {
        if (!effect.to_self && (!target.hp || !actor.hp)) break;
        const delta = applyEffect({...effect,element},actor,target,actorStages,targetStages,random);
        effect_datas.push(delta);
        if (!delta.is_accurate && !delta.continue_on_miss) break;
    }
    if (effects.some(e => ['Hit','Absorb'].includes(e.type ?? 'Hit'))) delete actorStages.Next_attack;
    return {type:'ATTACK',attacker_player_id:from,defender_player_id:to,attack_id,element_modifier,
        attacker_morty_datas,defender_morty_datas:[],effect_datas};
}

// Old saves can supply enough stats for one direction of an exchange.
function canResolve(actor,target,id) {
    const move = definition(id);
    const stat = n=>Number.isInteger(n) && n>0 && n<=2147483647;
    if (!move || !move.effects.every(e=>['Hit','Absorb','Stat','Poison','Paralyse'].includes(e.type ?? 'Hit')) ||
        !Object.hasOwn(species,target.morty_id)) return false;
    const damage = move.effects.filter(e=>['Hit','Absorb'].includes(e.type ?? 'Hit'));
    if (damage.length && (
        ![actor.level,target.level].every(n=>Number.isInteger(n) && n>=1 && n<=100) ||
        !stat(actor.attack_stat) || !stat(target.defence_stat) ||
        (damage.some(e=>e.to_self) && (!stat(actor.defence_stat) || !Object.hasOwn(species,actor.morty_id))) ||
        (move.effects.some(e=>e.type==='Absorb') && (!stat(actor.hp_stat) || actor.hp>actor.hp_stat)))) return false;
    return true;
}

// HP and AP use copies. The caller supplies turn-local stage maps.
function planWildMove(actor,target,id,from,to,random,actorStages={},targetStages={}) {
    if (!canResolve(actor,target,id)) {
        // Paralysis can block a move even when legacy stats are missing.
        const action = paralysis(actor,id,from,to,random);
        return action ? {action,hp:target.hp,actorHp:actor.hp,actorFlags:flags(actor),targetFlags:flags(target)} : null;
    }
    const copy = {...actor,owned_attacks:actor.owned_attacks.map(slot=>({...slot}))};
    const defender = {...target};
    const action = strike(copy,defender,select(copy,id),from,to,random,actorStages,targetStages);
    return {action,hp:defender.hp,actorHp:copy.hp,actorFlags:flags(copy),targetFlags:flags(defender)};
}

module.exports = {canResolve,paralysis,planWildMove,generate,learnedAttacks,canAttack,caught,damage,choose,select,strike,check,model,modifier};
