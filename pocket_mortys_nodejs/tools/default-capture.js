'use strict';
const assert = require('node:assert/strict');
const growth = require('../lib/growth');

module.exports = async function verify(pool,session,post,read,login) {
    const {player_id,session_id} = session;
    const call = (name,fields={},status=200)=>post('/session/'+name,{session_id,...fields},status);
    const [tables] = await pool.query("SHOW TABLES LIKE 'morty_growth'");
    assert.equal(tables.length,0);
    const initial = await call('player-details');
    const lead = initial.owned_morties[0];
    assert.equal(lead.hp_stat,20);
    await pool.execute("DELETE FROM owned_items WHERE player_id=? AND item_id='ItemMortyChip'",[player_id]);
    await pool.execute("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMortyChip',1)",[player_id]);
    const room = await call('join-room',{world_id:'1'});
    await verifyBot(pool,player_id,room,lead,call,read);
    // A disposable level-six starter can use Cry. Keep it faster than
    // the room pool to make action order deterministic across stat rolls.
    const pp = require('../lib/attack-ap.json').AttackCry;
    const prepared = [...lead.owned_attacks,{attack_id:'AttackCry',position:1,pp,pp_stat:pp}];
    const updateLead = (level,attacks)=>pool.execute(
        'UPDATE owned_morties SET level=?,xp=?,xp_lower=?,xp_upper=?,speed_stat=30,hp=hp_stat,attacks_array=? '+
        'WHERE player_id=? AND owned_morty_id=?',
        [level,level**3,level**3,(level+1)**3,JSON.stringify(attacks),player_id,lead.owned_morty_id]);
    await updateLead(6,prepared);
    await call('battle-wild-morty',{wild_morty_id:room.wild_morties[2].wild_morty_id});
    const staged = await read('battle:start');
    const selection = {battle_id:staged.battle_id,owned_morty_id:lead.owned_morty_id};
    await call('battle/ready',{battle_id:staged.battle_id});
    assert.deepEqual(await call('join-room',{world_id:'2'},409),{success:false});
    assert.deepEqual(await call('leave-room',{},409),{success:false});
    assert.equal((await call('room-details')).room_id,room.room_id);
    await call('battle/move',{...selection,type:'ATTACK',move_id:'AttackCry'});
    const debuff = await read('battle:turn-result');
    assert.equal(debuff.battle_id,staged.battle_id);
    assert.equal(debuff.outcome,'CONTINUE');
    const [cry] = debuff.turn_datas;
    assert.equal(cry.attack_id,'AttackCry');
    const [effect] = cry.effect_datas;
    assert.deepEqual([effect.type,effect.stat,effect.amount,effect.is_accurate],['Stat','Defence',-1,true]);
    assert.equal(cry.attacker_morty_datas[0].owned_attacks[0].pp,pp-1);
    await call('battle/move',{...selection,type:'RUN'});
    assert.equal((await read('battle:turn-result')).outcome,'RUN');
    // Repeat with a deterministic attacker and no living reserve on the original schema.
    const wild = require('../lib/world').SpawnedMorties.get(room.room_id);
    const opponentSlot = wild.find(m=>m.wild_morty_id===room.wild_morties[2].wild_morty_id);
    const previous = opponentSlot.morty_id;
    opponentSlot.morty_id = 'MortyScruffy';
    try {
        await pool.execute('UPDATE owned_morties SET hp=1 WHERE player_id=? AND owned_morty_id=?',
            [player_id,lead.owned_morty_id]);
        await call('battle-wild-morty',{wild_morty_id:opponentSlot.wild_morty_id});
        const start = await read('battle:start');
        await call('battle/ready',{battle_id:start.battle_id});
        await call('battle/move',{...selection,battle_id:start.battle_id,type:'ATTACK',move_id:'AttackCry'});
        const loss = await read('battle:turn-result');
        assert.equal(loss.battle_id,start.battle_id);
        assert.equal(loss.outcome,'LOSE');
        assert.equal(loss.turn_datas[1].effect_datas[0].defender_morty_datas[0].hp,0);
        const saved = (await call('player-details')).owned_morties.find(m=>m.owned_morty_id===lead.owned_morty_id);
        assert.equal(saved.hp,lead.hp_stat);
        assert.equal(saved.owned_attacks.find(a=>a.attack_id==='AttackCry').pp,pp);
        console.log('Verified original schema wild defeat, knockout frame and full party recovery');
    } finally {
        opponentSlot.morty_id = previous;
    }
    // Stage one synthetic poison slot on the disposable fighter. Exercise
    // a separate spawn so that the earlier debuff cannot affect this check.
    const poisonId = 'AttackNoxiousFumes';
    const max = require('../lib/attack-ap.json')[poisonId];
    await updateLead(lead.level,[{attack_id:poisonId,position:0,pp:max,pp_stat:max}]);
    await call('battle-wild-morty',{wild_morty_id:room.wild_morties[3].wild_morty_id});
    const poisoned = await read('battle:start');
    const actor = {battle_id:poisoned.battle_id,owned_morty_id:lead.owned_morty_id};
    await call('battle/ready',{battle_id:actor.battle_id});
    await call('battle/move',{...actor,type:'ATTACK',move_id:poisonId});
    const tick = await read('battle:turn-result');
    assert.equal(tick.battle_id,actor.battle_id);
    const [source,,dot] = tick.turn_datas;
    assert.equal(source.effect_datas[0].type,'Poison');
    assert.equal(source.effect_datas[0].defender_morty_datas[0].is_poisoned,true);
    assert.equal(dot.type,'POISONED');
    const [victim] = poisoned.opponent.owned_morties;
    const [updated] = dot.defender_morty_datas;
    assert.equal(updated.owned_morty_id,victim.owned_morty_id);
    assert.equal(updated.hp,victim.hp-Math.max(1,Math.floor(victim.hp_stat/10)));
    await call('battle/move',{...actor,type:'RUN'});
    assert.equal((await read('battle:turn-result')).outcome,'RUN');
    console.log('Verified default wild poison flag, tick order, HP and retreat');
    await updateLead(lead.level,lead.owned_attacks);
    console.log('Verified Cry defence change, AP and retreat on the default schema');
    const [spawn] = room.wild_morties;
    await call('battle-wild-morty',{wild_morty_id:spawn.wild_morty_id});
    const {battle_id,opponent} = await read('battle:start');
    const [enemy] = opponent.owned_morties;
    assert.equal(enemy.morty_id,spawn.morty_id);
    assert.equal(enemy.level,lead.level);
    const bounds = [0,16].map(iv=>growth.stats(enemy.morty_id,enemy.level,growth.initial(enemy.morty_id,()=>iv)));
    for (const key of Object.keys(bounds[0])) assert.ok(enemy[key]>=bounds[0][key] && enemy[key]<=bounds[1][key],key);
    const move = async (type,move_id)=>{
        await call('battle/ready',{battle_id});
        await call('battle/move',{battle_id,owned_morty_id:lead.owned_morty_id,type,move_id});
        const result = await read('battle:turn-result');
        assert.equal(result.battle_id,battle_id);
        return result;
    };
    const turn = await move('ATTACK',lead.owned_attacks[0].attack_id);
    assert.equal(turn.outcome,'CONTINUE');
    const [hit,counter] = turn.turn_datas;
    const hp = hit.effect_datas[0].defender_morty_datas[0].hp;
    const expected = require('../lib/wild-combat').damage(lead.level,enemy.level,lead.attack_stat,
        enemy.defence_stat,50,1,false,0.925);
    assert.equal(hit.attack_id,'AttackOutburst');
    assert.equal(hit.effect_datas[0].damage,expected);
    assert.equal(hp,enemy.hp_stat-expected);
    assert.ok(hp>0);
    const result = await move('ITEM','ItemMortyChip');
    assert.equal(result.outcome,'CAUGHT');
    const [reward] = result.player_datas.player.rewards;
    assert.equal(reward.added_to_active_deck,true);
    const caught = reward.owned_morty;
    assert.equal(caught.hp,hp);
    for (const key of Object.keys(bounds[0])) assert.equal(caught[key],enemy[key]);
    assert.deepEqual(caught.owned_attacks,enemy.owned_attacks.map(a=>a.attack_id===counter.attack_id ? {...a,pp:a.pp-1} : a));
    // Simulate an older TEXT slot only after verifying the capture really added the reserve.
    const deck_id = initial.active_deck_id;
    const owned_morty_ids = [lead.owned_morty_id,caught.owned_morty_id];
    const slot = async ()=> {
        const [[row]] = await pool.execute('SELECT owned_morty_ids FROM decks WHERE player_id=? AND deck_id=?',[player_id,deck_id]);
        return row.owned_morty_ids;
    };
    assert.deepEqual(JSON.parse(await slot()),owned_morty_ids);
    const legacy = owned_morty_ids.join(', ');
    await pool.execute('UPDATE decks SET owned_morty_ids=? WHERE player_id=? AND deck_id=?',[legacy,player_id,deck_id]);
    const older = await call('player-details');
    assert.deepEqual(older.decks.find(d=>d.deck_id===deck_id).owned_morty_ids,owned_morty_ids);
    assert.deepEqual(older.owned_morties.map(m=>m.owned_morty_id),owned_morty_ids);
    assert.equal(await slot(),legacy);
    await pool.execute('UPDATE owned_morties SET hp=0 WHERE player_id=?',[player_id]);
    await call('deck/edit',{deck_id,owned_morty_ids},409);
    const healed=await call('heal');
    const restored=older.owned_morties.map(m=>({...m,hp:m.hp_stat,
        owned_attacks:m.owned_attacks.map(a=>({...a,pp:a.pp_stat}))}));
    assert.deepEqual(healed.owned_morties,restored);
    assert.equal(await slot(),legacy);
    await call('deck/edit',{deck_id,owned_morty_ids});
    assert.deepEqual(JSON.parse(await slot()),owned_morty_ids);
    console.log('Verified older two-member profile, full-party revival and explicit deck repair after capture');
    // Exercise Struggle against a second spawn on this disposable account.
    // Recoil should force a switch before the opponent can counterattack.
    const exhausted = lead.owned_attacks.map(a=>({...a,pp:0}));
    await pool.execute('UPDATE owned_morties SET hp=1,attacks_array=? WHERE player_id=? AND owned_morty_id=?',
        [JSON.stringify(exhausted),player_id,lead.owned_morty_id]);
    await call('battle-wild-morty',{wild_morty_id:room.wild_morties[1].wild_morty_id});
    const second = await read('battle:start');
    const next = async (type,move_id,owned_morty_id)=>{
        const battle_id = second.battle_id;
        if (type!=='RUN') await call('battle/ready',{battle_id});
        await call('battle/move',{battle_id,owned_morty_id,type,move_id});
        const result = await read('battle:turn-result');
        assert.equal(result.battle_id,battle_id);
        return result;
    };
    const recoil = await next('ATTACK','AttackStruggle',lead.owned_morty_id);
    assert.equal(recoil.outcome,'FORCE_SWITCH');
    assert.equal(recoil.turn_datas.length,1);
    const [struggle] = recoil.turn_datas;
    assert.deepEqual(struggle.attacker_morty_datas,[]);
    assert.deepEqual(struggle.effect_datas.map(e=>e.to_self),[false,true]);
    assert.equal(struggle.effect_datas[1].damage,1);
    const forced = await next('SWITCH',caught.owned_morty_id,lead.owned_morty_id);
    assert.equal(forced.outcome,'CONTINUE');
    assert.deepEqual(forced.turn_datas.map(a=>a.type),['SWITCH']);
    assert.equal((await next('RUN',undefined,caught.owned_morty_id)).outcome,'RUN');
    // Simulate an external reorder during a second catch on the disposable database.
    await pool.execute("UPDATE owned_items SET quantity=1 WHERE player_id=? AND item_id='ItemMortyChip'",[player_id]);
    await call('battle-wild-morty',{wild_morty_id:room.wild_morties[4].wild_morty_id});
    const third = await read('battle:start');
    assert.equal(Object.hasOwn(third,'captureDeck'),false);
    assert.equal(Object.hasOwn(third,'partyRows'),false);
    assert.equal(third.player.active_owned_morty,caught.owned_morty_id);
    const reordered = [caught.owned_morty_id,lead.owned_morty_id];
    await pool.execute('UPDATE decks SET owned_morty_ids=? WHERE player_id=? AND deck_id=?',
        [JSON.stringify(reordered),player_id,initial.active_deck_id]);
    await call('battle/ready',{battle_id:third.battle_id});
    const attempt = {battle_id:third.battle_id,owned_morty_id:caught.owned_morty_id,
        type:'ITEM',move_id:'ItemMortyChip'};
    // Change only the internal row identity and then restore it in the same ready window.
    const [[original]] = await pool.execute('SELECT id FROM owned_morties WHERE player_id=? AND owned_morty_id=?',
        [player_id,caught.owned_morty_id]);
    const setRow = id=>pool.execute('UPDATE owned_morties SET id=? WHERE player_id=? AND owned_morty_id=?',
        [id,player_id,caught.owned_morty_id]);
    await setRow(original.id+100);
    try {
        await post('/session/battle/move',{session_id,...attempt},409);
        const [[item]] = await pool.execute("SELECT quantity FROM owned_items WHERE player_id=? AND item_id='ItemMortyChip'",[player_id]);
        assert.equal(item.quantity,1);
    } finally { await setRow(original.id); }
    await call('battle/move',attempt);
    const storage = await read('battle:turn-result');
    assert.equal(storage.outcome,'CAUGHT');
    const [stored] = storage.player_datas.player.rewards;
    assert.equal(stored.added_to_active_deck,false);
    const fresh = await login();
    assert.notEqual(fresh.session_id,session_id);
    const saved = await post('/session/player-details',{session_id:fresh.session_id});
    assert.deepEqual(saved.owned_morties.find(m=>m.owned_morty_id===caught.owned_morty_id),restored[1]);
    assert.deepEqual(saved.decks.find(d=>d.deck_id===saved.active_deck_id).owned_morty_ids,reordered);
    assert.deepEqual(saved.owned_morties.filter(m=>m.owned_morty_id===stored.owned_morty.owned_morty_id),[stored.owned_morty]);
    console.log('Verified replacement rejection, same-turn retry, storage capture after a deck reorder and reload');
    const fainted = saved.owned_morties.find(m=>m.owned_morty_id===lead.owned_morty_id);
    assert.equal(fainted.hp,0);
    assert.deepEqual(fainted.owned_attacks,exhausted);
    console.log('Verified Struggle recoil, forced switch and persisted fainted lead');
    assert.equal(saved.owned_items.find(i=>i.item_id==='ItemMortyChip')?.quantity??0,0);
    console.log('Verified default schema wild stats, damage, spent AP, forced capture and fresh login');
};

