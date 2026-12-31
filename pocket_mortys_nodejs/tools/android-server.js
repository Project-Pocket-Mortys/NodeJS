'use strict';
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const {resolve} = require('node:path');
const {assets} = require('./android-assets');
const {createDatabase} = require('./isolated-db');
const runtime = require('../lib/runtime');
const olderBot = process.argv.includes('--older-bot');
const defaultCapture = process.argv.includes('--default-capture');
const checkOnly = process.argv.includes('--check');
const storageFixture = process.argv.includes('--storage-tutorial-fixture');
const routeApp = process.argv.includes('--route-app');
const events = process.argv.includes('--events') ? require('./android-events') : null;
const huntRoot = require('./hunt-families').select(process.argv.slice(2));
const preview = process.argv.includes('--shop-preview') ? require('./shop-preview') : null;
const huntText = process.argv.includes('--hunt-text-preview');
const trading = process.argv.includes('--trading');
const {port,udpPort} = require('./emulator-movement').fixturePorts(checkOnly);
const origin = 'http://127.0.0.1:'+port;
let database,stopping;
const devices = [];
const peerIndex = process.argv.indexOf('--peer-emulator');
const activeStreams = new Set();
const index = process.argv.indexOf('--emulator');
const udpHost = index===-1 ? '10.0.2.2' : '127.0.0.1';
async function stop(code) {
    if (stopping) return;
    stopping = true;
    const server = runtime.android;
    server?.listener?.close();
    server?.listener?.closeAllConnections();
    // Session event polls unsubscribe on request close, after socket destruction.
    await Promise.all([...activeStreams].map(req=>new Promise(resolve=>{
        const timeout = setTimeout(()=>{
            console.error('Timed out waiting for SSE cleanup');
            code = 1;
            resolve();
        },3000);
        req.once('close',()=>{ clearTimeout(timeout); resolve(); });
    })));
    await runtime.stopIntervals();
    try { server?.udpServer?.close(); } catch {}
    const cleanup = await Promise.allSettled([...devices.map(device=>device.close()),database?.close()]);
    if (cleanup.some(result=>result.status==='rejected')) {
        console.error('Temporary fixture cleanup failed. Check the emulator helper and Docker container.');
        code = 1;
    }
    process.exit(code);
}

