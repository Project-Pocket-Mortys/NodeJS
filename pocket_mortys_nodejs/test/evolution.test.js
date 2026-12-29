'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setupServer } = require('./fixture');

const env = setupServer();
const [player, session, target, donor, spare, other] = Array.from({length:6}, () => randomUUID());
const attacks = JSON.stringify([
    {attack_id:'AttackLick', position:0, pp:3, pp_stat:10},
    {attack_id:'AttackFlail', position:2, pp:0, pp_stat:10}
]);
const tables = ['trade_offers','trades','mortydex','decks','owned_morties','users'];

async function query(sql, params = []) {
    const [rows] = await env.pool.execute(sql, params);
    return rows;
}

beforeEach(async () => {
    for (const table of tables) await query('DELETE FROM '+table);
    await query("INSERT INTO users(secret,session_id,player_id,state,active_deck_id,decks_owned) VALUES ('fixture',?,?,'WORLD',0,3)",
        [session,player]);
    for (const [id, owner] of [[target,player],[donor,player],[spare,player],[other,randomUUID()]]) {
        await query("INSERT INTO owned_morties (owned_morty_id,player_id,morty_id,level,xp,hp,hp_stat,attack_stat,"+
            "defence_stat,speed_stat,variant,is_locked,is_trading_locked,evolution_points,xp_lower,xp_upper,attacks_array) "+
            "VALUES (?,?,'MortyScruffy',12,1805,42,50,31,29,27,?,?,'false',?,1728,2197,?)",
            [id,owner,id === target ? 'Shiny' : 'Normal',Number(id === target),id === target ? 2 : 0,attacks]);
    }
    const decks = [[spare,target,donor],[donor,target],[donor]];
    for (const [index,ids] of decks.entries()) {
        await query('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,?,?)',
            [player,index,JSON.stringify(ids)]);
    }
});

async function post(path, data = {}) {
    const response = await fetch(env.origin+'/session/'+path, {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:session,...data})
    });
    return {status:response.status,body:await response.json()};
}

function absorb(fields = {}) {
    return post('owned_morties/absorb', {owned_morty_id:target,absorb_owned_morty_ids:[donor],...fields});
}

async function details() {
    const {status,body} = await post('player-details');
    assert.equal(status,200);
    return body;
}

async function snapshot() {
    return Promise.all(tables.map(t => query('SELECT * FROM '+t+' ORDER BY id')));
}

async function reject(status, fields = {}) {
    const before = await snapshot();
    const result = await absorb(fields);
    assert.equal(result.status,status,JSON.stringify(result.body));
    assert.ok(result.body.error.code);
    assert.deepEqual(await snapshot(),before);
}

function updatedDecks(id) {
    return [[spare,id],[id],[]].map((owned_morty_ids,deck_id) => ({deck_id,owned_morty_ids}));
}

test('below threshold a repeated donor counts once and keeps the recipient identity', async () => {
    await query('UPDATE owned_morties SET evolution_points=0 WHERE owned_morty_id=?',[target]);
    const result = await absorb({absorb_owned_morty_ids:[donor,donor]});
    assert.deepEqual(result,{status:200,body:{removed:[donor],decks:updatedDecks(target),
        modified:{owned_morty_id:target,evolution_points:1}}});
    const data = await details();
    assert.equal(data.owned_morties.find(m => m.owned_morty_id === target).evolution_points,1);
    assert.deepEqual(data.mortydex,[]);
    assert.deepEqual(data.decks,updatedDecks(target));
});

test('threshold transforms a locked recipient in every deck and persists its attack JSON', async () => {
    await query("INSERT INTO mortydex (player_id,morty_id,caught) VALUES (?,'MortyUnkempt','false')",[player]);
    const prior = (await details()).owned_morties.find(m => m.owned_morty_id === target);
    const {status,body} = await absorb();
    assert.equal(status,200);
    assert.deepEqual(Object.keys(body).sort(),['created','decks','removed']);
    const id = body.created.owned_morty_id;
    assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.ok(![target,donor,spare,other].includes(id));
    assert.deepEqual(body.created,{...prior,owned_morty_id:id,morty_id:'MortyUnkempt',evolution_points:0});
    assert.deepEqual(body.created.owned_attacks,JSON.parse(attacks));
    assert.deepEqual(body.removed,[donor,target]);
    assert.deepEqual(body.decks,updatedDecks(id));
    const after = await details();
    assert.deepEqual(after.decks,body.decks);
    assert.deepEqual(after.owned_morties.map(m => m.owned_morty_id),[spare,id]);
    assert.deepEqual(after.owned_morties[1],body.created);
    assert.deepEqual(after.mortydex,[{morty_id:'MortyUnkempt',caught:true}]);
    assert.deepEqual(await query('SELECT attacks_array FROM owned_morties WHERE owned_morty_id=?',[id]),
        [{attacks_array:attacks}]);
    await reject(404);
});

