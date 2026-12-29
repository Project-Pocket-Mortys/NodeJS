'use strict';
const {randomInt} = require('node:crypto');
const {Rejection} = require('./shop');
const catalog = new Map(Object.entries(require('./growth.json')));
const keys = ['hp','attack','defence','speed'];
const mapStats = fn => Object.fromEntries(keys.map(key => [key,fn(key)]));
const enabled = () => process.env.PM_NODE_GROWTH === 'campaign-v1';

function check(condition) {
    if (!condition) throw new Rejection(409,'FAILED');
}
function integer(value,min,max) {
    check(Number.isInteger(value) && value >= min && value <= max);
    return value;
}
function startingXp(level) {
    integer(level,1,100);
    return {xp:level**3,xp_lower:level**3,xp_upper:(level+1)**3};
}
function species(name) {
    check(catalog.has(name));
    return catalog.get(name);
}
function initial(name, draw = () => randomInt(17)) {
    species(name);
    const ivs = {};
    for (const key of keys.slice(1)) ivs[key] = name === 'MortyDefault' ? 16 : integer(draw(),0,16);
    ivs.hp = Math.floor((ivs.attack + ivs.defence + ivs.speed) / 3);
    return {ivs,evs:mapStats(() => 0)};
}
function stats(name,level,{ivs,evs,bonuses}) {
    // SQL JSON NOT NULL still permits a JSON null value.
    check(ivs && evs);
    if (bonuses!==undefined) {
        check(bonuses && typeof bonuses==='object' && Object.keys(bonuses).length===3);
        for (const key of ['attack','defence','speed']) integer(bonuses[key],0,2147483647);
    }
    const {base} = species(name);
    integer(level,1,100);
    const result = {};
    for (const key of keys) {
        const effort = Math.floor(Math.fround(Math.sqrt(integer(evs[key],0,65536))) / 4);
        const total = base[key] + integer(ivs[key],0,16) + effort + (key === 'hp' ? 50 : 0);
        const scaled = Math.floor(level * total / 50) + (key === 'hp' ? 10 : 5);
        result[key+'_stat'] = integer(scaled+(bonuses?.[key] ?? 0),1,2147483647);
    }
    return result;
}
function earned(level,enemy,wild) {
    integer(level,1,100);
    const other = integer(enemy.level,1,100);
    const f = Math.fround;
    const factor = Math.min(1,Math.max(f(0.2),1 - 0.25 * (level-other)));
    const weight = f(species(enemy.morty_id).yield * (wild ? 1 : 1.5));
    return Math.floor(f(f(f(weight * other) / 7) * factor));
}
function validate(row,inputs) {
    const expected = stats(row.morty_id,row.level,inputs);
    for (const [key,value] of Object.entries(expected)) check(row[key] === value);
    check(row.xp_lower === row.level ** 3 && row.xp_upper === (row.level+1) ** 3);
    integer(row.xp,row.xp_lower,Math.min(1000000,row.xp_upper-1));
    integer(row.hp,0,row.hp_stat);
}
function rebase(row,inputs,name,level) {
    const next = stats(name,level,inputs);
    const hp = row.hp === 0 ? 0 : Math.max(1,next.hp_stat - (row.hp_stat-row.hp));
    return {...next,hp};
}
function levelUnlocks(name,previous,level) {
    // Legacy saves may contain species outside the shipped catalog.
    const moves = catalog.get(name)?.learnset ?? [];
    return moves.filter(m=>m.level>previous && m.level<=level).sort((a,b)=>a.level-b.level);
}
function attacksToLearn(owned_morty_id,equipped,unlocks) {
    const known = new Set(equipped.map(a => a.attack_id));
    const available = [...new Set(unlocks.map(a => a.attack_id))].filter(id => !known.has(id));
    return available.length
        ? [{owned_morty_id,attacks_available:available.map(attack_id => ({attack_id}))}] : [];
}

// Campaign IncrementLevel(resetXP=true). No opponent and no EV award.
function seedLevel(row,inputs,equipped) {
    validate(row,inputs);
    check(row.level<100);
    const level = row.level+1;
    const stats = {...rebase(row,inputs,row.morty_id,level),level,xp:level**3,xp_lower:level**3,xp_upper:(level+1)**3};
    const unlocked = species(row.morty_id).learnset.filter(m=>m.level===level);
    return {stats,attacks_to_learn:attacksToLearn(row.owned_morty_id,equipped,unlocked)};
}

