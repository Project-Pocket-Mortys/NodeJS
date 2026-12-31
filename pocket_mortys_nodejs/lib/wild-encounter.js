'use strict';
const mortyReward = require('./morty-reward');
const {partyRows} = require('./party');
const {party,admissionParty,validateFighter} = require('./campaign-party');
const moving = require('./moving');
const windows = require('./encounter-windows');
const dimensions = require('./dimensions');
const potion = require('./shiny-potion');
const raid = require('./raid');
const boss = require('./raid-combat');
const arena = require('./arena');
const challenges = require('./challenges');
const {readReceipt} = require('./commit-receipt');
const crypto = require('node:crypto');
const {isDeepStrictEqual:equal} = require('node:util');
const {lockAccount,Rejection,trainerEnrolled} = require('./account');
const {inBattle} = require('./evolution');
const {slots,healParty} = require('./attacks');
const {awardMorty,awardTrainer,legacyBotTrainerXp} = require('./battle-xp');
const {Battles,SpawnedMorties,SpawnedBots} = require('./world');
const {canReceiveBattle} = require('./battle-stream');
const growth = require('./growth');
const combat = require('./wild-combat');
const effects = require('./wild-effects');
const items = require('./items');
const {check} = combat;
const chip = 'ItemMortyChip';
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;

// Each start creates a fresh battle UUID. Under the party reservation, only
// this move can advance its locked row from the previous turn. A locking
// read on another connection waits for an uncertain COMMIT to finish.
async function committed(pool,player,room,result,previous) {
    const id = previous?.battle_id ?? result.battle_id;
    const turn = previous ? previous.turn + (result.abandoned ? 0 : 1) : 0;
    const outcome = result.abandoned ? 'ABANDONED' : result.event?.outcome ?? 'ACTIVE';
    const row = await readReceipt(pool,
        'SELECT player_id,room_id,turn_number,outcome FROM wild_encounters WHERE battle_id=?',id,
        ['WIN','CAUGHT'].includes(outcome));
    return row?.player_id===player && row.room_id===room && row.turn_number===turn &&
        row.outcome===storedOutcome(outcome);
}

function storedOutcome(outcome) {
    return ['CONTINUE','FORCE_SWITCH'].includes(outcome) ? 'ACTIVE' : outcome;
}

async function transaction(pool,session,player,room,action,beforeCommit,previous) {
    let db = await pool.getConnection();
    try {
        await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await db.beginTransaction();
        const user = await lockAccount(db,session);
        check(user.player_id === player && user.room_id === room);
        const actions = {};
        const result = await action(db,user,actions);
        await challenges.commit(db,user,actions,()=>beforeCommit?.(result,db),()=>{
            // Do not read our own uncommitted writes or occupy a pool slot.
            db.destroy();
            db = null;
            return committed(pool,player,room,result,previous);
        });
        return result;
    } catch (error) {
        try { await db?.rollback(); } catch { db.destroy(); }
        throw error;
    } finally { db?.release(); }
}

// Room previews retain the generated inputs privately for the lifetime of each member.
const roomInputs = new WeakMap();
function previewBotMember(member,level) {
    const inputs = growth.initial(member.morty_id);
    roomInputs.set(member,inputs);
    member.hp = growth.stats(member.morty_id,level,inputs).hp_stat;
}

function botFields(spawn) {
    return {bot_id:spawn.bot_id,level:Math.min(100,Number(spawn.level ?? 5)),state:'BATTLE',
        placement:{coord:[...spawn.placement]},owned_items:[]};
}

