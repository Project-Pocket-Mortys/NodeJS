'use strict';
const {checkEventParty} = require('./encounter-windows');
const {Rejection} = require('./shop');
const {accountAction,inBattle} = require('./evolution');
const growth = require('./growth');
const maxima = new Map(Object.entries(require('./attack-ap.json')));
const species = new Map(Object.entries(require('./growth.json')));

function check(ok) {
    if (!ok) throw new Rejection(409,'FAILED');
}
function validate(id,pp) {
    const max = maxima.get(id);
    check(max > 0 && Number.isInteger(pp) && pp >= 0 && pp <= max);
}
// MySQL can return decoded JSON. Older rows can contain one attack instead of an array.
function decodeAttacks(value) {
    if (typeof value === 'string') {
        try { value = JSON.parse(value || '[]'); }
        catch { throw new Rejection(409,'FAILED'); }
    }
    if (value == null) return [];
    if (Array.isArray(value)) return value;
    check(typeof value.attack_id === 'string');
    return [value];
}

// Older saves may contain only the move order. Never mutate driver-owned JSON.
function positionedAttacks(value,legacyPositions=true) {
    return decodeAttacks(value).map((move,index)=>{
        check(move && typeof move === 'object');
        const position = legacyPositions ? move.position ?? index : move.position;
        return {...move,position};
    });
}

function slots(row,{repairMaxima=false,legacyHeal=false,legacyPositions=legacyHeal}={}) {
    const moves = positionedAttacks(row.attacks_array,legacyPositions);
    check((legacyHeal || moves.length > 0) && moves.length <= 4);
    const ids = new Set(), positions = new Set();
    for (const move of moves) {
        check(move && Number.isInteger(move.position) && move.position >= 0 && move.position < 4);
        validate(move.attack_id,move.pp);
        // Full healing and legacy wild attacks can repair the saved maximum after validating the actual balance.
        if (repairMaxima) move.pp_stat = maxima.get(move.attack_id);
        else check(move.pp_stat === maxima.get(move.attack_id));
        check(!ids.has(move.attack_id) && !positions.has(move.position));
        ids.add(move.attack_id);
        positions.add(move.position);
    }
    return moves;
}

async function legacyHistory(db,row,saved,ids) {
    const [[table]] = await db.query("SELECT ENGINE FROM information_schema.TABLES "+
        "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='legacy_attack_ap'");
    if (!table) return new Map();
    if (table.ENGINE !== 'InnoDB') throw new Error('Legacy attack history requires InnoDB');
    // The owned row is already locked. Touch only the moves involved in this edit.
    const filter = ' WHERE owned_row_id=? AND attack_id IN (?,?,?,?)';
    const params = [row.id,...Array.from({length:4},(_,i)=>ids[i] ?? null)];
    const [history] = await db.execute('SELECT attack_id,pp FROM legacy_attack_ap'+filter+' FOR UPDATE',params);
    if (history.length) await db.execute('DELETE FROM legacy_attack_ap'+filter,params);
    for (const move of saved) {
        if (!maxima.has(move?.attack_id) || ids.includes(move.attack_id)) continue;
        const {attack_id,pp} = move;
        // Allow removing damaged legacy entries without recording a guessed balance.
        if (!Number.isInteger(pp) || pp < 0 || pp > maxima.get(attack_id) ||
            saved.some(other => other !== move && other?.attack_id === attack_id)) continue;
        await db.execute('INSERT INTO legacy_attack_ap (owned_row_id,attack_id,pp) VALUES (?,?,?) '+
            'ON DUPLICATE KEY UPDATE pp=VALUES(pp)',[row.id,attack_id,pp]);
    }
    return new Map(history.map(m=>[m.attack_id,m.pp]));
}

async function editLegacy(db,row,ids) {
    const saved = decodeAttacks(row.attacks_array);
    const history = await legacyHistory(db,row,saved,ids);
    const next = [];
    ids.forEach((attack_id,position) => {
        if (attack_id === null) return;
        const pp_stat = maxima.get(attack_id);
        check(pp_stat > 0);
        // Only newly equipped moves receive the legacy opening allowance.
        const retained = saved.filter(move => move?.attack_id === attack_id);
        check(retained.length <= 1);
        const pp = retained.length ? retained[0].pp : history.get(attack_id) ?? Math.min(2,pp_stat);
        validate(attack_id,pp);
        next.push({attack_id,position,pp,pp_stat});
    });
    return next;
}

async function editVerified(db,row,ids) {
    const eligible = new Set(species.get(row.morty_id).learnset.filter(m => m.level <= row.level)
        .map(m => m.attack_id));
    // Only an explicit empty array is recoverable. Missing and malformed
    // values still go through strict slot validation.
    const raw = row.attacks_array;
    const empty = Array.isArray(raw) ? raw.length===0 : typeof raw==='string' && /^\s*\[\s*\]\s*$/.test(raw);
    const equipped = empty ? [] : slots(row);
    // Android resubmits unchanged slots, including attacks inherited through evolution.
    check(ids.every((id,position) => id === null || eligible.has(id) ||
        equipped.some(move => move.position === position && move.attack_id === id)));
    // Equipped slots are authoritative. Only unequipped attacks need a remembered balance.
    const [saved] = await db.execute('SELECT attack_id,pp FROM morty_attack_ap WHERE owned_row_id=? FOR UPDATE',[row.id]);
    const balances = new Map(saved.map(m => [m.attack_id,m.pp]));
    for (const {attack_id,pp} of equipped) balances.set(attack_id,pp);
    const next = [];
    ids.forEach((attack_id,position) => {
        if (attack_id === null) return;
        const pp_stat = maxima.get(attack_id);
        // An empty saved list has lost its equipped balances. Only recover
        // known unequipped moves, never infer a refill for a missing slot.
        if (empty) check(Number.isInteger(balances.get(attack_id)));
        const pp = balances.get(attack_id) ?? pp_stat;
        validate(attack_id,pp);
        next.push({attack_id,position,pp,pp_stat});
        balances.delete(attack_id);
    });
    await db.execute('DELETE FROM morty_attack_ap WHERE owned_row_id=?',[row.id]);
    for (const [id,pp] of balances) {
        validate(id,pp);
        await db.execute('INSERT INTO morty_attack_ap (owned_row_id,attack_id,pp) VALUES (?,?,?)',[row.id,id,pp]);
    }
    return next;
}