async function movement(session,signal,post,openSession,read) {
    const packet = Buffer.alloc(24);
    Buffer.from(session.session_id.replaceAll('-',''),'hex').copy(packet);
    packet.writeUInt16LE(1,16);
    packet[18] = 37;
    packet[20] = 58;
    // Exercise binary values vulnerable to Windows console translation.
    packet[22] = 26;
    const peer = await openSession('RoomPeer');
    const auth = {session_id:peer.session_id};
    const join = world_id=>post('/session/join-room',{...auth,world_id});
    await join('1');
    const dgram = require('node:dgram');

    async function endpoint(device) {
        const messages = [];
        if (device) {
            const proc = await device.probe(frame=>messages.push(frame));
            return {messages,send:(msg,done)=>proc.stdin.write(msg.toString('hex'),done)};
        }
        const udp = dgram.createSocket('udp4');
        signal.addEventListener('abort',()=>udp.close(),{once:true});
        udp.on('message',msg=>messages.push(msg));
        return {messages,send:(msg,done)=>udp.send(msg,udpPort,'127.0.0.1',done)};
    }
    const positions = require('../lib/world').livePlayerPositions;
    const bytes = id=>Buffer.from(id.replaceAll('-',''),'hex');
    const delay = require('node:timers/promises').setTimeout;
    async function send(socket,user,x,y=58) {
        const msg = Buffer.from(packet);
        bytes(user.session_id).copy(msg);
        msg[18] = x;
        msg[20] = y;
        msg.writeUInt16LE(x===37 ? 0x0a0d : x,16);
        const previous = positions.get(user.player_id);
        await new Promise((ok,fail)=>socket.send(msg,err=>err?fail(err):ok()));
        for (let i=0;i<80;i++) {
            const current = positions.get(user.player_id);
            if (current!==previous && current?.x===x && current.y===y) break;
            await delay(25);
        }
        assert.notEqual(positions.get(user.player_id),previous);
        assert.equal(positions.get(user.player_id)?.x,x);
        assert.equal(positions.get(user.player_id)?.y,y);
        return Buffer.concat([bytes(user.player_id),msg.subarray(16)]);
    }
    async function relay(from,user,to,x,expected) {
        const msg = await send(from,user,x);
        const seen = ()=>to.messages.some(data=>data.equals(msg));
        for (let i=0;i<(expected?100:16) && !seen();i++) await delay(25);
        assert.equal(seen(),expected,'Unexpected relay result at x='+x);
        return msg;
    }
    const receiver = await endpoint(devices[1]);
    const sender = await endpoint(devices[0]);
    await send(receiver,peer,20);
    await relay(sender,session,receiver,37,true);
    await relay(receiver,peer,sender,19,true);
    await join('2');
    const isolated = await relay(sender,session,receiver,38,false);
    assert.ok(!positions.has(peer.player_id));
    const room = await join('1');
    await send(receiver,peer,21);
    const pickup = room.pickups[0];
    await send(receiver,peer,...pickup.placement);
    await require('./room-encounters').checkPickup(auth,room,post,read);
    // The pickup reload rejoins the room, so register the UDP address again.
    await send(receiver,peer,22);
    await relay(sender,session,receiver,39,true);
    await relay(receiver,peer,sender,23,true);
    assert.ok(!receiver.messages.some(frame=>frame.equals(isolated)),'Late cross-room delivery');
    assert.equal((await post('/session/leave-room',auth)).success,true);
    await relay(sender,session,receiver,40,false);
    assert.ok(!positions.has(peer.player_id));
    console.log('Verified bidirectional UDP relay and isolation after transfer, rejoin and leave with',devices.length,'emulators');
    async function checkRotatedMovement(current) {
        assert.ok(!positions.has(session.player_id));
        await send(receiver,peer,24);
        const retired = Buffer.from(packet);
        retired[18] = 41;
        retired.writeUInt16LE(41,16);
        await new Promise((ok,fail)=>sender.send(retired,err=>err?fail(err):ok()));
        await relay(sender,current,receiver,42,true);
        const stale = Buffer.concat([bytes(session.player_id),retired.subarray(16)]);
        assert.ok(!receiver.messages.some(frame=>frame.equals(stale)));
    }
    return {peer,moveTo:(x,y,user=session)=>send(sender,user,x,y),checkRotatedMovement};
}

async function verifyBundles(content,base,label) {
    async function download(path) {
        const options = {redirect:'error',signal:AbortSignal.timeout(30000)};
        const response = await fetch(base+path,options);
        assert.equal(response.status,200,path);
        const bytes = Buffer.from(await response.arrayBuffer());
        assert.ok(bytes.equals(content.files.get(path)),label+' asset mismatch '+path);
        return {bytes,etag:response.headers.get('etag')};
    }
    const path = '/'+content.manifestPath;
    const {bytes,etag} = await download(path);
    const manifest = JSON.parse(bytes);
    assert.equal(content.versionReport,`Android manifest ${manifest.version}, mpdata ${manifest.mpdata.version}, `+
        `spdata ${manifest.spdata.version}, text ${manifest.text.version}`);
    assert.equal(manifest.version,huntText ? (preview?'1022':'1021') : (preview?'1016':'1015'));
    assert.equal(manifest.text.version,huntText?'1007':'1004');
    assert.equal(manifest.mpdata.version,preview?'1054':'1053');
    assert.equal(manifest.spdata.version,'1047');
    const paths = new Set();
    let total = 0;
    for (const item of Object.values(manifest)) {
        if (!item.url) continue;
        const url = new URL(item.url);
        assert.equal(url.origin,'http://localhost:8087');
        assert.ok(!paths.has(url.pathname),'Duplicate bundle '+url.pathname);
        paths.add(url.pathname);
        total += (await download(url.pathname)).bytes.length;
    }
    assert.equal(paths.size,155);
    assert.ok(etag);
    const cached = await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{'If-None-Match':etag,'Cache-Control':'max-age=0'}});
    assert.equal(cached.status,304);
    assert.equal((await cached.arrayBuffer()).byteLength,0);
    console.log('Verified manifest, 155 Android bundles,',total,'bytes and conditional manifest on',label);
    return manifest;
}

