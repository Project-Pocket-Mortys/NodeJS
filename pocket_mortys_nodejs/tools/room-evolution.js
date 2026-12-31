'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const growth = require('../lib/growth');

async function verifyEvolution(db,{session_id,player_id},post,reconnect) {
    const call = (path,fields={},status=200)=>post('/session/'+path,{session_id,...fields},status);
    const details = ()=>call('player-details');
    const room = await call('join-room',{world_id:'1'});
    await reconnect();
    const before = await details();
    const [target,a,b,c] = Array.from({length:4},()=>randomUUID());
    const inputs = growth.initial('MortyScruffy',()=>16);
    const attacks = [{attack_id:'AttackSlam',position:0,pp:7,pp_stat:12}];
    // Only provision the four specimens and a finishing item on this disposable trainer.
    let rowId,legacyId;
    for (const owned_morty_id of [target,a,b,c]) {
        const [insert] = await db.query('INSERT INTO owned_morties SET ?',{
            player_id,owned_morty_id,morty_id:'MortyScruffy',variant:'Normal',level:5,
            xp:215,xp_lower:125,xp_upper:216,hp:17,...growth.stats('MortyScruffy',5,inputs),
            evolution_points:0,attacks_array:JSON.stringify(owned_morty_id===a ? {...attacks[0],position:undefined} : attacks)});
        if (owned_morty_id===target) rowId = insert.insertId;
        if (owned_morty_id===a) legacyId = insert.insertId;
        else await growth.record(db,insert.insertId,player_id,'MortyScruffy',inputs);
    }
    // A legacy donor has no growth record. Its AP must survive swapping moves and reconnecting.
    const donor = (await details()).owned_morties.find(m=>m.owned_morty_id===a);
    assert.deepEqual(donor.owned_attacks,attacks);
    const swap = attack_ids=>call('owned_morties/learn-attacks',{owned_morties:[{owned_morty_id:a,attack_ids}]});
    await swap(['AttackCry']);
    const read = await reconnect();
    const restored = await swap([null,'AttackSlam']);
    assert.deepEqual(restored.owned_morties[0].owned_attacks,[{...attacks[0],position:1}]);
    const history = async ()=>(await db.execute(
        'SELECT attack_id,pp FROM legacy_attack_ap WHERE owned_row_id=?',[legacyId]))[0];
    assert.deepEqual(await history(),[{attack_id:'AttackCry',pp:2}]);
    const deck_id = 1;
    await call('deck/edit',{deck_id,owned_morty_ids:[target,a,b,c]});
    await call('deck/set-active',{deck_id});
    const bonuses = require('../lib/runtime').statSeedFixture ? {attack:10,defence:10,speed:5} : null;
    if (bonuses) {
        const snapshot = (await details()).owned_morties.find(m=>m.owned_morty_id===target);
        for (const [stat,amount] of Object.entries(bonuses)) {
            const item_id = 'ItemMegaSeed'+stat[0].toUpperCase()+stat.slice(1);
            const result = await call('use-item',{owned_morty_id:target,item_id});
            assert.equal(result.effect_value,amount);
            assert.deepEqual(result.owned_items,[{item_id,quantity:0}]);
            snapshot[stat+'_stat'] += amount;
            assert.deepEqual(result.owned_morties,[{...snapshot,is_poisoned:false,is_paralysed:false}]);
        }
    }
    const absorb = (ids,status)=>call('owned_morties/absorb',{owned_morty_id:target,absorb_owned_morty_ids:ids},status);
    const intact = await details();
    await db.execute('UPDATE owned_morties SET xp=xp_upper WHERE player_id=? AND owned_morty_id=?',[player_id,b]);
    try {
        await absorb([a,b],409);
        assert.deepEqual(await history(),[{attack_id:'AttackCry',pp:2}]);
        assert.deepEqual((await details()).decks,intact.decks);
    } finally {
        await db.execute('UPDATE owned_morties SET xp=215 WHERE player_id=? AND owned_morty_id=?',[player_id,b]);
    }
    assert.deepEqual((await details()).owned_morties,intact.owned_morties);
    console.log('Verified inconsistent donor growth preserves both donors, deck and legacy AP');
    const partial = await absorb([a]);
    assert.deepEqual(partial.modified,{owned_morty_id:target,evolution_points:1});
    assert.deepEqual(partial.removed,[a]);
    assert.deepEqual(await history(),[]);
    console.log('Verified unnumbered single-object legacy donor AP after reconnect and history cleanup on absorption');
    const transformed = await absorb([b,c]);
    const {created} = transformed;
    const id = created.owned_morty_id;
    assert.ok(id && ![target,a,b,c].includes(id));
    assert.deepEqual(transformed.removed,[b,c,target]);
    assert.deepEqual([created.morty_id,created.evolution_points,created.hp,created.hp_stat,created.xp],
        ['MortyUnkempt',0,18,22,215]);
    assert.deepEqual(created.owned_attacks,attacks);
    if (bonuses) {
        const base = growth.stats(created.morty_id,created.level,inputs);
        for (const [key,n] of Object.entries(bonuses)) assert.equal(created[key+'_stat'],base[key+'_stat']+n);
    }
    await absorb([b,c],404);
    async function checkSave(expected) {
        const saved = await details();
        assert.equal(saved.active_deck_id,deck_id);
        assert.deepEqual(saved.decks.find(d=>d.deck_id===deck_id).owned_morty_ids,[id]);
        assert.equal(saved.owned_morties.length,before.owned_morties.length+1);
        assert.deepEqual(saved.owned_morties.find(m=>m.owned_morty_id===id),expected);
        assert.ok(!saved.owned_morties.some(m=>[target,a,b,c].includes(m.owned_morty_id)));
    }
    const learn = status=>call('owned_morties/learn-attacks',{owned_morties:[
        {owned_morty_id:id,attack_ids:['AttackSlam','AttackFixerUpper']}
    ]},status);
    await learn(409);
    await checkSave(created);
    const move_id = 'ItemMrMeeseek';
    const [stock] = await db.execute('UPDATE owned_items SET quantity=1 WHERE player_id=? AND item_id=?',
        [player_id,move_id]);
    if (!stock.affectedRows) await db.execute('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,1)',
        [player_id,move_id]);
    await call('battle-wild-morty',{wild_morty_id:room.wild_morties[0].wild_morty_id});
    const {battle_id,player,opponent} = await read('battle:start');
    assert.equal(player.active_owned_morty,id);
    await call('battle/ready',{battle_id});
    const move = {battle_id,owned_morty_id:id,type:'ITEM',move_id};
    await call('battle/move',move);
    const result = await read('battle:turn-result');
    assert.equal(result.battle_id,battle_id);
    assert.equal(result.outcome,'WIN');
    const reward = result.player_datas.player;
    const [award] = reward.xp_datas;
    const snapshot = award.owned_morty_datas.at(-1);
    assert.equal(award.xp_earned,growth.earned(5,opponent.owned_morties[0],true));
    assert.equal(snapshot.xp,215+award.xp_earned);
    assert.ok(snapshot.level>=6);
    assert.equal(snapshot.hp_stat-snapshot.hp,4);
    assert.deepEqual(snapshot.owned_attacks,attacks);
    assert.ok(reward.attacks_to_learn.some(m=>m.owned_morty_id===id &&
        m.attacks_available.some(a=>a.attack_id==='AttackFixerUpper')));
    await call('battle/move',move,404);
    await reconnect();
    await checkSave(snapshot);
    const learned = {...snapshot,owned_attacks:[...attacks,{attack_id:'AttackFixerUpper',position:1,pp:18,pp_stat:18}]};
    assert.deepEqual((await learn()).owned_morties,[learned]);
    await checkSave(learned);
    // Save Slam's actual balance via the editor, then simulate lost equipped slots.
    const edit = attack_ids=>call('owned_morties/learn-attacks',{owned_morties:[{owned_morty_id:id,attack_ids}]});
    const editCount = async ()=>(await db.execute('SELECT COUNT(*) AS n FROM collection_receipts c '+
        "JOIN users u ON u.id=c.user_id WHERE u.player_id=? AND c.operation='learn-attacks'",[player_id]))[0][0].n;
    const earlier = await editCount();
    await edit(['AttackFixerUpper']);
    await db.execute("UPDATE owned_morties SET attacks_array='[]' WHERE id=?",[rowId]);
    await learn(409); // No saved AP for the lost Fixer Upper slot.
    await checkSave({...learned,owned_attacks:[]});
    const recovered = {...learned,owned_attacks:[{...attacks[0],position:2}]};
    assert.deepEqual((await edit([null,null,'AttackSlam'])).owned_morties,[recovered]);
    await reconnect();
    await checkSave(recovered);
    assert.equal(await editCount(),earlier+2);
    assert.deepEqual((await learn()).owned_morties,[learned]);
    console.log('Verified empty-slot recovery of seven recorded Slam AP after evolution and reconnect');
    const [[saved]] = await db.execute('SELECT * FROM owned_morties WHERE id=?',[rowId]);
    assert.equal(saved.owned_morty_id,id);
    const enemy = opponent.owned_morties[0];
    const afterWin = {ivs:inputs.ivs,evs:require('../lib/growth.json')[enemy.morty_id].base};
    if (bonuses) afterWin.bonuses = bonuses;
    assert.deepEqual(await growth.read(db,saved),afterWin);
    if (bonuses) console.log('Verified all three raid stat seeds through evolution, wild XP and reconnect');
    const [rows] = await db.execute('SELECT owned_row_id,xp_earned FROM wild_xp_awards WHERE battle_id=?',[battle_id]);
    assert.deepEqual(rows,[{owned_row_id:rowId,xp_earned:award.xp_earned}]);
    // Simulate stale saved AP caps only on the disposable evolved lead.
    const stale = learned.owned_attacks.map(m=>({...m,pp_stat:m.pp_stat+1}));
    const [staged] = await db.execute('UPDATE owned_morties SET attacks_array=? WHERE id=? AND player_id=?',
        [JSON.stringify(stale),rowId,player_id]);
    assert.equal(staged.affectedRows,1);
    const healed = {...learned,hp:learned.hp_stat,owned_attacks:learned.owned_attacks.map(m=>({...m,pp:m.pp_stat}))};
    assert.deepEqual((await call('heal')).owned_morties,[healed]);
    await reconnect();
    await checkSave(healed);
    if (require('../lib/runtime').levelSeedFixture) {
        const item_id = 'ItemMegaSeedLevelUp';
        const remaining = async ()=>(await details()).owned_items.find(m=>m.item_id===item_id).quantity;
        assert.equal(await remaining(),5);
        const seed = await call('use-item',{item_id,owned_morty_id:id});
        assert.deepEqual(seed.owned_items,[{item_id,quantity:4}]);
        const level = healed.level+1;
        assert.equal(seed.effect_value,level);
        const stats = growth.stats(healed.morty_id,level,await growth.read(db,saved));
        const expected = {...healed,...stats,hp:stats.hp_stat,level,xp:level**3,xp_lower:level**3,xp_upper:(level+1)**3};
        assert.deepEqual(seed.owned_morties,[{...expected,is_poisoned:false,is_paralysed:false}]);
        await reconnect();
        await checkSave(expected);
        assert.equal(await remaining(),4);
        console.log('Verified earned Fight Pit Level Up seed on an evolved fighter and reload');
    }
    console.log('Verified equipped AP maximum repair and full HP after evolution and reconnect');
    console.log('Verified partial absorption, evolved lead, wild level-up, unlock, damage and XP after reconnect');
    await verifyInheritedSlot(db,player_id,call,reconnect);
}
// Strawberry knows Red Mist, which Orange cannot reselect at level 35.
async function verifyInheritedSlot(db,player_id,call,reconnect) {
    const {generate}=require('../lib/wild-combat');
    const store=require('../lib/store-morty');
    const prior=await call('player-details');
    const deck=prior.decks.find(d=>d.deck_id===prior.active_deck_id);
    const setDeck=owned_morty_ids=>call('deck/edit',{deck_id:deck.deck_id,owned_morty_ids});
    const inputs=growth.initial('MortyStrawberry',()=>12);
    const target=generate('MortyStrawberry','Normal',34,inputs);
    target.xp=35**3-1;
    target.owned_attacks[3].pp=0;
    const {row,id}=await store(db,{player_id},target,inputs);
    const donors=[];
    for (let i=0;i<3;i++) {
        const donor=generate('MortyStrawberry','Normal',5,inputs);
        donors.push((await store(db,{player_id},donor,inputs)).row.owned_morty_id);
    }
    await setDeck([row.owned_morty_id]);
    const {created}=await call('owned_morties/absorb',{owned_morty_id:row.owned_morty_id,absorb_owned_morty_ids:donors});
    const {owned_morty_id}=created;
    assert.equal(created.morty_id,'MortyOrange');
    assert.deepEqual(created.owned_attacks,target.owned_attacks);
    const original=created.owned_attacks.map(m=>m.attack_id);
    const edit=(attack_ids,status)=>call('owned_morties/learn-attacks',{owned_morties:[{owned_morty_id,attack_ids}]},status);
    assert.deepEqual((await edit(original)).owned_morties,[created]);
    const move_id='ItemMrMeeseek';
    await db.execute('UPDATE owned_items SET quantity=1 WHERE player_id=? AND item_id=?',[player_id,move_id]);
    const room=await call('join-room',{world_id:'1'});
    const read=await reconnect();
    await call('battle-wild-morty',{wild_morty_id:room.wild_morties[0].wild_morty_id});
    const {battle_id,player}=await read('battle:start');
    assert.equal(player.active_owned_morty,owned_morty_id);
    await call('battle/ready',{battle_id});
    await call('battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id});
    const win=await read('battle:turn-result');
    assert.deepEqual([win.battle_id,win.outcome],[battle_id,'WIN']);
    const {attacks_to_learn,xp_datas}=win.player_datas.player;
    assert.equal(xp_datas[0].owned_morty_datas.at(-1).level,35);
    assert.ok(attacks_to_learn.some(m=>m.owned_morty_id===owned_morty_id &&
        m.attacks_available.some(a=>a.attack_id==='AttackDinnerTime')));
    const next=[...original.slice(0,3),'AttackDinnerTime'];
    const [saved]=(await edit(next)).owned_morties;
    assert.deepEqual(saved.owned_attacks.map(m=>m.attack_id),next);
    await edit(original,409);
    await reconnect();
    const profile=await call('player-details');
    assert.deepEqual(profile.owned_morties.find(m=>m.owned_morty_id===owned_morty_id),saved);
    const [history]=await db.execute('SELECT attack_id,pp FROM morty_attack_ap WHERE owned_row_id=?',[id]);
    assert.deepEqual(history,[{attack_id:'AttackRedMist',pp:0}]);
    await setDeck(deck.owned_morty_ids);
    assert.deepEqual((await call('player-details')).decks,prior.decks);
    console.log('Verified inherited Red Mist, Orange level 35, Dinner Time and rejected reselection after reconnect');
}
module.exports = {verifyEvolution};