test('concurrent final requests create one identity and one dex entry', async () => {
    const results = await Promise.all([absorb(),absorb(),absorb()]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,404,404]);
    const winner = results.find(r=>r.status === 200).body.created;
    const data = await details();
    assert.deepEqual(data.owned_morties.map(m=>m.owned_morty_id),[spare,winner.owned_morty_id]);
    assert.deepEqual(data.mortydex,[{morty_id:'MortyUnkempt',caught:true}]);
});

test('invalid sessions, foreign targets and excess points do not modify either owner', async () => {
    await reject(401,{session_id:randomUUID()});
    await reject(404,{owned_morty_id:other});
    await reject(409,{absorb_owned_morty_ids:[donor,spare]});
});

test('locked or pit-assigned donors and trade-locked recipients are protected', async () => {
    await query('UPDATE owned_morties SET is_locked=1 WHERE owned_morty_id=?',[donor]);
    await reject(409);
    await query("UPDATE owned_morties SET is_locked=0,fight_pit_id='pit' WHERE owned_morty_id=?",[donor]);
    await reject(409);
    await query("UPDATE owned_morties SET fight_pit_id=NULL,is_trading_locked='true' WHERE owned_morty_id=?",[donor]);
    await reject(409);
    await query("UPDATE owned_morties SET is_trading_locked=IF(owned_morty_id=?,'true','false')",[target]);
    await reject(409);
});

test('trade listing and offer references survive attempted consumption', async () => {
    const trade = randomUUID();
    await query('INSERT INTO trades(trade_id,player_id,morty_trade_id) VALUES (?,?,?)',[trade,player,target]);
    await reject(409);
    await query('UPDATE trades SET morty_trade_id=? WHERE trade_id=?',[other,trade]);
    await query('INSERT INTO trade_offers(trade_offer_id,trade_id,player_id,morty_offer_id) VALUES (?,?,?,?)',
        [randomUUID(),trade,player,donor]);
    await reject(409);
});

test('incompatible species, mismatched rare variants and malformed variants fail closed', async () => {
    for (const [species,variant] of [['MortyScruffy','Pulsing'],['MortyScruffy','Unknown'],['MortyGunk','Normal']]) {
        await query('UPDATE owned_morties SET morty_id=?,variant=? WHERE owned_morty_id=?',[species,variant,donor]);
        await reject(409);
    }
});

test('a donor cannot be the last living active deck member', async () => {
    await query('UPDATE owned_morties SET hp=0 WHERE owned_morty_id IN (?,?)',[target,spare]);
    await reject(409);
});

test('a late dex failure rolls back donor, deck and recipient changes before retry', async () => {
    await query("CREATE TRIGGER fail_dex BEFORE INSERT ON mortydex FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture'");
    try {
        await reject(500);
    } finally {
        await query('DROP TRIGGER fail_dex');
    }
    assert.equal((await absorb()).status,200);
});

test('only the owning session can change a donor lock', async () => {
    const lock = fields => post('owned_morties/lock',{owned_morty_id:donor,is_locked:true,...fields});
    const before = await snapshot();
    assert.equal((await lock({session_id:randomUUID(),player_id:player})).status,401);
    assert.equal((await lock({player_id:randomUUID()})).status,401);
    assert.equal((await lock({owned_morty_id:other})).status,404);
    assert.deepEqual(await snapshot(),before);
    assert.equal((await lock()).body.player_id,player);
    await reject(409);
    assert.equal((await lock({is_locked:false})).status,200);
    assert.equal((await absorb()).status,200);
    assert.equal((await lock()).status,404);
});

