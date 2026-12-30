'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream,until} = require('./stream');
const env = require('./fixture').setupServer({growth:true,challenges:true});
process.env.PM_NODE_MOVING = 'hunt-v1';

test('two automatic boards fund a hunt through private completion, login and single claims',{timeout:120000},async t=>{
    const event_id = randomUUID();
    for (const world of ['1','2']) await env.pool.execute(
        'INSERT INTO room_ids(room_id,room_udp_host,room_udp_port,world_id,zone_id) VALUES (?,?,?,?,?)',
        [randomUUID(),'127.0.0.1','13001',world,'1']);
    await env.pool.execute("INSERT INTO moving_events(event_id,reward_morty_id,active_start,grace_start,event_end) "+
        "VALUES (?,'MortyBacterium',UNIX_TIMESTAMP()-1,UNIX_TIMESTAMP()+3600,UNIX_TIMESTAMP()+7200)",[event_id]);
    async function post(path,body,status=200) {
        const r = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
        const data = await r.json();
        assert.equal(r.status,status,path+' '+(data.error?.code??data.error??''));
        return data;
    }
    async function login(secret) {
        const {session_url} = await post('user/login',{secret,consent_identifier:randomUUID()});
        const url = new URL(session_url);
        const live = await openStream(env,t,url.pathname+url.search);
        const read = async name=>{
            await until(()=>live.messages.some(([key])=>key===name));
            return live.messages.splice(live.messages.findIndex(([key])=>key===name),1)[0][1];
        };
        const {session_id,player_id} = await read('session:start');
        const call = (path,body={},status)=>post(path,{session_id,...body},status);
        const close = async ()=>{
            await live.close();
            await until(()=>!env.world.activeSseConnections.has(player_id));
        };
        return {secret,session_id,player_id,call,read,close,messages:live.messages};
    }
    const create = async username=>login((await post('user/register',{username,player_avatar_ids:['AvatarRickDefault']})).secret);
    const peer = await create('Neighbor');
    await peer.call('session/join-room',{world_id:'1'});
    // Select a registration UUID for which both real UTC draws include WildMorty.
    const {draw,periods} = require('../lib/challenges');
    const [[{now}]] = await env.pool.query('SELECT UNIX_TIMESTAMP() AS now');
    const ends = Object.entries(periods(now));
    const id = Array.from({length:256},()=>randomUUID()).find(value=>ends.every(([kind,end])=>
        draw(value,kind,end,true,1).some(row=>row.tag==='WildMorty')));
    assert.ok(id);
    // Registration allocates the secret first and the player ID second.
    let registration,sequence=0;
    const uuid = t.mock.method(require('node:crypto'),'randomUUID',()=>++sequence===2?id:randomUUID());
    try { registration = await post('user/register',{username:'Scout',player_avatar_ids:['AvatarRickDefault']}); }
    finally { uuid.mock.restore(); }
    let owner = await login(registration.secret);
    assert.equal(owner.player_id,id);
    const rows = await owner.call('session/challenge/list');
    assert.deepEqual([rows.filter(r=>r.is_daily).length,rows.filter(r=>!r.is_daily).length],[5,4]);
    const daily = rows.find(row=>row.tag==='WildMorty' && row.is_daily);
    const weekly = rows.find(row=>row.tag==='WildMorty' && !row.is_daily);
    assert.deepEqual([daily.target,weekly.target,daily.progress,weekly.progress],[5,75,0,0]);
    const {player_id} = owner;
    const details = ()=>owner.call('session/player-details');
    const join = world=>owner.call('session/join-room',{world_id:String(world)});
    const claim = (row,status,who=owner)=>who.call('session/challenge/claim-reward',{challenge_id:row.challenge_id},status);
    const board = async ()=>{
        const rows = await owner.call('session/challenge/list');
        return [daily,weekly].map(r=>rows.find(x=>x.challenge_id===r.challenge_id));
    };
    const hunt = {player_id,event_id};
    const buy = status=>owner.call('moving-mortys/purchase-pass',{...hunt,mode_id:'moving-mortys-easy'},status);
    const initial = await details();
    assert.deepEqual([initial.coins,initial.challenge_reward],[0,false]);
    const room = await join(1);
    assert.equal((await buy(409)).error.code,'NOT_ENOUGH_CURRENCY');
    await claim(daily,409);
    for (let n=1;n<=75;n++) {
        const target = room.wild_morties[(n-1)%room.wild_morties.length];
        const [x,y] = target.placement;
        env.world.livePlayerPositions.set(player_id,{roomId:room.room_id,x,y});
        const request = {wild_morty_id:target.wild_morty_id};
        await owner.call('session/battle-wild-morty',request);
        const {battle_id,player} = await owner.read('battle:start');
        if (n===4 || n===74) {
            await owner.call('session/battle-wild-morty',request,409);
            assert.deepEqual((await board()).map(r=>r.progress),[Math.min(n,5),n]);
        }
        await owner.call('session/battle/move',{battle_id,type:'RUN',owned_morty_id:player.active_owned_morty});
        assert.equal((await owner.read('battle:turn-result')).outcome,'RUN');
        for (const state of ['BATTLE','WORLD']) {
            assert.deepEqual(await peer.read('room:wild-morty-state-changed'),{...request,state});
        }
        if (n===5 || n===75) assert.deepEqual(await owner.read('challenge:complete'),[]);
    }
    assert.deepEqual((await board()).map(r=>r.progress),[5,75]);
    assert.equal((await details()).challenge_reward,true);
    assert.ok(!owner.messages.some(([name])=>name==='challenge:complete'));
    assert.ok(!peer.messages.some(([name])=>name.startsWith('battle:') || name==='challenge:complete'));
    await owner.close();
    owner = await login(owner.secret);
    assert.equal(owner.player_id,player_id);
    assert.equal((await details()).challenge_reward,true);
    await join(1);
    for (const row of [daily,weekly]) await claim(row,404,peer);
    const item = await claim(daily);
    assert.equal(item.challenge_reward,true);
    assert.equal(item.reward.item_id,'ItemSerum');
    await claim(daily,409);
    const money = await claim(weekly);
    assert.equal(money.challenge_reward,false);
    assert.deepEqual([money.reward.type,money.reward.quantity],['COIN',1000]);
    await claim(weekly,409);
    assert.equal((await details()).coins,1000);
    const [pass,retry] = await Promise.all([buy(),buy()]);
    assert.equal(pass.coins,0);
    assert.equal(retry.shard_id,pass.shard_id);
    // A level-1 trainer can visit only world 1. Follow the pass through a
    // complete trip back to world 1, advancing just the disposable schedule.
    assert.equal(initial.level,1);
    let location = await owner.read('moving-mortys:post-teleport');
    assert.deepEqual(location,pass.update_data);
    do {
        await env.pool.execute('UPDATE moving_events SET active_start=active_start-600 WHERE event_id=?',[event_id]);
        const next = await owner.read('moving-mortys:post-teleport');
        assert.equal(next.shard_id,pass.shard_id);
        assert.equal(next.dimension,location.dimension===1?2:1);
        location = next;
    } while (location.dimension!==1);
    assert.equal((await details()).coins,0);
    let reward;
    for (let attempt=0;attempt<20 && !reward;attempt++) {
        await owner.call('session/heal');
        await owner.call('moving-mortys/battle',hunt);
        const {battle_id,player,opponent} = await owner.read('battle:start');
        assert.equal(opponent.level,8);
        for (let turn=0;turn<=12;turn++) {
            await owner.call('session/battle/ready',{battle_id});
            if (turn===12) {
                await owner.call('session/battle/move',{battle_id,type:'RUN',owned_morty_id:player.active_owned_morty});
                assert.equal((await owner.read('battle:turn-result')).outcome,'RUN');
                break;
            }
            await owner.call('session/battle/move',{battle_id,type:'ATTACK',move_id:'AttackOutburst',
                owned_morty_id:player.active_owned_morty});
            const result = await owner.read('battle:turn-result');
            if (result.outcome==='CONTINUE') continue;
            if (result.outcome==='LOSE') break;
            assert.equal(result.outcome,'WIN');
            reward = result.player_datas.player.rewards[0].owned_morty;
            break;
        }
    }
    assert.equal(reward?.morty_id,'MortyBacterium');
    await owner.read('moving-mortys:claimed-reward');
    await owner.call('moving-mortys/battle',hunt,409);
    await owner.close();
    owner = await login(owner.secret);
    const saved = await details();
    assert.deepEqual([saved.coins,saved.challenge_reward,saved.owned_morties.length],[0,false,2]);
    assert.deepEqual(saved.owned_morties.find(m=>m.owned_morty_id===reward.owned_morty_id),reward);
    assert.equal(saved.owned_items.find(i=>i.item_id==='ItemSerum').quantity,
        (initial.owned_items.find(i=>i.item_id==='ItemSerum')?.quantity??0)+1);
    for (const row of await board()) assert.equal(row.cooldown_expires,Date.parse(row.end_time+'Z')/1000);
    const {update_data} = await owner.call('moving-mortys/events/list',{player_id});
    assert.deepEqual([update_data.shard_id,update_data.has_claimed_reward],[pass.shard_id,true]);
    await owner.close();
    await peer.close();
    const [claims] = await env.pool.execute('SELECT tag,progress FROM challenge_assignments WHERE claimed_at IS NOT NULL ORDER BY progress');
    assert.deepEqual(claims,[{tag:'WildMorty',progress:5},{tag:'WildMorty',progress:75}]);
    const [passes] = await env.pool.execute('SELECT cost,currency,remaining_hp,shard_id FROM moving_passes');
    assert.deepEqual(passes,[{cost:1000,currency:'coins',remaining_hp:0,shard_id:pass.shard_id}]);
});
