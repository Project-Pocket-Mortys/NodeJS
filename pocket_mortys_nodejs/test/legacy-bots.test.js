'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const env = require('./fixture').setupServer();
const sql = async (q,args=[]) => (await env.pool.query(q,args))[0];
let battle_id,frames,neighbor,spawn;
async function post(path,body={}) {
    const res = await fetch(env.origin+'/session/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:'s',battle_id,...body})});
    return {status:res.status,body:await res.json()};
}
const start = (session_id='s',bot_id='bot')=>post('battle-bot',{session_id,bot_id});
const move = (type='ATTACK')=>post('battle/move',{type,move_id:'AttackOutburst',owned_morty_id:'lead'});
const ready = (extra={})=>post('battle/ready',extra);
const turns = ()=> frames.filter(([name])=>name==='battle:turn-result').map(([,data])=>data);
beforeEach(async ()=>{
    for (const battle of env.battles.values()) clearTimeout(battle.timeoutId);
    for (const map of Object.values(env.world)) map.clear();
    for (const table of ['room_ids','users','decks','owned_morties','owned_items','mortydex']) await sql('DELETE FROM '+table);
    await sql("INSERT INTO users(secret,session_id,player_id,room_id,state,active_deck_id) VALUES "+
        "('one','s','p','field','WORLD',0),('two','t','q','field','WORLD',0)");
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('field','1','1')");
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
        "VALUES ('p','lead','MortyDefault',5,20,20,?)",[JSON.stringify([
            {attack_id:'AttackOutburst',position:0,pp:2,pp_stat:12}
        ])]);
    await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES ('p',0,?)",[JSON.stringify(['lead'])]);
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
        "SELECT 'q','second',morty_id,level,hp,hp_stat,attacks_array FROM owned_morties WHERE player_id='p'");
    await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES ('q',0,?)",[JSON.stringify(['second'])]);
    spawn = {bot_id:'bot',state:'WORLD',placement:[2,2],username:'Bot',level:5,player_avatar_id:'AvatarRickDefault',
        owned_morties:[{owned_morty_id:'enemy',morty_id:'MortyDefault',hp:35,level:5}]};
    env.world.SpawnedBots.set('field',[spawn,{...spawn,bot_id:'other'}]);
    battle_id=undefined;
    frames=[]; neighbor=[];
    for (const id of ['p','q']) {
        env.world.livePlayerPositions.set(id,{roomId:'field',x:2,y:2});
        env.world.activeSseConnections.set(id,(name,json)=>(id==='p'?frames:neighbor).push([name,JSON.parse(json)]));
    }
});
async function begin() {
    const result=await start();
    assert.equal(result.status,200,JSON.stringify(result));
    battle_id=frames[0][1].battle_id;
}

test('two trainers racing for one bot receive one private start',async()=>{
    const responses=await Promise.all([start(),start('t')]);
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    assert.equal(frames.length+neighbor.length,1);
    assert.equal(spawn.state,'BATTLE');
});

test('owner can retreat and free the bot for another trainer',async()=>{
    await begin();
    assert.equal(frames[0][1].player._meta,undefined);
    assert.equal((await start('s','other')).status,409);
    assert.equal((await ready({session_id:'t'})).status,403);
    assert.equal((await move('RUN')).status,200);
    assert.equal(spawn.state,'WORLD');
    assert.equal((await start('t')).status,200);
});

test('missing stream or failed write leaves the bot free',async()=>{
    env.world.activeSseConnections.delete('p');
    assert.equal((await start()).status,409);
    env.world.activeSseConnections.set('p',()=>{throw Error('closed')});
    assert.equal((await start()).status,409);
    assert.equal(env.battles.size,0);
    assert.equal(spawn.state,'WORLD');
});

test('continued bot turn requires fresh readiness and expires exactly once',async()=>{
    await begin();
    assert.equal((await move()).status,409);
    assert.equal((await ready()).status,200);
    assert.equal((await move('ITEM')).status,409);
    assert.equal((await move()).status,200);
    assert.equal(turns()[0].battle_abandoned,false);
    assert.equal((await move()).status,409);
    const b=env.battles.get(battle_id);
    b.readyBy=Date.now()-1;
    assert.equal((await ready()).status,409);
    assert.equal(spawn.state,'WORLD');
    assert.deepEqual(turns().map(t=>t.outcome),['CONTINUE','ABANDONED']);
    assert.equal(env.battles.size,0);
});

test('duplicate finishing attacks produce one victory and release',async()=>{
    spawn.owned_morties[0].hp=10;
    await begin();
    assert.equal((await ready()).status,200);
    const results=await Promise.all([move(),move()]);
    assert.equal(results.filter(r=>r.status===200).length,1);
    assert.deepEqual(turns().map(t=>t.outcome),['WIN']);
    assert.equal(spawn.state,'WORLD');
    assert.equal(env.battles.size,0);
});

test('a fainted team cannot reserve a bot on either side',async()=>{
    spawn.owned_morties[0].hp=0;
    assert.equal((await start()).status,409);
    spawn.owned_morties[0].hp=20;
    await sql("UPDATE owned_morties SET hp=0 WHERE player_id='p'");
    assert.equal((await start()).status,409);
    assert.equal(spawn.state,'WORLD');
    assert.equal(env.battles.size,0);
});

