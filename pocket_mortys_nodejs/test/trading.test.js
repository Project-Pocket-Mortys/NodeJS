'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const growth = require('../lib/growth');
const env = setupServer({growth:true,raidSeasons:true});
const sql = async (q,args=[])=> (await env.pool.query(q,args))[0];
let a,b,parent,events;
async function post(path,body,headers={}) {
    const res = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},
        body:JSON.stringify(body)});
    return {status:res.status,body:await res.json(),cookie:res.headers.get('set-cookie')};
}
async function account(username,species) {
    const registration = await post('user/register',{username,player_avatar_ids:['AvatarRickDefault']});
    assert.equal(registration.status,200);
    const login = await post('user/login',{secret:registration.body.secret,consent_identifier:randomUUID()});
    assert.match(login.cookie,/Path=\/trading\/; HttpOnly/);
    const [user] = await sql('SELECT * FROM users WHERE username=?',[username]);
    const {player_id,session_id} = user;
    assert.ok(login.cookie.startsWith('session_id='+session_id+';'));
    env.world.activeSseConnections.set(player_id,(event,json)=>events.push([username,event,JSON.parse(json)]));
    const inputs = growth.initial(species);
    const enemy = require('../lib/wild-combat').generate(species,'Shiny',8,inputs);
    enemy.hp--;
    enemy.owned_attacks[0].pp--;
    const {row,id} = await require('../lib/store-morty')(env.pool,user,enemy,inputs);
    await sql('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,1,?)',[player_id,JSON.stringify([row.owned_morty_id])]);
    return {player_id,session_id,cookie:login.cookie.split(';')[0],id,key:row.owned_morty_id,inputs,
        details:async ()=>(await post('session/player-details',{session_id})).body};
}
beforeEach(async ()=>{
    process.env.PM_NODE_TRADING='exchange-v1';
    process.env.JWT_SECRET=randomUUID();
    env.battles.clear();
    env.world.activeSseConnections.clear();
    events=[];
    for (const table of ['wild_xp_awards','wild_encounters','room_ids','friend_list','trade_offers','trades','completed_trades','owned_morties','decks','owned_items','owned_avatars','mortydex','users'])
        await sql('DELETE FROM '+table);
    a = await account('First','MortyScruffy');
    b = await account('Second','MortyRabbit');
    await sql("INSERT INTO friend_list(player_id_a,player_id_b,pending,created,modified) VALUES (?,?,'false',NOW(),NOW())",
        [a.player_id,b.player_id]);
    parent = randomUUID();
    await sql('INSERT INTO trades SET ?',{trade_id:parent,player_id:a.player_id,morty_trade_id:a.key,
        requested_morty_id:'MortyRabbit',request_variant:'Shiny'});
});
const offer = (extra={})=>post('trading/offer-morty',{session_id:b.session_id,player_id:b.player_id,
    offered_morty_id:b.key,trade_request_id:parent,...extra});
const decide = (key,accepted=true,headers={cookie:a.cookie},trade=parent)=>post('trading/offer-response',
    {trade_request_id:trade,trade_offer_id:key,request_accepted:accepted},headers);
async function snapshot() {
    return Promise.all(['trades','trade_offers','completed_trades','owned_morties','decks','mortydex','users']
        .map(t=>sql('SELECT * FROM '+t+' ORDER BY id')).concat(sql('SELECT * FROM morty_growth ORDER BY owned_row_id')));
}