test('pending and active battles protect both parties until release', async () => {
    const release = require('../lib/evolution').reserveParty(player);
    try { await reject(409); } finally { release(); }
    try {
        for (const side of ['player','opponent']) {
            env.battles.set('fixture',{state:'ACTIVE',[side]:{player_id:player}});
            await reject(409);
        }
        env.battles.get('fixture').state = 'ENDED';
        assert.equal((await absorb()).status,200);
    } finally { env.battles.delete('fixture'); }
});

test('terminal species, mixed ownership and corrupt decks preserve all rows', async () => {
    await query('UPDATE owned_morties SET evolution_points=0');
    await reject(409,{absorb_owned_morty_ids:[donor,other]});
    await query("UPDATE owned_morties SET morty_id='MortyDefault'");
    await reject(409);
    await query("UPDATE owned_morties SET morty_id='MortyScruffy'");
    await query("UPDATE decks SET owned_morty_ids='{}' WHERE deck_id=1");
    await reject(409);
});

test('wild and bot party selection reads the evolved owner deck even at index zero', async () => {
    const {activeParty} = require('../lib/party');
    const second = randomUUID();
    await query('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,0,?)',[second,JSON.stringify([other])]);
    const {body} = await absorb();
    assert.deepEqual(await activeParty(env.pool,second,0),[other]);
    assert.deepEqual(await activeParty(env.pool,player,0),[spare,body.created.owned_morty_id]);
    assert.deepEqual(await activeParty(env.pool,player,1),[body.created.owned_morty_id]);
    assert.deepEqual(await activeParty(env.pool,player,2),[]);
});

test('legacy learning retains inherited AP across sparse reordering and retry',async () => {
    const {body:{created}} = await absorb();
    const owned_morty_id = created.owned_morty_id;
    const entry = {owned_morty_id,attack_ids:['AttackFlail',null,'AttackCry','AttackLick']};
    const expected = [
        {attack_id:'AttackFlail',position:0,pp:0,pp_stat:10},
        {attack_id:'AttackCry',position:2,pp:2,pp_stat:18},
        {attack_id:'AttackLick',position:3,pp:3,pp_stat:18}
    ];
    for (let attempt=0;attempt<2;attempt++) {
        const result = await post('owned_morties/learn-attacks',{owned_morties:[entry]});
        assert.equal(result.status,200);
        assert.deepEqual(result.body.owned_morties[0].owned_attacks,expected);
        const saved = (await details()).owned_morties.find(m=>m.owned_morty_id===owned_morty_id);
        assert.deepEqual(saved.owned_attacks,expected);
    }
});

test('legacy learning accepts a single saved attack and an empty roster',async () => {
    await query('UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id=?',
        [JSON.stringify({attack_id:'AttackCry',pp:0}),target]);
    await query('UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id=?',['[]',spare]);
    const result = await post('owned_morties/learn-attacks',{owned_morties:
        [target,spare].map(owned_morty_id=>({owned_morty_id,attack_ids:['AttackCry']}))});
    assert.equal(result.status,200);
    assert.deepEqual(result.body.owned_morties.map(m=>m.owned_attacks[0].pp),[0,2]);
});

test('legacy learning rolls back ambiguous or invalid retained balances',async () => {
    for (const bad of [[{attack_id:'AttackCry',pp:19}],
        [{attack_id:'AttackCry',pp:3},{attack_id:'AttackCry',pp:0}]]) {
        await query('UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id=?',[JSON.stringify(bad),spare]);
        const before = await snapshot();
        const result = await post('owned_morties/learn-attacks',{owned_morties:
            [target,spare].map(owned_morty_id=>({owned_morty_id,attack_ids:['AttackCry']}))});
        assert.equal(result.status,409);
        assert.deepEqual(await snapshot(),before);
    }
});

