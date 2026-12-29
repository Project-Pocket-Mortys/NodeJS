'use strict';
const crypto = require('node:crypto');
const {modifier,check} = require('./wild-combat');
const {step,hpDelta} = require('./wild-effects');
const moves = {
    RaidAttackBarelySentient:[75,100,null],
    RaidAttackExtinctionEvent:[85,85,null],
    RaidAttackCrashLanding:[85,85,'Scissors'],
    RaidAttackHeartbreakingNews:[100,75,null]
};

function generate(wire,lead) {
    return {owned_morty_id:crypto.randomUUID(),morty_id:wire.boss_id,variant:'Normal',level:lead.level,
        hp:wire.current_health,hp_stat:wire.initial_health,attack_stat:lead.attack_stat,defence_stat:lead.defence_stat,
        speed_stat:1,is_poisoned:false,is_paralysed:false,owned_attacks:Object.keys(moves).map((attack_id,position)=>
            ({attack_id,position,pp:32000,pp_stat:32000}))};
}

function counter(boss,target,from,to,stages,defender,draw=crypto.randomInt) {
    const available = boss.owned_attacks.filter(slot=>slot.pp>0);
    check(available.length);
    const slot = available[draw(available.length)];
    const {attack_id} = slot;
    check(Object.hasOwn(moves,attack_id));
    const [percent,accuracy,element] = moves[attack_id];
    const element_modifier = modifier(element,target.morty_id);
    const is_accurate = draw(1000000)<10000*accuracy*step((stages.Accuracy ?? 0)-(defender.Evade ?? 0),15);
    const base = Math.floor(target.hp_stat*percent/100);
    const raw = Math.floor(base*element_modifier*(step(stages.Attack)/step(defender.Defence)));
    const damage = is_accurate ? Math.min(target.hp,Math.max(1,raw)) : 0;
    target.hp -= damage;
    return {type:'ATTACK',attacker_player_id:from,defender_player_id:to,attack_id,element_modifier,
        attacker_morty_datas:[{owned_morty_id:boss.owned_morty_id,owned_attacks:[{attack_id,pp:--slot.pp}]}],
        defender_morty_datas:[],effect_datas:[{type:'Percenthit',is_accurate,is_critical:false,to_self:false,
            continue_on_miss:false,damage,attacker_morty_datas:[],defender_morty_datas:[hpDelta(target)]}]};
}
module.exports = {generate,counter};
