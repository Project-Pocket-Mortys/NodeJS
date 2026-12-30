'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const {restore} = require('../lib/items');
const env = setupServer();
const owner = randomUUID(), session = randomUUID(), target = randomUUID(), foreign = randomUUID();
const sql = async (stmt,args=[]) => (await env.pool.execute(stmt,args))[0];
const use = async (item_id,fields={}) => {
    const response = await fetch(env.origin+'/session/use-item',{method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:session,owned_morty_id:target,item_id,...fields})});
    return {status:response.status,body:await response.json()};
};
const give = (item,amount=1) => sql('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,?)',[owner,item,amount]);
const balance = async item => (await sql('SELECT quantity FROM owned_items WHERE item_id=?',[item]))[0].quantity;
const load = async () => (await sql('SELECT * FROM owned_morties WHERE owned_morty_id=?',[target]))[0];
beforeEach(async () => {
    env.battles.clear();
    for (const table of ['owned_items','owned_morties','users']) await sql('DELETE FROM '+table);
    await sql("INSERT INTO users(secret,session_id,player_id,state) VALUES ('fixture',?,?,'WORLD')",[session,owner]);
    const attacks = [{attack_id:'AttackOutburst',position:2,pp:1,pp_stat:12}];
    for (const [player,id] of [[owner,target],[randomUUID(),foreign]]) {
        await sql('INSERT INTO owned_morties (owned_morty_id,player_id,morty_id,level,hp,hp_stat,variant,attacks_array) '+
            "VALUES (?,?,'MortyDefault',5,3,21,'Normal',?)",[id,player,JSON.stringify(attacks)]);
    }
});

test('world item use serializes last stock and returns the resulting stack including zero',async () => {
    await give('ItemSerum');
    const results = await Promise.all([use('ItemSerum'),use('ItemSerum')]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const {body} = results.find(r=>r.status===200);
    assert.deepEqual(body.owned_items,[{item_id:'ItemSerum',quantity:0}]);
    assert.equal(body.is_success,true);
    assert.equal(body.effect_value,18);
    assert.equal(body.owned_morties[0].hp,21);
    assert.equal((await load()).hp,21);
    assert.equal(await balance('ItemSerum'),0);
    await sql('UPDATE owned_items SET quantity=2');
    assert.equal((await use('ItemSerum')).status,409);
    assert.equal(await balance('ItemSerum'),2);
});

test('MortyPad spends one purchased Plutonic Rock and reloads odd and even AP',async ()=>{
    const item_id='ItemPlutonicRock';
    const post=async (route,fields={})=>{
        const response=await fetch(env.origin+'/session/'+route,{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id:session,...fields})});
        assert.equal(response.status,200);
        return response.json();
    };
    await give(item_id,0);
    await sql("UPDATE users SET state='OCCUPIED',coins=34000,coupons=144,level=17");
    const attacks=[{attack_id:'AttackUnleash',position:0,pp:0,pp_stat:5},
        {attack_id:'AttackOutburst',position:1,pp:1,pp_stat:12}];
    await sql('UPDATE owned_morties SET level=100,hp=236,hp_stat=236,attacks_array=? WHERE owned_morty_id=?',
        [JSON.stringify(attacks),target]);
    const paid=await post('buy-item',{item_id});
    assert.deepEqual([paid.coins,paid.coupons,paid.result.quantity],[33800,144,1]);
    const expected=[{...attacks[0],pp:2},{...attacks[1],pp:7}];
    const used=await use(item_id);
    assert.equal(used.status,200);
    assert.equal(used.body.effect_value,50);
    assert.deepEqual(used.body.owned_items,[{item_id,quantity:0}]);
    assert.deepEqual(used.body.owned_morties[0].owned_attacks,expected);
    assert.equal((await use(item_id)).status,409);
    const profile=await post('player-details');
    assert.deepEqual([profile.coins,profile.coupons],[33800,144]);
    assert.equal(profile.owned_items.find(m=>m.item_id===item_id)?.quantity??0,0);
    const member=profile.owned_morties.find(m=>m.owned_morty_id===target);
    assert.equal(member.hp,236);
    assert.deepEqual(member.owned_attacks,expected);
    assert.equal(await balance(item_id),0);
});

test('MortyPad restoratives work while occupied after a retreat but never during combat',async ()=>{
    await give('ItemSerum');
    const state=async state=>{
        const response=await fetch(env.origin+'/session/state',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id:session,state})});
        assert.equal(response.status,200);
    };
    await state('BATTLE');
    assert.equal((await use('ItemSerum')).status,409);
    await state('OCCUPIED');
    env.battles.set('hunt',{player_id:owner,state:'ACTIVE'});
    assert.equal((await use('ItemSerum')).status,409);
    env.battles.clear();
    assert.equal((await use('ItemSerum',{owned_morty_id:foreign})).status,404);
    assert.equal(await balance('ItemSerum'),1);
    const result=await use('ItemSerum');
    assert.equal(result.status,200);
    assert.equal(result.body.effect_value,18);
    assert.equal((await load()).hp,21);
    assert.equal(await balance('ItemSerum'),0);
    assert.equal((await use('ItemSerum')).status,409);
});

