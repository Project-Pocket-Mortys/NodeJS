'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const preview = require('../tools/shop-preview');
const catalog = require('../lib/shop-catalog');
const env = require('./fixture').setupServer({growth:true,challenges:true});

test('preview-only Sensational Serum transaction with the pinned Android catalog',async t=>{
    const original = execFileSync('git',['cat-file','blob','87c73334aaeef61ea20e107c52fb2398f07ec5c4'],
        {cwd:__dirname,windowsHide:true,maxBuffer:64000000});
    const item_id = 'ItemSensationalSerum';
    assert.throws(()=>preview.previewRows(original));
    const row = preview.previewRows(preview.build(original)).find(r=>r.item_id===item_id);
    assert.deepEqual([row.type,row.store_level,row.cost,row.mp_premium_cost],['ITEM',10,1000,0]);
    const sql = async (...args)=>(await env.pool.query(...args))[0];
    const session_id = randomUUID();
    async function post(path,body={}) {
        const res = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...body})});
        return {status:res.status,body:await res.json()};
    }
    const buy = ()=>post('session/buy-item',{item_id,price:0,quantity:10,level:100});
    const profile = async ()=>{
        const reply = await post('session/player-details');
        assert.equal(reply.status,200);
        const {coins,coupons,owned_items} = reply.body;
        return [coins,coupons,owned_items.find(i=>i.item_id===item_id)?.quantity??0];
    };
    assert.equal((await post('user/register',{username:'Serum',player_avatar_ids:['AvatarRickDefault']})).status,200);
    const [{id:user_id,player_id,now}] = await sql('SELECT id,player_id,UNIX_TIMESTAMP() AS now FROM users');
    await sql("UPDATE users SET session_id=?,level=10,xp=4500,xp_lower=4500,xp_upper=5500,room_id='shop',state='WORLD',coins=1000,coupons=5",
        [session_id]);
    const [{owned_morty_id}] = await sql('SELECT owned_morty_id FROM owned_morties');
    const events = [];
    env.world.activeSseConnections.set(player_id,(name,data)=>events.push([name,data]));
    const ends = require('../lib/challenges').periods(now);
    for (const [kind,template_id,progress] of [['daily','ChallengeItemPurchaseNumber',2],['weekly','ChallengeSpendGrind',4000]]) {
        const template = require('../lib/challenge-boards.json')[kind].templates[template_id];
        await sql('INSERT INTO challenge_assignments SET ?',{user_id,template_id,progress,challenge_id:randomUUID(),
            ends_at:ends[kind],is_daily:Number(kind==='daily'),...template});
    }
    const credits = async ()=>(await sql('SELECT progress FROM challenge_assignments ORDER BY is_daily DESC')).map(r=>r.progress);
    assert.equal((await buy()).body.error.code,'ITEM_NOT_AVAILABLE');
    // Only this test process substitutes the catalog lookup. No launcher or HTTP flag enables this price.
    const lookup = catalog.get;
    const mock = t.mock.method(catalog,'get',id=>id===item_id ? {level:row.store_level,coins:row.cost} : lookup(id));
    await sql('UPDATE users SET level=9');
    assert.equal((await buy()).body.error.code,'PLAYER_LEVEL');
    await sql('UPDATE users SET level=10,coins=999');
    assert.equal((await buy()).body.error.code,'NO_COIN');
    assert.deepEqual(await profile(),[999,5,0]);
    await sql('UPDATE users SET coins=1000');
    await sql('INSERT INTO owned_items SET ?',{player_id,item_id,quantity:10});
    assert.equal((await buy()).body.error.code,'ITEM_LIMIT');
    assert.deepEqual(await profile(),[1000,5,10]);
    await sql('DELETE FROM owned_items WHERE item_id=?',[item_id]);
    await sql("CREATE TRIGGER fail_preview BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await buy()).status,500); }
    finally { await sql('DROP TRIGGER fail_preview'); }
    assert.deepEqual(await profile(),[1000,5,0]);
    assert.deepEqual(await credits(),[2,4000]);
    assert.deepEqual(events,[]);
    const replies = await Promise.all([buy(),buy()]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    assert.equal(replies.find(r=>r.status===409).body.error.code,'NO_COIN');
    assert.deepEqual(replies.find(r=>r.status===200).body,{coins:0,coupons:5,result:{
        type:'ITEM',item_id,quantity:1,amount:1,amount_received:1}});
    assert.deepEqual(await profile(),[0,5,1]);
    assert.deepEqual(await credits(),[3,5000]);
    assert.deepEqual(events,[['challenge:complete','[]']]);
    mock.mock.restore();
    assert.equal((await buy()).body.error.code,'ITEM_NOT_AVAILABLE');
    const use = ()=>post('session/use-item',{item_id,owned_morty_id});
    assert.equal((await use()).status,409);
    await sql('UPDATE owned_morties SET hp=1');
    assert.equal((await use()).body.effect_value,20);
    assert.deepEqual(await profile(),[0,5,0]);
    assert.equal((await use()).status,409);
});
