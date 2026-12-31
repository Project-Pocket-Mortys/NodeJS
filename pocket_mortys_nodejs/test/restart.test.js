'use strict';
const {test} = require('node:test');
const {randomUUID} = require('node:crypto');
const startWorker = require('./start-worker');
const assert = require('node:assert/strict');
const {openStream,until} = require('./stream');
const env = require('./fixture').setupServer({growth:true});
const sql = async (query,args=[]) => (await env.pool.execute(query,args))[0];

test('capture crashes preserve one chip debit, challenge rewards and a playable Morty after login',async t=>{
    let session_id = randomUUID();
    const room = 'meadow';
    let origin = env.origin;
    async function post(path,fields={}) {
        return fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...fields}),signal:AbortSignal.timeout(5000)});
    }
    assert.equal((await post('/user/register',{username:'Restart',player_avatar_ids:['AvatarRickDefault']})).status,200);
    const [{player_id:player,owned_morty_id}] = await sql('SELECT player_id,owned_morty_id FROM owned_morties');
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await sql("UPDATE users SET session_id=?,room_id=?,state='WORLD'",[session_id,room]);
    await sql("UPDATE owned_items SET quantity=2 WHERE item_id='ItemMortyChip'");
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[player]);
    const [{id:user_id,secret,now}] = await sql('SELECT id,secret,UNIX_TIMESTAMP() AS now FROM users');
    const ends_at = require('../lib/challenges').periods(now).daily;
    const goals = [];
    for (const template_id of ['ChallengePvWMCatch','ChallengeItemUseNumber3']) {
        const template = require('../lib/challenge-boards.json').daily.templates[template_id];
        const challenge_id = randomUUID();
        await env.pool.query('INSERT INTO challenge_assignments SET ?',{user_id,challenge_id,template_id,
            ...template,progress:template.target-1,is_daily:1,ends_at});
        goals.push(challenge_id);
    }
    const progress = async ()=>sql('SELECT tag,progress,claimed_at FROM challenge_assignments WHERE is_daily=1 ORDER BY tag');
    const stock = async ()=>(await sql("SELECT quantity FROM owned_items WHERE item_id='ItemMortyChip'"))[0].quantity;
    const receipt = async id=>(await sql('SELECT * FROM wild_encounters WHERE battle_id=?',[id]))[0];
    const move = battle_id=>post('/session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMortyChip'});
    let previous,interrupted;
    const fresh = randomUUID(), foreign = randomUUID();
    for (const crash of ['before','after','reload']) {
        const spawn = randomUUID();
        const running = await startWorker(t,env,{player,room,spawn,crash});
        const {exit} = running;
        origin = running.origin;
        if (previous) {
            assert.equal((await move(previous)).status,404);
            assert.equal((await post('/session/battle/ready',{battle_id:previous})).status,404);
        }
        if (crash==='reload') {
            const stale = session_id;
            async function login() {
                const auth = await post('/user/login',{secret,consent_identifier:randomUUID()});
                assert.equal(auth.status,200);
                const url = new URL((await auth.json()).session_url);
                const live = await openStream({origin},t,url.pathname+url.search);
                session_id = live.messages.find(([name])=>name==='session:start')[1].session_id;
                return live;
            }
            const live = await login();
            assert.notEqual(session_id,stale);
            const profile = await (await post('/session/player-details')).json();
            assert.equal(profile.challenge_reward,true);
            assert.deepEqual(await progress(),[
                {tag:'BattleCatchPvWM',progress:5,claimed_at:null},{tag:'UseItemNumber',progress:3,claimed_at:null}]);
            assert.equal(profile.owned_morties.length,2);
            const caught = profile.owned_morties.find(m=>m.morty_id==='MortyScruffy');
            assert.equal(caught.variant,'Shiny');
            assert.deepEqual(profile.decks[0].owned_morty_ids,[owned_morty_id]);
            const row = await receipt(previous);
            assert.equal(row.outcome,'CAUGHT');
            assert.equal(row.turn_number,1);
            const [saved] = await sql('SELECT * FROM owned_morties WHERE id=?',[row.captured_row_id]);
            assert.equal(saved.owned_morty_id,caught.owned_morty_id);
            assert.deepEqual(await require('../lib/growth').read(env.pool,saved),row.growth_json);
            assert.equal(await stock(),1);
            assert.equal((await receipt(interrupted)).outcome,'ABANDONED');
            const active = await sql("SELECT battle_id FROM wild_encounters WHERE outcome='ACTIVE'");
            assert.deepEqual(active.map(r=>r.battle_id).sort(),[fresh,foreign].sort());
            const claim = (challenge_id,session_id)=>post('/session/challenge/claim-reward',{session_id,challenge_id});
            for (const id of goals) {
                assert.equal((await claim(id,stale)).status,401);
                const replies = await Promise.all([claim(id,session_id),claim(id,session_id)]);
                assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
            }
            const paid = await (await post('/session/player-details')).json();
            assert.equal(paid.challenge_reward,false);
            assert.equal(paid.coins,profile.coins+750);
            const serum = data=>data.owned_items.find(i=>i.item_id==='ItemSerum').quantity;
            assert.equal(serum(paid),serum(profile)+1);
            assert.equal(await stock(),1);
            assert.deepEqual(paid.owned_morties,profile.owned_morties);
            assert.ok(!live.messages.some(([n])=>['battle:turn-result','challenge:complete'].includes(n)));

            // Use the recovered capture as the lead in a new encounter on this worker.
            const frame = async name=>{
                await until(()=>live.messages.some(([n])=>n===name));
                return live.messages.find(([n])=>n===name)[1];
            };
            assert.equal((await post('/session/join-room',{world_id:'1'})).status,200);
            const lead = caught.owned_morty_id;
            assert.equal((await post('/session/deck/edit',{deck_id:1,owned_morty_ids:[lead]})).status,200);
            assert.equal((await post('/session/battle-wild-morty',{wild_morty_id:spawn})).status,200);
            const start = await frame('battle:start');
            assert.equal(start.player.active_owned_morty,lead);
            const battle_id = start.battle_id;
            assert.equal((await post('/session/battle/ready',{battle_id})).status,200);
            const finish = ()=>post('/session/battle/move',{battle_id,owned_morty_id:lead,type:'ITEM',move_id:'ItemMrMeeseek'});
            assert.equal((await finish()).status,200);
            assert.equal((await finish()).status,404);
            const turn = await frame('battle:turn-result');
            assert.equal(turn.outcome,'WIN');
            const [award] = turn.player_datas.player.xp_datas;
            assert.equal(award.owned_morty_id,lead);
            assert.equal(award.xp_earned,32);
            const trained = await (await post('/session/player-details')).json();
            assert.deepEqual(trained.owned_morties.find(m=>m.owned_morty_id===lead),award.owned_morty_datas.at(-1));
            const [updated] = await sql('SELECT * FROM owned_morties WHERE id=?',[row.captured_row_id]);
            assert.equal(updated.xp,157);
            assert.deepEqual(await require('../lib/growth').read(env.pool,updated),
                {ivs:row.growth_json.ivs,evs:{hp:45,attack:35,defence:40,speed:40}});
            assert.equal(await stock(),1);
            await live.close();
            await running.stop();

            // Recover the trained deck on a fresh process and spend one AP.
            const nextSpawn = randomUUID();
            origin = (await startWorker(t,env,{player,room,spawn:nextSpawn,crash:'reload'})).origin;
            const resumed = await login();
            const readLead = async ()=>{
                const details = await (await post('/session/player-details')).json();
                assert.equal(details.active_deck_id,1);
                assert.deepEqual(details.decks.find(d=>d.deck_id===1).owned_morty_ids,[lead]);
                return details.owned_morties.find(m=>m.owned_morty_id===lead);
            };
            const fighter = await readLead();
            assert.deepEqual(fighter,award.owned_morty_datas.at(-1));
            assert.equal((await finish()).status,404);
            assert.equal((await post('/session/join-room',{world_id:'1'})).status,200);
            assert.equal((await post('/session/battle-wild-morty',{wild_morty_id:nextSpawn})).status,200);
            const started = ()=>resumed.messages.find(([name])=>name==='battle:start');
            await until(started);
            const next = started()[1];
            assert.equal(next.player.active_owned_morty,lead);
            assert.equal((await post('/session/battle/ready',{battle_id:next.battle_id})).status,200);
            const attack = fighter.owned_attacks[0];
            assert.equal((await post('/session/battle/move',{battle_id:next.battle_id,
                owned_morty_id:lead,type:'ATTACK',move_id:attack.attack_id})).status,200);
            assert.equal((await readLead()).owned_attacks[0].pp,attack.pp-1);
            assert.equal(await stock(),1);
            await resumed.close();
            break;
        }
        if (crash==='after') {
            await sql("CREATE TRIGGER reject_cleanup AFTER UPDATE ON wild_encounters FOR EACH ROW "+
                "BEGIN IF NEW.outcome='ABANDONED' THEN SIGNAL SQLSTATE '45000'; END IF; END");
            try {
                assert.equal((await post('/session/battle-wild-morty',{wild_morty_id:spawn})).status,500);
                assert.equal((await receipt(interrupted)).outcome,'ACTIVE');
                assert.equal((await sql('SELECT battle_id FROM wild_encounters WHERE spawn_id=?',[spawn])).length,0);
                assert.equal(await stock(),2);
            } finally { await sql('DROP TRIGGER reject_cleanup'); }
        }
        assert.equal((await post('/session/battle-wild-morty',{wild_morty_id:spawn})).status,200);
        const [{battle_id}] = await sql('SELECT battle_id FROM wild_encounters WHERE spawn_id=?',[spawn]);
        await sql('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
        assert.equal((await post('/session/battle/ready',{battle_id})).status,200);
        await assert.rejects(move(battle_id),{name:'TypeError'});
        assert.equal((await exit)[0],crash==='before'?71:72);
        if (crash==='before') {
            assert.equal(await stock(),2);
            assert.deepEqual(await progress(),[
                {tag:'BattleCatchPvWM',progress:4,claimed_at:null},{tag:'UseItemNumber',progress:2,claimed_at:null}]);
            assert.equal((await sql('SELECT id FROM owned_morties')).length,1);
            const row = await receipt(battle_id);
            assert.equal(row.turn_number,0);
            assert.equal(row.captured_row_id,null);
            assert.equal(row.outcome,'ACTIVE');
            interrupted = battle_id;
            for (const [id,owner,age] of [[fresh,player,60],[foreign,randomUUID(),300]]) {
                await sql('INSERT INTO wild_encounters (battle_id,player_id,room_id,spawn_id,opponent_json,'+
                    'growth_json,current_json,next_roll,updated_at) SELECT ?,?,room_id,spawn_id,opponent_json,'+
                    'growth_json,current_json,next_roll,NOW()-INTERVAL ? SECOND FROM wild_encounters WHERE battle_id=?',
                    [id,owner,age,battle_id]);
            }
            await sql('UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 4 MINUTE WHERE battle_id=?',[battle_id]);
        }
        previous = battle_id;
    }
});