test('a knockout releases the bot for a different trainer',async()=>{
    await sql("UPDATE owned_morties SET hp=1 WHERE player_id='p'");
    await begin();
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,200);
    assert.deepEqual(turns().map(t=>t.outcome),['LOSE']);
    const {hp,pp}=await saved();
    assert.deepEqual([hp,pp],[20,12]);
    assert.equal(spawn.state,'WORLD');
    assert.equal((await start('t')).status,200);
});

async function saved() {
    const [row]=await sql("SELECT m.hp,m.xp,u.xp AS trainer,m.attacks_array FROM owned_morties m JOIN users u "+
        "ON u.player_id=m.player_id WHERE m.owned_morty_id='lead'");
    const attacks=typeof row.attacks_array==='string'?JSON.parse(row.attacks_array):row.attacks_array;
    return {hp:row.hp,xp:row.xp,trainer:row.trainer,pp:attacks[0].pp};
}

test('bot counters and AP persist, a failed trainer award rolls back the entire finishing turn',async()=>{
    await sql("UPDATE owned_morties SET xp=125 WHERE player_id='p'");
    await begin();
    await ready();
    assert.equal((await move()).status,200);
    const first=await saved();
    assert.equal(first.pp,1);
    assert.ok(first.hp<20);
    const [attack,counter]=turns()[0].turn_datas;
    assert.equal(attack.attacker_morty_datas[0].owned_attacks[0].pp,first.pp);
    assert.equal(counter.effect_datas[0].defender_morty_datas[0].hp,first.hp);
    await ready();
    await sql("CREATE TRIGGER fail_trainer BEFORE UPDATE ON users FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await move()).status,500);
        assert.deepEqual(await saved(),first);
        assert.equal(turns().length,1);
        assert.equal(env.battles.get(battle_id).opponent_hp,15);
    } finally { await sql('DROP TRIGGER fail_trainer'); }
    assert.equal((await move()).status,200);
    const last=await saved();
    assert.equal(last.pp,0);
    assert.equal(last.hp,first.hp);
    assert.ok(last.xp>first.xp && last.trainer>first.trainer);
    const win=turns()[1].player_datas.player;
    assert.equal(win.xp_datas[0].owned_morty_datas.at(-1).xp,last.xp);
    assert.equal(win.player_xp_datas.player_datas.at(-1).xp,last.trainer);
});

test('a bot cannot be attacked with premature Struggle or stale HP',async()=>{
    await begin();
    await ready();
    assert.equal((await post('battle/move',{type:'ATTACK',move_id:'AttackStruggle',owned_morty_id:'lead'})).status,409);
    await sql("UPDATE owned_morties SET hp=10 WHERE player_id='p'");
    assert.equal((await move()).status,409);
    assert.equal((await saved()).pp,2);
    assert.equal(turns().length,0);
});

test('expiry after staging both XP awards rolls back AP and releases the bot',async t=>{
    spawn.owned_morties[0].hp=15;
    await begin();
    await ready();
    const before=await saved();
    const battle=env.battles.get(battle_id);
    const get=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async()=>{
        const db=await get();
        const execute=db.execute.bind(db);
        db.execute=async(query,args)=>{
            const result=await execute(query,args);
            if (query.startsWith('UPDATE users SET level')) battle.deadline=Date.now()-1;
            return result;
        };
        return db;
    });
    assert.equal((await move()).status,409);
    assert.deepEqual(await saved(),before);
    assert.deepEqual(turns().map(t=>t.outcome),['ABANDONED']);
    assert.equal(spawn.state,'WORLD');
    assert.equal(env.battles.size,0);
});

async function withBench(hp=20) {
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
        "VALUES ('p','bench','MortyScruffy',5,?,20,?)",[hp,JSON.stringify([
            {attack_id:'AttackFlail',position:2,pp:3,pp_stat:require('../lib/attack-ap.json').AttackFlail}
        ])]);
    await sql("UPDATE decks SET owned_morty_ids=? WHERE player_id='p'",[JSON.stringify(['lead','bench'])]);
    await begin();
}
const swap=(owned_morty_id='lead',move_id='bench')=>post('battle/move',{type:'SWITCH',owned_morty_id,move_id});
const bench=async()=> (await sql("SELECT hp,xp FROM owned_morties WHERE owned_morty_id='bench'"))[0];

test('voluntary switch counters the incoming Morty once and a forced replacement takes no hit',async()=>{
    await withBench(1);
    assert.equal((await swap()).status,409);
    await ready();
    for (const id of ['lead','second','missing']) assert.equal((await swap('lead',id)).status,409);
    const before=await saved();
    const results=await Promise.all([swap(),swap()]);
    assert.equal(results.filter(r=>r.status===200).length,1);
    const [event]=turns();
    assert.equal(event.outcome,'FORCE_SWITCH');
    assert.deepEqual(event.turn_datas.map(t=>t.type),['SWITCH','ATTACK']);
    assert.equal(event.player_datas.player.active_owned_morty,'bench');
    assert.deepEqual(event.turn_datas[1].effect_datas[0].defender_morty_datas,[{owned_morty_id:'bench',hp:0}]);
    assert.equal((await bench()).hp,0);
    await ready();
    assert.equal((await swap('bench','lead')).status,200);
    assert.deepEqual(turns()[1].turn_datas.map(t=>t.type),['SWITCH']);
    assert.equal(turns()[1].outcome,'CONTINUE');
    assert.deepEqual(await saved(),before);
    assert.equal(neighbor.length,0);
});

