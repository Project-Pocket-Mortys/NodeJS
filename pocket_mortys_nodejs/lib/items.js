'use strict';
const {checkEventParty} = require('./encounter-windows');
const {Rejection} = require('./shop');
const {accountAction,inBattle} = require('./evolution');
const growth = require('./growth');
const runtime = require('./runtime');
const levelSeed = 'ItemMegaSeedLevelUp';
const {decodeAttacks,slots} = require('./attacks');
const {flags} = require('./wild-effects');
const maxima = new Map(Object.entries(require('./attack-ap.json')));
const healing = new Map([
    ['ItemSerum',20],['ItemGreatSerum',50],['ItemSensationalSerum',200],['ItemPureSerum',Infinity],
    ['ItemEasterEgg',30],['ItemPumpkin',30],['ItemSpicyBBQPizza',200],['ItemBreakfastMedley',200]
]);
const cures = new Map([['ItemPoisonCure','is_poisoned'],['ItemParalysisCure','is_paralysed']]);
const rocks = new Set(['ItemPlutonicRock','ItemPurePlutonicRock']);
const revivals = new Set(['ItemHalzinger','ItemPureHalzinger']);
const supported = new Set([...healing.keys(),...cures.keys(),...rocks,...revivals,'ItemFullRecover']);
// Pinned campaign ItemInfo values for the disposable event rehearsal only.
const statSeeds = new Map([
    ['ItemMegaSeedAttack',['attack',10]],
    ['ItemMegaSeedDefence',['defence',10]],
    ['ItemMegaSeedSpeed',['speed',5]]
]);
function previewSeed(id) {
    return growth.enabled() && (id===levelSeed ? runtime.levelSeedFixture===true :
        runtime.statSeedFixture===true && statSeeds.has(id));
}
function requireEffect(valid,status=409) {
    if (!valid) throw new Rejection(status,'FAILED');
}

// Work on transaction-local snapshots only. Empty or invalid effects never authorize a debit.
function restore(item,target) {
    const {hp,hp_stat:max} = target;
    requireEffect(Number.isSafeInteger(hp) && Number.isSafeInteger(max) && hp >= 0 && hp <= max && max > 0);
    if (revivals.has(item)) {
        requireEffect(hp === 0);
        const half = item === 'ItemHalzinger';
        target.hp = half ? Math.max(1,Math.floor(max/2)) : max;
        return half ? 50 : 100;
    }
    requireEffect(hp > 0);
    if (healing.has(item)) {
        requireEffect(hp < max);
        target.hp = Math.min(max,hp+healing.get(item));
        return target.hp-hp;
    }
    if (item === 'ItemFullRecover') {
        requireEffect(hp < max || target.is_poisoned || target.is_paralysed);
        target.hp = max;
        target.is_poisoned = target.is_paralysed = false;
        return 0;
    }
    if (cures.has(item)) {
        const flag = cures.get(item);
        requireEffect(target[flag] === true);
        target[flag] = false;
        return 0;
    }
    requireEffect(rocks.has(item));
    const half = item === 'ItemPlutonicRock';
    const ids = new Set(), positions = new Set();
    const attacks = target.owned_attacks;
    requireEffect(Array.isArray(attacks) && attacks.length > 0 && attacks.length <= 4);
    let gained = false;
    const updated = attacks.map(({attack_id,position,pp}) => {
        const pp_stat = maxima.get(attack_id);
        requireEffect(pp_stat > 0 && !ids.has(attack_id) && !positions.has(position) &&
            Number.isInteger(position) && position >= 0 && position < 4 &&
            Number.isInteger(pp) && pp >= 0 && pp <= pp_stat);
        ids.add(attack_id);
        positions.add(position);
        const next = half ? Math.min(pp_stat,pp+Math.floor(pp_stat/2)) : pp_stat;
        if (next > pp) gained = true;
        return {attack_id,position,pp:next,pp_stat};
    });
    requireEffect(gained);
    target.owned_attacks = updated;
    return half ? 50 : 100;
}

async function debit(db,player,item,limit=2147483647) {
    const [rows] = await db.execute('SELECT id,player_id,item_id,quantity FROM owned_items '+
        'WHERE player_id=? AND item_id=? LIMIT 2 FOR UPDATE',[player,item]);
    const row = rows[0];
    requireEffect(rows.length === 1 && row.player_id === player && row.item_id === item &&
        Number.isInteger(row.quantity) && row.quantity > 0 && row.quantity <= limit);
    const quantity = row.quantity-1;
    await db.execute('UPDATE owned_items SET quantity=? WHERE id=?',[quantity,row.id]);
    return {item_id:item,quantity};
}