test('accepted trade moves each physical row and growth receipt once, with private post-commit refresh',async ()=>{
    const prior = await sql('SELECT * FROM owned_morties ORDER BY id');
    const submitted = await offer();
    assert.equal(submitted.status,200);
    const id = submitted.body.offer.trade_offer_id;
    assert.equal((await offer()).status,409);
    assert.ok((await b.details()).owned_morties.find(m=>m.owned_morty_id===b.key).is_trading_locked);
    const results = await Promise.all([decide(id),decide(id)]);
    assert.equal(results.filter(r=>r.status===200).length,1);
    assert.deepEqual(results.find(r=>r.status===200).body,[null,null]);
    assert.deepEqual(events,[['First','trade:offer-submit',{}],['Second','trade:offer-accepted',{}]]);
    for (const [old,next] of [[a,b],[b,a]]) {
        const [saved] = await sql('SELECT * FROM owned_morties WHERE id=?',[old.id]);
        assert.deepEqual(saved,{...prior.find(r=>r.id===old.id),player_id:next.player_id});
        assert.deepEqual(await growth.read(env.pool,saved),old.inputs);
        const profile = await next.details();
        assert.equal(profile.owned_morties.length,2);
        assert.equal(profile.owned_morties.find(m=>m.owned_morty_id===old.key).is_trading_locked,false);
        assert.ok(profile.decks.every(d=>!d.owned_morty_ids.includes(next.key)));
        assert.equal((await post('session/deck/edit',{session_id:next.session_id,deck_id:1,owned_morty_ids:[old.key]})).status,200);
    }
    assert.equal((await sql('SELECT * FROM completed_trades')).length,1);
    assert.equal((await sql('SELECT * FROM trades')).length,0);
    assert.equal((await sql('SELECT * FROM trade_offers')).length,0);

    // Exercise the transferred receipt through the real battle settlement path.
    const session_id = b.session_id;
    const wild_morty_id = randomUUID();
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('trade-test','1','1')");
    await sql("UPDATE users SET room_id='trade-test',state='WORLD' WHERE player_id=?",[b.player_id]);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[b.player_id]);
    env.world.SpawnedMorties.set('trade-test',[{wild_morty_id,state:'WORLD',morty_id:'MortyScruffy',
        is_shiny:'Normal',placement:[1,2]}]);
    assert.equal((await post('session/battle-wild-morty',{session_id,wild_morty_id})).status,200);
    const {battle_id} = events.find(([u,n])=>u==='Second' && n==='battle:start')[2];
    assert.equal((await post('session/battle/ready',{session_id,battle_id})).status,200);
    assert.equal((await post('session/battle/move',{session_id,battle_id,owned_morty_id:a.key,
        type:'ITEM',move_id:'ItemMrMeeseek'})).status,200);
    const [trained] = await sql('SELECT * FROM owned_morties WHERE id=? AND player_id=?',[a.id,b.player_id]);
    assert.ok(trained.xp>prior.find(r=>r.id===a.id).xp);
    const updated = await growth.read(env.pool,trained);
    assert.deepEqual(updated.ivs,a.inputs.ivs);
    assert.ok(updated.evs.hp>a.inputs.evs.hp);
});
test('decisions require matching current credentials, bound IDs and a boolean',async ()=>{
    const key = (await offer()).body.offer.trade_offer_id;
    const before = await snapshot();
    assert.equal((await decide(key,true,{})).status,401);
    assert.equal((await decide(key,true,{cookie:b.cookie})).status,403);
    assert.equal((await decide(key,true,{cookie:a.cookie,authorization:'Bearer '+b.session_id})).status,401);
    assert.equal((await decide(key,'false')).status,400);
    assert.equal((await decide(key,true,{cookie:a.cookie},randomUUID())).status,404);
    assert.deepEqual(await snapshot(),before);
    assert.equal((await decide(key,false,{authorization:'Bearer '+a.session_id})).status,200);
    assert.equal((await sql('SELECT * FROM trades')).length,1);
    assert.equal((await sql('SELECT * FROM completed_trades')).length,0);
    assert.deepEqual(events.at(-1),['Second','trade:offer-rejected',{}]);
});
test('late completion failure rolls back both inventories, decks, growth and notifications',async ()=>{
    const key = (await offer()).body.offer.trade_offer_id;
    const before = await snapshot();
    await sql("CREATE TRIGGER fail_trade BEFORE INSERT ON completed_trades FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await decide(key)).status,500); }
    finally { await sql('DROP TRIGGER fail_trade'); }
    assert.deepEqual(await snapshot(),before);
    assert.equal(events.length,1);
    assert.equal((await decide(key)).status,200);
});
test('offer criteria, active party, battle and withdrawal checks preserve the listing',async ()=>{
    await sql("UPDATE trades SET request_variant='Normal'");
    assert.equal((await offer()).body.error.code,'TRADE_MORTY_NOT_MATCH_CRITERIA');
    await sql("UPDATE trades SET request_variant='Shiny'");
    const key = (await offer()).body.offer.trade_offer_id;
    await sql('UPDATE users SET active_deck_id=1 WHERE player_id=?',[b.player_id]);
    assert.equal((await decide(key)).status,409);
    await sql('UPDATE users SET active_deck_id=0');
    env.battles.set('fixture',{player_id:b.player_id,state:'ACTIVE'});
    assert.equal((await decide(key)).status,409);
    env.battles.clear();
    const cancel = actor=>post('trading/cancel-trade-offer',{trade_offer_id:key},{cookie:actor.cookie});
    assert.equal((await cancel(a)).status,403);
    assert.equal((await cancel(b)).status,200);
    assert.equal((await cancel(b)).status,404);
    assert.equal((await offer()).status,200);
    assert.equal((await post('trading/cancel-trade',{trade_id:parent},{cookie:a.cookie})).status,200);
    assert.equal((await sql('SELECT * FROM trade_offers')).length,0);
    assert.deepEqual(events.at(-1),['Second','trade:offer-rejected',{}]);
});

const board = async (user,use_friends=true)=>(await post('trading/get-trades',{session_id:user.session_id,use_friends})).body;
const create = extra=>post('trading/request-morty',{session_id:a.session_id,player_id:a.player_id,owned_morty_id:a.key,
    requested_morty_id:'MortyRabbit',request_variant:'Shiny',is_free_trade:true,...extra});
test('new listing refreshes only accepted friends once after competing requests',async ()=>{
    await sql('DELETE FROM trades');
    await sql("UPDATE users SET created_with_ip='192.0.2.1'");
    const reverse = await account('Back','MortyRabbit');
    const pending = await account('Wait','MortyRabbit');
    await sql("UPDATE users SET created_with_ip='192.0.2.2' WHERE player_id=?",[pending.player_id]);
    const outsider = await account('Other','MortyRabbit');
    await sql("INSERT INTO friend_list(player_id_a,player_id_b,pending,created,modified) VALUES "+
        "(?,?,'false',NOW(),NOW()),(?,?,'true',NOW(),NOW())",
        [reverse.player_id,a.player_id,a.player_id,pending.player_id]);
    assert.equal((await create({is_free_trade:false})).status,409);
    assert.deepEqual(events,[]);
    const results = await Promise.all([create(),create()]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(events.sort(),[['Back','trade:request-submit',{}],['Second','trade:request-submit',{}]]);
    const listing = results.find(r=>r.status===200).body.trade;
    for (const friend of [b,reverse]) assert.deepEqual((await board(friend)).trade_requests,[listing]);
    for (const other of [pending,outsider]) assert.deepEqual((await board(other)).trade_requests,[]);
});

test('failed listing commit leaves no refresh or cooldown and permits retry',async t=>{
    await sql('DELETE FROM trades');
    const connect = env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db = await connect();
        t.mock.method(db,'commit',async ()=>{
            await db.rollback();
            throw new Error('Listing commit failed');
        },{times:1});
        return db;
    },{times:1});
    assert.equal((await create()).status,500);
    assert.deepEqual(events,[]);
    assert.deepEqual((await board(b)).trade_requests,[]);
    assert.equal((await create()).status,200);
    assert.deepEqual(events,[['Second','trade:request-submit',{}]]);
});