test('a reserve replaces a knocked-out lead and earns the victory XP',async()=>{
    await sql("UPDATE owned_morties SET hp=1 WHERE player_id='p'");
    await withBench();
    await ready();
    assert.equal((await move()).status,200);
    assert.equal(turns()[0].outcome,'FORCE_SWITCH');
    const lead=await saved();
    assert.equal(lead.hp,0);
    await ready();
    assert.equal((await move()).status,409);
    assert.equal((await swap()).status,200);
    const before=await bench();
    assert.equal(before.hp,20);
    await ready();
    assert.equal((await move()).status,409);
    assert.equal((await post('battle/move',{type:'ATTACK',owned_morty_id:'bench',move_id:'AttackFlail'})).status,200);
    assert.equal(turns()[2].outcome,'WIN');
    assert.equal(turns()[2].player_datas.player.xp_datas[0].owned_morty_id,'bench');
    const award=turns()[2].player_datas.player.xp_datas[0];
    assert.ok(award.xp_earned>0);
    assert.equal(Number((await bench()).xp),Number(before.xp)+award.xp_earned);
    const [stats]=await sql("SELECT attack_stat,defence_stat,speed_stat FROM owned_morties WHERE owned_morty_id='bench'");
    assert.deepEqual(stats,{attack_stat:11,defence_stat:10,speed_stat:10});
    const trainerAward=turns()[2].player_datas.player.player_xp_datas.xp_earned;
    assert.ok(trainerAward>0);
    assert.deepEqual(await saved(),{...lead,trainer:lead.trainer+trainerAward});
    assert.equal(spawn.state,'WORLD');
});

test('a changed deck rejects the switch without consuming the ready turn',async()=>{
    await withBench();
    await ready();
    await sql("UPDATE decks SET owned_morty_ids=? WHERE player_id='p'",[JSON.stringify(['lead'])]);
    assert.equal((await swap()).status,409);
    assert.equal((await bench()).hp,20);
    assert.equal(turns().length,0);
    assert.equal(env.battles.get(battle_id).player_active_morty,'lead');
    await sql("UPDATE decks SET owned_morty_ids=? WHERE player_id='p'",[JSON.stringify(['lead','bench'])]);
    assert.equal((await swap()).status,200);
    assert.ok((await bench()).hp<20);
});

const give=(item,n=1)=>sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p',?,?)",[item,n]);
const stock=async item=>(await sql("SELECT quantity FROM owned_items WHERE player_id='p' AND item_id=?",[item]))[0].quantity;
const use=(move_id,owned_morty_id='lead')=>post('battle/move',{type:'ITEM',move_id,owned_morty_id});

