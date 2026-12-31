'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const recipes = require('../lib/recipes.json');
const env = require('./fixture').setupServer({growth:true,challenges:true});
const sql = async (query,args=[]) => (await env.pool.query(query,args))[0];
const stock = (item_id,quantity,player_id='p')=>sql('INSERT INTO owned_items SET ?',{player_id,item_id,quantity});
const snapshot = async ()=>sql('SELECT * FROM owned_items ORDER BY id');
let events;
beforeEach(async ()=>{
    env.battles.clear();
    await sql('DELETE FROM owned_items');
    await sql('DELETE FROM users');
    await sql("INSERT INTO users(secret,session_id,player_id,state,room_id) VALUES "+
        "('fixture','s','p','WORLD','fixture'),('other','t','q','WORLD','fixture')");
    events=[];
    for (const id of ['p','q']) env.world.activeSseConnections.set(id,(name,data)=>events.push([id,name,data]));
});
async function craft(recipe_id='RecipeSerum',extra={}) {
    const response = await fetch(env.origin+'/session/recipe/use',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id:'s',recipe_id,...extra})});
    return {status:response.status,body:await response.json()};
}
const rejected = (status,code='FAILED')=>({status,body:{error:{code}}});
test('each Android recipe consumes its slots and returns final counts including exhausted ingredients',async ()=>{
    assert.equal(Object.keys(recipes).length,22);
    for (const [recipe,{ingredients,result}] of Object.entries(recipes)) {
        await sql('DELETE FROM owned_items');
        const ids=Object.keys(ingredients);
        for (const [index,id] of ids.entries()) await stock(id,ingredients[id]+index);
        await stock(result.item_id,2);
        await stock(ids[0],6,'q');
        const owned_items=ids.map((item_id,quantity)=>({item_id,quantity}));
        owned_items.push({item_id:result.item_id,quantity:3});
        assert.deepEqual(await craft(recipe,{player_id:'q',quantity:10,item_id:'ItemMortyChip',resultid:'ItemMortyChip'}),
            {status:200,body:{owned_items,result:{type:3,item_id:result.item_id,quantity:3,amount_received:1,amount:1}}},recipe);
        assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items ORDER BY id'),
            [...owned_items,{item_id:ids[0],quantity:6}]);
    }
});
test('Android Quick Craft accepts OCCUPIED once with the last ingredients outside battle',async ()=>{
    await stock('ItemBattery',1);
    await stock('ItemFleeb',1);
    await stock('ItemSerum',0);
    const before=await snapshot();
    const state=value=>sql("UPDATE users SET state=? WHERE player_id='p'",[value]);
    await state(null);
    assert.deepEqual(await craft(),rejected(409));
    await state('OCCUPIED');
    env.battles.set('fight',{state:'ACTIVE',player_id:'p'});
    assert.deepEqual(await craft(),rejected(409));
    assert.deepEqual(await snapshot(),before);
    env.battles.clear();
    const owned_items=[{item_id:'ItemBattery',quantity:0},{item_id:'ItemFleeb',quantity:0},
        {item_id:'ItemSerum',quantity:1}];
    assert.deepEqual(await craft(),{status:200,body:{owned_items,
        result:{type:3,item_id:'ItemSerum',quantity:1,amount_received:1,amount:1}}});
    assert.deepEqual(await craft(),rejected(409,'RECIPE_ITEM_NOT_OWNED'));
    assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items ORDER BY id'),owned_items);
    assert.deepEqual(await sql("SELECT operation FROM collection_receipts WHERE operation='craft'"),[{operation:'craft'}]);
    assert.equal((await sql("SELECT state FROM users WHERE player_id='p'"))[0].state,'OCCUPIED');
});
test('recipe errors and ambiguous inventory fail without spending',async ()=>{
    await stock('ItemBattery',1);
    const before=await snapshot();
    assert.deepEqual(await craft('recipeserum'),rejected(400,'RECIPE_ID_INVALID'));
    assert.deepEqual(await craft(['RecipeSerum']),rejected(400));
    assert.deepEqual(await craft('RecipeSerum',{session_id:'unknown'}),rejected(401));
    assert.deepEqual(await craft(),rejected(409,'RECIPE_ITEM_NOT_OWNED'));
    assert.deepEqual(await snapshot(),before);
    await stock('ItemFleeb',1);
    await stock('ItemSerum',10);
    const full=await snapshot();
    assert.deepEqual(await craft(),rejected(409,'RECIPE_ITEM_RESULT_LIMIT'));
    assert.deepEqual(await snapshot(),full);
    await sql("UPDATE owned_items SET quantity=1 WHERE item_id='ItemSerum'");
    for (const item of ['ItemBattery','ItemSerum']) {
        const duplicate=await stock(item,1);
        const rows=await snapshot();
        assert.deepEqual(await craft(),rejected(409));
        assert.deepEqual(await snapshot(),rows);
        await sql('DELETE FROM owned_items WHERE id=?',[duplicate.insertId]);
    }
    await sql("UPDATE owned_items SET quantity=32768 WHERE item_id='ItemBattery'");
    const overflow=await snapshot();
    assert.deepEqual(await craft(),rejected(409));
    assert.deepEqual(await snapshot(),overflow);
    await sql("UPDATE owned_items SET quantity=1 WHERE item_id='ItemBattery'");
    const valid=await snapshot();
    await sql("UPDATE users SET state='BATTLE' WHERE player_id='p'");
    assert.deepEqual(await craft(),rejected(409));
    await sql("UPDATE users SET state='WORLD' WHERE player_id='p'");
    env.battles.set('fight',{state:'ACTIVE',player_id:'p'});
    assert.deepEqual(await craft(),rejected(409));
    assert.deepEqual(await snapshot(),valid);
    assert.deepEqual(events,[]);
});
test('concurrent last ingredients and late challenge failure give exactly one committed craft and private alert',async ()=>{
    await stock('ItemBattery',1);
    await stock('ItemFleeb',1);
    const [{id:user_id}]=await sql("SELECT id FROM users WHERE player_id='p'");
    const [{now}]=await sql('SELECT UNIX_TIMESTAMP() AS now');
    await sql('INSERT INTO challenge_assignments SET ?',{user_id,challenge_id:'craft',template_id:'ChallengeCraft',
        is_daily:1,progress:1,ends_at:require('../lib/challenges').periods(now).daily,
        ...require('../lib/challenge-boards.json').daily.templates.ChallengeCraft});
    const before=await snapshot();
    await sql("CREATE TRIGGER reject_craft BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.deepEqual(await craft(),rejected(500)); }
    finally { await sql('DROP TRIGGER reject_craft'); }
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(events,[]);
    const attempts=await Promise.all([craft(),craft()]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual((await snapshot()).map(r=>r.quantity),[0,0,1]);
    assert.deepEqual(await sql("SELECT progress FROM challenge_assignments WHERE challenge_id='craft'"),[{progress:2}]);
    assert.deepEqual(events,[['p','challenge:complete','[]']]);
});

test('shop and craft share the final Serum slot even without rotating challenges',async ()=>{
    process.env.PM_NODE_CHALLENGES='';
    try {
        await sql("UPDATE users SET coins=1000,level=1 WHERE player_id='p'");
        await stock('ItemBattery',1);
        await stock('ItemFleeb',1);
        await stock('ItemSerum',9);
        const [made,bought]=await Promise.all([craft(),fetch(env.origin+'/session/buy-item',{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id:'s',item_id:'ItemSerum'})})]);
        assert.deepEqual([made.status,bought.status].sort(),[200,409]);
        const purchased=bought.status===200;
        assert.deepEqual((await snapshot()).map(row=>row.quantity),purchased?[1,1,10]:[0,0,10]);
        const [user]=await sql("SELECT coins FROM users WHERE player_id='p'");
        assert.equal(user.coins,purchased?750:1000);
        assert.deepEqual(await sql('SELECT * FROM challenge_assignments'),[]);
    } finally { process.env.PM_NODE_CHALLENGES='rotate-v1'; }
});

