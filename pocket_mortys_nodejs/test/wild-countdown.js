'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setTimeout:delay} = require('node:timers/promises');
const {stream,until} = require('./stream');
const env = require('./fixture').setupServer();

test('default wild selection expires naturally on two live streams',{timeout:60000},async t=>{
    const session_id = randomUUID(), neighbor = randomUUID();
    const sql = async (q,args=[]) => (await env.pool.query(q,args))[0];
    await sql("INSERT INTO users(secret,session_id,player_id,room_id,state,active_deck_id) VALUES "+
        "('one',?,'p','field','WORLD',0),('two',?,'q','field','WORLD',0)",[session_id,neighbor]);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('field','1','1')");
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
        "VALUES ('p','lead','MortyDefault',5,20,20,?)",[JSON.stringify([
            {attack_id:'AttackOutburst',position:0,pp:2,pp_stat:12}
        ])]);
    await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES ('p',0,?)",[JSON.stringify(['lead'])]);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemMortyChip',2)");
    const spawn = {state:'WORLD',wild_morty_id:'wild',morty_id:'MortyScruffy',is_shiny:'Normal',placement:[1,1]};
    env.world.SpawnedMorties.set('field',[spawn]);
    const owner = await stream(env,t,session_id), other = await stream(env,t,neighbor);
    const post = async (path,body)=>{
        const response = await fetch(env.origin+'/session/'+path,{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id,...body})});
        assert.equal(response.status,200);
    };
    const snapshot = ()=>Promise.all(['owned_items','owned_morties','decks'].map(table=>sql('SELECT * FROM '+table)));
    const before = await snapshot();
    await post('battle-wild-morty',{wild_morty_id:'wild'});
    const frame = name=>owner.messages.find(([key])=>key===name)?.[1];
    await until(()=>frame('battle:start'));
    const {battle_id,player} = frame('battle:start');
    assert.equal(player._meta,undefined);
    const start = Date.now();
    await post('battle/ready',{battle_id});
    await until(()=>frame('battle:move-timer-started'));
    assert.deepEqual(frame('battle:move-timer-started'),{battle_id,timeout:30});
    while (!frame('battle:turn-result') && Date.now()-start<45000) await delay(50);
    assert.ok(Date.now()-start>=30000);
    assert.equal(frame('battle:turn-result')?.outcome,'ABANDONED');
    assert.deepEqual(owner.messages.filter(([key])=>key.startsWith('battle:')).map(([key])=>key),
        ['battle:start','battle:move-timer-started','battle:turn-result']);
    await until(()=>other.messages.some(([key,data])=>key==='room:wild-morty-state-changed' &&
        data.wild_morty_id==='wild' && data.state==='WORLD'));
    assert.ok(!other.messages.some(([key])=>key.startsWith('battle:')));
    assert.equal(env.battles.size,0);
    assert.equal(spawn.state,'WORLD');
    assert.deepEqual(await snapshot(),before);
    await owner.close();
    await other.close();
});