function victory(row,inputs,enemy,wild) {
    validate(row,inputs);
    const xp = Math.min(1000000,row.xp+earned(row.level,enemy,wild));
    const {base} = species(enemy.morty_id);
    const evs = mapStats(key => Math.min(65536,inputs.evs[key]+base[key]));
    const steps = [];
    let level = row.level;
    function snapshot(at,total) {
        return {...rebase(row,{...inputs,evs},row.morty_id,at),
            level:at,xp:total,xp_lower:at**3,xp_upper:(at+1)**3};
    }
    while (level < 100 && xp >= (level+1)**3) {
        ++level;
        if (level < 100 && xp >= (level+1)**3) steps.push(snapshot(level,level**3));
    }
    steps.push(snapshot(level,xp));
    const unlocks = levelUnlocks(row.morty_id,row.level,level);
    return {steps,evs,unlocks};
}
async function record(db,id,player,name,{ivs,evs}) {
    await db.execute('INSERT INTO morty_growth (owned_row_id,player_id,species,ivs,evs) VALUES (?,?,?,?,?)',
        [id,player,name,JSON.stringify(ivs),JSON.stringify(evs)]);
}
async function read(db,row,{requireSeedBonuses=false}={}) {
    const [[receipt]] = await db.execute('SELECT * FROM morty_growth WHERE owned_row_id=? FOR UPDATE',[row.id]);
    // Older growth tables support leveling but cannot persist additive seed stats.
    if (requireSeedBonuses) check(receipt && Object.hasOwn(receipt,'seed_bonuses'));
    return validateReceipt(row,receipt);
}
// A migrated database can contain both enrolled and pre-campaign saves.
// Do not let a process started without campaign growth overwrite enrolled rows.
async function requireLegacy(db,members,userId) {
    const [tables] = await db.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES "+
        "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('morty_growth','trainer_growth')");
    if (tables.some(t=>t.name==='morty_growth')) {
        const [recorded] = await db.query('SELECT 1 FROM morty_growth WHERE owned_row_id IN (?) LIMIT 1 FOR UPDATE',
            [members.map(row=>row.id)]);
        check(!recorded.length);
    }
    if (userId!==undefined && tables.some(t=>t.name==='trainer_growth')) {
        const [enrolled] = await db.execute('SELECT 1 FROM trainer_growth WHERE user_id=? FOR UPDATE',[userId]);
        check(!enrolled.length);
    }
}
async function validateAbsorption(db,members,evolving) {
    if (!enabled()) return requireLegacy(db,members);
    // The first member is the target. evolve() validates it at the threshold.
    if (evolving) members = members.slice(1);
    const byId = new Map(members.map(row=>[row.id,row]));
    const [receipts] = await db.query('SELECT * FROM morty_growth WHERE owned_row_id IN (?) ORDER BY owned_row_id FOR UPDATE',
        [[...byId.keys()]]);
    for (const receipt of receipts) validateReceipt(byId.get(receipt.owned_row_id),receipt);
}
function validateReceipt(row,receipt) {
    if (!receipt) return null;
    check(receipt.player_id === row.player_id && receipt.species === row.morty_id);
    const decode = value => typeof value === 'string' ? JSON.parse(value) : value;
    const inputs = {ivs:decode(receipt.ivs),evs:decode(receipt.evs)};
    if (receipt.seed_bonuses!=null) inputs.bonuses = decode(receipt.seed_bonuses);
    validate(row,inputs);
    return inputs;
}
async function evolve(db,row,name) {
    if (!enabled()) return;
    const inputs = await read(db,row);
    if (!inputs) return;
    const next = rebase(row,inputs,name,row.level);
    await db.query('UPDATE owned_morties SET ? WHERE id=?',[next,row.id]);
    await db.execute('UPDATE morty_growth SET species=? WHERE owned_row_id=?',[name,row.id]);
    Object.assign(row,next);
}
module.exports = {enabled,startingXp,seedLevel,levelUnlocks,attacksToLearn,initial,stats,earned,victory,record,read,requireLegacy,validateAbsorption,evolve};
