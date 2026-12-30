'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const env = require('./fixture').setupServer({growth:true});
const growth = require('../lib/growth');
const sql = async (q,args=[]) => (await env.pool.query(q,args))[0];
let session, player, a,b,c, foreign, decks;
const tables = ['users','owned_morties','decks','morty_growth','morty_attack_ap','mortydex','owned_items','trades','trade_offers'];
const snapshot = () => Promise.all(tables.map(table=>sql('SELECT * FROM '+table+' ORDER BY 1,2')));
async function request(ids,preview=false,session_id=session) {
    const name = preview?'attempt-release-multiple':'release-multiple';
    const response = await fetch(env.origin+'/session/owned_morties/'+name,{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id,owned_morty_ids:ids})});
    return {status:response.status,body:response.headers.get('content-type')?.includes('application/json')?await response.json():null};
}
beforeEach(async ()=>{
    env.battles.clear();
    for (const table of tables) await sql('DELETE FROM '+table);
    player=randomUUID();
    session=randomUUID();
    await sql("INSERT INTO users(player_id,session_id,secret,state,active_deck_id,decks_owned) VALUES (?,?,'fixture','WORLD',1,3)",[player,session]);
    async function add(player_id) {
        const inputs=growth.initial('MortyScruffy');
        const m=require('../lib/wild-combat').generate('MortyScruffy','Normal',5,inputs);
        const {id,row}=await require('../lib/store-morty')(env.pool,{player_id},m,inputs);
        await sql('INSERT INTO morty_attack_ap VALUES (?,?,1)',[id,m.owned_attacks[0].attack_id]);
        return row.owned_morty_id;
    }
    a=await add(player);
    b=await add(player);
    c=await add(player);
    foreign=await add(randomUUID());
    decks=[[b,c],[c,a,b],[b,a]];
    for (const [i,ids] of decks.entries()) await sql('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,?,?)',
        [player,i,JSON.stringify(ids)]);
});
const profile = groups=>({active_deck_id:1,decks:groups.map((owned_morty_ids,deck_id)=>({deck_id,owned_morty_ids}))});
test('preview is read only, confirmation prunes every deck once and preserves collection history',async ()=>{
    const before=await snapshot();
    assert.deepEqual(await request([b,c],true),{status:200,body:profile(decks)});
    assert.deepEqual(await snapshot(),before);
    const attempts=await Promise.all([request([b,c]),request([b,c])]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,404]);
    assert.deepEqual(attempts.find(r=>r.status===200).body,profile([[],[a],[a]]));
    const after=await snapshot();
    assert.deepEqual(after[0],before[0]);
    assert.deepEqual(after[1],before[1].filter(m=>[a,foreign].includes(m.owned_morty_id)));
    assert.deepEqual(after[2].map(d=>JSON.parse(d.owned_morty_ids)),[[],[a],[a]]);
    for (const i of [3,4]) assert.deepEqual(after[i],before[i].filter(m=>after[1].some(r=>r.id===m.owned_row_id)));
    assert.deepEqual(after.slice(5),before.slice(5));
});
test('mixed ownership, invalid lists, stale sessions and loss of the living party fail closed',async ()=>{
    await sql('UPDATE owned_morties SET hp=0 WHERE owned_morty_id=?',[a]);
    const before=await snapshot();
    for (const preview of [false,true]) {
        assert.equal((await request([c],preview,randomUUID())).status,401);
        for (const ids of [[],[b,b],b,[b,null],[b,' ']]) assert.equal((await request(ids,preview)).status,400);
        assert.deepEqual(await request([b,foreign],preview),{status:404,body:{error:{code:'OWNED_MORTY_ID_INVALID'}}});
        for (const ids of [[a,b,c],[b,c]]) assert.equal((await request(ids,preview)).status,409);
    }
    assert.deepEqual(await snapshot(),before);
});
test('confirmation revalidates every reservation after preview',async ()=>{
    assert.equal((await request([b,c],true)).status,200);
    for (const [field,value,reset] of [['is_locked',1,0],['is_trading_locked','true','false'],['fight_pit_id','pit',null]]) {
        const set=v=>sql('UPDATE owned_morties SET '+field+'=? WHERE owned_morty_id=?',[v,c]);
        await set(value);
        assert.equal((await request([b,c])).status,409);
        await set(reset);
    }
    env.battles.set('battle',{player_id:player,state:'ACTIVE'});
    assert.equal((await request([b,c])).status,409);
    env.battles.clear();
    await sql('INSERT INTO trades SET ?',{trade_id:randomUUID(),player_id:player,morty_trade_id:b,requested_morty_id:'any',request_variant:'Normal'});
    assert.equal((await request([b,c])).status,409);
    await sql('DELETE FROM trades');
    await sql('INSERT INTO trade_offers SET ?',{trade_id:randomUUID(),trade_offer_id:randomUUID(),player_id:player,morty_offer_id:c});
    assert.equal((await request([b,c])).status,409);
    await sql('DELETE FROM trade_offers');
    assert.equal((await request([b,c])).status,200);
});
test('late deletion failure rolls back deck edits and direct confirmation can retry',async ()=>{
    const before=await snapshot();
    await sql("CREATE TRIGGER reject_release BEFORE DELETE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await request([b])).status,500); }
    finally { await sql('DROP TRIGGER reject_release'); }
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await request([b]),{status:200,body:profile([[c],[c,a],[a]])});
});