test('native free request, board, offer, acceptance and exact completion aliases',async ()=>{
    await sql('DELETE FROM trades');
    const config = await post('trading/config',{premium_trade_cost:0,max_trades:100});
    assert.equal(config.body.max_trades,3);
    assert.equal((await create({is_free_trade:false})).status,409);
    const requests = await Promise.all([create(),create()]);
    assert.equal(requests.filter(r=>r.status===200).length,1);
    const created = requests.find(r=>r.status===200).body;
    parent = created.trade.trade_id;
    assert.equal(created.cooldown.trades,1);
    assert.equal((await board(b,false)).trade_requests.length,0);
    await sql("UPDATE friend_list SET pending='true'");
    assert.equal((await board(b)).trade_requests.length,0);
    assert.equal((await offer()).status,403);
    await sql("UPDATE friend_list SET pending='false'");
    const viewed = await board(b);
    assert.deepEqual(viewed.trade_requests,[created.trade]);
    assert.equal(viewed.trade_mortys[0].net_id,a.key);
    assert.equal(viewed.trade_attacks[0].net_id,a.key);
    const submitted = (await offer()).body.offer;
    const incoming = await board(a);
    assert.equal(incoming.trade_offers[0].trade_offer_id,submitted.trade_offer_id);
    assert.equal(incoming.trade_offers[0].offering_morty_id,'MortyRabbit');
    assert.equal(incoming.trade_offers[0].request_user_name,'First');
    assert.equal(incoming.trade_mortys.length,2);
    assert.doesNotMatch(JSON.stringify(incoming),/session_id|secret|ivs|evs/);
    assert.equal((await decide(submitted.trade_offer_id)).status,200);
    for (const user of [a,b]) {
        const result = await board(user);
        assert.deepEqual(result.trade_requests,[]);
        assert.deepEqual(result.trade_offers,[]);
        assert.deepEqual(result.competed_trades,result.completed_trades);
        assert.equal(result.completed_trades.length,1);
        assert.equal(result.completed_trades[0].trade_request_id,parent);
    }
    assert.equal((await create({owned_morty_id:b.key})).status,409);
});

test('friend removal protects open offers and withdraws future trade visibility',async ()=>{
    const remove = ()=>post('session/friend/remove',{session_id:b.session_id,player_id:a.player_id});
    const key = (await offer()).body.offer.trade_offer_id;
    assert.equal((await remove()).status,409);
    assert.equal((await board(b)).trade_offers[0].trade_offer_id,key);
    assert.equal((await post('trading/cancel-trade-offer',{trade_offer_id:key},{cookie:b.cookie})).status,200);
    assert.equal((await remove()).status,200);
    assert.deepEqual((await board(b)).trade_requests,[]);
    assert.equal((await offer()).status,403);
    assert.equal((await board(a)).trade_requests[0].trade_id,parent);
});

test('only the recipient can accept a friend request and a decline removes pending visibility',async ()=>{
    await sql('DELETE FROM friend_list');
    const invite = ()=>post('session/friend/request',{session_id:a.session_id,player_id:b.player_id});
    const answer = (user,peer,approve)=>post('session/friend/response',{session_id:user.session_id,
        player_id:peer.player_id,approve});
    assert.equal((await invite()).status,200);
    assert.equal((await answer(a,b,true)).status,400);
    assert.equal((await board(b)).trade_requests.length,0);
    assert.equal((await answer(b,a,false)).status,200);
    assert.deepEqual(await sql('SELECT * FROM friend_list'),[]);
    assert.equal((await invite()).status,200);
    const attempts = await Promise.all([answer(b,a,true),answer(b,a,true)]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,400]);
    assert.equal((await board(b)).trade_requests.length,1);
});