// Default rooms retain their member IDs. Recreate each battle from the
// private preview roll so a previous opponent cannot exhaust the room bot.
function defaultBotMember(member,spawn) {
    const morty_id = member.morty_id || spawn.morty_id || 'MortyAndroid';
    const level = Math.min(100,Number(member.level ?? spawn.level ?? 5));
    const variant = member.variant || spawn.variant || 'Normal';
    const inputs = roomInputs.get(member);
    const owned_morty_id = member.owned_morty_id || crypto.randomUUID();
    if (inputs) return {...combat.generate(morty_id,variant,level,inputs),owned_morty_id};

    // Older supplied rosters may include damage and omit growth inputs.
    const hp = Number(member.hp ?? member.hp_stat ?? 20);
    const hp_stat = Number(member.hp_stat ?? Math.max(1,hp));
    check(Number.isSafeInteger(hp) && Number.isSafeInteger(hp_stat) && hp>=0 && hp<=hp_stat);
    return {owned_morty_id,morty_id,level,variant,hp,hp_stat,...growth.startingXp(level),
        xp:Number(member.xp ?? level**3),owned_attacks:combat.learnedAttacks(morty_id,level)};
}

// Keep the room roster unchanged. Each battle gets its own HP, AP and temporary effects.
function botRoster(spawn) {
    check(Array.isArray(spawn.placement) && spawn.placement.length === 2 && spawn.placement.every(Number.isInteger));
    check(Number.isInteger(spawn.level) && spawn.level >= 1);
    const members = decode(spawn.owned_morties);
    check(Array.isArray(members) && members.length >= 1 && members.length <= 3);
    const inputs = members.map(m => roomInputs.get(m) ?? growth.initial(m.morty_id));
    const enemies = members.map((m,i) => {
        const level = Math.min(100,m.level ?? spawn.level);
        const enemy = combat.generate(m.morty_id,m.variant ?? 'Normal',level,inputs[i]);
        return {...enemy,owned_morty_id:crypto.randomUUID()};
    });
    return {enemies,inputs};
}

