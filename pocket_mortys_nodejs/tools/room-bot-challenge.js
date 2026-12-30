'use strict';
const assert = require('node:assert/strict');
const template = require('../lib/challenge-boards.json').weekly.templates.ChallengePvPWin;

async function verifyBotChallenge(db,owner,peer,post,reconnect,moveTo) {
    const call = (path,fields={},code=200,user=owner)=>post('/session/'+path,{session_id:user.session_id,...fields},code);
    const join = user=>call('join-room',{world_id:'1'},200,user);
    const room = await join(owner);
    const other = await join(peer);
    const bot = room.bots.reduce((a,b)=>a.owned_morties.length>b.owned_morties.length?a:b);
    const {bot_id} = bot;
    assert.ok(other.bots.some(m=>m.bot_id===bot_id));
    const read = await reconnect.get(owner)();
    const neighbor = await reconnect.get(peer)();

    // Stage the penultimate win in one existing weekly slot, keeping the live expiry.
    const weekly = (await call('challenge/list')).filter(m=>!m.is_daily);
    const {challenge_id} = weekly.find(m=>m.tag===template.tag) ?? weekly[0];
    const challenge = async ()=>(await call('challenge/list')).find(m=>m.challenge_id===challenge_id);
    await db.query('UPDATE challenge_assignments SET ? WHERE challenge_id=?',[
        {...template,template_id:'ChallengePvPWin',progress:49,claimed_at:null},challenge_id]);
    assert.equal((await challenge()).progress,49);
    const move_id = 'ItemMrMeeseek';
    const count = bot.owned_morties.length;
    const [stock] = await db.execute('UPDATE owned_items SET quantity=? WHERE player_id=? AND item_id=?',
        [count,owner.player_id,move_id]);
    if (!stock.affectedRows) await db.execute('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,?)',
        [owner.player_id,move_id,count]);
    const quantity = (p,id)=>p.owned_items.find(m=>m.item_id===id)?.quantity??0;
    const before = await call('player-details');
    const items = quantity(before,template.reward_id);
    await moveTo(...bot.placement);
    await call('battle-bot',{bot_id});
    const {battle_id,player,opponent} = await read('battle:start');
    assert.equal(opponent.owned_morties.length,count);
    const move = {battle_id,type:'ITEM',move_id,owned_morty_id:player.active_owned_morty};
    assert.deepEqual(await neighbor('room:bot-state-changed'),{bot_id,state:'BATTLE'});
    let reward;
    for (let i=0;i<count;i++) {
        await call('battle/ready',{battle_id});
        await call('battle/move',move);
        const turn = await read('battle:turn-result');
        assert.equal(turn.battle_id,battle_id);
        reward = turn.player_datas.player;
        assert.deepEqual(reward.owned_items,[{item_id:move_id,quantity:count-i-1}]);
        if (i<count-1) {
            assert.equal(turn.outcome,'CONTINUE');
            assert.equal(turn.player_datas.opponent.active_owned_morty,opponent.owned_morties[i+1].owned_morty_id);
            assert.equal(reward.player_xp_datas,undefined);
            assert.equal((await challenge()).progress,49);
        } else assert.equal(turn.outcome,'WIN');
    }
    await call('battle/move',move,404);
    assert.deepEqual(await read('challenge:complete'),[]);
    assert.deepEqual(await neighbor('room:bot-state-changed'),{bot_id,state:'WORLD'});
    neighbor.assertNoBattle();
    neighbor.assertNoChallenge();
    assert.equal((await challenge()).progress,50);
    const claim = (code,user)=>call('challenge/claim-reward',{challenge_id},code,user);
    await claim(404,peer);
    await reconnect.get(owner)();
    assert.equal((await call('player-details')).challenge_reward,true);
    const paid = await claim(200);
    assert.equal(paid.reward.item_id,template.reward_id);
    assert.equal(paid.reward.quantity,items+1);
    await claim(409);
    const saved = await call('player-details');
    assert.equal(quantity(saved,template.reward_id),items+1);
    assert.equal(quantity(saved,move_id),0);
    assert.equal(saved.xp,before.xp+reward.player_xp_datas.xp_earned);
    const [rows] = await db.execute('SELECT trainer_xp,xp_earned FROM bot_xp_awards WHERE battle_id=?',[battle_id]);
    assert.deepEqual(rows,[{trainer_xp:reward.player_xp_datas.xp_earned,xp_earned:reward.xp_datas[0].xp_earned}]);
    const final = await challenge();
    assert.equal(final.cooldown_expires,Date.parse(final.end_time+'Z')/1000);
    const rejoined = await join(peer);
    assert.equal(rejoined.bots.find(b=>b.bot_id===bot_id).state,'WORLD');
    console.log('Verified bot victory against',count,'opponents, private weekly completion, trainer XP and one claim');
}
module.exports = {verifyBotChallenge};