test('competing bidders see only their offers and settlement releases the losing spare',async ()=>{
    // Model a second household for the two-account registration limit.
    await sql("UPDATE users SET created_with_ip='192.0.2.1' WHERE player_id=?",[a.player_id]);
    const c = await account('Third','MortyRabbit');
    await sql("INSERT INTO friend_list(player_id_a,player_id_b,pending,created,modified) VALUES (?,?,'false',NOW(),NOW())",
        [a.player_id,c.player_id]);
    const winner = (await offer()).body.offer.trade_offer_id;
    const loser = (await offer({session_id:c.session_id,player_id:c.player_id,offered_morty_id:c.key})).body.offer.trade_offer_id;
    assert.equal((await board(a)).trade_offers.length,2);
    assert.deepEqual((await board(c)).trade_offers.map(o=>o.trade_offer_id),[loser]);
    assert.equal((await decide(winner)).status,200);
    assert.equal((await decide(loser)).status,404);
    assert.equal((await board(c)).completed_trades.length,0);
    assert.equal((await c.details()).owned_morties.find(m=>m.owned_morty_id===c.key).is_trading_locked,false);
    assert.deepEqual(events.filter(([who])=>who==='Third'),[['Third','trade:offer-rejected',{}]]);
});

test('login without a secret cannot issue a trading cookie or replace a session',async ()=>{
    const before = await snapshot();
    const result = await post('user/login',{consent_identifier:randomUUID()});
    assert.equal(result.status,400);
    assert.equal(result.body.error.code,'SECRET_INVALID');
    assert.equal(result.cookie,null);
    assert.deepEqual(await snapshot(),before);
});

test('attack edit snapshots retain listing and offer locks until withdrawal',async ()=>{
    await sql("UPDATE users SET state='WORLD'");
    const submitted = await offer();
    assert.equal(submitted.status,200);
    const edit = async (actor,expected)=>{
        const before = (await actor.details()).owned_morties.find(m=>m.owned_morty_id===actor.key);
        assert.equal(before.is_trading_locked,expected);
        const attack_ids = Array(4).fill(null);
        for (const slot of before.owned_attacks) attack_ids[slot.position]=slot.attack_id;
        const result = await post('session/owned_morties/learn-attacks',{session_id:actor.session_id,
            morty_labs:true,owned_morties:[{owned_morty_id:actor.key,attack_ids}]});
        assert.equal(result.status,200);
        assert.deepEqual(result.body.owned_morties,[before]);
        assert.deepEqual((await actor.details()).owned_morties.find(m=>m.owned_morty_id===actor.key),before);
    };
    await edit(a,true);
    await edit(b,true);
    const cancel = await post('trading/cancel-trade-offer',
        {trade_offer_id:submitted.body.offer.trade_offer_id},{cookie:b.cookie});
    assert.equal(cancel.status,200);
    await edit(b,false);
    await edit(a,true);
});

test('party item and heal responses retain open trade locks without persisting them',async ()=>{
    await sql("UPDATE users SET state='WORLD'");
    const submitted = await offer();
    assert.equal(submitted.status,200);
    const restoredMembers = new Map();
    for (const actor of [a,b]) {
        const {session_id,player_id,key:owned_morty_id} = actor;
        const member = async ()=> (await actor.details()).owned_morties.find(m=>m.owned_morty_id===owned_morty_id);
        const item_id = 'ItemPurePlutonicRock';
        await sql('INSERT INTO owned_items (player_id,item_id,quantity) VALUES (?,?,1)',[player_id,item_id]);
        const use = await post('session/use-item',{session_id,item_id,owned_morty_id});
        assert.equal(use.status,200);
        const restored = await member();
        assert.ok(restored.is_trading_locked);
        assert.equal(use.body.owned_morties[0].is_trading_locked,true);
        assert.deepEqual(use.body.owned_morties[0].owned_attacks,restored.owned_attacks);
        // A historical deck can already contain a reserved member.
        await sql('UPDATE users SET active_deck_id=1 WHERE player_id=?',[player_id]);
        const heal = await post('session/heal',{session_id});
        assert.equal(heal.status,200);
        assert.deepEqual(heal.body.owned_morties,[await member()]);
        assert.equal(heal.body.owned_morties[0].hp,restored.hp_stat);
        const [row] = await sql('SELECT is_trading_locked FROM owned_morties WHERE id=?',[actor.id]);
        assert.equal(row.is_trading_locked,'false');
        restoredMembers.set(actor,{...heal.body.owned_morties[0],is_trading_locked:false});
        await sql('UPDATE users SET active_deck_id=0 WHERE player_id=?',[player_id]);
    }
    assert.equal((await decide(submitted.body.offer.trade_offer_id)).status,200);
    for (const [from,to] of [[a,b],[b,a]]) {
        const received = (await to.details()).owned_morties.find(m=>m.owned_morty_id===from.key);
        assert.deepEqual(received,restoredMembers.get(from));
        assert.ok(received.owned_attacks.every(slot=>slot.pp===slot.pp_stat));
    }
});

