'use strict';
// Opt-in long run. Only room definitions are inserted directly into the disposable DB.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream,until} = require('./stream');
const env = require('./fixture').setupServer({growth:true,challenges:true});
process.env.PM_NODE_BOTS = 'campaign-v1';
process.env.PM_NODE_DIMENSIONS = 'quests-v1';

test('fresh trainer reaches level 15 and retains all three quest awards through login',{timeout:600000},async t=>{
    for (let n=1;n<=7;n++) await env.pool.execute(
        'INSERT INTO room_ids(room_id,room_udp_host,room_udp_port,world_id,zone_id) VALUES (?,?,?,?,?)',
        [randomUUID(),'127.0.0.1','13001',String(n),'1']);
    let session_id,live,worlds;
    async function post(path,fields={},expected=200) {
        const res = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify(fields),signal:AbortSignal.timeout(10000)});
        const data = await res.json();
        assert.equal(res.status,expected,path+' returned '+res.status+' '+(data.error?.code??data.error??''));
        return data;
    }
    const {secret} = await post('user/register',{username:'Journey',player_avatar_ids:['AvatarRickDefault']});
    const call = (path,fields={},expected)=>post('session/'+path,{session_id,...fields},expected);
    async function login() {
        const {session_url} = await post('user/login',{secret,consent_identifier:randomUUID()});
        const url = new URL(session_url);
        live = await openStream(env,t,url.pathname+url.search);
        const start = await read('session:start');
        assert.ok(start.session_id && start.session_id!==session_id);
        session_id = start.session_id;
        worlds = new Map(start.worlds.map(w=>[w.world_id,w.player_level]));
        const saved = await call('player-details');
        assert.equal(start.level,saved.level);
        return saved;
    }
    async function read(name) {
        await until(()=>live.messages.some(([key])=>key===name));
        const i = live.messages.findIndex(([key])=>key===name);
        return live.messages.splice(i,1)[0][1];
    }
    const initial = await login();
    const {player_id} = initial;
    const [starter] = initial.owned_morties;
    assert.deepEqual([initial.level,initial.xp,starter.level,starter.xp],[1,0,5,125]);
    let xp=0,level=1,wins=0,losses=0;
    const join = async world=>{
        const world_id = String(world);
        const bounds = worlds.get(world_id);
        assert.ok(bounds && bounds.min<=level && level<=bounds.max,'Unavailable world '+world_id+' at level '+level);
        const room = await call('join-room',{world_id});
        assert.equal(room.world_id,world_id);
        return room;
    };
    async function fight(bot,roomId) {
        await call('heal');
        const [x,y] = bot.placement;
        env.world.livePlayerPositions.set(player_id,{roomId,x,y});
        await call('battle-bot',{bot_id:bot.bot_id});
        const {battle_id,player} = await read('battle:start');
        assert.equal(player.active_owned_morty,starter.owned_morty_id);
        for (let i=0;i<12;i++) {
            await call('battle/ready',{battle_id});
            await call('battle/move',{battle_id,type:'ATTACK',move_id:'AttackOutburst',owned_morty_id:starter.owned_morty_id});
            const turn = await read('battle:turn-result');
            assert.equal(turn.battle_id,battle_id);
            if (turn.outcome==='CONTINUE') continue;
            if (turn.outcome==='LOSE') { losses++; return; }
            assert.equal(turn.outcome,'WIN');
            const award = turn.player_datas.player.player_xp_datas;
            assert.ok(award.xp_earned>0);
            xp += award.xp_earned;
            wins++;
            const [step] = award.player_datas;
            assert.equal(step.xp,xp);
            assert.ok(step.xp_lower<=xp && xp<step.xp_upper);
            if (level!==step.level) console.log({level:step.level,xp,wins,losses});
            level = step.level;
            return;
        }
        await call('battle/ready',{battle_id});
        await call('battle/move',{battle_id,type:'RUN',owned_morty_id:starter.owned_morty_id});
        assert.equal((await read('battle:turn-result')).outcome,'RUN');
        losses++;
    }
    const quests = [
        [5,5,['ItemDragonsTear','ItemDragonsSweat'],'AvatarFrank'],
        [6,10,[],'AvatarDrXenonBloom'],
        [7,15,['ItemSentientSwitchblade','ItemWristMountedMatterScanner'],'AvatarBethTheDestroyer']
    ];
    const complete = dimension_id=>call('dimensions/dispense-dimension-ftue-rewards',{dimension_id});
    for (const [world,target] of [[1,5],[2,10],[6,15]]) {
        const {bots,room_id} = await join(world);
        bots.sort((a,b)=>b.level-a.level || a.owned_morties.length-b.owned_morties.length);
        let failures=0;
        while (level<target) {
            assert.ok(wins+losses<5000 && failures<20,'No progress in world '+world);
            if ((wins+losses)%20===0) await call('ping-dynamic');
            const before = wins;
            await fight(bots[failures%bots.length],room_id);
            failures = before===wins?failures+1:0;
            live.messages.length=0;
        }
        const [id,,items,avatar] = quests.find(([,gate])=>gate===target);
        assert.equal(worlds.get(String(id)).min,target);
        assert.equal(level,target);
        await live.close();
        await until(()=>!env.world.activeSseConnections.has(player_id));
        const refreshed = await login();
        assert.deepEqual([refreshed.level,refreshed.xp],[level,xp]);
        await join(id);
        for (const item_id of items) await call('dispense-item',{item_id});
        assert.deepEqual((await complete(id)).rewards.map(r=>r.player_avatar_id),[avatar]);
        const saved = await call('player-details');
        assert.deepEqual([saved.level,saved.xp],[level,xp]);
        assert.equal(saved.owned_avatars.filter(a=>a.player_avatar_id===avatar).length,1);
    }
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
    const saved = await login();
    assert.deepEqual([saved.player_id,saved.level,saved.xp],[player_id,15,xp]);
    for (const [dimension_id,,items,avatar] of quests) {
        const check = await call('dimensions/check-if-dimension-ftue-rewards-dispensed',{dimension_id});
        assert.equal(check.hasFTUERewardsBeenDispensed,true);
        assert.deepEqual((await complete(dimension_id)).rewards,[]);
        assert.equal(saved.owned_avatars.filter(a=>a.player_avatar_id===avatar).length,1);
        for (const item of items) assert.equal(saved.owned_items.find(r=>r.item_id===item)?.quantity,1);
    }
    const [[totals]] = await env.pool.execute('SELECT COUNT(*) AS wins,SUM(trainer_xp) AS xp,SUM(xp_earned) AS earned FROM bot_xp_awards');
    assert.deepEqual([totals.wins,Number(totals.xp),Number(totals.earned)+125],[wins,xp,saved.owned_morties[0].xp]);
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
});