test('legacy learning rejects repeated moves per member and rolls back earlier edits',async () => {
    const path = 'owned_morties/learn-attacks';
    const first = {owned_morty_id:target,attack_ids:['AttackCry']};
    const second = {owned_morty_id:spare,attack_ids:[null,'AttackCry',null,'AttackCry']};
    const before = await snapshot();
    assert.deepEqual(await post(path,{owned_morties:[first,second]}),
        {status:409,body:{error:{code:'FAILED'}}});
    assert.deepEqual(await snapshot(),before);

    // Distinct members can use the same move. Slots past the fourth stay ignored.
    second.attack_ids = [null,'AttackCry',null,null,'AttackCry'];
    const edited = await post(path,{owned_morties:[first,second]});
    assert.equal(edited.status,200);
    const saved = (await details()).owned_morties;
    for (const [id,position] of [[target,0],[spare,1]]) {
        assert.deepEqual(saved.find(m=>m.owned_morty_id===id).owned_attacks,
            [{attack_id:'AttackCry',position,pp:2,pp_stat:18}]);
    }
});

test('legacy learning needs no growth tables and caps the two-point allowance at the bundled maximum',async () => {
    const path = 'owned_morties/learn-attacks';
    const owned_morties = [{owned_morty_id:target,attack_ids:['AttackAntiMatterBomb',null,'AttackCry',null]}];
    assert.deepEqual(await post(path,{session_id:'',owned_morties}),{status:400,body:{error:{code:'BAD_REQUEST'}}});
    assert.deepEqual(await post(path,{session_id:randomUUID(),owned_morties}),
        {status:401,body:{error:{code:'NOT_AUTHENTICATED'}}});
    const {status,body} = await post(path,{owned_morties});
    assert.equal(status,200);
    const [morty] = body.owned_morties;
    assert.deepEqual(morty.owned_attacks,[{attack_id:'AttackAntiMatterBomb',position:0,pp:1,pp_stat:1},
        {attack_id:'AttackCry',position:2,pp:2,pp_stat:18}]);
    assert.deepEqual((await details()).owned_morties.find(m => m.owned_morty_id===target),morty);
    assert.equal((await post('heal')).status,200);
    const after = (await details()).owned_morties.find(m => m.owned_morty_id===target);
    assert.deepEqual(after.owned_attacks.map(m=>m.pp),[1,18]);
});

const activate = (deck_id=1)=>post('deck/set-active',{deck_id});
const edit = (owned_morty_ids,deck_id=1)=>post('deck/edit',{deck_id,owned_morty_ids});
async function rejectDeck(request,status=409,code='FAILED') {
    const before = await snapshot();
    assert.deepEqual(await request(),{status,body:{success:false,error:{code}}});
    assert.deepEqual(await snapshot(),before);
}

test('both deck writes respect trade reservations, even on saved parties and stale offers',async ()=>{
    const blocked = async ()=>{
        await rejectDeck(()=>activate());
        await rejectDeck(()=>edit([donor,spare]));
    };
    await query("UPDATE owned_morties SET is_trading_locked='true' WHERE owned_morty_id=?",[donor]);
    await blocked();
    await query("UPDATE owned_morties SET is_trading_locked='false'");
    await query('INSERT INTO trades(trade_id,player_id,morty_trade_id) VALUES (?,?,?)',[randomUUID(),player,donor]);
    await blocked();
    await query('DELETE FROM trades');
    await query('INSERT INTO trade_offers(trade_offer_id,trade_id,player_id,morty_offer_id) VALUES (?,?,?,?)',
        [randomUUID(),randomUUID(),other,donor.toUpperCase()]);
    await blocked();
    assert.equal((await edit([target,spare])).status,200);
    assert.equal((await activate()).status,200);
    assert.equal((await edit([],2)).status,200);
});

test('deck activation validates current ownership, party health and unambiguous slots',async ()=>{
    for (const ids of [[other],[randomUUID()],[target,target],[],[null]]) {
        await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=1',[JSON.stringify(ids)]);
        await rejectDeck(()=>activate());
    }
    await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=1',[JSON.stringify([target])]);
    await query('UPDATE owned_morties SET hp=0 WHERE owned_morty_id=?',[target]);
    await rejectDeck(()=>activate());
    await rejectDeck(()=>edit([target]));
    assert.equal((await edit([target,spare])).status,200);
    await query('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,1,?)',[player,JSON.stringify([spare])]);
    await rejectDeck(()=>activate());
    await rejectDeck(()=>edit([target,spare]));
});

test('active battles and ambiguous sessions cannot change party membership',async ()=>{
    env.battles.set('fixture',{state:'ACTIVE',player_id:player});
    try {
        await rejectDeck(()=>activate());
        await rejectDeck(()=>edit([spare]));
    } finally { env.battles.delete('fixture'); }
    await query("INSERT INTO users(secret,session_id,player_id) VALUES ('second',?,?)",[session,randomUUID()]);
    await rejectDeck(()=>activate(),401);
    await rejectDeck(()=>edit([target]),401);
});