test('a traded Scruffy evolves with captured donors and retains stored AP through level 9',async ()=>{
    const room = 'trade-evolution';
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await sql("UPDATE users SET state='WORLD',room_id=?",[room]);
    const learn = (actor,key,attack_ids)=>post('session/owned_morties/learn-attacks',{
        session_id:actor.session_id,owned_morties:[{owned_morty_id:key,attack_ids}]});
    const original = (await a.details()).owned_morties.find(m=>m.owned_morty_id===a.key);
    const [slam,fix,flail] = original.owned_attacks;
    assert.deepEqual([slam.attack_id,fix.attack_id,flail.attack_id],['AttackSlam','AttackFixerUpper','AttackFlail']);
    assert.equal(slam.pp,slam.pp_stat-1);
    const sparse = [null,fix.attack_id,flail.attack_id];
    assert.equal((await learn(a,a.key,sparse)).status,200);
    const submitted = await offer();
    assert.equal((await decide(submitted.body.offer.trade_offer_id)).status,200);
    const history = (await board(b)).completed_trades;
    assert.equal(history.length,1);
    assert.equal((await learn(a,a.key,sparse)).status,409);
    const session_id = b.session_id;
    const call = (path,body)=>post('session/'+path,{session_id,...body});
    assert.equal((await call('deck/edit',{deck_id:1,owned_morty_ids:[a.key]})).status,200);
    await sql('DELETE FROM owned_items WHERE player_id=?',[b.player_id]);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMortyChip',3),(?,'ItemMrMeeseek',1)",
        [b.player_id,b.player_id]);
    async function fight(morty_id,owned_morty_id,move_id) {
        const wild_morty_id = randomUUID();
        env.world.SpawnedMorties.set(room,[{wild_morty_id,state:'WORLD',morty_id,is_shiny:'Normal',placement:[1,2]}]);
        const before = events.length;
        assert.equal((await call('battle-wild-morty',{wild_morty_id})).status,200);
        const {battle_id} = events.slice(before).find(([who,name])=>who==='Second' && name==='battle:start')[2];
        if (move_id==='ItemMortyChip') await sql('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
        assert.equal((await call('battle/ready',{battle_id})).status,200);
        const move = {battle_id,owned_morty_id,type:'ITEM',move_id};
        assert.equal((await call('battle/move',move)).status,200);
        assert.equal((await call('battle/move',move)).status,404);
        const turns = events.slice(before).filter(([,name])=>name==='battle:turn-result');
        assert.deepEqual(turns.map(([who])=>who),['Second']);
        return turns[0][2];
    }
    const donors = [];
    for (let n=0;n<3;n++) {
        const turn = await fight('MortyScruffy',a.key,'ItemMortyChip');
        assert.equal(turn.outcome,'CAUGHT');
        donors.push(turn.player_datas.player.rewards[0].owned_morty.owned_morty_id);
    }
    const absorb = ()=>call('owned_morties/absorb',{owned_morty_id:a.key,absorb_owned_morty_ids:donors});
    const result = await absorb();
    assert.equal(result.status,200);
    const evolved = result.body.created;
    const key = evolved.owned_morty_id;
    assert.notEqual(key,a.key);
    assert.deepEqual([evolved.morty_id,evolved.variant,evolved.level,evolved.hp_stat-evolved.hp],
        ['MortyUnkempt','Shiny',8,1]);
    assert.deepEqual(evolved.owned_attacks,[fix,flail]);
    assert.equal((await absorb()).status,404);
    assert.equal((await learn(b,key,[null,flail.attack_id])).status,409);
    assert.equal((await learn(b,key,[fix.attack_id])).status,200);
    const win = await fight('MortyMortox',key,'ItemMrMeeseek');
    assert.equal(win.outcome,'WIN');
    const reward = win.player_datas.player;
    assert.deepEqual(reward.attacks_to_learn,[{owned_morty_id:key,attacks_available:[{attack_id:flail.attack_id}]}]);
    const restored = await learn(b,key,[slam.attack_id,fix.attack_id,flail.attack_id]);
    assert.equal(restored.status,200);
    const saved = await b.details();
    const member = saved.owned_morties.find(m=>m.owned_morty_id===key);
    assert.deepEqual(member.owned_attacks,original.owned_attacks);
    assert.deepEqual([member.level,member.xp,member.hp_stat-member.hp],[9,923,1]);
    assert.ok(saved.owned_morties.every(m=>![a.key,...donors].includes(m.owned_morty_id)));
    assert.deepEqual(saved.decks.find(d=>d.deck_id===saved.active_deck_id).owned_morty_ids,[key]);
    const [row] = await sql('SELECT * FROM owned_morties WHERE id=? AND player_id=?',[a.id,b.player_id]);
    const inputs = await growth.read(env.pool,row);
    assert.deepEqual(inputs.ivs,a.inputs.ivs);
    assert.deepEqual(inputs.evs,require('../lib/growth.json').MortyMortox.base);
    assert.deepEqual((await board(b)).completed_trades,history);
    assert.deepEqual((await board(a)).completed_trades,history);
});

