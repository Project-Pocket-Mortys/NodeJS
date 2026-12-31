'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const preview = require('../tools/shop-preview');
const runtime = require('../lib/runtime');
const env = require('./fixture').setupServer({growth:true,challenges:true});

const original = execFileSync('git',['cat-file','blob','87c73334aaeef61ea20e107c52fb2398f07ec5c4'],
    {cwd:__dirname,windowsHide:true,maxBuffer:64000000});
const sql = async (...args)=>(await env.pool.query(...args))[0];
function client() {
    const session_id = randomUUID();
    async function post(path,body={}) {
        const res = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...body})});
        return {status:res.status,body:await res.json()};
    }
    return {session_id,post};
}

test('preview-only Sensational Serum transaction with the pinned Android catalog',async t=>{
    const item_id = 'ItemSensationalSerum';
    assert.throws(()=>preview.previewRows(original));
    const row = preview.previewRows(preview.build(original)).find(r=>r.item_id===item_id);
    assert.deepEqual([row.type,row.store_level,row.cost,row.mp_premium_cost],['ITEM',10,1000,0]);
    const {session_id,post}=client();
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
    assert.throws(()=>preview.serumOffer(original));
    runtime.serumOffer=preview.serumOffer(preview.build(original));
    t.after(()=>{ delete runtime.serumOffer; });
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
    delete runtime.serumOffer;
    assert.equal((await buy()).body.error.code,'ITEM_NOT_AVAILABLE');
    const use = ()=>post('session/use-item',{item_id,owned_morty_id});
    assert.equal((await use()).status,409);
    await sql('UPDATE owned_morties SET hp=1');
    assert.equal((await use()).body.effect_value,20);
    assert.deepEqual(await profile(),[0,5,0]);
    assert.equal((await use()).status,409);
});

test('one remaining Great Serum slot counts once before the preview purchase completes Big Spender',async t=>{
    runtime.serumOffer=preview.serumOffer(preview.build(original));
    t.after(()=>{ delete runtime.serumOffer; });
    const {session_id,post}=client();
    const challenge_id=randomUUID();
    assert.equal((await post('user/register',{username:'Spender',player_avatar_ids:['AvatarRickDefault']})).status,200);
    const [{id:user_id,player_id,now}]=await sql("SELECT id,player_id,UNIX_TIMESTAMP() AS now FROM users WHERE username='Spender'");
    await sql("UPDATE users SET session_id=?,level=17,xp=14582,xp_lower=13600,xp_upper=15300,room_id='shop',"+
        "state='OCCUPIED',coins=33356,coupons=127 WHERE id=?",[session_id,user_id]);
    const great='ItemGreatSerum',sensational='ItemSensationalSerum';
    await sql('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,8),(?,?,0)',[player_id,great,player_id,sensational]);
    const template_id='ChallengeItemPurchaseNumber';
    await sql('INSERT INTO challenge_assignments SET ?',{user_id,challenge_id,template_id,is_daily:1,progress:0,
        ends_at:require('../lib/challenges').periods(now).daily,...require('../lib/challenge-boards.json').daily.templates[template_id]});
    const events=[];
    env.world.activeSseConnections.set(player_id,(name,data)=>events.push([name,data]));
    t.after(()=>env.world.activeSseConnections.delete(player_id));
    const buy=item_id=>post('session/buy-item',{item_id});
    const snapshot=async ()=>{
        const profile=(await post('session/player-details')).body;
        const stock=id=>profile.owned_items.find(i=>i.item_id===id)?.quantity??0;
        const [{progress}]=await sql('SELECT progress FROM challenge_assignments WHERE challenge_id=?',[challenge_id]);
        return [profile.coins,profile.coupons,stock(great),stock(sensational),progress,profile.challenge_reward];
    };
    assert.equal((await buy(great)).status,200);
    assert.deepEqual(await snapshot(),[32856,127,9,0,1,false]);
    const pair=await Promise.all([buy(great),buy(great)]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
    assert.equal(pair.find(r=>r.status===409).body.error.code,'ITEM_LIMIT');
    assert.deepEqual(await snapshot(),[32356,127,10,0,2,false]);
    assert.deepEqual(events,[]);
    assert.equal((await buy(sensational)).status,200);
    assert.deepEqual(await snapshot(),[31356,127,10,1,3,true]);
    assert.deepEqual(events,[['challenge:complete','[]']]);
    const claim=()=>post('session/challenge/claim-reward',{challenge_id});
    assert.equal((await claim()).body.reward.amount_received,200);
    assert.equal((await claim()).status,409);
    assert.deepEqual(await snapshot(),[31556,127,10,1,3,false]);
});
