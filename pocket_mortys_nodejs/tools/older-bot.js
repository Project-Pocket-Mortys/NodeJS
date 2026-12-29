'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {periods} = require('../lib/challenges');
const {daily,weekly} = require('../lib/challenge-boards.json');

// The launcher only supplies a disposable migrated database and a fresh account.
module.exports = async function verify(pool,session,post,read,login,profile) {
    const {player_id,session_id} = session;
    const call = (path,data={},status=200)=>post('/session/'+path,{session_id,...data},status);
    const [[{user_id,now}]] = await pool.execute('SELECT id AS user_id,UNIX_TIMESTAMP() AS now FROM users WHERE player_id=?',[player_id]);
    const {owned_morty_id} = profile.owned_morties[0];
    await pool.execute('DELETE FROM trainer_growth WHERE user_id=?',[user_id]);
    await pool.execute('DELETE FROM morty_growth WHERE owned_row_id IN (SELECT id FROM owned_morties WHERE player_id=?)',[player_id]);
    await pool.execute('UPDATE owned_morties SET xp=215 WHERE player_id=? AND owned_morty_id=?',[player_id,owned_morty_id]);
    await pool.execute('DELETE FROM challenge_assignments WHERE user_id=?',[user_id]);
    const challenge_id = randomUUID();
    for (const template_id of ['ChallengePvPWin','ChallengePvPComplete50']) {
        const win = template_id==='ChallengePvPWin';
        await pool.query('INSERT INTO challenge_assignments SET ?',{
            user_id,challenge_id:win?challenge_id:randomUUID(),template_id,is_daily:0,
            ...weekly.templates[template_id],ends_at:periods(now).weekly,progress:win?49:0
        });
    }
    const levelId = randomUUID();
    await pool.query('INSERT INTO challenge_assignments SET ?',{
        user_id,challenge_id:levelId,template_id:'ChallengeLevelMorty',is_daily:1,
        ...daily.templates.ChallengeLevelMorty,ends_at:periods(now).daily,progress:19
    });
    const room = await call('join-room',{world_id:'1'});
    const [bot] = room.bots;
    const [x,y] = bot.placement;
    require('../lib/world').livePlayerPositions.set(player_id,{x,y,roomId:room.room_id});
    await pool.execute("DELETE FROM owned_items WHERE player_id=? AND item_id='ItemMrMeeseek'",[player_id]);
    await pool.execute("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',?)",
        [player_id,bot.owned_morties.length]);
    await call('battle-bot',{bot_id:bot.bot_id});
    const {battle_id} = await read('battle:start');
    const move = {battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMrMeeseek'};
    for (let i=0;i<bot.owned_morties.length;i++) {
        await call('battle/ready',{battle_id});
        await call('battle/move',move);
        const turn = await read('battle:turn-result');
        assert.equal(turn.outcome,i===bot.owned_morties.length-1?'WIN':'CONTINUE');
        if (turn.outcome==='WIN') {
            assert.deepEqual(turn.player_datas.player.attacks_to_learn,[
                {owned_morty_id,attacks_available:[{attack_id:'AttackCry'}]}
            ]);
        }
    }
    await read('challenge:complete');
    await call('battle/move',move,404);
    const rows = await call('challenge/list');
    assert.equal(rows.find(r=>r.challenge_id===challenge_id).progress,50);
    assert.equal(rows.find(r=>!r.is_daily && r.tag==='BattleCompletePvP').progress,1);
    await call('challenge/claim-reward',{challenge_id});
    await call('challenge/claim-reward',{challenge_id},409);
    assert.equal(rows.find(r=>r.challenge_id===levelId).progress,20);
    const paid = await call('challenge/claim-reward',{challenge_id:levelId});
    assert.equal(paid.reward.amount_received,750);
    assert.equal(paid.challenge_reward,false);
    await call('challenge/claim-reward',{challenge_id:levelId},409);
    await call('owned_morties/learn-attacks',{owned_morties:[
        {owned_morty_id,attack_ids:['AttackOutburst',null,'AttackCry']}
    ]});
    const fresh = await login();
    const saved = await post('/session/player-details',{session_id:fresh.session_id});
    const starter = saved.owned_morties.find(m=>m.owned_morty_id===owned_morty_id);
    assert.equal(starter.level,6);
    assert.equal(saved.coins,profile.coins+750);
    assert.equal(saved.challenge_reward,false);
    assert.deepEqual(starter.owned_attacks.map(a=>[a.attack_id,a.position,a.pp]),
        [['AttackOutburst',0,12],['AttackCry',2,2]]);
    const seeds = p=>p.owned_items.find(i=>i.item_id==='ItemMegaSeedSpeed')?.quantity ?? 0;
    assert.equal(seeds(saved),seeds(profile)+1);
    const [[receipt]] = await pool.execute('SELECT trainer_xp FROM bot_xp_awards WHERE battle_id=?',[battle_id]);
    assert.equal(saved.xp,profile.xp+receipt.trainer_xp);
    assert.deepEqual((await pool.execute('SELECT user_id FROM trainer_growth WHERE user_id=?',[user_id]))[0],[]);
    console.log('Verified older trainer bot win, level and PvP claims, 750 coins, victory receipt, Cry prompt, slot edit and reload');
};