test('crowded boards keep personal reservations reachable without exposing other bids',async ()=>{
    const key = (await offer()).body.offer.trade_offer_id;
    const peers = Array.from({length:50},()=>randomUUID());
    await sql("INSERT INTO users(player_id,session_id,secret,username) VALUES ?",
        [peers.map((id,i)=>[id,randomUUID(),randomUUID(),'Peer'+i])]);
    await sql("INSERT INTO friend_list(player_id_a,player_id_b,pending,created,modified) VALUES ?",
        [peers.flatMap(id=>[a,b].map(actor=>[actor.player_id,id,'false',new Date(),new Date()]))]);
    await sql('INSERT INTO trades(trade_id,player_id,morty_trade_id) VALUES ?',
        [peers.map(id=>[randomUUID(),id,randomUUID()])]);
    await sql('INSERT INTO trade_offers(trade_offer_id,trade_id,player_id,morty_offer_id) VALUES ?',
        [peers.map(id=>[randomUUID(),parent,id,randomUUID()])]);
    const outgoing = await board(b);
    assert.equal(outgoing.trade_requests.length,50);
    assert.ok(outgoing.trade_requests.some(t=>t.trade_id===parent));
    assert.deepEqual(outgoing.trade_offers.map(o=>o.trade_offer_id),[key]);
    assert.deepEqual((await board(b,false)).trade_requests,[]);
    // The bidder also has a listing with fifty newer incoming bids.
    const own = randomUUID();
    await sql('INSERT INTO trades(trade_id,player_id,morty_trade_id) VALUES (?,?,?)',[own,b.player_id,randomUUID()]);
    await sql('INSERT INTO trade_offers(trade_offer_id,trade_id,player_id,morty_offer_id) VALUES ?',
        [peers.map(id=>[randomUUID(),own,id,randomUUID()])]);
    const mixed = await board(b);
    assert.equal(mixed.trade_offers.length,50);
    assert.ok(mixed.trade_offers.some(o=>o.trade_offer_id===key));
    assert.ok(mixed.trade_offers.every(o=>o.trade_id===own || o.trade_offer_id===key));
    const incoming = await board(a);
    assert.equal(incoming.trade_requests.length,50);
    assert.ok(incoming.trade_requests.some(t=>t.trade_id===parent));
    assert.equal(incoming.trade_offers.length,50);
    assert.ok(incoming.trade_offers.every(o=>o.trade_id===parent));
    assert.equal((await post('trading/cancel-trade',{trade_id:own},{cookie:b.cookie})).status,200);
    assert.equal((await post('trading/cancel-trade-offer',{trade_offer_id:key},{cookie:b.cookie})).status,200);
    assert.ok(!(await b.details()).owned_morties.find(m=>m.owned_morty_id===b.key).is_trading_locked);
    assert.ok(!(await board(b)).trade_requests.some(t=>t.trade_id===parent));
    assert.equal((await post('trading/cancel-trade',{trade_id:parent},{cookie:a.cookie})).status,200);
    assert.ok(!(await a.details()).owned_morties.find(m=>m.owned_morty_id===a.key).is_trading_locked);
    assert.deepEqual(await sql('SELECT * FROM trade_offers'),[]);
});

test('raid seed bonus stays on the same fighter across trade and cannot change during an offer',async t=>{
    const runtime=require('../lib/runtime');
    runtime.statSeedFixture=true;
    t.after(()=>{delete runtime.statSeedFixture;});
    await sql("UPDATE users SET state='WORLD'");
    const item_id='ItemMegaSeedSpeed';
    await sql('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,2)',[b.player_id,item_id]);
    const use=()=>post('session/use-item',{session_id:b.session_id,item_id,owned_morty_id:b.key});
    const before=(await b.details()).owned_morties.find(m=>m.owned_morty_id===b.key);
    assert.equal((await use()).status,200);
    const submitted=await offer();
    assert.equal(submitted.status,200);
    assert.equal((await use()).status,409);
    assert.equal((await decide(submitted.body.offer.trade_offer_id)).status,200);
    assert.equal((await use()).status,404);
    const [saved]=await sql('SELECT * FROM owned_morties WHERE id=?',[b.id]);
    assert.equal(saved.player_id,a.player_id);
    assert.equal(saved.speed_stat,before.speed_stat+5);
    assert.deepEqual(await growth.read(env.pool,saved),{...b.inputs,bonuses:{attack:0,defence:0,speed:5}});
    assert.deepEqual(await sql('SELECT quantity FROM owned_items WHERE player_id=? AND item_id=?',[b.player_id,item_id]),
        [{quantity:1}]);
});

test('trade slots preserve legacy attacks, sparse positions and physical saves through acceptance',async()=>{
    await sql('DELETE FROM trades');
    const rawA=JSON.stringify({attack_id:'AttackOutburst',pp:0,pp_stat:2});
    const rawB=JSON.stringify([{attack_id:'AttackSlam',pp:7,position:3},{attack_id:'AttackNoEscape',pp:1}]);
    for (const [user,raw] of [[a,rawA],[b,rawB]]) {
        await sql('DELETE FROM morty_growth WHERE owned_row_id=?',[user.id]);
        await sql('UPDATE owned_morties SET attacks_array=? WHERE id=?',[raw,user.id]);
    }
    const request=await create();
    assert.equal(request.status,200);
    parent=request.body.trade.trade_id;
    const shown=[{net_id:a.key,attack_id:'AttackOutburst',position:0,pp:0,pp_stat:12}];
    assert.deepEqual((await board(b)).trade_attacks,shown);
    const submitted=await offer();
    assert.equal(submitted.status,200);
    shown.push({net_id:b.key,attack_id:'AttackSlam',position:3,pp:7,pp_stat:12},
        {net_id:b.key,attack_id:'AttackNoEscape',position:1,pp:1,pp_stat:7});
    for (const viewer of [a,b]) assert.deepEqual((await board(viewer)).trade_attacks,shown);
    assert.equal((await decide(submitted.body.offer.trade_offer_id)).status,200);
    for (const [from,to,raw] of [[a,b,rawA],[b,a,rawB]]) {
        assert.deepEqual(await sql('SELECT player_id,attacks_array FROM owned_morties WHERE id=?',[from.id]),
            [{player_id:to.player_id,attacks_array:raw}]);
        const received=(await to.details()).owned_morties.find(m=>m.owned_morty_id===from.key);
        assert.deepEqual(received.owned_attacks.map(m=>[m.position,m.pp]),
            shown.filter(m=>m.net_id===from.key).map(m=>[m.position,m.pp]));
    }
});