async function spendChip(db,user) {
    const [[{total}]] = await db.execute('SELECT COUNT(*) AS total FROM owned_morties WHERE player_id=?',[user.player_id]);
    requireEffect(total < user.morty_slots);
    return debit(db,user.player_id,'ItemMortyChip',32767);
}

async function apply(db,row,item,target) {
    if (rocks.has(item)) {
        // Projection tolerates legacy formats for display. Validate raw balances before writing.
        const raw = decodeAttacks(row.attacks_array);
        const missing = raw.some(move=>move?.position == null);
        const legacyPositions = missing && (!growth.enabled() || !await growth.read(db,row));
        target.owned_attacks = slots({attacks_array:raw},{repairMaxima:true,legacyPositions});
    }
    const effect_value = restore(item,target);
    const stock = await debit(db,row.player_id,item);
    const snapshot = {owned_morty_id:row.owned_morty_id,hp:target.hp,...flags(target)};
    if (rocks.has(item)) {
        snapshot.owned_attacks = target.owned_attacks;
        row.attacks_array = JSON.stringify(target.owned_attacks);
        await db.execute('UPDATE owned_morties SET attacks_array=? WHERE id=?',[row.attacks_array,row.id]);
    } else if (target.hp !== row.hp) {
        row.hp = target.hp;
        await db.execute('UPDATE owned_morties SET hp=? WHERE id=?',[row.hp,row.id]);
    }
    return {effect_value,stock,snapshot};
}

function installItems(app,pool,battles,project,trading) {
    const use = accountAction(pool,async (db,user,{item_id,owned_morty_id}) => {
        // Unity 2.41.0 opens the inventory in OCCUPIED, including after a retreat.
        const menu = user.state === 'OCCUPIED' && (supported.has(item_id) || previewSeed(item_id));
        requireEffect((user.state === 'WORLD' || menu) && !inBattle(battles,user.player_id));
        await checkEventParty(db,user.player_id);
        const [rows] = await db.execute('SELECT * FROM owned_morties WHERE owned_morty_id=? LIMIT 2 FOR UPDATE',
            [owned_morty_id]);
        const row = rows.find(m => m.player_id === user.player_id && m.owned_morty_id === owned_morty_id);
        requireEffect(row,404);
        requireEffect(rows.length === 1);
        await trading.projectReservations(db,user.player_id,rows);
        if (item_id===levelSeed || statSeeds.has(item_id)) {
            requireEffect(previewSeed(item_id));
            const inputs = await growth.read(db,row,{requireSeedBonuses:statSeeds.has(item_id)});
            const current = project(row);
            requireEffect(inputs && !current.is_trading_locked && !current.fight_pit_id);
            const equipped = slots(row);
            const stock = await debit(db,user.player_id,item_id,32767);
            let stats,attacks_to_learn=[],effect_value;
            if (item_id===levelSeed) {
                ({stats,attacks_to_learn} = growth.seedLevel(row,inputs,equipped));
                // Unity inserts this value directly into the level-up message.
                effect_value = stats.level;
            } else {
                const [key,gain] = statSeeds.get(item_id);
                const bonuses = {attack:0,defence:0,speed:0,...inputs.bonuses};
                bonuses[key] += gain;
                effect_value = gain;
                stats = growth.stats(row.morty_id,row.level,{...inputs,bonuses});
                await db.execute('UPDATE morty_growth SET seed_bonuses=? WHERE owned_row_id=?',
                    [JSON.stringify(bonuses),row.id]);
            }
            await db.query('UPDATE owned_morties SET ? WHERE id=?',[stats,row.id]);
            const target = project({...row,...stats});
            return {owned_morty_id,item_id,is_success:true,effect_value,owned_morties:[{...target,...flags(target)}],
                owned_items:[stock],attacks_to_learn};
        }
        const target = project(row);
        const {effect_value,stock} = await apply(db,row,item_id,target);
        return {owned_morty_id,item_id,is_success:true,effect_value,owned_morties:[{...target,...flags(target)}],
            owned_items:[stock],attacks_to_learn:[]};
    },{unauthorized:'FAILED',collectionOperation:'use-item',progress:result => result.item_id===levelSeed ? {UseItemNumber:1,MortyLevelUp:1} : {UseItemNumber:1}});
    app.post('/session/use-item',(req,res) => {
        const {session_id,owned_morty_id,item_id} = req.body ?? {};
        if (![session_id,owned_morty_id].every(id => typeof id === 'string' && id.trim() === id && id) ||
            (!supported.has(item_id) && !previewSeed(item_id))) return res.status(400).json({error:{code:'FAILED'}});
        return use(req,res);
    });
}

module.exports = {installItems,apply,debit,spendChip,restore};
