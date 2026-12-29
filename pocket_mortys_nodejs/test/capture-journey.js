'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream,until} = require('./stream');
const evolutions = require('../lib/evolutions.json');
const {attacks} = require('../lib/single-hits.json');
const env = require('./fixture').setupServer({growth:true,challenges:true});

test('earned chips fund captures, partial absorption and a playable evolution after login',{timeout:120000},async t=>{
    for (let i=1;i<=7;i++) await env.pool.execute(
        'INSERT INTO room_ids(room_id,room_udp_host,room_udp_port,world_id,zone_id) VALUES (?,?,?,?,?)',
        [randomUUID(),'127.0.0.1','13001',String(i),'1']);
    let live,session_id;
    async function post(path,body,expected=200) {
        const res = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
        const data = await res.json();
        assert.equal(res.status,expected,path+' '+(data.error?.code??data.error??''));
        return data;
    }
    const call = (path,fields={},status)=>post('session/'+path,{session_id,...fields},status);
    const {secret} = await post('user/register',{username:'Collector',player_avatar_ids:['AvatarRickDefault']});
    async function read(name) {
        await until(()=>live.messages.some(([key])=>key===name));
        // This journey consumes frames in server order, including room snapshots before replacements.
        const index = live.messages.findIndex(([key])=>key===name);
        return live.messages.splice(0,index+1).at(-1)[1];
    }
    async function login() {
        const {session_url} = await post('user/login',{secret,consent_identifier:randomUUID()});
        const url = new URL(session_url);
        live = await openStream(env,t,url.pathname+url.search);
        const next = await read('session:start');
        assert.ok(next.session_id && next.session_id!==session_id);
        session_id = next.session_id;
        return call('player-details');
    }
    const initial = await login();
    const {player_id} = initial;
    const chip = 'ItemMortyChip';
    const stock = (p,id)=>p.owned_items.find(i=>i.item_id===id)?.quantity??0;
    assert.deepEqual([initial.coins,stock(initial,chip),initial.owned_morties.length],[0,1,1]);
    const join = world_id=>call('join-room',{world_id});
    const position = ([x,y])=>env.world.livePlayerPositions.set(player_id,{x,y});
    const rooms = [];
    for (let i=1;i<=7;i++) rooms.push(await join(String(i)));
    const wild = rooms.flatMap(room=>room.wild_morties.map(m=>({...m,world:room.world_id})));
    const groups = Object.groupBy(wild,m=>m.morty_id);
    const options = Object.entries(groups).filter(([id,group])=>{
        const need = evolutions[id]?.[0];
        return need>=2 && need<=3 && group.length>need &&
            require('../lib/growth.json')[id].learnset.some(a=>a.level<=5 && attacks[a.attack_id]);
    });
    assert.ok(options.length,'No compatible family among the 56 room spawns');
    const [species,group] = options.sort((a,b)=>b[1].length-a[1].length)[0];
    const [points,destination] = evolutions[species];
    let coins=0,chips=1,pickups=0,purchased=0,spent=0;
    const ingredients = ['ItemBattery','ItemTurbulentJuiceTube','ItemCircuitBoard','ItemTinCan'];
    async function supplies(world,craft=false) {
        const room = await join(world);
        let next = room.pickups[0];
        const found = new Set();
        live.messages.length=0;
        while (coins<500 || (craft && found.size<ingredients.length)) {
            assert.ok(++pickups<=1000,'Pickup budget exceeded');
            position(next.placement);
            const receipt = await call('collect-pickup',{pickup_id:next.pickup_id});
            for (const r of receipt.contents) {
                if (r.type==='COIN') coins+=r.amount_received;
                if (r.item_id===chip) chips+=r.amount_received;
                if (ingredients.includes(r.item_id)) found.add(r.item_id);
            }
            assert.equal((await read('room:pickup-removed')).pickup_id,next.pickup_id);
            next = await read('room:pickup-added');
        }
        if (craft) {
            await call('recipe/use',{recipe_id:'RecipeSuperchargedBattery'});
            const made = await call('recipe/use',{recipe_id:'RecipeMortyChip'});
            assert.equal(made.result.quantity,++chips);
        }
        if (chips<10) {
            const bought = await call('buy-item',{item_id:chip});
            purchased++;
            coins-=500;
            assert.deepEqual([bought.coins,bought.result.quantity],[coins,++chips]);
        }
    }
    await supplies(group[0].world,true);
    async function encounter(target) {
        position(target.placement);
        await call('battle-wild-morty',{wild_morty_id:target.wild_morty_id});
        const {battle_id,player,opponent} = await read('battle:start');
        assert.equal(opponent.owned_morties[0].morty_id,target.morty_id);
        return {battle_id,owned_morty_id:player.active_owned_morty};
    }
    async function play(battle,type,move_id) {
        await call('battle/ready',{battle_id:battle.battle_id});
        await call('battle/move',{...battle,type,move_id});
        const turn = await read('battle:turn-result');
        assert.equal(turn.battle_id,battle.battle_id);
        return turn;
    }
    const caught = [];
    for (const target of group.slice(0,points+1)) {
        await join(target.world);
        for (;;) {
            if (!chips) await supplies(target.world);
            await call('heal');
            const battle = await encounter(target);
            const turn = await play(battle,'ITEM',chip);
            spent++;
            const delta = turn.player_datas.player;
            assert.deepEqual(delta.owned_items,[{item_id:chip,quantity:--chips}]);
            if (turn.outcome==='CONTINUE') {
                assert.equal((await play(battle,'RUN')).outcome,'RUN');
                continue;
            }
            if (turn.outcome==='LOSE') continue;
            assert.equal(turn.outcome,'CAUGHT');
            const grant = delta.rewards[0].owned_morty;
            assert.equal(grant.morty_id,species);
            caught.push(grant);
            await call('battle/move',{...battle,type:'ITEM',move_id:chip},404);
            break;
        }
    }
    const [target,first,...rest] = caught.map(m=>m.owned_morty_id);
    assert.equal(new Set([target,first,...rest]).size,points+1);
    await call('deck/edit',{deck_id:1,owned_morty_ids:[target,first,...rest]});
    await call('deck/set-active',{deck_id:1});
    const absorb = (ids,status)=>call('owned_morties/absorb',{owned_morty_id:target,absorb_owned_morty_ids:ids},status);
    assert.deepEqual((await absorb([first])).modified,{owned_morty_id:target,evolution_points:1});
    const {created,removed} = await absorb(rest);
    assert.deepEqual(removed,[...rest,target]);
    assert.equal(created.morty_id,destination);
    assert.deepEqual(created.owned_attacks,caught[0].owned_attacks);
    await absorb(rest,404);
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
    const saved = await login();
    assert.deepEqual([saved.coins,stock(saved,chip),saved.owned_morties.length],[coins,chips,2]);
    assert.equal(saved.active_deck_id,1);
    assert.deepEqual(saved.decks.find(d=>d.deck_id===1).owned_morty_ids,[created.owned_morty_id]);
    assert.deepEqual(saved.owned_morties.find(m=>m.owned_morty_id===created.owned_morty_id),created);
    const move = created.owned_attacks.find(a=>attacks[a.attack_id]);
    const room = await join('1');
    let snapshot;
    for (let i=0;i<24 && !snapshot;i++) {
        await call('heal');
        const battle = await encounter(room.wild_morties[i%room.wild_morties.length]);
        assert.equal(battle.owned_morty_id,created.owned_morty_id);
        for (let n=0;n<=move.pp_stat;n++) {
            const turn = n===move.pp_stat ? await play(battle,'RUN') : await play(battle,'ATTACK',move.attack_id);
            if (turn.outcome==='CONTINUE') continue;
            if (turn.outcome==='WIN') {
                const [award] = turn.player_datas.player.xp_datas;
                snapshot = award.owned_morty_datas.at(-1);
                assert.ok(award.xp_earned>0);
                assert.equal(snapshot.xp,created.xp+award.xp_earned);
                assert.equal(snapshot.owned_morty_id,created.owned_morty_id);
                await call('battle/move',{...battle,type:'ATTACK',move_id:move.attack_id},404);
            } else assert.ok(['LOSE','RUN'].includes(turn.outcome));
            break;
        }
    }
    assert.ok(snapshot,'No wild victory with the inherited attack');
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
    const final = await login();
    assert.deepEqual(final.owned_morties.find(m=>m.owned_morty_id===created.owned_morty_id),snapshot);
    assert.deepEqual([final.coins,stock(final,chip),final.xp],[coins,chips,0]);
    const [[row]] = await env.pool.execute("SELECT COUNT(*) AS captures FROM wild_encounters WHERE outcome='CAUGHT'");
    assert.equal(row.captures,caught.length);
    console.log({species,destination,pickups,purchased,spent,captures:caught.length,xp:snapshot.xp});
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
});