test('evolved identity survives deck edit, activation and reload without reviving retired IDs',async ()=>{
    const {created} = (await absorb()).body;
    const id = created.owned_morty_id;
    await rejectDeck(()=>edit([target]));
    await rejectDeck(()=>edit([donor]));
    const changed = await edit([id,spare]);
    assert.equal(changed.status,200);
    assert.deepEqual(changed.body.decks.find(d=>d.deck_id===1).owned_morty_ids,[id,spare]);
    assert.equal((await activate(0)).body.active_deck_id,0);
    assert.equal((await activate()).body.active_deck_id,1);
    const profile = await details();
    assert.equal(profile.active_deck_id,1);
    assert.deepEqual(profile.decks.find(d=>d.deck_id===1).owned_morty_ids,[id,spare]);
});

test('invalid deck edits cannot silently empty a party or return an unknown Android code',async ()=>{
    await rejectDeck(()=>edit([null]),409,'OWNED_MORTY_IDS_INVALID');
    await rejectDeck(()=>edit([target,'']),409,'OWNED_MORTY_IDS_INVALID');
    await rejectDeck(()=>edit(Array.from({length:6},()=>randomUUID())),409,'OWNED_MORTY_IDS_LENGTH');
    await rejectDeck(()=>activate('1'),400,'DECK_ID_INVALID');
    await rejectDeck(()=>activate(3),409,'DECK_ID_INVALID');
    await rejectDeck(()=>edit([target],-1),409,'DECK_ID_INVALID');
});