test('bot Serum heals before retaliation and duplicate requests spend one item',async()=>{
    await sql("UPDATE owned_morties SET hp=5 WHERE player_id='p'");
    await give('ItemSerum',2);
    await give('ItemMortyChip');
    await withBench();
    assert.equal((await use('ItemSerum')).status,409);
    await ready();
    assert.equal((await use('ItemMortyChip')).status,409);
    assert.equal(await stock('ItemMortyChip'),1);
    for (const target of ['second','bench']) assert.equal((await use('ItemSerum',target)).status,409);
    const pair=await Promise.all([use('ItemSerum'),use('ItemSerum')]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
    const [item,counter]=turns()[0].turn_datas;
    assert.deepEqual([item.type,item.effect_value,item.attacker_morty_datas[0].hp],['ITEM',15,20]);
    assert.equal(counter.effect_datas[0].defender_morty_datas[0].hp,(await saved()).hp);
    assert.deepEqual(turns()[0].player_datas.player.owned_items,[{item_id:'ItemSerum',quantity:1}]);
    assert.equal(await stock('ItemSerum'),1);
    assert.equal((await saved()).pp,2);
    assert.equal(neighbor.length,0);
});

test('bot revival makes a replacement available on the same turn as a knockout',async()=>{
    await sql("UPDATE owned_morties SET hp=1 WHERE player_id='p'");
    await give('ItemHalzinger');
    await withBench(0);
    await ready();
    assert.equal((await use('ItemHalzinger','bench')).status,200);
    assert.equal(turns()[0].outcome,'FORCE_SWITCH');
    assert.equal(await stock('ItemHalzinger'),0);
    assert.equal((await bench()).hp,10);
    await ready();
    assert.equal((await swap()).status,200);
    assert.equal((await bench()).hp,10);
});

test('bot AP refill persists to the next attack and empty stock cannot repeat it',async()=>{
    await give('ItemPurePlutonicRock');
    await begin();
    await ready();
    assert.equal((await use('ItemPurePlutonicRock')).status,200);
    const max=require('../lib/attack-ap.json').AttackOutburst;
    assert.equal((await saved()).pp,max);
    await ready();
    assert.equal((await move()).status,200);
    assert.equal((await saved()).pp,max-1);
    await ready();
    assert.equal((await use('ItemPurePlutonicRock')).status,409);
    assert.equal(turns().length,2);
});

test('Meeseeks defeats one bot member per box and rolls back a failed final award',async()=>{
    spawn.owned_morties.push({...spawn.owned_morties[0],owned_morty_id:'next',hp:25});
    await give('ItemMrMeeseek',2);
    await withBench();
    await ready();
    assert.equal((await use('ItemMrMeeseek','bench')).status,409);
    assert.equal((await use('ItemMrMeeseek')).status,200);
    const first=turns()[0];
    assert.deepEqual(first.turn_datas.map(t=>t.type),['ITEM','SWITCH','NONE']);
    assert.equal(first.turn_datas[0].effect_value,35);
    assert.equal(first.player_datas.opponent.active_owned_morty,'next');
    assert.equal(first.player_datas.player.owned_items[0].quantity,1);
    const before=await saved();
    assert.equal(before.hp,20);
    assert.equal(before.trainer,0);
    await ready();
    await sql("CREATE TRIGGER fail_box BEFORE UPDATE ON users FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await use('ItemMrMeeseek')).status,500);
        assert.equal(await stock('ItemMrMeeseek'),1);
        assert.deepEqual(await saved(),before);
        assert.equal(turns().length,1);
    } finally { await sql('DROP TRIGGER fail_box'); }
    assert.equal((await use('ItemMrMeeseek')).status,200);
    const win=turns()[1];
    assert.equal(win.outcome,'WIN');
    assert.equal(win.turn_datas[0].effect_value,25);
    assert.deepEqual(win.player_datas.player.rewards,[]);
    assert.deepEqual(win.player_datas.player.move_log.count,{ITEM:1});
    assert.equal(win.player_datas.player.owned_items[0].quantity,0);
    assert.equal(await stock('ItemMrMeeseek'),0);
    assert.ok((await saved()).trainer>0);
    assert.equal((await saved()).pp,2);
    assert.equal(spawn.state,'WORLD');
});

test('a rejected counterattack write restores the item and the reserve for retry',async()=>{
    await give('ItemSerum');
    await withBench(5);
    await ready();
    await sql("CREATE TRIGGER fail_counter BEFORE UPDATE ON owned_morties FOR EACH ROW "+
        "BEGIN IF OLD.owned_morty_id='lead' THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try {
        assert.equal((await use('ItemSerum','bench')).status,500);
        assert.equal(await stock('ItemSerum'),1);
        assert.equal((await bench()).hp,5);
        assert.equal((await saved()).hp,20);
        assert.equal(turns().length,0);
    } finally { await sql('DROP TRIGGER fail_counter'); }
    assert.equal((await use('ItemSerum','bench')).status,200);
    assert.equal(await stock('ItemSerum'),0);
    assert.equal((await bench()).hp,20);
    assert.ok((await saved()).hp<20);
    assert.equal(turns()[0].turn_datas[1].effect_datas[0].defender_morty_datas[0].owned_morty_id,'lead');
});

test('bot victory reports the saved variant, streak and only granted loot',async()=>{
    await sql("UPDATE users SET streak=4 WHERE player_id='p'");
    await sql("UPDATE owned_morties SET variant='Shiny',xp=200 WHERE player_id='p'");
    await give('ItemCircuitBoard',3);
    spawn.owned_morties[0].hp=10;
    await begin();
    await ready();
    assert.equal((await move()).status,200);
    const result=turns()[0].player_datas.player;
    assert.equal(await stock('ItemCircuitBoard'),3);
    assert.deepEqual(result.rewards,[]);
    assert.deepEqual(result.xp_datas[0].owned_morty_datas.map(m=>m.variant),['Shiny','Shiny']);
    assert.deepEqual([result.player_xp_datas.streak_old,result.player_xp_datas.streak],[4,4]);
    assert.equal((await sql("SELECT streak FROM users WHERE player_id='p'"))[0].streak,4);
});

for (const reason of ['login','idle']) test('default legacy-bots releases a retired session on '+reason,async t=>{
    await begin();
    await require('./retire-session')(t,reason,{env,ready,battle_id,spawn});
    assert.notEqual((await move()).status,200);
    assert.equal((await start('t')).status,200);
});

test('default bot admission requires an unambiguous party and follows saved deck order',async()=>{
    await withBench();
    await move('RUN');
    frames.length=0;
    await sql("UPDATE owned_morties SET created_at='2020-01-01' WHERE owned_morty_id='lead'");
    const deck=ids=>sql("UPDATE decks SET owned_morty_ids=? WHERE player_id='p'",[JSON.stringify(ids)]);
    for (const ids of [['lead','second'],['lead','lead']]) {
        await deck(ids);
        assert.equal((await start()).status,409);
        assert.equal(spawn.state,'WORLD');
        assert.equal(env.battles.size,0);
    }
    await deck(['bench','lead']);
    await begin();
    const {player}=frames[0][1];
    assert.deepEqual(player.owned_morties.map(m=>m.owned_morty_id),['bench','lead']);
    assert.equal(player.active_owned_morty,'bench');
});

test('default bot entry preserves the no-deck fallback and rejects duplicate deck rows',async()=>{
    await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES ('p',0,?)",[JSON.stringify(['lead'])]);
    assert.equal((await start()).status,409);
    assert.equal(spawn.state,'WORLD');
    await sql("DELETE FROM decks WHERE player_id='p'");
    await begin();
    assert.equal(frames[0][1].player.active_owned_morty,'lead');
});

test('single saved attack spends one AP in default bot combat',async()=>{
    const slot={attack_id:'AttackOutburst',position:2,pp:1,pp_stat:12};
    await sql("UPDATE owned_morties SET attacks_array=? WHERE player_id='p'",[JSON.stringify(slot)]);
    await begin();
    assert.deepEqual(frames[0][1].player.owned_morties[0].owned_attacks,[slot]);
    await ready();
    assert.equal((await move()).status,200);
    const [saved]=await sql("SELECT attacks_array FROM owned_morties WHERE player_id='p'");
    assert.deepEqual(JSON.parse(saved.attacks_array),[{...slot,pp:0}]);
});

test('legacy bot combat uses distinct array positions for unnumbered attacks',async()=>{
    const raw=[{attack_id:'AttackOutburst',pp:2,pp_stat:12},
        {attack_id:'AttackFlail',pp:1,pp_stat:require('../lib/attack-ap.json').AttackFlail}];
    await sql("UPDATE owned_morties SET attacks_array=? WHERE player_id='p'",[JSON.stringify(raw)]);
    await begin();
    const moves=raw.map((a,position)=>({...a,position}));
    assert.deepEqual(frames[0][1].player.owned_morties[0].owned_attacks,moves);
    await ready();
    assert.equal((await move()).status,200);
    const [saved]=await sql("SELECT attacks_array FROM owned_morties WHERE player_id='p'");
    assert.deepEqual(JSON.parse(saved.attacks_array),[{...moves[0],pp:1},moves[1]]);
});

test('reserve validation rejects an empty bot reserve without consuming the move',async()=>{
    await withBench();
    await ready();
    const before=await bench();
    await sql("UPDATE owned_morties SET attacks_array='[]' WHERE owned_morty_id='bench'");
    assert.equal((await swap()).status,409);
    assert.deepEqual(await bench(),before);
    assert.deepEqual(turns(),[]);
    assert.equal((await move()).status,200);
    assert.equal(turns().length,1);
    assert.equal(turns()[0].turn_datas[0].attack_id,'AttackOutburst');
    assert.deepEqual(neighbor,[]);
});

for (const persisted of [false,true]) test('bot victory confirmation without a ledger retires an uncertain turn '+persisted,async t=>{
    spawn.owned_morties[0].hp=10;
    await begin();
    assert.equal((await ready()).status,200);
    const saved = ()=>sql("SELECT u.xp AS trainer,m.xp,m.attacks_array FROM users u JOIN owned_morties m USING(player_id) WHERE u.player_id='p'");
    const [before] = await saved();
    require('./commit-fault')(t,persisted);
    assert.equal((await move()).status,500);
    assert.equal(spawn.state,'WORLD');
    assert.equal((await move()).status,404);
    assert.deepEqual(turns(),[]);
    const [after] = await saved();
    if (persisted) {
        assert.equal(JSON.parse(after.attacks_array)[0].pp,1);
        assert.ok(after.trainer>before.trainer);
        assert.ok(after.xp>before.xp);
    } else assert.deepEqual(after,before);
    assert.equal((await start('t')).status,200);
});

test('generated bot keeps preview stats and uses a fresh species loadout on rematch',async t=>{
    const wild = require('../lib/wild-encounter');
    const growth = require('../lib/growth');
    const initial = growth.initial;
    t.mock.method(growth,'initial',name=>initial(name,()=>8));
    spawn.level = 50;
    const member = {owned_morty_id:'enemy',morty_id:'MortyScruffy',variant:'Normal'};
    wild.previewBotMember(member,50);
    spawn.owned_morties = [member];
    const preview = structuredClone(spawn.owned_morties);
    await begin();
    const opponent = frames[0][1].opponent;
    const [fighter] = opponent.owned_morties;
    assert.equal(opponent.level,50);
    assert.deepEqual([opponent.bot_id,opponent.player_id,opponent.state],['bot','bot','BATTLE']);
    assert.deepEqual(opponent.placement,{coord:[2,2]});
    assert.deepEqual(opponent.owned_items,[]);
    assert.deepEqual([fighter.level,fighter.hp,fighter.hp_stat,fighter.attack_stat,fighter.defence_stat,fighter.speed_stat],
        [50,113,113,48,53,53]);
    assert.deepEqual([fighter.xp,fighter.xp_lower,fighter.xp_upper],[125000,125000,132651]);
    assert.deepEqual(fighter.owned_attacks,require('../lib/wild-combat').learnedAttacks('MortyScruffy',50));
    assert.equal(Object.hasOwn(fighter,'ivs'),false);
    assert.equal(Object.hasOwn(fighter,'evs'),false);
    await ready();
    assert.equal((await move()).status,200);
    const counter = turns()[0].turn_datas[1];
    const selected = fighter.owned_attacks.find(a=>a.attack_id===counter.attack_id);
    assert.ok(selected);
    assert.deepEqual(counter.attacker_morty_datas[0].owned_attacks,[{attack_id:selected.attack_id,pp:selected.pp-1}]);
    assert.equal((await move('RUN')).status,200);
    assert.deepEqual(spawn.owned_morties,preview);
    frames.length=0;
    await begin();
    assert.deepEqual(frames[0][1].opponent.owned_morties,[fighter]);
});

test('bot AP only advances on committed counters, exhausts into Struggle and stays spent on a roster switch',async t=>{
    t.mock.method(Math,'random',()=>0);
    spawn.owned_morties = [
        {owned_morty_id:'enemy',morty_id:'MortyScruffy',hp:45,level:5},
        {owned_morty_id:'other',morty_id:'MortyRabbit',hp:25,level:5}
    ];
    await give('ItemMrMeeseek');
    await begin();
    const [first,second] = env.battles.get(battle_id).opponent_morties;
    assert.deepEqual(first.owned_attacks,[{attack_id:'AttackSlam',position:0,pp:12,pp_stat:12}]);
    first.owned_attacks[0].pp=1;
    await ready();
    await sql("CREATE TRIGGER reject_bot_hp BEFORE UPDATE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await move()).status,500); }
    finally { await sql('DROP TRIGGER reject_bot_hp'); }
    assert.equal(first.owned_attacks[0].pp,1);
    assert.equal((await move()).status,200);
    const slam = turns()[0].turn_datas[1];
    assert.deepEqual(slam.attacker_morty_datas[0].owned_attacks,[{attack_id:'AttackSlam',pp:0}]);
    assert.equal(first.owned_attacks[0].pp,0);
    assert.equal(first.hp,25);
    await ready();
    assert.equal((await move()).status,200);
    const struggle = turns()[1].turn_datas[1];
    assert.equal(struggle.attack_id,'AttackStruggle');
    assert.deepEqual(struggle.attacker_morty_datas,[]);
    await ready();
    assert.equal((await use('ItemMrMeeseek')).status,200);
    const roster = turns()[2].player_datas.opponent.owned_morties;
    assert.deepEqual(roster.map(m=>m.hp),[0,25]);
    assert.deepEqual(roster[0].owned_attacks,first.owned_attacks);
    assert.deepEqual(roster[1].owned_attacks,second.owned_attacks);
    assert.ok(second.owned_attacks.every(a=>a.pp===a.pp_stat));
    assert.equal(spawn.owned_morties[0].hp,45);
    assert.equal(neighbor.some(([key])=>key==='battle:turn-result'),false);
});

async function generatedBattle(t,speed=9,hp=20,prepare) {
    await sql("UPDATE owned_morties SET xp=125,attack_stat=40,defence_stat=10,speed_stat=?,hp=? WHERE player_id='p'",[speed,hp]);
    if (prepare) await prepare();
    const growth = require('../lib/growth');
    const initial = growth.initial;
    t.mock.method(growth,'initial',name=>initial(name,()=>0));
    t.mock.method(Math,'random',()=>0.5);
    spawn.owned_morties = [{owned_morty_id:'enemy',morty_id:'MortyScruffy',variant:'Normal'}];
    require('../lib/wild-encounter').previewBotMember(spawn.owned_morties[0],5);
    await begin();
    await ready();
    return env.battles.get(battle_id).opponent_morties[0];
}

test('room bot exchanges use actual stats and commit both moves once before awarding victory',async t=>{
    const enemy = await generatedBattle(t);
    const before = structuredClone(enemy);
    await sql("CREATE TRIGGER reject_exchange BEFORE UPDATE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await move()).status,500); }
    finally { await sql('DROP TRIGGER reject_exchange'); }
    assert.deepEqual(enemy,before);
    assert.equal(turns().length,0);
    assert.deepEqual((await Promise.all([move(),move()])).map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(turns()[0].turn_datas.map(a=>[a.attack_id,a.effect_datas[0].damage]),
        [['AttackOutburst',13],['AttackSlam',6]]);
    assert.deepEqual([enemy.hp,enemy.owned_attacks[0].pp],[6,11]);
    const row = await saved();
    assert.deepEqual([row.hp,row.pp],[14,1]);
    await ready();
    assert.equal((await move()).status,200);
    assert.equal(turns()[1].outcome,'WIN');
    assert.equal(enemy.owned_attacks[0].pp,11);
    assert.ok((await saved()).xp>125);
});

test('faster room bot knockout skips the queued move before recovery',async t=>{
    await generatedBattle(t,8,3);
    assert.equal((await move()).status,200);
    assert.equal(turns()[0].outcome,'LOSE');
    assert.deepEqual(turns()[0].turn_datas.map(a=>a.attack_id),['AttackSlam']);
    const row = await saved();
    assert.deepEqual([row.hp,row.pp],[20,12]);
});

test('room bot checks locked stats and counters the restored HP after a successful heal',async t=>{
    const enemy = await generatedBattle(t,9,8);
    await give('ItemSerum');
    await sql("UPDATE owned_morties SET attack_stat=30 WHERE player_id='p'");
    assert.equal((await use('ItemSerum')).status,409);
    assert.equal(enemy.owned_attacks[0].pp,12);
    assert.equal((await saved()).hp,8);
    await sql("UPDATE owned_morties SET attack_stat=40 WHERE player_id='p'");
    assert.equal((await use('ItemSerum')).status,200);
    const [item,reply] = turns()[0].turn_datas;
    assert.equal(item.attacker_morty_datas[0].hp,20);
    assert.equal(reply.effect_datas[0].damage,6);
    assert.equal((await saved()).hp,14);
    assert.equal(enemy.owned_attacks[0].pp,11);
});

test('room bot voluntary switch takes a full counter and forced replacement spends no AP',async t=>{
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
        "SELECT player_id,'bench',morty_id,level,hp,hp_stat,attacks_array FROM owned_morties WHERE player_id='p'");
    await sql("UPDATE decks SET owned_morty_ids=? WHERE player_id='p'",[JSON.stringify(['lead','bench'])]);
    const enemy = await generatedBattle(t,9,5);
    assert.equal((await swap()).status,200);
    assert.equal(turns()[0].outcome,'FORCE_SWITCH');
    assert.equal((await bench()).hp,0);
    await ready();
    assert.equal((await swap('bench','lead')).status,200);
    assert.deepEqual(turns()[1].turn_datas.map(a=>a.type),['SWITCH']);
    assert.equal(enemy.owned_attacks[0].pp,11);
    assert.equal((await saved()).hp,5);
});

test('room bot poison persists until a committed cure and Meeseeks settles the final member',async t=>{
    const enemy = await generatedBattle(t);
    await give('ItemPoisonCure');
    await give('ItemMrMeeseek');
    const slots = enemy.owned_attacks;
    enemy.owned_attacks = [{attack_id:'AttackNoxiousFumes',position:0,pp:3,pp_stat:3}];
    assert.equal((await move()).status,200);
    assert.deepEqual(turns()[0].turn_datas.map(a=>a.type),['ATTACK','ATTACK','POISONED']);
    assert.equal((await saved()).hp,18);
    enemy.owned_attacks = slots;
    await ready();
    await sql("CREATE TRIGGER reject_cure BEFORE UPDATE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await use('ItemPoisonCure')).status,500); }
    finally { await sql('DROP TRIGGER reject_cure'); }
    assert.equal((await use('ItemPoisonCure')).status,200);
    assert.deepEqual(turns()[1].turn_datas.map(a=>a.type),['ITEM','ATTACK']);
    assert.equal((await saved()).hp,12);
    await ready();
    assert.equal((await use('ItemMrMeeseek')).status,200);
    assert.equal(turns()[2].outcome,'WIN');
    assert.equal(turns()[2].turn_datas[0].effect_value,6);
    assert.ok((await saved()).xp>125);
});

test('older bot win offers Cry privately and leaves move selection to the player',async()=>{
    await sql("UPDATE owned_morties SET xp=200 WHERE player_id='p'");
    spawn.owned_morties[0].hp=10;
    await begin();
    await ready();
    assert.equal((await move()).status,200);
    const player=turns()[0].player_datas.player;
    assert.deepEqual(player.attacks_to_learn,[{owned_morty_id:'lead',attacks_available:[{attack_id:'AttackCry'}]}]);
    assert.equal(neighbor.some(([key])=>key==='battle:turn-result'),false);
    const before=await post('player-details');
    assert.deepEqual(before.body.owned_morties[0].owned_attacks.map(a=>[a.attack_id,a.pp]),[['AttackOutburst',1]]);
    const result=await post('owned_morties/learn-attacks',{owned_morties:[
        {owned_morty_id:'lead',attack_ids:['AttackOutburst',null,'AttackCry']}
    ]});
    assert.equal(result.status,200);
    const after=await post('player-details');
    assert.deepEqual(after.body.owned_morties[0].owned_attacks.map(a=>[a.attack_id,a.position,a.pp]),
        [['AttackOutburst',0,1],['AttackCry',2,2]]);
});

test('multi-level legacy victory reports every crossed threshold and skips equipped attacks',async()=>{
    await sql("UPDATE owned_morties SET xp=200,attack_stat=11,defence_stat=10,speed_stat=10,attacks_array=? WHERE player_id='p'",
        [JSON.stringify([{attack_id:'AttackOutburst',position:0,pp:2,pp_stat:12},
            {attack_id:'AttackFlail',position:3,pp:0,pp_stat:require('../lib/attack-ap.json').AttackFlail}])]);
    spawn.owned_morties[0].level=100;
    await give('ItemMrMeeseek');
    await begin();
    await ready();
    assert.equal((await use('ItemMrMeeseek')).status,200);
    const player=turns()[0].player_datas.player;
    assert.deepEqual(player.attacks_to_learn,[{owned_morty_id:'lead',attacks_available:[
        {attack_id:'AttackCry'},{attack_id:'AttackBelch'}]}]);
    const steps=player.xp_datas[0].owned_morty_datas;
    assert.deepEqual(steps.map(m=>[m.level,m.xp,m.hp_stat,m.attack_stat]),[
        [6,216,22,15],[7,343,24,19],[8,512,26,23],[9,729,28,27],[10,1000,30,31],[10,1114,30,31]]);
    assert.deepEqual(await sql("SELECT level,xp,hp_stat,attack_stat FROM owned_morties WHERE player_id='p'"),
        [{level:10,xp:1114,hp_stat:30,attack_stat:31}]);
});

test('missing reserve stats do not disable a healthy lead or its incoming counter',async t=>{
    const enemy = await generatedBattle(t,9,20,async()=>{
        await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
            "SELECT player_id,'bench',morty_id,level,hp,hp_stat,attacks_array FROM owned_morties WHERE player_id='p'");
        await sql("UPDATE decks SET owned_morty_ids=? WHERE player_id='p'",[JSON.stringify(['lead','bench'])]);
    });
    assert.equal((await move()).status,200);
    assert.equal(turns()[0].outcome,'CONTINUE');
    assert.deepEqual(turns()[0].turn_datas.map(a=>a.effect_datas[0].damage),[13,6]);
    await ready();
    assert.equal((await swap()).status,200);
    assert.equal((await bench()).hp,18);
    await ready();
    assert.equal((await swap('bench','lead')).status,200);
    assert.equal((await saved()).hp,8);
    assert.equal(enemy.owned_attacks[0].pp,9);
});

test('older actor with missing attack can debuff defence and take a stat-based hit',async t=>{
    await generatedBattle(t,9,20,async()=>{
        await sql("UPDATE owned_morties SET attack_stat=NULL,attacks_array=? WHERE player_id='p'",
            [JSON.stringify([{attack_id:'AttackCry',pp:3,pp_stat:18,position:0}])]);
    });
    assert.equal((await post('battle/move',{type:'ATTACK',move_id:'AttackCry',owned_morty_id:'lead'})).status,200);
    const [cry,slam]=turns()[0].turn_datas;
    assert.equal(cry.effect_datas[0].type,'Stat');
    assert.equal(slam.effect_datas[0].damage,6);
    assert.deepEqual([(await saved()).hp,(await saved()).pp],[14,2]);
});

test('bot party identity rejects a replacement reserve before treatment or switching',async()=>{
    await give('ItemSerum');
    await withBench(5);
    await ready();
    await sql("UPDATE owned_morties SET id=id+100 WHERE owned_morty_id='bench'");
    const before=await saved();
    assert.equal((await use('ItemSerum','bench')).status,409);
    assert.equal((await swap()).status,409);
    assert.deepEqual(await saved(),before);
    assert.equal((await bench()).hp,5);
    assert.equal(await stock('ItemSerum'),1);
    assert.deepEqual(turns(),[]);
    assert.equal((await move('RUN')).status,200);
});

test('bot party identity prevents a replacement lead from receiving victory XP',async()=>{
    spawn.owned_morties[0].hp=1;
    await begin();
    await ready();
    await sql("UPDATE owned_morties SET id=id+100 WHERE owned_morty_id='lead'");
    const before=await saved();
    assert.equal((await move()).status,409);
    assert.deepEqual(await saved(),before);
    assert.deepEqual(turns(),[]);
    assert.equal((await move('RUN')).status,200);
});

test('default bot keeps its trainer in the room until retreat',async ()=>{
    await begin();
    assert.equal((await post('leave-room')).status,409);
    assert.equal((await post('join-room',{world_id:'1'})).status,409);
    assert.equal((await post('leave-room',{session_id:'t'})).status,200);
    assert.equal((await move('RUN')).status,200);
    assert.equal(spawn.state,'WORLD');
    assert.equal((await post('leave-room')).status,200);
});

test('a completed room change during the first bot lookup cancels admission',async t=>{
    const execute=env.pool.execute.bind(env.pool);
    let transferred=false;
    t.mock.method(env.pool,'execute',async (query,args)=>{
        const rows=await execute(query,args);
        if (!transferred && query.startsWith('SELECT player_id, room_id FROM users WHERE session_id')) {
            transferred=true;
            assert.equal((await post('leave-room')).status,200);
        }
        return rows;
    });
    const result=await start();
    assert.equal(transferred,true);
    assert.equal(result.status,403);
    assert.equal(env.battles.size,0);
    assert.equal(spawn.state,'WORLD');
    assert.deepEqual(frames,[]);
});

test('a transfer cannot interrupt default bot admission before the private start',async t=>{
    const execute=env.pool.execute.bind(env.pool);
    let blocked;
    t.mock.method(env.pool,'execute',async (query,args)=>{
        if (!blocked && query.includes('SELECT 1 FROM room_ids WHERE room_id')) {
            assert.equal(env.battles.size,0);
            blocked=await post('leave-room');
        }
        return execute(query,args);
    });
    await begin();
    assert.deepEqual(blocked,{status:409,body:{success:false}});
    assert.equal((await move('RUN')).status,200);
    assert.equal((await post('leave-room')).status,200);
});

test('oversized party cannot reserve a default bot until repaired',async ()=>{
    const repair=await require('./oversized-party')(sql,'p');
    assert.equal((await start()).status,409);
    assert.equal(spawn.state,'WORLD');
    assert.deepEqual(frames,[]);
    await repair();
    await begin();
    assert.equal(frames[0][1].player.owned_morties.length,5);
});