function installAttacks(app,pool,battles,project,{raid,trading}) {
    const learn = accountAction(pool, async (db,user,body) => {
        check(user.state !== 'BATTLE' && !inBattle(battles,user.player_id));
        await checkEventParty(db,user.player_id);
        const [[profile]] = await db.execute(
            'SELECT player_id,username,player_avatar_id,level,xp,streak,coins,coupons,permits,xp_lower,xp_upper FROM users WHERE id=?',
            [user.id]);
        const updated = new Map();
        for (const entry of body.owned_morties) {
            const id = entry?.owned_morty_id;
            if (!id || !Array.isArray(entry.attack_ids)) continue;
            const ids = entry.attack_ids.slice(0,4);
            const selected = ids.filter(id => id !== null);
            if (!selected.length) continue;
            check(selected.every(id=>maxima.has(id)) && new Set(selected).size === selected.length);
            check(typeof id === 'string' && !updated.has(id));
            const [rows] = await db.execute(
                'SELECT * FROM owned_morties WHERE player_id=? AND owned_morty_id=? LIMIT 2 FOR UPDATE',
                [user.player_id,id]);
            const row = rows[0];
            check(rows.length === 1 && row.player_id === user.player_id && row.owned_morty_id === id);
            const verified = growth.enabled() && await growth.read(db,row);
            let attacks;
            if (verified) {
                // Unity submits the level-up choice before leaving the battle UI.
                check(user.state === 'WORLD' || user.state === 'OCCUPIED');
                attacks = await editVerified(db,row,ids);
            } else {
                if (!growth.enabled()) await growth.requireLegacy(db,[row]);
                attacks = await editLegacy(db,row,ids);
            }
            row.attacks_array = JSON.stringify(attacks);
            await db.execute('UPDATE owned_morties SET attacks_array=? WHERE id=?',[row.attacks_array,row.id]);
            updated.set(id,row);
        }
        const rows = [...updated.values()];
        await trading.projectReservations(db,user.player_id,rows);
        if (raid.enabled()) profile.permits = await raid.permits(db,{id:user.id,permits:profile.permits});
        return {...profile,player_avatar_id:profile.player_avatar_id || 'AvatarRickDefault',
            owned_morties:rows.map(row=>project(row)),tags:[]};
    },{unauthorized:'NOT_AUTHENTICATED',failure:'SERVER_ERROR',
        collectionOperation:result=>result.owned_morties.length ? 'learn-attacks' : undefined});
    app.post('/session/owned_morties/learn-attacks',(req,res) => {
        res.vary('Accept-Encoding');
        res.set('Access-Control-Allow-Origin','*');
        const {session_id,owned_morties} = req.body ?? {};
        if (typeof session_id !== 'string' || !session_id || !Array.isArray(owned_morties) || !owned_morties.length) {
            return res.status(400).json({error:{code:'BAD_REQUEST'}});
        }
        return learn(req,res);
    });
}

function battleSlots(row,active,{repairMaxima=false,legacyPositions=false}={}) {
    const moves = slots(row,{repairMaxima,legacyPositions});
    const live = active.owned_attacks;
    check(Array.isArray(live) && live.length === moves.length);
    for (const m of moves) {
        check(live.some(a => a.attack_id === m.attack_id && a.position === m.position &&
            a.pp === m.pp && (repairMaxima || a.pp_stat === m.pp_stat)));
    }
    return moves;
}

async function spend(db,row,active,moveId,options) {
    const moves = battleSlots(row,active,options);
    if (moveId === 'AttackStruggle') {
        check(moves.every(m => m.pp === 0));
        return moves;
    }
    const move = moves.find(m => m.attack_id === moveId);
    check(move && move.pp > 0);
    --move.pp;
    row.attacks_array = JSON.stringify(moves);
    await db.execute('UPDATE owned_morties SET attacks_array=? WHERE id=?',[row.attacks_array,row.id]);
    return moves;
}

// The caller has locked the active deck and validated ownership of every row.
// Keep battle snapshots unchanged so the client can animate the knockout.
async function healParty(db,rows) {
    for (const row of rows) {
        const verified = growth.enabled() && await growth.read(db,row);
        const moves = slots(row,{repairMaxima:true,legacyHeal:!verified});
        const healed = moves.map(({attack_id,pp_stat,position})=>({attack_id,pp:pp_stat,pp_stat,position}));
        await db.execute('UPDATE owned_morties SET hp = hp_stat, attacks_array = ? WHERE id = ?',
            [JSON.stringify(healed),row.id]);
    }
}

module.exports = {installAttacks,healParty,slots,battleSlots,spend,decodeAttacks,positionedAttacks};