// Only paid event receipts reserve the party across a worker restart.
async function start(pool,session,player,room,spawn,project,bot=false,{pit,raidRequest,hunt,park}={}) {
    const scheduled = pit || raidRequest || hunt || park;
    let admission,admittedRows,legacyTrainer=false;
    const spawns = bot ? SpawnedBots : SpawnedMorties;
    check(!inBattle(Battles,player) && spawn.state === 'WORLD');
    // Reserve before awaiting SQL. Release on any failed start.
    spawn.state = 'BATTLE';
    try {
        const payload = await transaction(pool,session,player,room,async (db,user,actions) => {
            await windows.prepare(db,user,!pit && !raidRequest && !hunt);
            if (!bot) actions.WildMorty = 1;
            else {
                legacyTrainer = !await trainerEnrolled(db,user,!raidRequest && !hunt && !park);
            }
            const team = await admissionParty(db,user);
            admittedRows = partyRows(team);
            const lead = team.find(m => m.hp > 0);
            check(lead);
            if (pit || raidRequest || hunt) await validateFighter(db,lead);
            else await growth.read(db,lead);
            if (pit) {
                spawn.level = lead.level;
                spawn.owned_morties = [{morty_id:'MortyGunk'}];
            }
            let enemies,inputs;
            if (park) {
                check(user.state==='WORLD' && user.level>=dimensions.minimumLevel('6'));
                const checkRoom=async ()=>check(await dimensions.lockedWorld(db,user)==='6');
                await checkRoom();
                await dimensions.checkParkStage(db,user,park.stage);
                // Only server-injected rehearsal rosters can select opponents from the locked party.
                const roster = typeof park.team==='function' ? park.team(team) : park.team;
                Object.assign(spawn,{parkStage:park.stage,bot_id:crypto.randomUUID(),level:lead.level,placement:[0,0],owned_morties:roster});
                ({enemies,inputs} = botRoster(spawn));
                enemies.forEach((m,i)=>m.custom_morty_name_localisation_id=roster[i].custom_morty_name_localisation_id);
                admission = {checkRoom,kickout:Infinity,response:{success:true}};
            } else if (hunt) {
                admission = await moving.admit(db,user,hunt,team);
                spawn.bot_id = admission.update.shard_id;
                enemies = [admission.enemy];
                inputs = [];
            } else if (raidRequest) {
                admission = await raid.admit(db,user,raidRequest,actions);
                spawn.bot_id = admission.wire.shard_id;
                enemies = [boss.generate(admission.wire,lead)];
                inputs = [];
            } else if (bot) {
                ({enemies,inputs} = botRoster(spawn));
            } else {
                inputs = growth.initial(spawn.morty_id);
                enemies = [combat.generate(spawn.morty_id,await potion.variant(db,user.id,spawn),lead.level,inputs)];
            }
            const [enemy] = enemies;
            const battle_id = crypto.randomUUID();
            const snapshot = JSON.stringify(bot ? enemies : enemy);
            await db.execute('INSERT INTO wild_encounters '+
                '(battle_id,player_id,room_id,spawn_id,opponent_json,growth_json,current_json,next_roll) VALUES (?,?,?,?,?,?,?,?)',
                [battle_id,player,room,bot ? spawn.bot_id : spawn.wild_morty_id,snapshot,JSON.stringify(inputs),snapshot,crypto.randomInt(255)]);
            await db.execute('INSERT INTO wild_effects (battle_id,effects_json) VALUES (?,?)',
                [battle_id,JSON.stringify(effects.fresh(team))]);
            for (const species of new Set(raidRequest || park ? [] : enemies.map(m=>m.morty_id))) {
                const [dex] = await db.execute('SELECT id FROM mortydex WHERE player_id=? AND morty_id=? FOR UPDATE',
                    [player,species]);
                check(dex.length <= 1);
                if (!dex.length) await db.execute("INSERT INTO mortydex (player_id,morty_id,caught) VALUES (?,?,'false')",
                    [player,species]);
            }
            const [[profile]] = await db.execute('SELECT player_id,username,player_avatar_id,level,xp,streak,coins,coupons,'+
                'permits,xp_lower,xp_upper FROM users WHERE id=?',[user.id]);
            if (!raidRequest && raid.enabled()) profile.permits = await raid.permits(db,{id:user.id,permits:profile.permits});
            const [owned_items] = await db.execute('SELECT item_id,quantity FROM owned_items WHERE player_id=? ORDER BY item_id',[player]);
            if (pit) {
                admission = await arena.admit(db,user,pit,battle_id,actions);
                delete profile.coupons;
            }
            if (raidRequest) {
                await raid.receipt(db,user,battle_id,raidRequest.currency,admission.closes,admission.wire.raid_event_id);
                profile.permits = admission.permits;
            }
            if (hunt) await moving.receipt(db,user,battle_id,admission.update);
            // A lost process cannot deliver its timeout. Under the account lock,
            // retire old receipts only if this replacement admission commits.
            // Event-specific admission checks above retain their own deadlines.
            await db.execute("UPDATE wild_encounters SET outcome='ABANDONED' "+
                "WHERE player_id=? AND outcome='ACTIVE' AND updated_at<=NOW()-INTERVAL 181 SECOND AND battle_id<>?",
                [player,battle_id]);
            // The in-memory reservation cannot see another worker's battle.
            // Check after mode-specific expiry and stale cleanup so a conflict
            // rolls back the entire entry, including its wallet and receipt.
            if (pit || raidRequest || hunt) {
                const [other] = await db.execute("SELECT 1 FROM wild_encounters "+
                    "WHERE player_id=? AND outcome='ACTIVE' AND battle_id<>? LIMIT 1 FOR UPDATE",[player,battle_id]);
                if (other.length) throw new Rejection(409,pit ? 'SENT_INVITE_PENDING' :
                    hunt ? 'PLAYER_ALREADY_IN_EVENT' : 'FAILED');
            }
            check((scheduled || spawns.get(room)?.includes(spawn)) && spawn.state === 'BATTLE');
            return {battle_id,battle_type:park ? 'PvCB' : hunt ? 'PvMM' : raidRequest ? 'PvRB' : pit ? 'PvA' : bot ? 'PvB' : 'PvWM',
                meta:pit ? {...admission.response,elo_lose_if_run:10,
                    attacker_win_delta:arena.fameDelta(admission.response.attacker_score,true),
                    attacker_lose_delta:arena.fameDelta(admission.response.attacker_score,false),
                    defender_win_delta:0,defender_lose_delta:0} : bot ? {} : {player_id:player,room_id:room,wild_morty_id:spawn.wild_morty_id},
                player:{...profile,owned_morties:team.map(project),owned_items,tags:[],active_owned_morty:lead.owned_morty_id,
                    move_log:{cooldown:{},count:{},cooldown_next:{ITEM:1},last_move_type:{}},
                    _meta:{session_id:session,isPlayerInDB:true,isControlledByAI:false,isRaidBoss:false}},
                opponent:{...(park ? {type:8,username:'Anatomy Park',state:'BATTLE',owned_items:[]} : hunt ? {morty_id:enemy.morty_id,level:enemy.level,state:'BATTLE',owned_items:[]} :
                    raidRequest ? {...admission.wire,state:'BATTLE',owned_items:[]} : pit ? {level:lead.level,state:'BATTLE',owned_items:[]} : bot ? botFields(spawn) : {}),
                    player_id:bot ? spawn.bot_id : crypto.randomUUID(),
                    ...(raidRequest || hunt || park ? {} : {username:bot ? spawn.username : 'AWILDMORTY',
                        player_avatar_id:bot ? spawn.player_avatar_id : 'NOAVATAR'}),
                    owned_morties:enemies,active_owned_morty:enemy.owned_morty_id,streak:0,shiny_if_potion:!!spawn.shiny_if_potion,
                    _meta:{isPlayerInDB:false,isControlledByAI:true,isRaidBoss:!!raidRequest}}};
        },async (_,db)=>{
            // A concurrent room insert can make the saved ID ambiguous after admission.
            if (park || (hunt && process.env.PM_NODE_DIMENSIONS==='quests-v1')) await admission.checkRoom();
            // Cleanup and challenge writes may outlast the entry window. Grace
            // allows existing battles to continue, never a new paid admission.
            if (pit || raidRequest || hunt) {
                const now = await arena.clock(db);
                if (now>=admission.closes) {
                    throw new Rejection(409,pit ? 'ARENA_NOT_ACTIVE' : hunt ? 'EVENT_INACTIVE' : 'FAILED');
                }
            }
            check(canReceiveBattle(player,session));
        });
        Battles.set(payload.battle_id,{...payload,player_id:player,room_id:room,state:'ACTIVE',
            ...(hunt ? {huntEvent:admission.update.event_id,huntUser:admission.userId,huntStop:moving.stopKey(admission.update)} : {}),
            ...(scheduled ? {eventSpawn:spawn,kickout:admission.kickout} : {}),
            campaign:true,partyRows:admittedRows,legacyTrainer,bot_id:bot ? spawn.bot_id : undefined,turn:0,deadline:null});
        return scheduled ? {payload,response:admission.response} : payload;
    } catch (error) {
        spawn.state = 'WORLD';
        throw error;
    }
}