test('trade slots reject conflicting legacy positions before cooldown or reservation',async()=>{
    await sql('DELETE FROM trades');
    await sql('DELETE FROM morty_growth WHERE owned_row_id=?',[a.id]);
    await sql('UPDATE owned_morties SET attacks_array=? WHERE id=?',[JSON.stringify([
        {attack_id:'AttackSlam',position:1,pp:5},{attack_id:'AttackNoEscape',pp:1}]),a.id]);
    const before=await snapshot();
    assert.equal((await create()).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(events,[]);
});

test('trade slots keep cancellation reachable when a verified offer becomes unreadable',async()=>{
    const key=(await offer()).body.offer.trade_offer_id;
    await sql('UPDATE owned_morties SET attacks_array=? WHERE id=?',
        [JSON.stringify({attack_id:'AttackSlam',pp:2,pp_stat:12}),b.id]);
    const before=await snapshot();
    for (const viewer of [a,b]) {
        const result=await board(viewer);
        assert.equal(result.trade_offers[0].trade_offer_id,key);
        assert.ok(result.trade_attacks.length);
        assert.ok(result.trade_attacks.every(m=>m.net_id===a.key));
    }
    assert.equal((await decide(key)).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(events,[['First','trade:offer-submit',{}]]);
    assert.equal((await post('trading/cancel-trade-offer',{trade_offer_id:key},{cookie:b.cookie})).status,200);
    assert.equal((await offer()).status,409);
    assert.equal((await b.details()).owned_morties.find(m=>m.owned_morty_id===b.key).is_trading_locked,false);
});

for (const mode of ['committed','rollback','outage','mismatch'])
test('trade acceptance after lost commit reply '+mode,async t=>{
    const key=(await offer()).body.offer.trade_offer_id;
    const prior=await snapshot();
    events.length=0;
    const connect=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await connect();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            if (mode!=='rollback') await commit();
            if (mode==='outage') t.mock.method(env.pool,'getConnection',async ()=>{
                throw new Error('Receipt unavailable');
            },{times:1});
            if (mode==='mismatch') await db.query("UPDATE completed_trades SET trade_offer_id='other'");
            throw Object.assign(new Error('Missing COMMIT reply'),{code:'ECONNRESET'});
        },{times:1});
        return db;
    },{times:1});
    const result=await decide(key);
    assert.equal(result.status,mode==='committed'?200:500);
    assert.deepEqual(events,mode==='committed'?[['Second','trade:offer-accepted',{}]]:[]);
    if (mode==='rollback') {
        assert.deepEqual(await snapshot(),prior);
        assert.equal((await decide(key)).status,200);
    } else if (mode==='committed') assert.deepEqual(result.body,[null,null]);
    assert.equal((await sql('SELECT * FROM completed_trades')).length,1);
    const saved=await snapshot();
    assert.equal((await decide(key)).status,404);
    assert.deepEqual(await snapshot(),saved);
    for (const [old,next] of [[a,b],[b,a]]) {
        const [row]=await sql('SELECT * FROM owned_morties WHERE id=?',[old.id]);
        assert.equal(row.player_id,next.player_id);
        assert.deepEqual(await growth.read(env.pool,row),old.inputs);
    }
});

