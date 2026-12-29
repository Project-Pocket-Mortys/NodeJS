'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const {generate,learnedAttacks} = require('../lib/wild-combat');
const growth = require('../lib/growth');
const catalog = require('../lib/growth.json');
const maxima = require('../lib/attack-ap.json');
const rules = require('../lib/evolutions.json');
const store = require('../lib/store-morty');
const env = setupServer({growth:true});

// Choose a real unlock that the prior species does not already have equipped.
// Prefer a full loadout so accepting the unlock displaces an existing move.
function unlock(source,destination) {
    return catalog[destination].learnset.filter(m=>m.level>=6).sort((a,b)=>b.level-a.level)
        .find(m=>!learnedAttacks(source,m.level-1).some(slot=>slot.attack_id===m.attack_id));
}

test('every evolution can earn wild XP, learn a destination move and preserve spent AP',async ()=>{
    const session_id=randomUUID(),player_id=randomUUID(),room='evolution';
    const sql=async (query,args=[])=> (await env.pool.query(query,args))[0];
    const call=async (path,fields,source,status=200)=>{
        const res=await fetch(env.origin+'/session/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...fields})});
        const body=await res.json();
        assert.equal(res.status,status,source+' '+path+' '+JSON.stringify(body.error));
        return body;
    };
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await sql("INSERT INTO users(secret,session_id,player_id,room_id,state,active_deck_id,decks_owned) VALUES ('fixture',?,?,?,'WORLD',0,1)",
        [session_id,player_id,room]);
    await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,0,'[]')",[player_id]);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',0)",[player_id]);
    const messages=[];
    env.world.activeSseConnections.set(player_id,(name,data)=>messages.push([name,JSON.parse(data)]));
    let restored=0,restricted=0;
    for (const [source,[limit,destination]] of Object.entries(rules)) {
        const move=unlock(source,destination);
        assert.ok(move,source);
        const level=move.level-1;
        const inputs=growth.initial(source,()=>12);
        const fighter=generate(source,'Normal',level,inputs);
        fighter.xp=move.level**3-1;
        fighter.evolution_points=limit-1;
        fighter.hp-=2;
        for (const slot of fighter.owned_attacks) slot.pp=0;
        const target=await store(env.pool,{player_id},fighter,inputs);
        const donor=await store(env.pool,{player_id},generate(source,'Normal',5,inputs),inputs);
        const old=target.row.owned_morty_id;
        await sql('UPDATE owned_items SET quantity=1 WHERE player_id=?',[player_id]);
        await sql('UPDATE decks SET owned_morty_ids=? WHERE player_id=?',[JSON.stringify([old]),player_id]);
        const {created,decks}=await call('owned_morties/absorb',{owned_morty_id:old,
            absorb_owned_morty_ids:[donor.row.owned_morty_id]},source);
        const owned_morty_id=created.owned_morty_id;
        assert.deepEqual(decks[0].owned_morty_ids,[owned_morty_id],source);
        assert.deepEqual(created.owned_attacks,fighter.owned_attacks,source);
        const wild_morty_id=randomUUID();
        env.world.SpawnedMorties.set(room,[{wild_morty_id,state:'WORLD',morty_id:'MortyDefault',placement:[1,2]}]);
        messages.length=0;
        await call('battle-wild-morty',{wild_morty_id},source);
        const start=messages.find(([name])=>name==='battle:start')[1];
        const {battle_id}=start;
        assert.equal(start.player.active_owned_morty,owned_morty_id,source);
        await call('battle/ready',{battle_id},source);
        await call('battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMrMeeseek'},source);
        const [turn]=messages.filter(([name])=>name==='battle:turn-result').map(([,data])=>data);
        assert.deepEqual([turn.battle_id,turn.outcome],[battle_id,'WIN'],source);
        const {xp_datas,attacks_to_learn}=turn.player_datas.player;
        const earned=Math.floor(50*level/7);
        assert.equal(xp_datas[0].xp_earned,earned,source);
        const snapshot=xp_datas[0].owned_morty_datas.at(-1);
        assert.deepEqual([snapshot.morty_id,snapshot.level,snapshot.xp,snapshot.hp_stat-snapshot.hp],
            [destination,move.level,fighter.xp+earned,2],source);
        assert.deepEqual(snapshot.owned_attacks,fighter.owned_attacks,source);
        assert.equal(attacks_to_learn[0].owned_morty_id,owned_morty_id,source);
        assert.ok(attacks_to_learn[0].attacks_available.some(m=>m.attack_id===move.attack_id),source);
        const slots=fighter.owned_attacks.slice();
        const displaced=slots.pop();
        const next={attack_id:move.attack_id,position:displaced.position,pp:maxima[move.attack_id],pp_stat:maxima[move.attack_id]};
        const expected=[...slots,next];
        const edit=(moves,status)=>call('owned_morties/learn-attacks',{owned_morties:[{owned_morty_id,
            attack_ids:moves.map(m=>m.attack_id)}]},source,status);
        const result=await edit(expected);
        assert.deepEqual(result.owned_morties[0],{...snapshot,owned_attacks:expected},source);
        const [saved]=await sql('SELECT * FROM owned_morties WHERE id=?',[target.id]);
        assert.deepEqual(JSON.parse(saved.attacks_array),expected,source);
        assert.deepEqual([saved.owned_morty_id,saved.morty_id,saved.level,saved.xp,saved.xp_lower,saved.xp_upper],
            [owned_morty_id,destination,move.level,fighter.xp+earned,move.level**3,(move.level+1)**3],source);
        assert.deepEqual(await growth.read(env.pool,saved),{ivs:inputs.ivs,evs:catalog.MortyDefault.base},source);
        assert.deepEqual(await sql('SELECT attack_id,pp FROM morty_attack_ap WHERE owned_row_id=?',[target.id]),
            [{attack_id:displaced.attack_id,pp:0}],source);
        if (catalog[destination].learnset.some(m=>m.attack_id===displaced.attack_id && m.level<=move.level)) {
            assert.deepEqual((await edit(fighter.owned_attacks)).owned_morties[0].owned_attacks,fighter.owned_attacks,source);
            restored++;
        } else {
            await edit(fighter.owned_attacks,409);
            const [unchanged]=await sql('SELECT attacks_array FROM owned_morties WHERE id=?',[target.id]);
            assert.deepEqual(JSON.parse(unchanged.attacks_array),expected,source);
            assert.deepEqual(await sql('SELECT attack_id,pp FROM morty_attack_ap WHERE owned_row_id=?',[target.id]),
                [{attack_id:displaced.attack_id,pp:0}],source);
            restricted++;
        }
    }
    assert.deepEqual({restored,restricted},{restored:189,restricted:2});
    const [awards]=await sql('SELECT COUNT(*) AS n,COUNT(DISTINCT owned_row_id) AS fighters FROM wild_xp_awards');
    assert.deepEqual(awards,{n:191,fighters:191});
});