test('Quick Craft replays the sanitized Android 2.41 Serum exchange with the PHP replacement',async ()=>{
    const fixture = require('./quick-craft.json');
    for (const [item,quantity] of Object.entries(fixture.before)) await stock(item,quantity);
    assert.deepEqual(await craft(fixture.recipe_id),{status:200,body:fixture.response});
    assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items ORDER BY id'),fixture.response.owned_items);
});

test('craft every reachable recipe from room drops alone and identify missing ingredients',async ()=>{
    const {coverage,fromPickups,required} = require('../tools/craft-coverage');
    const {sources,reachable,missing} = coverage();
    assert.deepEqual([sources.size,reachable.size],[17,18]);
    assert.deepEqual(Object.fromEntries(missing),{
        RecipeBreakfastMedley:['ItemChickenBiscuit','ItemIcedCoffee','ItemBreakfastBurger'],
        RecipeSpicyBBQPizza:['ItemPizzaSlice','ItemBBQSauce','ItemJalapeno'],
        RecipeToxicBundle:['ItemBenzene','ItemAcetaldehyde','ItemFormaldehyde'],
        RecipeVapeIncineratingRocket:['ItemBigTube','ItemTrafficCone','ItemRocketFuel']
    });
    for (const id of missing.keys()) assert.throws(()=>fromPickups(id),/No pickup route/);
    assert.deepEqual(Object.fromEntries(required(['RecipeSuperchargedBattery','RecipeSerum','RecipeSensationalSerum'])),
        {ItemBattery:2,ItemTurbulentJuiceTube:1,ItemFleeb:1});
    for (const id of reachable) {
        await sql('DELETE FROM owned_items');
        const plan = fromPickups(id);
        for (const [item,n] of plan.stock) {
            assert.ok(sources.has(item) && n<=10,item);
            await stock(item,n);
        }
        for (const key of plan.sequence) {
            const result = await craft(key);
            assert.equal(result.status,200,key);
            assert.equal(result.body.result.item_id,recipes[key].result.item_id);
        }
        assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items WHERE quantity>0'),[recipes[id].result],id);
    }
});

