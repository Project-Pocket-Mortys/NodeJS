'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {stream,until} = require('./stream');
const {periods} = require('../lib/challenges');
const fixture = require('../tools/gacha-fixture');
let draw;
const env = require('./fixture').setupServer({growth:true,challenges:true,beforeLoad(){
    require('../lib/runtime').gachaDraw = (...args)=>draw(...args);
}});
const sql = async (...args)=>(await env.pool.query(...args))[0];
let session_id,player_id;
async function post(path,body={},status=200) {
    const response = await fetch(env.origin+'/session/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...body})});
    const value = await response.json();
    if (status===null) return {status:response.status,value};
    assert.equal(response.status,status,path+' '+JSON.stringify(value.error));
    return value;
}
const pull = (number,status)=>post('gacha',{gacha_id:'GachaMPProduct'+number,player_id:'other',
    cost:0,level:100,item_id:'ItemMortyChip',coupons:999},status);
const profile = ()=>post('player-details');
beforeEach(async ()=>{
    draw = fixture.draw;
    env.battles.clear();
    for (const name of ['decks','morty_growth','owned_morties','owned_items','mortydex','users']) await sql('DELETE FROM '+name);
    session_id=randomUUID();
    player_id=randomUUID();
    const user = await sql("INSERT INTO users(secret,session_id,player_id,state,coupons,morty_slots) VALUES ('local',?,?,'WORLD',40,350)",
        [session_id,player_id]);
    const [{now}] = await sql('SELECT UNIX_TIMESTAMP() AS now');
    await sql('INSERT INTO challenge_assignments SET ?',{user_id:user.insertId,challenge_id:randomUUID(),is_daily:0,
        ends_at:periods(now).weekly,template_id:'ChallengeSpendPremium40',
        ...require('../lib/challenge-boards.json').weekly.templates.ChallengeSpendPremium40});
});
test('advertised coupon packs preserve Node prices, quantities and level range',async ()=>{
    const info = await post('gacha-info');
    assert.deepEqual(info.gacha.map(p=>[p.gacha_id,p.cost,p.level]),[
        ['GachaMPProduct1',5,[32,34]],['GachaMPProduct2',15,[32,34]],['GachaMPProduct3',40,[32,34]]]);
    assert.deepEqual(info.drop_rates,[80,12,6,2]);
    assert.equal(info.gacha_promo.gacha_promo_content.length,5);
    assert.equal(info.gacha_promo.period[1]-info.gacha_promo.period[0],604800);
});
for (const [number,cost,items,morties] of [[1,5,1,3],[2,15,4,7],[3,40,10,10]]) {
    test('isolated pack '+number+' returns all stored grants with one coupon debit',async ()=>{
        const response = await pull(number);
        assert.deepEqual(Object.keys(response).sort(),['coupons','result']);
        assert.equal(response.coupons,40-cost);
        assert.equal(response.result.length,items+morties);
        for (let i=0;i<items;i++) assert.deepEqual(response.result[i],
            {type:'ITEM',item_id:'ItemPureSerum',amount:1,amount_received:1,quantity:i+1});
        const saved = await profile();
        assert.equal(saved.coupons,40-cost);
        assert.equal(saved.owned_morties.length,morties);
        for (const reward of response.result.slice(items)) {
            assert.equal(reward.type,'MORTY');
            assert.equal(reward.amount,1);
            assert.equal(reward.amount_received,1);
            assert.equal(reward.added_to_active_deck,false);
            assert.equal(reward.level,32);
            assert.equal(reward.owned_morty.xp,32**3);
            assert.ok(reward.owned_morty.owned_attacks.length);
            assert.deepEqual(saved.owned_morties.find(m=>m.owned_morty_id===reward.owned_morty.owned_morty_id),reward.owned_morty);
        }
        assert.equal((await sql('SELECT * FROM morty_growth')).length,morties);
        assert.equal((await sql("SELECT * FROM mortydex WHERE caught='true'")).length,
            new Set(saved.owned_morties.map(m=>m.morty_id)).size);
        assert.deepEqual(await sql('SELECT progress FROM challenge_assignments WHERE is_daily=0'),[{progress:cost}]);
    });
}
test('invalid requests, active battle, insufficient coupons, full storage and late stack overflow preserve all writes',async ()=>{
    await post('gacha',{session_id:'invalid',gacha_id:'GachaMPProduct1'},401);
    await post('gacha',{gacha_id:'bad'},409);
    env.battles.set('active',{player_id,state:'ACTIVE'});
    await pull(1,409);
    draw = fixture.draw;
    env.battles.clear();
    await sql('UPDATE users SET coupons=4');
    assert.equal((await pull(1,409)).error.code,'INSUFFICIENT_COUPONS');
    await sql('UPDATE users SET coupons=40,morty_slots=2');
    await pull(1,409);
    await sql('UPDATE users SET morty_slots=350');
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemPureSerum',1)",[player_id]);
    await pull(3,409);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1}]);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:40}]);
    assert.deepEqual(await sql('SELECT progress FROM challenge_assignments'),[{progress:0}]);
    for (const table of ['owned_morties','mortydex','morty_growth','collection_receipts'])
        assert.deepEqual(await sql('SELECT * FROM '+table),[]);
});
test('competing pack requests can spend the last 40 coupons once and notify only the owner',async t=>{
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('store','1','1')");
    await sql("UPDATE users SET room_id='store'");
    const live = await stream(env,t,session_id);
    const foreign = [];
    env.world.activeSseConnections.set('other',name=>foreign.push(name));
    const results = await Promise.all([pull(3,null),pull(3,null)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.equal(results.find(r=>r.status===409).value.error.code,'INSUFFICIENT_COUPONS');
    await until(()=>live.messages.some(([key])=>key==='challenge:complete'));
    assert.equal(live.messages.filter(([key])=>key==='challenge:complete').length,1);
    assert.deepEqual(foreign,[]);
    assert.deepEqual(await sql('SELECT operation FROM collection_receipts'),[{operation:'gacha'}]);
    assert.equal((await profile()).owned_morties.length,10);
    await live.close();
});
for (const saved of [true,false]) test('pack receipt after interrupted commit '+saved,async t=>{
    require('./commit-fault')(t,saved);
    await pull(1,saved?200:500);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:saved?35:40}]);
    assert.equal((await sql('SELECT * FROM owned_morties')).length,saved?3:0);
    assert.equal((await sql('SELECT * FROM collection_receipts')).length,saved?1:0);
});