function listenForCommands(input,content) {
    const consoleInput=require('node:readline').createInterface({input,crlfDelay:Infinity});
    consoleInput.on('line',line=>{
        if (line.trim()==='stop') void stop(0);
        if (line.trim()==='rearm' && !stopping) {
            content.rearmProbe();
            if (!checkOnly) console.log('Next connectivity probe will return 503 once. Launch Unity now.');
        }
    });
}

async function verify(content,wildFixture,parkTeams) {
    const routes = new Map();
    const endpoints = [];
    for (const device of devices) endpoints.push(await device.http(port));
    async function post(path,fields,expected=200,headers={},endpoint) {
        const session = fields.session_id ?? headers.authorization?.slice(7);
        const base = endpoint ?? routes.get(session);
        assert.ok(base,'Missing session transport for '+path);
        const response = await fetch(base+path,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
            body:JSON.stringify(fields),signal:AbortSignal.timeout(10000)});
        if (response.status!==expected && fields.recipe_id) {
            const failure = await response.json();
            assert.fail(path+' '+fields.recipe_id+' returned '+response.status+' '+failure.error?.code);
        }
        assert.equal(response.status,expected,path);
        return response.json();
    }
    const commands=new (require('node:stream').PassThrough)();
    listenForCommands(commands,content);
    for (let launch=0;launch<2;launch++) {
        if (launch) {
            commands.write('re');
            assert.equal((await fetch(origin+'/_research/online')).status,204);
            commands.end('arm\r\n');
        }
        for (const expected of [503,204,204]) {
            const probe=await fetch(origin+'/_research/online');
            assert.equal(probe.status,expected);
            assert.equal(probe.headers.get('cache-control'),'no-store');
        }
    }
    console.log('Verified two cold starts with a console probe reset');
    for (const base of [origin,...endpoints]) {
        const start = Date.now();
        const clock = await fetch(base+'/time',{signal:AbortSignal.timeout(5000)});
        assert.equal(clock.status,200);
        const {utc_timestamp} = await clock.json();
        assert.ok(Number.isSafeInteger(utc_timestamp) && utc_timestamp>=start && utc_timestamp<=Date.now());
        const region = await fetch(base+'/is-gdpr/',{signal:AbortSignal.timeout(5000)});
        assert.equal(region.status,200);
        assert.deepEqual(await region.json(),{countryCode:'US',GDPR:false,CCPA:false});
    }
    const manifest = await verifyBundles(content,origin,'host');
    for (const [i,endpoint] of endpoints.entries()) await verifyBundles(content,endpoint,devices[i].serial);
    const controller = new AbortController();
    const streams = new WeakMap();
    const reconnect = new WeakMap();
    const loginAgain = new WeakMap();
    async function openSession(username) {
        const base = endpoints[routes.size] ?? origin;
        const registered = await post('/user/register',{username,player_avatar_ids:['AvatarRickDefault']},200,{},base);
        assert.ok(registered.secret);
        // The UDP isolation peer must be eligible for the second dimension.
        if (username==='RoomPeer') await database.pool.execute(
            'UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500 WHERE secret=? AND level=1',
            [registered.secret]);
        async function login() {
            const response = await post('/user/login',{secret:registered.secret,consent_identifier:randomUUID()},200,{},base);
            const url = new URL(response.session_url);
            assert.equal(url.origin,'http://localhost:8087');
            return connect(base,url);
        }
        const trainer = await login();
        loginAgain.set(trainer,login);
        return trainer;
    }
    async function connect(base,url,previous) {
        const response = await fetch(base+url.pathname+url.search,
            {signal:AbortSignal.any([controller.signal,AbortSignal.timeout(90000)])});
        assert.equal(response.status,200);
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let text = '';
        const queued = [];
        async function read(event,ordered=false) {
            for (;;) {
                if (ordered && queued.length) assert.equal(queued[0].name,event);
                const index = queued.findIndex(frame=>frame.name===event);
                if (index>=0) return queued.splice(index,1)[0].data;
                const {done,value} = await reader.read();
                assert.ok(!done,'Stream ended before '+event);
                const frames = (text+value).split('\n\n');
                text = frames.pop();
                for (const frame of frames) {
                    const [name,data] = frame.split('\n');
                    if (name.startsWith('event: ')) queued.push({name:name.slice(7),data:JSON.parse(data.slice(6))});
                }
            }
        }
        const session = await read('session:start',true);
        routes.set(session.session_id,base);
        read.disconnect = async ()=>{
            await reader.cancel();
            const {activeSseConnections} = require('../lib/world');
            for (let i=0;i<100 && activeSseConnections.has(session.player_id);i++)
                await require('node:timers/promises').setTimeout(25);
            assert.ok(!activeSseConnections.has(session.player_id),'Disconnected stream still registered');
        };
        read.assertNoBattle = ()=>assert.ok(!queued.some(frame=>frame.name.startsWith('battle:')),
            'Private battle event reached the neighbor');
        read.assertNoChallenge = ()=>assert.ok(!queued.some(frame=>frame.name==='challenge:complete'),
            'Private challenge alert reached the neighbor');
        const owner = previous ?? session;
        assert.equal(session.session_id,owner.session_id);
        assert.equal(session.player_id,owner.player_id);
        streams.set(owner,read);
        reconnect.set(owner,async ()=>{
            await connect(base,url,owner);
            const closed = async ()=>{ while (!(await reader.read()).done) {} };
            await Promise.race([closed(),require('node:timers/promises').setTimeout(5000,null,{ref:false})
                .then(()=>assert.fail('Superseded stream remained open'))]);
            return streams.get(owner);
        });
        assert.equal(session.ping_url,'http://localhost:8087/session/ping-dynamic');
        return session;
    }
    try {
        const session = await openSession('DeviceCheck');
        const auth = {session_id:session.session_id};
        const profile = await post('/session/player-details',auth);
        assert.equal(profile.player_id,session.player_id);
        if (olderBot) {
            await require('./older-bot')(database.pool,session,post,streams.get(session),loginAgain.get(session),profile);
            return;
        }
        if (defaultCapture) {
            await require('./default-capture')(database.pool,session,post,streams.get(session),loginAgain.get(session));
            return;
        }
        assert.equal(profile.owned_morties[0].hp,21);
        if (preview) await preview.verify(profile,auth,post);
        await post('/session/friend/list',auth);
        assert.equal((await post('/session/dimensions/query',auth)).dimension_1_owned,true);
        const room = await post('/session/join-room',{...auth,world_id:'1'});
        assert.equal(room.world_id,'1');
        assert.equal(room.room_udp_host,udpHost);
        assert.equal(room.room_udp_port,String(udpPort));
        const refreshed = await post('/session/room-details',auth);
        assert.equal(refreshed.room_id,room.room_id);
        assert.equal(refreshed.room_udp_host,udpHost);
        assert.equal(refreshed.room_udp_port,String(udpPort));
        assert.ok(room.wild_morties.length && room.bots.length);
        await post('/session/ping-dynamic',auth);
        const {peer,moveTo,checkRotatedMovement} = await movement(session,controller.signal,post,openSession,streams.get(session));
        await post('/session/join-room',{session_id:peer.session_id,world_id:'1'});
        // Drop snapshots queued while visiting the other dimension.
        await reconnect.get(peer)();
        await require('./room-encounters').checkRoom(database.pool,session,room,post,streams.get(session),
            reconnect.get(session),streams.get(peer));
        if (events) await events.verifyEvents(database.pool,session,post,streams.get(session),reconnect.get(session));
        if (preview) {
            const path = new URL(manifest.mpdata.url).pathname;
            await preview.compareOffers(content.files.get(path),database.pool,peer,post);
        }
        if (trading) {
            // Retire any queued purchase alerts before checking friendship completion.
            if (preview) await reconnect.get(peer)();
            await require('./room-trade').verifyTrade(database.pool,post,session,peer,streams);
        }
        if (preview) await require('./room-avatars').verifyAvatars(database.pool,session,post,reconnect.get(session),moveTo,parkTeams);
        if (events) await require('./event-settlement').settle(database.pool,session,post,streams.get(session),reconnect.get(session),peer,streams.get(peer),huntRoot);
        await require('./room-evolution').verifyEvolution(database.pool,session,post,reconnect.get(session));
        await require('./room-bot-challenge').verifyBotChallenge(database.pool,session,peer,post,reconnect,moveTo);
        if (events) {
            const original = await post('/session/player-details',auth);
            const {config_data} = await post('/decks/slots/config',{},200,{},routes.get(session.session_id));
            const receipt = await post('/session/decks/slots/buy',auth);
            assert.deepEqual(receipt,{deck_slots:original.decks_owned+1,coupons:original.coupons-config_data.cost_additional_slot});
            const upgraded = await post('/session/player-details',auth);
            assert.deepEqual([upgraded.decks_owned,upgraded.coupons],[receipt.deck_slots,receipt.coupons]);
            assert.deepEqual(upgraded.decks,original.decks);
            assert.equal(upgraded.active_deck_id,original.active_deck_id);
            console.log('Verified raid-funded deck slot purchase and unchanged party');
            const purchase = await post('/session/buy-item',{...auth,item_id:'ItemShinyPotion'});
            assert.equal(purchase.coupons,upgraded.coupons-5);
            const activated = await post('/session/use-shiny-potion',auth);
            assert.equal(activated.quantity,purchase.result.quantity-1);
            assert.ok(activated.end_usage_time.endsWith('Z'));
            const active = await post('/session/player-details',auth);
            assert.deepEqual(active.play_shiny_potion,[{end_usage_time:activated.end_usage_time.slice(0,-1)}]);
        }
        const before = await post('/session/player-details',auth);
        const returned = await post('/session/join-room',{...auth,world_id:'1'});
        const target = events ? returned.wild_morties.find(m=>m.shiny_if_potion===true) : returned.wild_morties[0];
        assert.ok(target,'Missing generated wild encounter');
        const {wild_morty_id} = target;
        if (events) assert.equal(target.variant,'Normal');
        await moveTo(40);
        await post('/session/battle-wild-morty',{...auth,wild_morty_id});
        const prior = await streams.get(session)('battle:start');
        const current = await loginAgain.get(session)();
        assert.equal(current.player_id,session.player_id);
        assert.notEqual(current.session_id,session.session_id);
        await post('/session/battle/ready',{...auth,battle_id:prior.battle_id},401);
        routes.delete(session.session_id);
        const fresh = {session_id:current.session_id};
        const saved = await post('/session/player-details',fresh);
        for (const key of ['owned_morties','owned_items','coins','coupons','xp','decks_owned','active_deck_id','decks','play_shiny_potion'])
            assert.deepEqual(saved[key],before[key]);
        const joined = await post('/session/join-room',{...fresh,world_id:'1'});
        const reopened = joined.wild_morties.find(m=>m.wild_morty_id===wild_morty_id);
        assert.equal(reopened.state,'WORLD');
        if (events) assert.deepEqual([reopened.variant,reopened.shiny_if_potion],['Normal',true]);
        await checkRotatedMovement(current);
        await post('/session/battle-wild-morty',{...fresh,wild_morty_id});
        const read = streams.get(current);
        const next = await read('battle:start');
        assert.notEqual(next.battle_id,prior.battle_id);
        if (events) {
            for (const b of [prior,next]) assert.equal(b.opponent.owned_morties[0].variant,'Shiny');
            console.log('Verified Shiny Potion expiry timestamp and eligible wild battles across login');
        }
        if (events) {
            await require('./potion-capture')(database.pool,current,post,read,next,saved,wild_morty_id);
        } else {
            await post('/session/battle/move',{...fresh,battle_id:next.battle_id,type:'RUN',
                owned_morty_id:next.player.active_owned_morty});
            assert.equal((await read('battle:turn-result')).battle_id,next.battle_id);
        }
        console.log('Verified fresh login, retained collection, released opponent and retired UDP session');
        assert.equal(routes.size,2);
        for (const endpoint of endpoints) assert.ok([...routes.values()].includes(endpoint));
        if (runtime.gachaDraw) await require('./gacha-fixture').verify(database.pool,current,post);
        if (process.argv.includes('--craft-journey')) {
            await require('./room-crafting')(database.pool,current,post,(x,y)=>moveTo(x,y,current),read,storageFixture);
        }
        if (wildFixture) {
            // Reuse the primary test account after its ordinary progression checks.
            await database.pool.execute('UPDATE users SET level=30,xp=43500,xp_lower=43500,xp_upper=46500 WHERE player_id=?',
                [current.player_id]);
            const survey = await loginAgain.get(session)();
            await wildFixture.verify(database.pool,survey,post,streams.get(survey));
        }
        console.log('Verified session HTTP and SSE via',endpoints.length,'emulators');
        console.log('Verified registration, login, SSE, player details, friends, dimensions, room entry and ping');
    } finally { controller.abort(); }
}