for (const mode of ['committed','rollback','outage'])
test('default crafting on migrated saves recovers a lost commit reply: '+mode,async t=>{
    const prior=process.env.PM_NODE_GROWTH;
    delete process.env.PM_NODE_GROWTH;
    t.after(()=>{process.env.PM_NODE_GROWTH=prior;});
    for (const item of ['ItemBattery','ItemFleeb']) await stock(item,3);
    await sql("INSERT INTO collection_receipts(receipt_id,user_id,operation) SELECT UUID(),id,'craft' FROM users WHERE player_id='p'");
    const saved=mode!=='rollback';
    require('./commit-fault')(t,saved,mode==='outage'?env.pool:undefined);
    const result=await craft();
    const counts=n=>['ItemBattery','ItemFleeb'].map(item_id=>({item_id,quantity:3-n}));
    const response=n=>({status:200,body:{owned_items:counts(n),
        result:{type:'ITEM',item_id:'ItemSerum',quantity:n,amount:1,amount_received:1}}});
    assert.deepEqual(result,mode==='committed'?response(1):rejected(500,'RECIPE_USE_FAILED'));
    const check=async n=>{
        const inventory=counts(n);
        if (n) inventory.push({item_id:'ItemSerum',quantity:n});
        assert.deepEqual(await sql('SELECT item_id,quantity FROM owned_items ORDER BY id'),inventory);
        assert.equal((await sql("SELECT * FROM collection_receipts WHERE operation='craft'")).length,n+1);
        assert.deepEqual(events,[]);
    };
    await check(Number(saved));
    // Even an identical request is a new craft once the player has checked inventory.
    const next=Number(saved)+1;
    assert.deepEqual(await craft(),response(next));
    await check(next);
});