// Stage proximity and one healing item to trigger a counter even when a
// low-level opponent would faint to the first attack.
async function verifyBot(pool,player_id,room,lead,call,read) {
    const [bot] = room.bots;
    const {livePlayerPositions} = require('../lib/world');
    const [x,y] = bot.placement;
    livePlayerPositions.set(player_id,{roomId:room.room_id,x,y});
    await pool.execute('UPDATE owned_morties SET hp=10 WHERE owned_morty_id=? AND player_id=?',
        [lead.owned_morty_id,player_id]);
    await pool.execute("DELETE FROM owned_items WHERE player_id=? AND item_id='ItemSerum'",[player_id]);
    await pool.execute("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemSerum',1)",[player_id]);
    let original;
    for (let round=0;round<2;round++) {
        if (round) {
            const pp = require('../lib/attack-ap.json').AttackCry;
            const moves = [{attack_id:'AttackCry',position:0,pp,pp_stat:pp}];
            await pool.execute('UPDATE owned_morties SET hp=hp_stat,speed_stat=100,attack_stat=NULL,attacks_array=? WHERE player_id=? AND owned_morty_id=?',
                [JSON.stringify(moves),player_id,lead.owned_morty_id]);
        }
        await call('battle-bot',{bot_id:bot.bot_id});
        const {battle_id,opponent} = await read('battle:start');
        assert.equal(opponent.level,bot.level);
        assert.deepEqual([opponent.bot_id,opponent.player_id,opponent.state],[bot.bot_id,bot.bot_id,'BATTLE']);
        assert.deepEqual(opponent.placement.coord,bot.placement);
        assert.deepEqual(opponent.owned_items,[]);
        assert.equal(opponent.owned_morties.length,bot.owned_morties.length);
        for (const [i,m] of opponent.owned_morties.entries()) {
            const preview = bot.owned_morties[i];
            assert.deepEqual([m.morty_id,m.level,m.hp,m.hp_stat],[preview.morty_id,bot.level,preview.hp,preview.hp]);
            assert.deepEqual(m.owned_attacks,require('../lib/wild-combat').learnedAttacks(m.morty_id,m.level));
        }
        const fields = {battle_id,owned_morty_id:lead.owned_morty_id};
        if (!round) {
            original = opponent.owned_morties;
            assert.deepEqual(await call('leave-room',{},409),{success:false});
            assert.deepEqual(await call('join-room',{world_id:'1'},409),{success:false});
            await call('battle/ready',{battle_id});
            await call('battle/move',{...fields,type:'ITEM',move_id:'ItemSerum'});
            const result = await read('battle:turn-result');
            assert.equal(result.battle_id,battle_id);
            const [item,reply] = result.turn_datas;
            assert.equal(item.type,'ITEM');
            const slot = original[0].owned_attacks.find(a=>a.attack_id===reply.attack_id);
            assert.ok(slot);
            assert.deepEqual(reply.attacker_morty_datas[0].owned_attacks,[{attack_id:slot.attack_id,pp:slot.pp-1}]);
        } else {
            assert.deepEqual(opponent.owned_morties,original);
            await call('battle/ready',{battle_id});
            await call('battle/move',{...fields,type:'ATTACK',move_id:'AttackCry'});
            const turn = await read('battle:turn-result');
            const [cry] = turn.turn_datas;
            assert.equal(cry.attack_id,'AttackCry');
            const [effect] = cry.effect_datas;
            assert.deepEqual([effect.type,effect.stat,effect.amount],['Stat','Defence',-1]);
            assert.equal(turn.outcome,'CONTINUE');
        }
        await call('battle/move',{...fields,type:'RUN'});
        assert.equal((await read('battle:turn-result')).outcome,'RUN');
    }
    // Pin the preview to a single learned Slam so the last counter always lands.
    const spawn = require('../lib/world').SpawnedBots.get(room.room_id).find(m=>m.bot_id===bot.bot_id);
    const {level,owned_morties} = spawn;
    spawn.level = 1;
    spawn.owned_morties = [{...bot.owned_morties[0],morty_id:'MortyScruffy',level:1}];
    try {
        await pool.execute('UPDATE owned_morties SET hp=1 WHERE player_id=? AND owned_morty_id=?',
            [player_id,lead.owned_morty_id]);
        await call('battle-bot',{bot_id:bot.bot_id});
        const {battle_id} = await read('battle:start');
        await call('battle/ready',{battle_id});
        await call('battle/move',{battle_id,owned_morty_id:lead.owned_morty_id,type:'ATTACK',move_id:'AttackCry'});
        const defeat = await read('battle:turn-result');
        assert.equal(defeat.battle_id,battle_id);
        assert.equal(defeat.outcome,'LOSE');
        assert.equal(defeat.turn_datas[1].effect_datas[0].defender_morty_datas[0].hp,0);
        const [saved] = (await call('player-details')).owned_morties;
        assert.equal(saved.hp,lead.hp_stat);
        assert.equal(saved.owned_attacks[0].pp,require('../lib/attack-ap.json').AttackCry);
        console.log('Verified original schema bot defeat, knockout frame and full party recovery');
    } finally {
        Object.assign(spawn,{level,owned_morties});
    }
    await pool.execute('UPDATE owned_morties SET attack_stat=? WHERE player_id=? AND owned_morty_id=?',
        [lead.attack_stat,player_id,lead.owned_morty_id]);
    livePlayerPositions.delete(player_id);
    console.log('Verified original schema bot preview, learned counter, spent AP and Cry with missing attack stat');
}
