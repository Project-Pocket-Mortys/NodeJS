'use strict';
const {Rejection} = require('./shop');
const f = Math.fround;
const limits = new Map(Object.entries({Attack:6,Defence:6,Speed:6,Accuracy:6,Evade:6,Next_attack:6,
    Crit:0.5,Current_move_crit:0.5}));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const check = ok => { if (!ok) throw new Rejection(409,'FAILED'); };

function step(stage=0,base=4) {
    const n = Math.max(-6,Math.min(6,Math.floor(stage)));
    return f(n < 0 ? base/(base-n) : (base+n)/base);
}

function change(stages,stat,power) {
    const limit = limits.get(stat);
    check(limit && Number.isFinite(power));
    const initial = stat === 'Crit' || stat === 'Next_attack' ? 1 : 0;
    const next = f((stages[stat] ?? initial)+f(power));
    stages[stat] = Math.max(-limit,Math.min(limit,next));
}

function validate(stages) {
    check(object(stages));
    for (const [name,value] of Object.entries(stages)) {
        check(Number.isFinite(value) && Math.abs(value) <= limits.get(name));
        if (name === 'Next_attack') check(value >= 1 && Number.isInteger(value));
    }
}
const speed = (actor,stages) => Math.floor(f(f(actor.speed_stat)*step(stages.Speed)));
const flags = actor => ({is_poisoned:!!actor.is_poisoned,is_paralysed:!!actor.is_paralysed});

function hpDelta(actor) {
    const delta = {owned_morty_id:actor.owned_morty_id,hp:actor.hp};
    if (actor.hp === 0 && (actor.is_poisoned || actor.is_paralysed)) {
        actor.is_poisoned = actor.is_paralysed = false;
        Object.assign(delta,flags(actor));
    }
    return delta;
}

function poison(actor,from,to,actions) {
    if (!actor.hp || !actor.is_poisoned) return;
    actor.hp = Math.max(0,actor.hp-Math.max(1,Math.floor(f(f(actor.hp_stat)/10))));
    actions.push({type:'POISONED',attacker_player_id:from,defender_player_id:to,
        attacker_morty_datas:[],defender_morty_datas:[hpDelta(actor)]});
}

function fresh(team) {
    return {wild:{},pending:false,party:Object.fromEntries(team.map(m =>
        [m.owned_morty_id,{stages:{},...flags(m)}]))};
}

async function load(db,battleId,team,active,forced) {
    const [[row]] = await db.execute('SELECT effects_json FROM wild_effects WHERE battle_id=? FOR UPDATE',[battleId]);
    check(row);
    const state = typeof row.effects_json === 'string' ? JSON.parse(row.effects_json) : row.effects_json;
    check(object(state) && object(state.party) && Object.keys(state.party).length === team.length);
    check(typeof state.pending === 'boolean' && (!state.pending || forced));
    validate(state.wild);
    for (const member of team) {
        check(Object.hasOwn(state.party,member.owned_morty_id));
        const record = state.party[member.owned_morty_id];
        check(object(record) && typeof record.is_poisoned === 'boolean' && typeof record.is_paralysed === 'boolean');
        validate(record.stages);
    }
    Object.assign(active,flags(state.party[active.owned_morty_id]));
    return state;
}

async function save(db,battleId,state,active) {
    Object.assign(state.party[active.owned_morty_id],flags(active));
    await db.execute('UPDATE wild_effects SET effects_json=? WHERE battle_id=?',[JSON.stringify(state),battleId]);
    // The in-memory party mirrors persistent owned rows. Temporary flags stay in the encounter.
    delete active.is_poisoned;
    delete active.is_paralysed;
}

module.exports = {step,change,speed,flags,hpDelta,poison,fresh,load,save};
