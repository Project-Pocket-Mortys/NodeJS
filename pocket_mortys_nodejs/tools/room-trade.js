'use strict';
const assert = require('node:assert/strict');
const growth = require('../lib/growth');

async function verifyTrade(db,post,first,second,streams) {
    const call = (s,path,fields={})=>post('/'+path,{session_id:s.session_id,...fields});
    const details = s=>call(s,'session/player-details');
    const read = streams.get(second);
    const peer = await details(second);
    // Pin one assignment on the disposable recipient, leaving payout and credit to the server.
    const template = require('../lib/challenge-boards.json').daily.templates.ChallengeFriend;
    const daily = (await call(second,'session/challenge/list')).filter(c=>c.is_daily);
    const {challenge_id} = daily.find(c=>c.tag===template.tag) ?? daily[0];
    await db.query('UPDATE challenge_assignments SET ? WHERE challenge_id=?',[
        {...template,template_id:'ChallengeFriend',progress:0,claimed_at:null},challenge_id]);
    const objective = async ()=>(await call(second,'session/challenge/list')).find(c=>c.challenge_id===challenge_id);
    const serums = profile=>profile.owned_items.find(i=>i.item_id===template.reward_id)?.quantity ?? 0;
    const claim = (actor,status)=>post('/session/challenge/claim-reward',{session_id:actor.session_id,challenge_id},status);
    assert.equal(await call(first,'session/friend/search',{query:'NoSuchTrainer'}),null);
    const found = await call(first,'session/friend/search',{query:peer.username});
    assert.deepEqual(found,{player_id:second.player_id,username:peer.username,
        level:peer.level,player_avatar_id:peer.player_avatar_id});
    await call(first,'session/friend/request',{player_id:found.player_id});
    const duplicate = await post('/session/friend/request',{session_id:first.session_id,player_id:found.player_id},400);
    assert.equal(duplicate.error.code,'FRIEND_DUPLICATE');
    assert.equal((await objective()).progress,0);
    await call(second,'session/friend/response',{player_id:first.player_id,approve:true});
    assert.deepEqual(await read('challenge:complete'),[]);
    assert.equal((await objective()).progress,1);
    assert.equal((await details(second)).challenge_reward,true);
    await claim(first,404);
    const payout = await claim(second,200);
    assert.deepEqual([payout.reward.item_id,payout.reward.quantity],[template.reward_id,serums(peer)+2]);
    await claim(second,409);
    assert.equal(serums(await details(second)),serums(peer)+2);
    const complete = await objective();
    assert.equal(complete.cooldown_expires,Date.parse(complete.end_time+'Z')/1000);
    console.log('Verified friendship credit on approval, owner-only claim and two Great Serums after reload');
    // Moving Mortys can leave the first trainer in a different dimension.
    const home = await call(first,'session/join-room',{world_id:'1'});
    const room = await call(second,'session/join-room',{world_id:'1'});
    assert.ok(home.room_id);
    assert.equal(room.room_id,home.room_id);
    await call(second,'session/battle-wild-morty',{wild_morty_id:room.wild_morties[0].wild_morty_id});
    const {battle_id,player} = await read('battle:start');
    await db.execute('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=? AND player_id=?',[battle_id,second.player_id]);
    await call(second,'session/battle/ready',{battle_id});
    await call(second,'session/battle/move',{battle_id,owned_morty_id:player.active_owned_morty,type:'ITEM',move_id:'ItemMortyChip'});
    assert.equal((await read('battle:turn-result')).outcome,'CAUGHT');
    function spare(profile) {
        const active = profile.decks.find(d=>d.deck_id===profile.active_deck_id);
        return profile.owned_morties.find(m=>!active.owned_morty_ids.includes(m.owned_morty_id));
    }
    const a = spare(await details(first)),b = spare(await details(second));
    const originals = new Map();
    for (const [side,bench] of [[first,a],[second,b]]) {
        const profile = await details(side);
        const deck = profile.decks.find(d=>d.deck_id===profile.active_deck_id);
        originals.set(side,deck);
        await call(side,'session/deck/edit',{deck_id:deck.deck_id,
            owned_morty_ids:[...deck.owned_morty_ids,bench.owned_morty_id]});
    }
    const send = ()=>call(first,'session/battle-invite/create',{battle_type:'PvF',opponent_player_id:second.player_id});
    // A damaged imported deck must never be shortened into a valid invitation.
    const slot = originals.get(second).deck_id;
    const [[savedDeck]] = await db.execute('SELECT id,owned_morty_ids FROM decks WHERE player_id=? AND deck_id=?',
        [second.player_id,slot]);
    const invalid = [...originals.get(second).owned_morty_ids,a.owned_morty_id];
    await db.execute('UPDATE decks SET owned_morty_ids=? WHERE id=?',[JSON.stringify(invalid),savedDeck.id]);
    try {
        const denied = await post('/session/battle-invite/create',{session_id:first.session_id,
            battle_type:'PvF',opponent_player_id:second.player_id},409);
        assert.equal(denied.error.code,'OPPONENT_STATE_INVALID');
    } finally {
        await db.execute('UPDATE decks SET owned_morty_ids=? WHERE id=?',[savedDeck.owned_morty_ids,savedDeck.id]);
    }
    const canceled = await send();
    assert.equal((await read('battle-invite:received')).token,canceled.token);
    await call(first,'session/battle-invite/revoke',{token:canceled.token});
    assert.deepEqual(await read('battle-invite:revoked'),{battle_invite_id:canceled.battle_invite_id});
    await post('/session/battle-invite/response',{session_id:second.session_id,token:canceled.token,accept:true},409);
    const invite = await send();
    assert.equal((await read('battle-invite:received')).token,invite.token);
    await call(second,'session/battle-invite/response',{token:invite.token,accept:true});
    const owner = streams.get(first);
    assert.equal((await owner('battle-invite:accepted')).battle_invite_id,invite.battle_invite_id);
    const local = await owner('battle:start'), remote = await read('battle:start');
    assert.equal(local.battle_id,remote.battle_id);
    for (const [start,side] of [[local,first],[remote,second]]) {
        const profile = await details(side);
        for (const key of ['permits','coins','coupons']) {
            assert.equal(start.player[key],profile[key],key);
            assert.equal(Object.hasOwn(start.opponent,key),false);
        }
        assert.equal(start.battle_type,'PvF');
    }
    for (const side of [first,second]) await call(side,'session/battle/ready',{battle_id:local.battle_id});
    for (const [side,start,bench] of [[first,local,a],[second,remote,b]]) {
        await call(side,'session/battle/move',{battle_id:local.battle_id,type:'SWITCH',
            owned_morty_id:start.player.active_owned_morty,move_id:bench.owned_morty_id});
    }
    for (const receive of [owner,read]) {
        const result = await receive('battle:turn-result');
        assert.equal(result.outcome,'CONTINUE');
        assert.deepEqual(result.turn_datas.map(action=>action.type),['SWITCH','SWITCH']);
        assert.deepEqual(result.turn_datas.map(action=>action.owned_morty_id).sort(),
            [a.owned_morty_id,b.owned_morty_id].sort());
    }
    for (const side of [first,second]) await call(side,'session/battle/ready',{battle_id:local.battle_id});
    await call(first,'session/battle/move',{battle_id:local.battle_id,type:'RUN',move_id:null,
        owned_morty_id:a.owned_morty_id});
    for (const [receive,outcome] of [[owner,'RUN'],[read,'WIN']]) {
        assert.deepEqual(await receive('battle:turn-result'),{battle_id:local.battle_id,outcome,
            battle_abandoned:outcome==='WIN',turn_datas:[],player_datas:{player:{},opponent:{}}});
    }
    console.log('Verified invite revocation, rejected replay and private friend battle through retreat');
    for (const [side,deck] of originals) {
        await call(side,'session/deck/edit',{deck_id:deck.deck_id,owned_morty_ids:deck.owned_morty_ids});
    }
    assert.deepEqual(spare(await details(first)),a);
    assert.deepEqual(spare(await details(second)),b);
    console.log('Verified simultaneous switches to both captured benches and unchanged saved members');
    const release = (user,m,expected=200,preview=false)=>post('/session/owned_morties/'+
        (preview?'attempt-release-multiple':'release-multiple'),
        {session_id:user.session_id,owned_morty_ids:[m.owned_morty_id]},expected);
    await release(first,a,200,true);
    const request = await call(first,'trading/request-morty',{player_id:first.player_id,owned_morty_id:a.owned_morty_id,
        requested_morty_id:b.morty_id,request_variant:b.variant,is_free_trade:true});
    assert.deepEqual(await streams.get(second)('trade:request-submit'),{});
    await release(first,a,409);
    const trade_request_id = request.trade.trade_id;
    const board = await call(second,'trading/get-trades',{use_friends:true});
    assert.equal(board.trade_requests[0].trade_id,trade_request_id);
    const {offer} = await call(second,'trading/offer-morty',{player_id:second.player_id,
        offered_morty_id:b.owned_morty_id,trade_request_id});
    assert.deepEqual(await streams.get(first)('trade:offer-submit'),{});
    for (const actor of [first,second]) {
        const profile = await details(actor);
        const reserved = spare(profile);
        assert.equal(reserved.is_trading_locked,true);
        const attack_ids = Array(4).fill(null);
        for (const slot of reserved.owned_attacks) attack_ids[slot.position] = slot.attack_id;
        const edit = await call(actor,'session/owned_morties/learn-attacks',{morty_labs:true,
            owned_morties:[{owned_morty_id:reserved.owned_morty_id,attack_ids}]});
        assert.deepEqual(edit.owned_morties,[reserved]);
        assert.equal(edit.permits,profile.permits);
    }
    console.log('Verified private permit totals and both trade reservations through attack edits');
    const decision = {trade_request_id,trade_offer_id:offer.trade_offer_id,request_accepted:true};
    assert.deepEqual(await post('/trading/offer-response',decision,200,{authorization:'Bearer '+first.session_id}),[null,null]);
    assert.deepEqual(await read('trade:offer-accepted'),{});
    for (const [recipient,received] of [[first,b],[second,a]]) {
        const history = await call(recipient,'trading/get-trades');
        assert.deepEqual(history.competed_trades,history.completed_trades);
        assert.equal(history.completed_trades[0].trade_offer_id,offer.trade_offer_id);
        assert.deepEqual(spare(await details(recipient)),received);
        const [[saved]] = await db.execute('SELECT * FROM owned_morties WHERE player_id=? AND owned_morty_id=?',
            [recipient.player_id,received.owned_morty_id]);
        assert.ok(await growth.read(db,saved));
    }
    console.log('Verified friend request, two captured spares, trade acceptance, private stream updates and retained growth');
    await release(first,a,404);
    const preview = await release(second,a,200,true);
    assert.deepEqual(spare(await details(second)),a);
    assert.deepEqual(await release(second,a),preview);
    const reloaded = await details(second);
    assert.equal(spare(reloaded),undefined);
    assert.equal(reloaded.owned_morties.length,1);
    assert.deepEqual(reloaded.decks,preview.decks);
    await release(second,a,404);
    assert.deepEqual((await call(second,'trading/get-trades')).completed_trades[0].trade_offer_id,offer.trade_offer_id);
    // Stage an older save with one unnumbered, exhausted attack and a stale maximum.
    const legacy = {owned_morty_id:require('node:crypto').randomUUID(),player_id:second.player_id,
        morty_id:'MortyDefault',level:5,xp:125,xp_lower:125,xp_upper:216,hp:21,hp_stat:21,
        attack_stat:11,defence_stat:11,speed_stat:10,variant:'Normal',is_locked:0,is_trading_locked:'false',
        attacks_array:JSON.stringify({attack_id:'AttackOutburst',pp:0,pp_stat:2})};
    await db.query('INSERT INTO owned_morties SET ?',[legacy]);
    const listing = await call(second,'trading/request-morty',{player_id:second.player_id,
        owned_morty_id:legacy.owned_morty_id,requested_morty_id:'any',request_variant:'Normal',is_free_trade:true});
    for (const actor of [first,second]) {
        const view = await call(actor,'trading/get-trades',{use_friends:true});
        assert.deepEqual(view.trade_attacks,[{net_id:legacy.owned_morty_id,attack_id:'AttackOutburst',
            position:0,pp:0,pp_stat:12}]);
    }
    await release(second,legacy,409);
    await post('/trading/cancel-trade',{trade_id:listing.trade.trade_id},200,{authorization:'Bearer '+second.session_id});
    const [[original]] = await db.execute('SELECT attacks_array FROM owned_morties WHERE owned_morty_id=?',
        [legacy.owned_morty_id]);
    assert.equal(original.attacks_array,legacy.attacks_array);
    await release(second,legacy);
    assert.equal((await details(second)).owned_morties.length,1);
    console.log('Verified legacy attack display on both trade boards, cancellation and release without AP refill');
    const friends = async s=>(await call(s,'session/friend/list')).friends.map(row=>row.player_id);
    assert.deepEqual(await friends(second),[first.player_id]);
    const removed = await call(second,'session/friend/remove',{player_id:first.player_id});
    assert.equal(removed.removed_friend_id,first.player_id);
    for (const participant of [first,second]) {
        assert.deepEqual(await friends(participant),[]);
        assert.equal((await call(participant,'trading/get-trades')).completed_trades[0].trade_offer_id,offer.trade_offer_id);
    }
    console.log('Verified removal on both friend lists and retained trade history');
    console.log('Verified release reservations, transferred ownership, party reload and retained trade history');
}
module.exports = {verifyTrade};
