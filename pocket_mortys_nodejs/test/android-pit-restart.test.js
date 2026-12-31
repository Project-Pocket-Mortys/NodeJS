'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const client=require('./android-restart-client');
const {until}=require('./stream');
const env=require('./fixture').setupServer({growth:true,challenges:true,
    beforeLoad:pool=>pool.query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('pit','1','1')")});
const rows=async sql=>(await env.pool.query(sql))[0];

test('Android Fight Pit workers lose victory and claim replies without repeating either grant',{timeout:45000},async t=>{
    const {post,request,launch,login}=client(t,env,{pit:true});
    const event_id=await require('../tools/android-capture-restart').schedulePit(env.pool);
    const winner=await launch('pitWin');
    const {secret}=await request('user/register',{username:'PitTest',player_avatar_ids:['AvatarRickDefault']});
    const [{owned_morty_id}]=await rows('SELECT owned_morty_id FROM owned_morties');
    await rows("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMrMeeseek',1 FROM users");
    await rows('UPDATE users SET coins=0,coupons=5');
    const join=async()=>{
        const stream=await login(secret);
        await request('session/join-room',{world_id:'1'});
        return stream;
    };
    const loseReply=async(worker,stream,send,code)=>{
        const dropped=stream.done.catch(error=>assert.equal(error.name,'TypeError'));
        await assert.rejects(send(),{name:'TypeError'});
        assert.equal(await worker.exit,code);
        await dropped;
    };
    const first=await join();
    const claim=()=>post('arena/rewards/claim',{event_id});
    assert.equal((await claim()).status,409);
    await request('arena/battle/bot',{event_id,use_energy:true,is_tutorial:false});
    const start=()=>first.messages.find(([name])=>name==='battle:start');
    await until(start);
    const {battle_id}=start()[1];
    await request('session/battle/ready',{battle_id});
    const finish=()=>post('session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMrMeeseek'});
    await loseReply(winner,first,finish,78);
    assert.ok(!first.messages.some(([name])=>name==='battle:turn-result'));
    const checkWin=async()=>{
        assert.deepEqual(await rows('SELECT score,streak,energy FROM pit_players'),[{score:25,streak:1,energy:4}]);
        assert.deepEqual(await rows('SELECT payment,score_after FROM pit_matches'),[{payment:'ENERGY',score_after:25}]);
        assert.deepEqual(await rows('SELECT trainer_xp FROM bot_xp_awards'),[{trainer_xp:203}]);
        assert.deepEqual(await rows("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"),[{quantity:0}]);
    };
    await checkWin();
    const collector=await launch('pitClaim');
    const second=await join();
    assert.equal((await finish()).status,404);
    assert.equal((await claim()).status,409);
    await rows('UPDATE pit_events SET closes_at=starts_at+1,kickout_at=starts_at+2,rewards_at=starts_at+3');
    const pending=()=>request('arena/rewards/pending/list');
    assert.equal((await pending()).result[0].rank,1);
    // Nine Pure Serums leave room for only one of the two due.
    await rows("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemPureSerum',9 FROM users");
    await rows('UPDATE owned_morties SET hp=hp_stat-1');
    const blocked=await claim();
    assert.equal(blocked.status,409);
    assert.equal((await blocked.json()).error.code,'NOT_ENOUGH_SPACE');
    assert.deepEqual(await rows('SELECT kind FROM ranked_payout_receipts'),[]);
    assert.deepEqual(await rows('SELECT coins FROM users'),[{coins:0}]);
    assert.equal((await pending()).result.length,1);
    await request('session/use-item',{item_id:'ItemPureSerum',owned_morty_id});
    await loseReply(collector,second,claim,79);
    const inventory=()=>rows('SELECT item_id,quantity FROM owned_items ORDER BY item_id');
    const saved=await inventory();
    const counts=Object.fromEntries(saved.map(row=>[row.item_id,row.quantity]));
    assert.deepEqual([counts.ItemFullRecover,counts.ItemPureSerum,counts.ItemHalzinger,
        counts.ItemPureHalzinger,counts.ItemMegaSeedLevelUp],[2,10,1,1,5]);
    await launch(false);
    const last=await join();
    await until(()=>last.messages.some(([name,data])=>name==='arena:event-started' && data.current_phase==='COOLDOWN'));
    const duplicate=await claim();
    assert.equal(duplicate.status,409);
    assert.equal((await duplicate.json()).error.code,'ALREADY_CLAIMED');
    assert.deepEqual((await pending()).result,[]);
    assert.deepEqual(await rows('SELECT coins,coupons,xp FROM users'),[{coins:12500,coupons:5,xp:203}]);
    assert.deepEqual(await rows('SELECT kind FROM ranked_payout_receipts'),[{kind:'arena'}]);
    assert.deepEqual(await rows('SELECT JSON_LENGTH(grants) AS components FROM pit_players'),[{components:6}]);
    assert.deepEqual(await inventory(),saved);
    await checkWin();
    await last.close();
});