test('world items reject invalid sessions, foreign ownership, battles and duplicate stacks',async () => {
    await give('ItemSerum');
    assert.equal((await use('ItemSerum',{session_id:randomUUID()})).status,401);
    assert.equal((await use('ItemSerum',{owned_morty_id:foreign})).status,404);
    assert.equal((await use('ItemMrMeeseek')).status,400);
    env.battles.set('shared',{opponent:{player_id:owner},state:'ACTIVE'});
    assert.equal((await use('ItemSerum')).status,409);
    env.battles.clear();
    assert.equal(await balance('ItemSerum'),1);
    await give('ItemSerum');
    assert.equal((await use('ItemSerum')).status,409);
    assert.equal((await load()).hp,3);
});
test('revive and AP rocks round down, preserve slot gaps and reject no-effect uses',async () => {
    await give('ItemHalzinger',2);
    await give('ItemPlutonicRock',3);
    await sql('UPDATE owned_morties SET hp=0');
    assert.equal((await use('ItemPlutonicRock')).status,409);
    assert.equal((await use('ItemHalzinger')).body.effect_value,50);
    assert.equal((await load()).hp,10);
    assert.equal((await use('ItemHalzinger')).status,409);
    assert.equal(await balance('ItemHalzinger'),1);
    assert.equal((await use('ItemPlutonicRock')).body.effect_value,50);
    assert.deepEqual(JSON.parse((await load()).attacks_array),[{attack_id:'AttackOutburst',position:2,pp:7,pp_stat:12}]);
    assert.equal((await use('ItemPlutonicRock')).status,200);
    assert.equal((await use('ItemPlutonicRock')).status,409);
    assert.equal(await balance('ItemPlutonicRock'),1);
    const single = {hp:0,hp_stat:1};
    restore('ItemHalzinger',single);
    assert.equal(single.hp,1);
    assert.throws(()=>restore('ItemPlutonicRock',{...single,owned_attacks:[
        {attack_id:'AttackAntiMatterBomb',position:1,pp:0,pp_stat:1}]}),/FAILED/);
});
test('late target failure rolls back item debit',async () => {
    await give('ItemGreatSerum');
    await sql("CREATE TRIGGER fail_heal BEFORE UPDATE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await use('ItemGreatSerum')).status,500);
        assert.equal(await balance('ItemGreatSerum'),1);
        assert.equal((await load()).hp,3);
    } finally { await sql('DROP TRIGGER fail_heal'); }
    assert.equal((await use('ItemGreatSerum')).status,200);
});
test('fixed restoratives, full recover and single cures preserve unrelated state',() => {
    for (const [item,amount] of Object.entries({ItemSerum:20,ItemGreatSerum:50,ItemSensationalSerum:200,
        ItemPureSerum:299,ItemEasterEgg:30,ItemPumpkin:30,ItemSpicyBBQPizza:200,ItemBreakfastMedley:200})) {
        const m = {hp:1,hp_stat:300};
        assert.equal(restore(item,m),amount);
        assert.equal(m.hp,amount+1);
    }
    const m = {hp:30,hp_stat:30,is_poisoned:true,is_paralysed:true};
    restore('ItemPoisonCure',m);
    assert.equal(m.is_paralysed,true);
    assert.throws(()=>restore('ItemPoisonCure',m),/FAILED/);
    restore('ItemFullRecover',m);
    assert.deepEqual(m,{hp:30,hp_stat:30,is_poisoned:false,is_paralysed:false});
    assert.throws(()=>restore('ItemFullRecover',m),/FAILED/);
});

test('odd AP floors per slot, stale maxima repair only with gain and malformed data cannot debit',async () => {
    await give('ItemPlutonicRock',2);
    const slot = {attack_id:'AttackNoEscape',position:1,pp:1,pp_stat:2};
    const write = data => sql('UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id=?',[data,target]);
    for (const raw of ['{','[]',JSON.stringify([{...slot,pp:'1extra'}]),JSON.stringify([slot,slot]),
        JSON.stringify([{...slot,pp:7}]),JSON.stringify([{...slot,pp:8}]),JSON.stringify([{...slot,attack_id:'missing'}])]) {
        await write(raw);
        assert.equal((await use('ItemPlutonicRock')).status,409);
        assert.equal(await balance('ItemPlutonicRock'),2);
        assert.equal((await load()).attacks_array,raw);
    }
    await write(JSON.stringify([slot]));
    assert.equal((await use('ItemPlutonicRock')).status,200);
    assert.deepEqual(JSON.parse((await load()).attacks_array),[{...slot,pp:4,pp_stat:7}]);
    assert.equal(await balance('ItemPlutonicRock'),1);
});

test('legacy rock respects sparse slots and rejects collisions with inferred positions',async()=>{
    await give('ItemPlutonicRock',2);
    const first={attack_id:'AttackOutburst',position:3,pp:0,pp_stat:12};
    const second={attack_id:'AttackNoEscape',pp:0,pp_stat:7};
    const write=position=>sql('UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id=?',
        [JSON.stringify([{...first,position},second]),target]);
    await write(1);
    const before=await load();
    assert.equal((await use('ItemPlutonicRock')).status,409);
    assert.deepEqual(await load(),before);
    assert.equal(await balance('ItemPlutonicRock'),2);
    await write(3);
    const response=await use('ItemPlutonicRock');
    assert.equal(response.status,200);
    const expected=[{...first,pp:6},{...second,position:1,pp:3}];
    assert.deepEqual(response.body.owned_morties[0].owned_attacks,expected);
    assert.deepEqual(JSON.parse((await load()).attacks_array),expected);
    assert.equal(await balance('ItemPlutonicRock'),1);
});