test('late activation failure rolls back an edited deck and releases the party',async ()=>{
    await query("CREATE TRIGGER reject_activation BEFORE UPDATE ON users FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { await rejectDeck(()=>edit([spare]),500); }
    finally { await query('DROP TRIGGER reject_activation'); }
    const response = await edit([spare,spare,target]);
    assert.equal(response.status,200);
    assert.equal(response.body.active_deck_id,1);
    assert.deepEqual(response.body.decks.find(d=>d.deck_id===1).owned_morty_ids,[spare,target]);
    assert.deepEqual(Object.keys(response.body).sort(),['active_deck_id','decks','decks_owned','level','player_avatar_id',
        'player_id','streak','tags','username','xp','xp_lower','xp_upper']);
});

test('competing evolution and saved deck selection leave only live owned IDs',async ()=>{
    const [evolution,selection] = await Promise.all([absorb(),activate()]);
    assert.ok([200,409].includes(selection.status));
    assert.ok([200,409].includes(evolution.status));
    assert.ok(selection.status===200 || evolution.status===200);
    const profile = await details();
    const owned = new Set(profile.owned_morties.map(m=>m.owned_morty_id));
    assert.ok(profile.decks.every(deck=>deck.owned_morty_ids.every(id=>owned.has(id))));
    if (evolution.status===200) {
        assert.ok(owned.has(evolution.body.created.owned_morty_id));
        assert.ok(!owned.has(target) && !owned.has(donor));
    }
});

test('evolution rewrites escaped deck references in place and preserves order on reload',async ()=>{
    const ids = [spare,target,donor];
    const raw = JSON.stringify(JSON.stringify(ids)).slice(1,-1);
    await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=0',[raw]);
    const before = await details();
    assert.deepEqual(before.decks[0].owned_morty_ids,ids);
    const {status,body} = await absorb();
    assert.equal(status,200);
    const evolved = body.created.owned_morty_id;
    assert.notEqual(evolved,target);
    assert.deepEqual(body.decks.map(d=>d.owned_morty_ids),[[spare,evolved],[evolved],[]]);
    const saved = await details();
    assert.deepEqual(saved.decks,body.decks);
    assert.deepEqual(saved.owned_morties.map(m=>m.owned_morty_id),[spare,evolved]);
});

test('legacy AP history survives evolution and retries and cascades with donors',async t => {
    const sql = require('node:fs').readFileSync(require.resolve('../migrations/019-legacy-attack-ap.sql'),'utf8');
    await env.pool.query(sql);
    t.after(()=>env.pool.query('DROP TABLE legacy_attack_ap'));
    const edit = (...owned_morties)=>post('owned_morties/learn-attacks',{owned_morties});
    const cry = owned_morty_id=>({owned_morty_id,attack_ids:['AttackCry']});
    const history = ()=>query('SELECT attack_id,pp FROM legacy_attack_ap ORDER BY owned_row_id,attack_id');
    const previous = [{attack_id:'AttackFlail',pp:0},{attack_id:'AttackLick',pp:3}];
    assert.equal((await edit(cry(target),cry(donor))).status,200);
    await env.pool.query(sql);
    assert.deepEqual(await history(),[...previous,...previous]);
    const {body:{created}} = await absorb();
    const owned_morty_id = created.owned_morty_id;
    assert.deepEqual(await history(),previous);

    const restore = {owned_morty_id,attack_ids:[null,'AttackFlail','AttackLick']};
    const before = await snapshot();
    assert.equal((await edit(restore,cry(other))).status,409);
    assert.deepEqual(await history(),previous);
    assert.deepEqual(await snapshot(),before);

    await query("UPDATE legacy_attack_ap SET pp=99 WHERE attack_id='AttackFlail'");
    assert.equal((await edit(restore)).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.equal((await history())[0].pp,99);
    await query("UPDATE legacy_attack_ap SET pp=0 WHERE attack_id='AttackFlail'");

    const results = await Promise.all([edit(restore),edit(restore)]);
    for (const result of results) {
        assert.equal(result.status,200);
        assert.deepEqual(result.body.owned_morties[0].owned_attacks.map(m=>m.pp),[0,3]);
    }
    assert.deepEqual(await history(),[{attack_id:'AttackCry',pp:2}]);
    const reloaded = (await details()).owned_morties.find(m=>m.owned_morty_id===owned_morty_id);
    assert.deepEqual(reloaded.owned_attacks,results[0].body.owned_morties[0].owned_attacks);
});

for (const role of ['target','donor']) test('evolution deck integrity rejects a retained alias of the '+role,async()=>{
    const key=role==='target'?target:donor;
    await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=2',[JSON.stringify([donor,key.toUpperCase()])]);
    await reject(409);
    await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=2',[JSON.stringify([donor])]);
    const result=await absorb();
    assert.equal(result.status,200);
    assert.deepEqual(result.body.decks,updatedDecks(result.body.created.owned_morty_id));
});

test('profile, currency, favorite and deck responses preserve older UUID lists without rewriting them',async ()=>{
    const raw=[' '+spare+', '+target+' ',JSON.stringify(donor),target];
    const decks=[[spare,target],[donor],[target]].map((owned_morty_ids,deck_id)=>({deck_id,owned_morty_ids}));
    for (const [i,text] of raw.entries()) await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=?',[text,i]);
    const profile=await details();
    assert.deepEqual(profile.decks,decks);
    assert.deepEqual(profile.owned_morties.map(m=>m.owned_morty_id),[spare,target,donor]);
    const currency=await post('player-details',{include:['currency']});
    assert.deepEqual(currency.body.decks,decks);
    assert.ok(!Object.hasOwn(currency.body,'owned_morties'));
    const favorite=await post('owned_morties/lock',{owned_morty_id:target,is_locked:false});
    assert.deepEqual(favorite.body.decks,decks);
    assert.equal((await details()).owned_morties[1].is_locked,false);
    await rejectDeck(()=>activate(1));
    await reject(409);
    assert.deepEqual((await query('SELECT owned_morty_ids FROM decks ORDER BY deck_id')).map(d=>d.owned_morty_ids),raw);
    const updated=await edit([target,donor],1);
    decks[1].owned_morty_ids=[target,donor];
    assert.deepEqual(updated.body.decks,decks);
    assert.deepEqual((await details()).decks,decks);
    assert.deepEqual((await query('SELECT owned_morty_ids FROM decks ORDER BY deck_id')).map(d=>d.owned_morty_ids),
        [raw[0],JSON.stringify([target,donor]),raw[2]]);
    await reject(409);
    assert.equal((await edit([spare,target],0)).status,200);
    assert.equal((await edit([target],2)).status,200);
    const result=await absorb();
    assert.equal(result.status,200);
    const evolved=result.body.created.owned_morty_id;
    assert.deepEqual((await details()).decks.map(d=>d.owned_morty_ids),[[spare,evolved],[evolved],[evolved]]);
});

test('legacy profile fallback rejects ambiguous, unowned and malformed lists without a partial favorite write',async ()=>{
    const alias='abcdefab-1234-4321-abcd-000000000001';
    await query('UPDATE owned_morties SET owned_morty_id=? WHERE owned_morty_id=?',[alias,spare]);
    for (const raw of [other,randomUUID(),alias.toUpperCase(),target+','+target,target+',',','+target,
        JSON.stringify(target+','+spare),JSON.stringify(JSON.stringify(target)),[target,spare,donor,other,randomUUID(),randomUUID()].join(',')]) {
        await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=2',[raw]);
        const before=await snapshot();
        for (const response of [await post('player-details'),await post('player-details',{include:['currency']}),
            await post('owned_morties/lock',{owned_morty_id:target,is_locked:false})]) {
            assert.deepEqual(response,{status:409,body:{error:{code:'FAILED'}}});
        }
        assert.deepEqual(await snapshot(),before);
    }
});

test('a fainted legacy party can heal in saved order before the first explicit edit',async ()=>{
    const raw=spare+', '+target;
    await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=0',[raw]);
    await query('UPDATE owned_morties SET hp=0');
    await rejectDeck(()=>edit([spare,target],0));
    const response=await post('heal');
    assert.equal(response.status,200);
    assert.deepEqual(response.body.owned_morties.map(m=>m.owned_morty_id),[spare,target]);
    for (const m of response.body.owned_morties) {
        assert.equal(m.hp,50);
        assert.ok(m.owned_attacks.length===2 && m.owned_attacks.every(a=>a.pp===a.pp_stat && a.pp>0));
    }
    const profile=await details();
    assert.deepEqual(profile.owned_morties.slice(0,2),response.body.owned_morties);
    assert.equal(profile.owned_morties[2].hp,0);
    assert.equal((await query('SELECT hp FROM owned_morties WHERE owned_morty_id=?',[other]))[0].hp,0);
    assert.equal((await query('SELECT owned_morty_ids FROM decks WHERE deck_id=0'))[0].owned_morty_ids,raw);
    assert.equal((await edit([spare,target],0)).status,200);
    assert.equal((await activate(0)).status,200);
    for (const value of [target,JSON.stringify(target)]) {
        await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=0',[value]);
        await query('UPDATE owned_morties SET hp=0');
        assert.deepEqual((await post('heal')).body.owned_morties.map(m=>m.owned_morty_id),[target]);
    }
});

test('healing never drops malformed deck entries or accepts ambiguous members',async ()=>{
    for (const raw of [target+',',target+','+other,target+','+target,JSON.stringify([target,'']),
        JSON.stringify([[target]]),JSON.stringify([target,null]),JSON.stringify(target+','+spare)]) {
        await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=0',[raw]);
        const before=await snapshot();
        assert.ok([400,409].includes((await post('heal')).status),raw);
        assert.deepEqual(await snapshot(),before);
    }
    await query('UPDATE decks SET owned_morty_ids=? WHERE deck_id=0',[target]);
    await query('UPDATE owned_morties SET owned_morty_id=? WHERE owned_morty_id=?',[target,other]);
    const before=await snapshot();
    assert.equal((await post('heal')).status,409);
    assert.deepEqual(await snapshot(),before);
});

test('healing returns trainer advancement committed before the account lock',async t=>{
    const acquire=env.pool.getConnection.bind(env.pool);
    let advanced=false;
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const execute=db.execute.bind(db);
        t.mock.method(db,'execute',async (statement,...args)=>{
            if (!advanced && /FROM users .*FOR UPDATE/i.test(statement)) {
                await query('UPDATE users SET level=3,xp=315,xp_lower=300,xp_upper=600,streak=2');
                advanced=true;
            }
            return execute(statement,...args);
        });
        return db;
    });
    const response=await post('heal');
    assert.ok(advanced);
    assert.equal(response.status,200);
    const {level,xp,xp_lower,xp_upper,streak}=response.body;
    assert.deepEqual([level,xp,xp_lower,xp_upper,streak],[3,315,300,600,2]);
});