test('ambiguous identities, invalid decks and absent active slots cannot authorize release',async ()=>{
    const unchanged = async ()=>{
        const before = await snapshot();
        assert.equal((await request([b],true)).status,409);
        assert.equal((await request([b])).status,409);
        assert.deepEqual(await snapshot(),before);
    };
    await sql('UPDATE owned_morties SET owned_morty_id=? WHERE owned_morty_id=?',[b,foreign]);
    await unchanged();
    await sql('UPDATE owned_morties SET owned_morty_id=? WHERE player_id<>?',[foreign,player]);
    await sql('UPDATE decks SET owned_morty_ids=? WHERE deck_id=0',[JSON.stringify([b,b])]);
    await unchanged();
    await sql('UPDATE decks SET owned_morty_ids=? WHERE deck_id=0',[JSON.stringify(decks[0])]);
    await sql('UPDATE users SET active_deck_id=3');
    await unchanged();
});
test('release races with a free listing without leaving a dangling reservation',async ()=>{
    process.env.PM_NODE_TRADING='exchange-v1';
    try {
        await sql('UPDATE decks SET owned_morty_ids=? WHERE deck_id=1',[JSON.stringify([a,c])]);
        const [listing,released] = await Promise.all([
            fetch(env.origin+'/trading/request-morty',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({session_id:session,player_id:player,owned_morty_id:b,requested_morty_id:'any',
                    request_variant:'Normal',is_free_trade:true})}),
            request([b])
        ]);
        assert.deepEqual([listing.status,released.status].sort(),[200,409]);
        const count=listing.status===200?1:0;
        assert.equal((await sql('SELECT * FROM trades WHERE morty_trade_id=?',[b])).length,count);
        assert.equal((await sql('SELECT * FROM owned_morties WHERE owned_morty_id=?',[b])).length,count);
    } finally { delete process.env.PM_NODE_TRADING; }
});

test('legacy escaped decks reload in order and only changed decks are rewritten on release',async ()=>{
    const wrap = ids=>JSON.stringify(JSON.stringify(ids));
    const raw = [wrap(decks[0]),wrap(decks[1]).slice(1,-1),wrap([a])];
    for (const [slot,value] of raw.entries())
        await sql('UPDATE decks SET owned_morty_ids=? WHERE deck_id=?',[value,slot]);
    const before = await snapshot();
    const read = async path=>{
        const response = await fetch(env.origin+'/session/'+path,{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id:session})});
        assert.equal(response.status,200);
        return response.json();
    };
    const expected = profile([decks[0],decks[1],[a]]);
    assert.deepEqual(await request([b],true),{status:200,body:expected});
    const saved = await read('player-details');
    assert.deepEqual(saved.owned_morties.map(m=>m.owned_morty_id),[c,a,b]);
    assert.deepEqual(saved.decks,expected.decks);
    assert.deepEqual((await read('owned_morties/lock')).decks,expected.decks);
    assert.deepEqual(await snapshot(),before);
    const after = profile([[c],[c,a],[a]]);
    assert.deepEqual(await request([b]),{status:200,body:after});
    assert.deepEqual((await read('player-details')).decks,after.decks);
    assert.deepEqual((await sql('SELECT owned_morty_ids FROM decks ORDER BY deck_id')).map(d=>d.owned_morty_ids),
        [JSON.stringify([c]),JSON.stringify([c,a]),raw[2]]);
});

