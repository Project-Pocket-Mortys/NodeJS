'use strict';
const assert = require('node:assert/strict');

// Only for disposable accounts on a fresh asteroid shard.
module.exports = async function raidStatus(pool,player_id,call,read) {
    const profile = ()=>call('session/player-details');
    const before = await profile();
    const deck = before.decks.find(d=>d.deck_id===before.active_deck_id);
    const [reserve] = deck.owned_morty_ids;
    const inputs = require('../lib/growth').initial('MortyBandanaJerry',()=>8);
    const member = require('../lib/wild-combat').generate('MortyBandanaJerry','Normal',5,inputs);
    const {row,id} = await require('../lib/store-morty')(pool,{player_id},member,inputs);
    const lead = row.owned_morty_id;
    const edit = owned_morty_ids=>call('session/deck/edit',{deck_id:deck.deck_id,owned_morty_ids});
    await edit([lead,reserve]);
    let spent=0,score=0;
    for (const [move_id,condition] of [['AttackFanArt','Poison'],['AttackSoCold','Paralyse']]) {
        let covered=false;
        for (let attempt=0;attempt<10 && !covered;attempt++) {
            await call('session/heal');
            await pool.execute('UPDATE owned_morties SET hp=1 WHERE id=? AND player_id=?',[id,player_id]);
            await call('session/battle-boss',{raid_boss_id:'killer_asteroid',currency:'permits'});
            const {battle_id,player,battle_type} = await read('battle:start');
            spent++;
            assert.deepEqual([battle_type,player.active_owned_morty,player.permits],['PvRB',lead,before.permits-spent]);
            const act = async (type,id,owned_morty_id=lead)=>{
                if (type!=='RUN') await call('session/battle/ready',{battle_id});
                await call('session/battle/move',{battle_id,type,move_id:id,owned_morty_id});
                const turn=await read('battle:turn-result');
                assert.equal(turn.battle_id,battle_id);
                return turn;
            };
            const turn=await act('ATTACK',move_id);
            assert.deepEqual(turn.turn_datas.map(d=>d.type),['ATTACK','ATTACK']);
            const [hit,status]=turn.turn_datas[0].effect_datas;
            const counter=turn.turn_datas[1].effect_datas[0];
            assert.equal(counter.type,'Percenthit');
            if (hit.is_accurate) {
                assert.ok(hit.damage>0);
                assert.deepEqual([status.type,status.is_accurate,status.defender_morty_datas],[condition,false,[]]);
            }
            score+=hit.damage;
            const knockedOut=counter.damage===1;
            assert.equal(turn.outcome,knockedOut?'FORCE_SWITCH':'CONTINUE');
            if (knockedOut) {
                const change=await act('SWITCH',reserve);
                assert.deepEqual(change.turn_datas.map(d=>d.type),['SWITCH']);
                assert.equal(change.player_datas.player.active_owned_morty,reserve);
            }
            assert.equal((await act('RUN',null,knockedOut?reserve:lead)).outcome,'RUN');
            const [hits]=await pool.execute('SELECT credited FROM asteroid_hits WHERE battle_id=?',[battle_id]);
            assert.deepEqual(hits,[{credited:hit.damage}]);
            const saved=await profile();
            const fighter=saved.owned_morties.find(m=>m.owned_morty_id===lead);
            const move=fighter.owned_attacks.find(a=>a.attack_id===move_id);
            assert.deepEqual([fighter.hp,move.pp,saved.permits],[1-counter.damage,move.pp_stat-1,before.permits-spent]);
            covered=hit.is_accurate && knockedOut;
        }
        assert.ok(covered,'No simultaneous hit and knockout for '+move_id);
    }
    const {results}=await call('shard/scores',{range:6});
    assert.deepEqual(results.map(r=>[r.is_player,r.score]),[[true,score]]);
    await call('session/heal');
    await edit(deck.owned_morty_ids);
    const after=await profile();
    assert.deepEqual([after.decks,after.coins,after.coupons],[before.decks,before.coins,before.coupons]);
    console.log('Verified raid poison and paralysis immunity, direct damage, forced switches and saved AP');
};