async function main() {
    if (olderBot) assert.ok(checkOnly && process.argv.slice(2).every(arg=>
        !arg.startsWith('--') || ['--check','--older-bot','--emulator'].includes(arg)),
        'Use --older-bot only with --check and optionally --emulator');
    if (defaultCapture) assert.ok(checkOnly && process.argv.slice(2).every(arg=>
        !arg.startsWith('--') || ['--check','--default-capture','--emulator'].includes(arg)),
        'Use --default-capture only with --check and optionally --emulator');
    const serials = index===-1 ? [] : [process.argv[index+2]];
    if (peerIndex!==-1) {
        assert.ok(index!==-1 && process.argv[peerIndex+1]!==serials[0],'A peer requires a distinct primary emulator');
        serials.push(process.argv[peerIndex+1]);
    }
    for (const serial of serials) assert.match(serial,/^emulator-[0-9]+$/);
    if (storageFixture) assert.ok(checkOnly && process.argv.includes('--craft-journey'),
        'Use --storage-tutorial-fixture only with --check --craft-journey');
    if (routeApp) assert.ok(serials.length && !checkOnly,'Use --route-app with --emulator in interactive mode');
    const dropPassReply=process.argv.includes('--drop-hunt-reply');
    const dropMoveReply=process.argv.includes('--drop-hunt-move-reply');
    if (dropMoveReply) assert.ok(routeApp && events && serials.length===1,
        'Use --drop-hunt-move-reply with --route-app --events and one emulator');
    if (dropPassReply) assert.ok(routeApp && events && serials.length===1,
        'Use --drop-hunt-reply with --route-app --events and one emulator');
    if (process.argv.includes('--hunt-swap-stop')) {
        assert.ok(routeApp && events,'Use --hunt-swap-stop only with --route-app --events');
        runtime.pickHuntShard=events.swapStopShard;
        console.log('New tracker purchases target Mortyland Swap Stop for this stop only.');
    }
    if (checkOnly && events) {
        runtime.huntStartFixture = true;
    }
    if (process.argv.includes('--potion-fixture')) {
        assert.ok(routeApp && events,'Use --potion-fixture with --route-app --events');
    }
    if (events && (checkOnly || process.argv.includes('--potion-fixture'))) {
        runtime.potionFixture = true;
    }
    if (process.argv.includes('--stat-seed-fixture')) {
        assert.ok((checkOnly || routeApp) && events,'Use --stat-seed-fixture with --events and --check or --route-app');
        runtime.statSeedFixture = true;
    }
    if (process.argv.includes('--level-seed-fixture')) {
        assert.ok((checkOnly || routeApp) && events,'Use --level-seed-fixture with --events and --check or --route-app');
        runtime.levelSeedFixture = true;
    }
    if (process.argv.includes('--gacha-fixture')) {
        assert.ok(checkOnly || routeApp,'Use --gacha-fixture only with --check or --route-app');
        if (routeApp) console.log('Win Mortys uses fixed test rewards and the built-in banner.');
        runtime.gachaDraw = require('./gacha-fixture').draw;
    }
    const scruffy = process.argv.includes('--scruffy-fixture');
    const wildFixture = require('./wild-fixture').load(process.argv.slice(2));
    if (scruffy) {
        assert.ok(routeApp && serials.length===1 && !wildFixture,
            'Use --scruffy-fixture with --route-app and one emulator, without --wild-fixture');
        console.log('Disposable Scruffy journey uses alternating species and a zero first Scruffy capture roll.');
    }
    if (wildFixture) {
        runtime.pickWild = wildFixture.pickWild;
        console.log('Peer wild rosters and experimental division weights enabled for this disposable fixture only.');
    }
    const parkTeams = require('./park-fixture').launcherTeams({
        checkOnly,preview:!!preview,requested:process.argv.includes('--park-fixture'),
        peer:process.argv.includes('--park-peer-fixture')
    });
    if (parkTeams) console.log('Anatomy Park fixture enabled:',process.argv.includes('--park-peer-fixture')?'peer':'synthetic');
    if (huntText) assert.ok(events,'Use --hunt-text-preview with --events');
    const content = assets(resolve(__dirname,'../../../pocket-mortys-php-server'),!!preview,huntText);
    console.log(content.versionReport);
    database = await createDatabase(!defaultCapture,{raidSeasons:!!(events && checkOnly)});
    let launching;
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async ()=>{
        try { await launching; } catch {}
        await stop(0);
    });
    if (scruffy) runtime.pickWild=await require('./wild-fixture').scruffyJourney(database.pool);
    if (events) runtime.startAndroidEvents=await events.prepare(database.pool,huntRoot);
    if (preview) await preview.prepare(database.pool);
    runtime.serumOffer = content.serumOffer;
    for (let world=1;world<=7;world++) {
        await database.pool.execute('INSERT INTO room_ids (room_id,room_udp_host,room_udp_port,world_id,zone_id) VALUES (?,?,?,?,?)',
            [randomUUID(),udpHost,String(udpPort),String(world),'1']);
    }
    Object.assign(process.env,{PM_NODE_TRADING:trading?'exchange-v1':'',PM_NODE_GROWTH:'campaign-v1',PM_NODE_CHALLENGES:'rotate-v1',
        PM_NODE_BOTS:olderBot?'':'campaign-v1',PM_NODE_ARENA:'encounter-v1',PM_NODE_RAID:'asteroid-v1',
        PM_NODE_STORAGE_TUTORIAL:storageFixture?'peer-fixture':'',PM_NODE_SHINY_POTION:runtime.potionFixture?'fixtures-v1':'',
        PM_NODE_MOVING:'hunt-v1',PM_NODE_DIMENSIONS:'quests-v1',JWT_SECRET:randomUUID()});
    if (defaultCapture) {
        for (const key of ['GROWTH','CHALLENGES','BOTS','ARENA','RAID','MOVING','DIMENSIONS']) process.env['PM_NODE_'+key] = '';
    }
    runtime.android = {pool:database.pool,port,udpHost,udpPort,
        useDefaultGachaBanner:routeApp,
        wildHitRoll:defaultCapture ? ()=>0.5 : undefined,
        wildCaptureRoll:defaultCapture ? ()=>0 : undefined,
        parkTeams,install(app) {
        if (dropMoveReply) app.use(require('./drop-hunt-reply')(true));
        if (dropPassReply) app.use(require('./drop-hunt-reply')());
        if (routeApp) app.use((req,res,next)=>{
            const asset = content.files.has(req.path) && req.path.split('/').pop();
            // Only log pinned filenames and server-defined route templates.
            res.once('finish',()=>console.log('[app]',req.method,asset || req.route?.path || 'other',res.statusCode));
            next();
        });
        app.get('/sse',(req,res,next)=>{
            activeStreams.add(req);
            req.once('close',()=>activeStreams.delete(req));
            next();
        });
        content.install(app);
    }};
    require('../official_game_server');
    const {listener,udpServer} = runtime.android;
    await Promise.all([once(listener,'listening'),once(udpServer,'listening')]);
    assert.equal(listener.address().address,'127.0.0.1');
    assert.equal(udpServer.address().address,'127.0.0.1');
    for (const serial of serials) {
        launching = require('./emulator-movement').bridge(process.argv[index+1],serial,checkOnly);
        const emulator = await launching;
        devices.push(emulator);
        if (routeApp) {
            launching = emulator.routeApp(port);
            await launching;
            console.log('Attached app ports on',serial);
        }
        emulator.child.once('exit',(code,signal)=>{
            if (stopping) return;
            console.error('Emulator movement relay exited unexpectedly',code,signal);
            void stop(1);
        });
    }
    if (routeApp) listenForCommands(process.stdin,content);
    if (checkOnly) {
        await verify(content,wildFixture,parkTeams);
        await stop(0);
    } else console.log('Isolated Android fixture ready at '+origin+' with loopback UDP '+udpPort+'. Ctrl+C discards the temporary database.');
}
main().catch(err=>{
    console.error('Isolated launch failed',err.code ?? err.name,err.message.split('?')[0],err.cause?.code??'',err.stack?.split('\n').find(line=>line.includes('android-server.js'))??'');
    void stop(1);
});