async function applyChip(db,user,enemy,inputs,roll) {
    const result = await items.spendChip(db,user);
    if (!combat.caught(enemy.hp_stat,enemy.hp,roll)) return result;
    return {...result,...await require('./store-morty')(db,user,enemy,inputs)};
}

class TurnExpired extends Error {}

async function move(pool,session,battle,request,spawn,project) {
    const {battle_id,player_id,room_id,turn} = battle;
    const {type,owned_morty_id,move_id} = request;
    const other = battle.opponent.player_id;
    return transaction(pool,session,player_id,room_id,async (db,user,actions) => {
        const [[entry]] = await db.execute('SELECT * FROM wild_encounters WHERE battle_id=? FOR UPDATE',[battle_id]);
        const pit = battle.battle_type === 'PvA';
        const raiding = battle.battle_type === 'PvRB';
        const hunt = battle.battle_type==='PvMM';
        const special = hunt || raiding;
        const park = battle.battle_type==='PvCB';
        const earnsProgress = !special && !park;
        const bot = park || special || pit || battle.battle_type === 'PvB';
        const spawns = bot ? SpawnedBots : SpawnedMorties;
        check(entry && entry.outcome === 'ACTIVE' && entry.turn_number === turn && !entry.captured_row_id &&
            entry.player_id === player_id && entry.room_id === room_id &&
            entry.spawn_id === (bot ? spawn.bot_id : spawn.wild_morty_id) &&
            spawn.state === 'BATTLE' && (battle.eventSpawn ? battle.eventSpawn===spawn : spawns.get(room_id)?.includes(spawn)));
        const currentRoster = decode(entry.current_json);
        const enemies = bot ? currentRoster : [currentRoster];
        const original = decode(entry.opponent_json);
        const inputs = decode(entry.growth_json);
        if (special) {
            check(enemies.length===1 && (hunt || enemies[0].morty_id==='killer_asteroid') &&
                original[0].owned_morty_id===enemies[0].owned_morty_id);
            check(type!=='ITEM' || ![chip,'ItemMrMeeseek'].includes(move_id));
        } else if (bot) {
            check(Array.isArray(enemies) && enemies.length === original.length && inputs.length === enemies.length);
            for (const [i,m] of original.entries()) {
                const initial = combat.generate(m.morty_id,m.variant,m.level,inputs[i]);
                if (park) initial.custom_morty_name_localisation_id = spawn.owned_morties[i].custom_morty_name_localisation_id;
                check(equal({...initial,owned_morty_id:m.owned_morty_id},m) &&
                    enemies[i].owned_morty_id === m.owned_morty_id);
            }
            check(type !== 'ITEM' || move_id !== chip);
        } else check(equal(original,combat.generate(spawn.morty_id,original.variant,original.level,inputs)));
        const enemy = enemies.find(m=>m.hp>0);
        check(enemy && enemy.owned_morty_id === battle.opponent.active_owned_morty &&
            equal(enemies,battle.opponent.owned_morties));
        const pass = hunt ? await moving.validate(db,user,entry,enemy,battle) : null;
        const shard = raiding ? await raid.refresh(db,user,entry,battle) : null;
        const window = pit ? await arena.combatWindow(db,battle.meta.event_id,true) : null;
        // The party reservation defers the timer while the turn waits for SQL locks.
        // Check the same cutoff for RUN, which can also arrive before READY.
        const expired = (battle.deadline ?? battle.readyBy ?? Infinity)<=Date.now();
        if (expired || (special && !shard && !pass) || (pit && !window)) {
            await db.execute("UPDATE wild_encounters SET outcome='ABANDONED' WHERE battle_id=?",[battle_id]);
            return {abandoned:true};
        }
        let eventDeadline;
        if (special) {
            enemy.hp = raiding ? shard.hp : pass.remaining_hp;
            eventDeadline = raiding ? shard.cleanup : battle.kickout;
        }
        const initialHP = enemy.hp;
        const opponent = {};
        const currentId = battle.player.active_owned_morty;
        let active, row, forced;
        const turn_datas = [];
        const player = {attacks_to_learn:[],move_log:{cooldown:{},count:{[type]:1},cooldown_next:{ITEM:1},last_move_type:type}};
        let outcome = 'CONTINUE', captured = null, bench;
        if (type === 'RUN') {
            // Retreat settles the admitted encounter without writing any fighter.
            active = battle.player.owned_morties.find(m=>m.owned_morty_id===currentId);
            check(active);
            outcome = 'RUN';
            turn_datas.push({type,attacker_player_id:player_id});
        } else {
            const team = await party(db,user);
            const current = team.find(m => m.owned_morty_id === currentId);
            check(current && equal(team.map(project),battle.player.owned_morties));
            check(team.every(m=>battle.partyRows.get(m.owned_morty_id)===m.id));
            const switching = type === 'SWITCH';
            forced = switching && current.hp === 0;
            row = switching ? team.find(m => m.owned_morty_id === move_id) : current;
            check(row && (!switching || move_id !== currentId));
            active = project(row);
            const restorative = type === 'ITEM' && move_id !== chip && move_id !== 'ItemMrMeeseek';
            check((restorative || owned_morty_id === currentId) && row.hp > 0 && battle.deadline > Date.now());
            const state = await effects.load(db,battle_id,team,active,forced);
            const stages = state.party[active.owned_morty_id].stages;
            let countered = false;
            const retaliate = () => {
                turn_datas.push(raiding ? boss.counter(enemy,active,other,player_id,state.wild,stages) :
                    combat.strike(enemy,active,combat.choose(enemy,active),other,player_id,undefined,state.wild,stages));
                countered = true;
            };
            const verified = switching
                ? await validateFighter(db,row)
                : await growth.read(db,row);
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
                const effect_value = enemy.hp;
                enemy.hp = 0;
                turn_datas.push({type,owned_morty_id,item_id:move_id,success:true,effect_value,
                    attacker_player_id:player_id,defender_player_id:other,attacker_morty_datas:[],
                    defender_morty_datas:[effects.hpDelta(enemy)]});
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
                    player.rewards = [mortyReward(project(result.row))];
                }
            } else {
                check(type === 'ATTACK');
                // Validate raw balances before the wire projection can truncate them.
                const moves = slots(row,{repairMaxima:!verified,legacyPositions:!verified});
                const slot = combat.select(active,move_id);
                if (!raiding && effects.speed(enemy,state.wild) > effects.speed(active,stages)) retaliate();
                if (active.hp && enemy.hp) {
                    turn_datas.push(combat.strike(active,enemy,slot,player_id,other,undefined,stages,state.wild));
                    // An enemy that acts first can prevent the attack. Only repair
                    // legacy maxima when the actor actually gets its turn.
                    if (!verified) active.owned_attacks.forEach((move,i)=>{ move.pp_stat = moves[i].pp_stat; });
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
                const next = !enemy.hp && enemies.find(m=>m.hp>0);
                if (next) {
                    state.wild = {};
                    state.pending = false;
                    opponent.active_owned_morty = next.owned_morty_id;
                    opponent.owned_morties = enemies;
                    turn_datas.push({type:'SWITCH',attacker_player_id:other,defender_player_id:player_id,
                        owned_morty_id:next.owned_morty_id},{type:'NONE',attacker_player_id:player_id,defender_player_id:other});
                }
                await effects.save(db,battle_id,state,active);
                await db.execute('UPDATE owned_morties SET hp=? WHERE id=?',[active.hp,row.id]);
                const reserve = team.some(m => m.id !== row.id && m.hp > 0);
                if (!enemy.hp && !next && (hunt || active.hp || reserve)) {
                    outcome = 'WIN';
                    player.rewards = [];
                    player.xp_datas = [];
                    if (verified && !pit && earnsProgress) Object.assign(player,await awardMorty(db,row,active,verified,enemy,!bot,project));
                    if (bot && earnsProgress) {
                        const enrolled = await awardTrainer(db,user,row,enemy,player);
                        check(enrolled===!battle.legacyTrainer);
                        if (!enrolled && !pit) player.player_xp_datas = await legacyBotTrainerXp(db,user,battle.opponent.level);
                        await db.execute('INSERT INTO bot_xp_awards (battle_id,owned_row_id,xp_earned,trainer_xp) VALUES (?,?,?,?)',
                            [battle_id,row.id,player.xp_datas[0]?.xp_earned ?? 0,player.player_xp_datas?.xp_earned ?? 0]);
                        if (enrolled) actions.PlayerLevelUp = (player.player_xp_datas?.player_datas[0]?.level ?? user.level)-user.level;
                    } else if (verified && earnsProgress) {
                        await db.execute('INSERT INTO wild_xp_awards (battle_id,owned_row_id,xp_earned) VALUES (?,?,?)',
                            [battle_id,row.id,player.xp_datas[0].xp_earned]);
                    }
                } else if (!active.hp) outcome = reserve ? 'FORCE_SWITCH' : 'LOSE';
                // Android returns directly to Surgeon Rick in these four modes
                // and displays recovery without posting /session/heal.
                if (outcome==='LOSE' && (special || battle.battle_type==='PvB' || battle.battle_type==='PvWM')) {
                    await healParty(db,team);
                }
            }
        }
        if (type === 'ITEM') actions.UseItemNumber = 1;
        if (outcome === 'CAUGHT') actions.BattleCatchPvWM = 1;
        if (raiding && type!=='RUN' && !forced) await raid.record(db,entry,initialHP,enemy.hp,shard.eventId);
        // Campaign room bots count for older trainers independently of XP
        // enrollment. Preserve the separate Fight Pit eligibility rule.
        const trainerCredit = battle.battle_type==='PvB' || (pit && !battle.legacyTrainer);
        if (earnsProgress && outcome === 'WIN') {
            if (!bot || trainerCredit) actions[bot ? 'BattleWinPvP' : 'BattleWinPvWM'] = 1;
            actions.MortyLevelUp = (player.xp_datas[0]?.owned_morty_datas.at(-1)?.level ?? row.level)-row.level;
        }
        // Wins recheck enrollment through awardTrainer. Losses also settle
        // challenge eligibility and Pit scores, even when no XP is payable.
        if (outcome==='LOSE' && (pit || battle.battle_type==='PvB'))
            check(await trainerEnrolled(db,user)===!battle.legacyTrainer);
        if (trainerCredit && ['WIN','LOSE'].includes(outcome)) actions.BattleCompletePvP = 1;
        if (park && outcome==='WIN') await dimensions.recordParkWin(db,user,spawn.parkStage,battle_id);
        if (hunt) await moving.save(db,user,pass,enemy,player,project,battle.kickout);
        if (pit) eventDeadline = await arena.record(db,user,battle,outcome,actions,entry,window);
        const [saved] = await db.execute('UPDATE wild_encounters SET current_json=?,outcome=?,captured_row_id=?,'+
            'turn_number=turn_number+1,next_roll=? WHERE battle_id=? AND turn_number=? AND outcome=\'ACTIVE\'',
            [JSON.stringify(currentRoster),storedOutcome(outcome),captured,crypto.randomInt(255),battle_id,turn]);
        check(saved.affectedRows === 1);
        return {active,enemies,bench,eventDeadline,event:{battle_id,outcome,turn_datas,player_datas:{player,opponent},
            ...(outcome === 'RUN' ? {battle_abandoned:true} : {})}};
    },async (result,db)=>{
        // Hold the event lock through challenge writes. A shortened schedule can
        // end combat before the original timer. Abandonment must still commit.
        if (result.abandoned) return;
        if (result.eventDeadline!==undefined) {
            const deadline = Math.min(result.eventDeadline,battle.kickout);
            check(await arena.clock(db)<deadline && Date.now()<deadline);
        }
        if (type!=='RUN') check(canReceiveBattle(player_id,session));
        // Inventory, party and challenge locks can also outlast the turn.
        if (Date.now() >= (battle.deadline ?? battle.readyBy ?? Infinity)) throw new TurnExpired();
    },{battle_id,turn}).catch(error=>{
        if (error instanceof TurnExpired) return {turnExpired:true};
        throw error;
    });
}
module.exports = {start,move,checkEventParty:windows.checkEventParty,canReceiveBattle,previewBotMember,defaultBotMember,botFields};