test('legacy deck decoding rejects repeated encoding, duplicates, mixed escapes and scalar lists',async ()=>{
    const encode = value=>JSON.stringify(JSON.stringify(value));
    const mixed = '['+encode(a).slice(1,-1)+','+JSON.stringify(b)+']';
    for (const raw of [JSON.stringify(encode([a,b])),encode([a,a]),encode([a,123]),encode([a,'']),
        JSON.stringify(a),a+','+b,mixed]) {
        await sql('UPDATE decks SET owned_morty_ids=? WHERE deck_id=1',[raw]);
        const before = await snapshot();
        assert.equal((await request([b])).status,409);
        assert.deepEqual(await snapshot(),before);
    }
});

test('collection commit recovery excludes previews and restores confirmed release response',async t=>{
    assert.equal((await request([b,c],true)).status,200);
    const before=await snapshot();
    const interrupt=require('./commit-fault');
    interrupt(t,false);
    assert.equal((await request([b,c])).status,500);
    assert.deepEqual(await snapshot(),before);
    interrupt(t,true);
    assert.deepEqual(await request([b,c]),{status:200,body:profile([[],[a],[a]])});
    assert.equal((await request([b,c])).status,404);
    assert.deepEqual(await sql('SELECT operation FROM collection_receipts'),[{operation:'release'}]);
});

test('release deck integrity rejects an alias in an inactive slot before preview and confirmation',async()=>{
    await sql('UPDATE decks SET owned_morty_ids=? WHERE deck_id=2',[JSON.stringify([b.toUpperCase(),a])]);
    const before=await snapshot();
    for (const preview of [true,false]) {
        assert.equal((await request([b],preview)).status,409);
        assert.deepEqual(await snapshot(),before);
    }
    await sql('UPDATE decks SET owned_morty_ids=? WHERE deck_id=2',[JSON.stringify([b,a])]);
    assert.deepEqual(await request([b]),{status:200,body:profile([[c],[c,a],[a]])});
});

test('Android Stats locks one party member then releases it directly while occupied',async ()=>{
    await sql("UPDATE users SET state='OCCUPIED',coins=33000,coupons=144");
    const post=async (path,fields={})=>{
        const response=await fetch(env.origin+'/session/'+path,{method:'POST',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({session_id:session,...fields})});
        assert.equal(response.status,200);
        return response.json();
    };
    const lock=is_locked=>post('owned_morties/lock',{owned_morty_id:b,is_locked});
    const read=()=>post('player-details');
    const receipt=()=>sql("SELECT operation FROM collection_receipts WHERE operation='release'");
    const before=await read();
    await lock(true);
    assert.equal((await request([b])).status,409);
    assert.deepEqual(await receipt(),[]);
    await lock(false);
    const unlocked=await read();
    assert.deepEqual(unlocked.owned_morties,before.owned_morties);
    assert.deepEqual(unlocked.decks,before.decks);
    assert.deepEqual(await request([b]),{status:200,body:profile([[c],[c,a],[a]])});
    assert.equal((await request([b])).status,404);
    const saved=await read();
    assert.deepEqual(saved.owned_morties,before.owned_morties.filter(m=>m.owned_morty_id!==b));
    assert.deepEqual(saved.decks,profile([[c],[c,a],[a]]).decks);
    assert.deepEqual([saved.coins,saved.coupons],[33000,144]);
    assert.deepEqual(await receipt(),[{operation:'release'}]);
});

test('Day Care previews two stored copies and commits one release without touching decks',async ()=>{
    await sql("UPDATE users SET state='OCCUPIED',coins=33000,coupons=144");
    const copies=[];
    for (let i=0;i<4;i++){
        const inputs=growth.initial('MortyNoDinos');
        const member=require('../lib/wild-combat').generate('MortyNoDinos','Normal',5,inputs);
        const {row}=await require('../lib/store-morty')(env.pool,{player_id:player},member,inputs);
        copies.push(row.owned_morty_id);
    }
    const selected=copies.slice(2);
    const receipts=()=>sql("SELECT operation FROM collection_receipts WHERE operation='release'");
    const before=await snapshot();
    const response={status:200,body:profile(decks)};
    assert.deepEqual(await request(selected,true),response);
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await receipts(),[]);
    assert.deepEqual(await request(selected),response);
    assert.equal((await request(selected)).status,404);
    const after=await snapshot();
    assert.deepEqual(after[0],before[0]);
    assert.deepEqual(after[1],before[1].filter(row=>!selected.includes(row.owned_morty_id)));
    assert.deepEqual(after[2],before[2]);
    assert.deepEqual(await receipts(),[{operation:'release'}]);
});