test('receipt upgrade retains crafting history and a late challenge failure rolls back all pack writes',async ()=>{
    const migrate = async file=>sql(require('node:fs').readFileSync(require.resolve('../migrations/'+file),'utf8'));
    await migrate('023-inventory-receipts.sql');
    await sql("INSERT INTO collection_receipts(receipt_id,user_id,operation) SELECT UUID(),id,'craft' FROM users");
    await migrate('026-gacha-receipts.sql');
    await migrate('026-gacha-receipts.sql');
    await sql("CREATE TRIGGER reject_progress BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { await pull(2,500); } finally { await sql('DROP TRIGGER reject_progress'); }
    assert.deepEqual(await sql('SELECT operation FROM collection_receipts'),[{operation:'craft'}]);
    for (const table of ['owned_morties','owned_items','mortydex','morty_growth'])
        assert.deepEqual(await sql('SELECT * FROM '+table),[]);
    assert.deepEqual(await sql('SELECT coupons FROM users'),[{coupons:40}]);
    assert.equal((await pull(2)).coupons,25);
});

test('four equal pack rewards can evolve once while retaining the selected growth values',async ()=>{
    const {result} = await pull(3);
    const agents = result.filter(r=>r.morty_id==='MortyAgent').map(r=>r.owned_morty.owned_morty_id);
    assert.equal(new Set(agents).size,4);
    const [target,...donors] = agents;
    const read = id=>sql('SELECT g.ivs,g.evs FROM morty_growth g JOIN owned_morties m ON m.id=g.owned_row_id WHERE m.owned_morty_id=?',[id]);
    const inputs = await read(target);
    assert.equal(inputs.length,1);
    await sql('UPDATE users SET active_deck_id=0,decks_owned=1 WHERE player_id=?',[player_id]);
    await sql('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,0,?)',[player_id,JSON.stringify([target])]);
    const request = {owned_morty_id:target,absorb_owned_morty_ids:donors};
    const {created,removed} = await post('owned_morties/absorb',request);
    assert.equal(created.morty_id,'MortySpy');
    assert.equal(created.xp,32**3);
    assert.deepEqual(new Set(removed),new Set(agents));
    await post('owned_morties/absorb',request,404);
    const saved = await profile();
    assert.equal(saved.coupons,0);
    assert.equal(saved.owned_morties.length,7);
    assert.ok(saved.owned_morties.every(m=>!agents.includes(m.owned_morty_id)));
    assert.deepEqual(saved.decks[0].owned_morty_ids,[created.owned_morty_id]);
    assert.deepEqual(saved.owned_morties.find(m=>m.owned_morty_id===created.owned_morty_id),created);
    assert.deepEqual(await read(created.owned_morty_id),inputs);
    assert.equal((await sql('SELECT * FROM morty_growth')).length,7);
});

test('failed third pack preserves earlier awards and weekly spend until all Serum slots fit',async ()=>{
    await sql('UPDATE users SET coupons=60');
    const [{challenge_id}]=await sql("SELECT challenge_id FROM challenge_assignments WHERE tag='SpendPremium'");
    const progress=async ()=>(await sql('SELECT progress FROM challenge_assignments WHERE challenge_id=?',[challenge_id]))[0].progress;
    const receipts=async ()=>(await sql("SELECT COUNT(*) AS n FROM collection_receipts WHERE operation='gacha'"))[0].n;
    await pull(1);
    await pull(2);
    const prior=await profile();
    assert.equal(prior.coupons,40);
    assert.equal(prior.owned_morties.length,10);
    assert.equal(await progress(),20);
    const claim=async status=>post('challenge/claim-reward',{challenge_id},status);
    const serum='ItemPureSerum';
    for (let remaining=5;remaining>0;remaining--) {
        const before=await profile();
        assert.equal(before.owned_items.find(item=>item.item_id===serum).quantity,remaining);
        await pull(3,409);
        const after=await profile();
        assert.equal(after.coupons,40);
        assert.deepEqual(after.owned_items,before.owned_items);
        assert.deepEqual(after.owned_morties,before.owned_morties);
        assert.equal(await receipts(),2);
        assert.equal(await progress(),20);
        await claim(409);
        const {owned_morty_id,hp_stat}=prior.owned_morties[remaining-1];
        await sql('UPDATE owned_morties SET hp=1 WHERE owned_morty_id=?',[owned_morty_id]);
        const used=await post('use-item',{owned_morty_id,item_id:serum});
        assert.equal(used.effect_value,hp_stat-1);
        assert.equal(used.owned_items[0].quantity,remaining-1);
    }
    await pull(3);
    assert.equal(await receipts(),3);
    assert.equal(await progress(),40);
    assert.equal((await claim(200)).reward.amount_received,2);
    await claim(409);
    const final=await profile();
    assert.equal(final.coupons,0);
    assert.equal(final.owned_morties.length,20);
    assert.equal(final.owned_items.find(item=>item.item_id===serum).quantity,10);
    assert.equal(final.owned_items.find(item=>item.item_id==='ItemGreatSerum').quantity,2);
});

test('Unity coupon fixture uses the built-in banner without changing the packs',()=>{
    const catalog=require('../lib/gacha-catalog');
    const original=catalog(true);
    const menu=catalog({useDefaultGachaBanner:true});
    assert.equal(Object.hasOwn(menu,'gacha_promo'),false);
    assert.equal(menu.gacha_promo_chance,'0');
    assert.deepEqual(menu.gacha,original.gacha);
    assert.deepEqual(menu.drop_rates,original.drop_rates);
    assert.ok(catalog(false).gacha_promo.image_url.startsWith('https://assets.bps-pmnet.com/'));
    assert.equal(original.gacha_promo_chance,'0.06');
});
test('Win Mortys permits a coupon draw in the occupied menu outside combat',async ()=>{
    await sql("UPDATE users SET state='OCCUPIED',coupons=5");
    env.battles.set('fight',{player_id,state:'ACTIVE'});
    await pull(1,409);
    assert.equal((await profile()).coupons,5);
    env.battles.clear();
    assert.equal((await pull(1,200)).coupons,0);
    assert.equal((await pull(1,409)).error.code,'INSUFFICIENT_COUPONS');
    const saved=await profile();
    assert.equal(saved.owned_morties.length,3);
    assert.equal(saved.coupons,0);
    assert.deepEqual(await sql('SELECT operation FROM collection_receipts'),[{operation:'gacha'}]);
});