for (const who of ['First','Second']) test('event reservation protects trade acceptance for '+who,async t=>{
    const key=(await offer()).body.offer.trade_offer_id;
    process.env.PM_NODE_RAID='asteroid-v1';
    t.after(()=>{ delete process.env.PM_NODE_RAID; });
    const {session_id}=who==='First'?a:b;
    const now=await require('../lib/arena').clock(env.pool);
    await sql('DELETE FROM asteroid_events');
    await sql('INSERT INTO asteroid_events SET ?',{event_id:require('../lib/raid').eventId,shard_id:randomUUID(),
        visible_at:now-20000,starts_at:now-10000,closes_at:now+60000,cleanup_at:now+90000,
        rewards_at:now+120000,ends_at:now+180000});
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('trade-test','1','1')");
    await sql("UPDATE users SET room_id='trade-test',state='WORLD'");
    assert.equal((await post('session/battle-boss',{session_id,raid_boss_id:'killer_asteroid',currency:'permits'})).status,200);
    const {battle_id}=events.find(([u,n])=>u===who && n==='battle:start')[2];
    clearTimeout(env.battles.get(battle_id).timeoutId);
    env.battles.delete(battle_id);
    const before=await snapshot(), count=events.length;
    assert.equal((await decide(key)).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.equal(events.length,count);
    await sql('UPDATE asteroid_events SET total_damage=?',[require('../lib/raid').health]);
    assert.equal((await decide(key)).status,200);
});

for (const recipient of ['First','Second'])
for (const damage of ['active incoming','inactive incoming','inactive outgoing alias'])
test('trade deck integrity for '+recipient+' with '+damage,async()=>{
    const [owner,peer]=recipient==='First'?[a,b]:[b,a];
    const {trade_offer_id}= (await offer()).body.offer;
    const deck_id=damage==='active incoming'?0:1;
    const [{owned_morty_ids}]=await sql('SELECT owned_morty_ids FROM decks WHERE player_id=? AND deck_id=?',
        [owner.player_id,deck_id]);
    const ids=JSON.parse(owned_morty_ids);
    const unexpected=damage==='inactive outgoing alias'?owner.key.toUpperCase():peer.key;
    assert.ok(!ids.includes(unexpected));
    await sql('UPDATE decks SET owned_morty_ids=? WHERE player_id=? AND deck_id=?',
        [JSON.stringify([...ids,unexpected]),owner.player_id,deck_id]);
    const before=await snapshot();
    const count=events.length;
    assert.equal((await decide(trade_offer_id)).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.equal(events.length,count);

    // Repair with the normal deck editor. A listed spare cannot be re-equipped.
    const repair=await post('session/deck/edit',{session_id:owner.session_id,deck_id,
        owned_morty_ids:deck_id===0?ids:[]});
    assert.equal(repair.status,200);
    assert.equal((await decide(trade_offer_id)).status,200);
    assert.equal((await decide(trade_offer_id)).status,404);
    for (const [from,to] of [[a,b],[b,a]]) {
        const profile=await to.details();
        assert.ok(profile.owned_morties.some(m=>m.owned_morty_id===from.key));
        assert.ok(profile.decks.every(d=>!d.owned_morty_ids.some(id=>[a.key,b.key].includes(id.toLowerCase()))));
        const [row]=await sql('SELECT * FROM owned_morties WHERE id=?',[from.id]);
        assert.equal(row.player_id,to.player_id);
        assert.deepEqual(await growth.read(env.pool,row),from.inputs);
    }
    assert.equal((await sql('SELECT * FROM completed_trades')).length,1);
    assert.deepEqual(events.slice(count),[['Second','trade:offer-accepted',{}]]);
});

for (const mode of ['wild','bot','pit']) for (const reservation of ['request','offer','stored'])
test('battle party refuses a reserved '+reservation+' in '+mode+' until released',async t=>{
    const actor=reservation==='request'?a:b;
    const {session_id,player_id}=actor;
    const key=reservation==='offer'?(await offer()).body.offer.trade_offer_id:null;
    if (reservation==='stored') await sql("UPDATE owned_morties SET is_trading_locked='true' WHERE id=?",[actor.id]);
    const room=randomUUID(), id=randomUUID();
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await sql("UPDATE users SET room_id=?,state='WORLD',active_deck_id=1 WHERE player_id=?",[room,player_id]);
    env.world.livePlayerPositions.set(player_id,{roomId:room,x:2,y:2});
    let start;
    if (mode==='wild') {
        env.world.SpawnedMorties.set(room,[{wild_morty_id:id,state:'WORLD',morty_id:'MortyScruffy',placement:[2,2]}]);
        start=()=>post('session/battle-wild-morty',{session_id,wild_morty_id:id});
    } else if (mode==='bot') {
        env.world.SpawnedBots.set(room,[{bot_id:id,state:'WORLD',placement:[2,2],level:5,username:'Bot',
            player_avatar_id:'AvatarRickDefault',owned_morties:[
                {owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:20}
            ]}]);
        start=()=>post('session/battle-bot',{session_id,bot_id:id});
    } else {
        process.env.PM_NODE_ARENA='encounter-v1';
        t.after(()=>{delete process.env.PM_NODE_ARENA;});
        const now=await require('../lib/arena').clock(env.pool);
        await sql('INSERT INTO pit_events SET ?',{event_id:id,visible_at:now-20000,starts_at:now-10000,
            closes_at:now+60000,kickout_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
        start=()=>post('arena/battle/bot',{session_id,event_id:id,use_energy:true,is_tutorial:false});
    }
    const before=await snapshot(), count=events.length;
    assert.equal((await start()).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.equal(events.length,count);
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
    if (mode==='pit') assert.deepEqual(await sql('SELECT energy FROM pit_players WHERE event_id=?',[id]),[]);
    if (reservation==='stored') await sql("UPDATE owned_morties SET is_trading_locked='false' WHERE id=?",[actor.id]);
    else {
        const cancel=key?'cancel-trade-offer':'cancel-trade';
        const fields=key?{trade_offer_id:key}:{trade_id:parent};
        assert.equal((await post('trading/'+cancel,fields,{cookie:actor.cookie})).status,200);
    }
    assert.equal((await start()).status,200);
    const {battle_id,player}=events.find(([,name])=>name==='battle:start')[2];
    assert.equal(player.active_owned_morty,actor.key);
    if (mode==='pit') assert.deepEqual(await sql('SELECT energy FROM pit_players WHERE event_id=?',[id]),[{energy:4}]);
    assert.equal((await post('session/battle/move',{session_id,battle_id,type:'RUN',owned_morty_id:actor.key})).status,200);
});
