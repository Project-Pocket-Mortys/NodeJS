'use strict';
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const {resolve} = require('node:path');
const {assets} = require('./android-assets');
const {createDatabase} = require('./isolated-db');
const runtime = require('../lib/runtime');
const checkOnly = process.argv.includes('--check');
const events = process.argv.includes('--events') ? require('./android-events') : null;
const preview = process.argv.includes('--shop-preview') ? require('./shop-preview') : null;
const trading = process.argv.includes('--trading');
const port = 8171;
const origin = 'http://127.0.0.1:'+port;
let database,stopping,emulator;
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
    const cleanup = await Promise.allSettled([emulator?.close(),database?.close()]);
    if (cleanup.some(result=>result.status==='rejected')) {
        console.error('Temporary fixture cleanup failed. Check the emulator helper and Docker container.');
        code = 1;
    }
    process.exit(code);
}

async function movement(session,content,post,openSession,read) {
    const packet = Buffer.alloc(24);
    Buffer.from(session.session_id.replaceAll('-',''),'hex').copy(packet);
    packet.writeUInt16LE(1,16);
    packet[18] = 37;
    packet[20] = 58;
    if (emulator) {
        const {run} = emulator;
        const path = [...content.files.keys()].find(p=>p.endsWith('/mpdata.assetbundle'));
        const reverse = 'tcp:'+port;
        await run('reverse','--no-rebind',reverse,reverse);
        try {
            const response = await run('exec-out',"(printf 'GET "+path+" HTTP/1.0\\r\\nHost: localhost\\r\\n\\r\\n'; sleep 2) | toybox nc -w 4 -W 4 127.0.0.1 "+port);
            const end = response.indexOf('\r\n\r\n');
            assert.ok(end>0 && response.subarray(end+4).equals(content.files.get(path)),'Emulator asset response mismatch');
            console.log('Verified emulator shell HTTP download of mpdata over temporary ADB reverse');
        } finally { await run('reverse','--remove',reverse); }
    }
    const peer = await openSession('RoomPeer');
    const auth = {session_id:peer.session_id};
    const join = world_id=>post('/session/join-room',{...auth,world_id});
    await join('1');
    const dgram = require('node:dgram');
    const sender = dgram.createSocket('udp4');
    const receiver = dgram.createSocket('udp4');
    const received = [];
    receiver.on('message',msg=>received.push(msg));
    const positions = require('../lib/world').livePlayerPositions;
    const bytes = id=>Buffer.from(id.replaceAll('-',''),'hex');
    const delay = require('node:timers/promises').setTimeout;
    async function send(socket,user,x,y=58) {
        const msg = Buffer.from(packet);
        bytes(user.session_id).copy(msg);
        msg[18] = x;
        msg[20] = y;
        msg.writeUInt16LE(x,16);
        await new Promise((ok,fail)=>socket.send(msg,13001,'127.0.0.1',err=>err?fail(err):ok()));
        for (let i=0;i<80 && positions.get(user.player_id)?.x!==x;i++) await delay(25);
        assert.equal(positions.get(user.player_id)?.x,x);
        assert.equal(positions.get(user.player_id)?.y,y);
        return Buffer.concat([bytes(user.player_id),msg.subarray(16)]);
    }
    async function relay(x,expected) {
        const msg = await send(sender,session,x);
        const seen = ()=>received.some(data=>data.equals(msg));
        for (let i=0;i<(expected?80:8) && !seen();i++) await delay(25);
        assert.equal(seen(),expected,'Unexpected relay result at x='+x);
    }
    try {
        if (emulator) {
            const device = Buffer.from(packet);
            bytes(peer.session_id).copy(device);
            device[18] = 19;
            const reply = emulator.run('exec-out',"(echo "+device.toString('base64')+
                " | toybox base64 -d; sleep 3) | toybox nc -u -w 4 -W 4 127.0.0.1 13001 | head -c 24");
            try {
                for (let i=0;i<100 && positions.get(peer.player_id)?.x!==19;i++) await delay(25);
                assert.equal(positions.get(peer.player_id)?.x,19,'Missing emulator UDP movement');
                const expected = await send(sender,session,36);
                assert.ok((await reply).equals(expected),'Unexpected emulator relay bytes');
                console.log('Verified emulator shell UDP movement and return packet over ADB');
            } finally { await reply; }
        }
        await send(receiver,peer,20);
        await relay(37,true);
        await join('2');
        await relay(38,false);
        assert.ok(!positions.has(peer.player_id));
        const room = await join('1');
        await send(receiver,peer,21);
        const pickup = room.pickups[0];
        await send(receiver,peer,...pickup.placement);
        await require('./room-encounters').checkPickup(auth,room,post,read);
        // The pickup reload rejoins the room, so register the UDP address again.
        await send(receiver,peer,22);
        await relay(39,true);
        assert.equal((await post('/session/leave-room',auth)).success,true);
        await relay(40,false);
        assert.ok(!positions.has(peer.player_id));
        console.log('Verified same-room UDP relay and isolation after transfer, rejoin and leave');
    } finally { sender.close(); receiver.close(); }
    return peer;
}

async function verify(content) {
    async function post(path,fields,expected=200,headers={}) {
        const response = await fetch(origin+path,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
            body:JSON.stringify(fields),signal:AbortSignal.timeout(10000)});
        assert.equal(response.status,expected,path);
        return response.json();
    }
    for (const expected of [503,204]) assert.equal((await fetch(origin+'/_research/online')).status,expected);
    const manifest = await (await fetch(origin+'/'+content.manifestPath)).json();
    assert.equal(manifest.version,preview?'1016':'1015');
    assert.equal(manifest.mpdata.version,preview?'1054':'1053');
    let count = 0;
    for (const item of Object.values(manifest)) {
        if (!item.url) continue;
        const url = new URL(item.url);
        assert.equal(url.origin,'http://localhost:8087');
        const response = await fetch(origin+url.pathname,{redirect:'error'});
        assert.equal(response.status,200,url.pathname);
        assert.ok(Buffer.from(await response.arrayBuffer()).equals(content.files.get(url.pathname)),url.pathname);
        count++;
    }
    assert.equal(count,155);
    console.log('Verified all 155 local Android bundle responses');
    const controller = new AbortController();
    const streams = new WeakMap();
    async function openSession(username) {
        const registered = await post('/user/register',{username,player_avatar_ids:['AvatarRickDefault']});
        assert.ok(registered.secret);
        const login = await post('/user/login',{secret:registered.secret,consent_identifier:randomUUID()});
        const url = new URL(login.session_url);
        assert.equal(url.origin,'http://localhost:8087');
        const response = await fetch(origin+url.pathname+url.search,
            {signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])});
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
        streams.set(session,read);
        assert.equal(session.ping_url,'http://localhost:8087/session/ping-dynamic');
        return session;
    }
    try {
        const session = await openSession('DeviceCheck');
        const auth = {session_id:session.session_id};
        const profile = await post('/session/player-details',auth);
        assert.equal(profile.player_id,session.player_id);
        assert.equal(profile.owned_morties[0].hp,21);
        if (preview) await preview.verify(profile,auth,post);
        await post('/session/friend/list',auth);
        assert.equal((await post('/session/dimensions/query',auth)).dimension_1_owned,true);
        const room = await post('/session/join-room',{...auth,world_id:'1'});
        assert.equal(room.world_id,'1');
        assert.equal(room.room_udp_host,udpHost);
        assert.ok(room.wild_morties.length && room.bots.length);
        await post('/session/ping-dynamic',auth);
        const peer = await movement(session,content,post,openSession,streams.get(session));
        await require('./room-encounters').checkRoom(database.pool,session,room,post,streams.get(session));
        if (events) await events.verifyEvents(session,post,streams.get(session));
        if (preview) {
            const path = new URL(manifest.mpdata.url).pathname;
            await preview.compareOffers(content.files.get(path),database.pool,peer,post);
        }
        if (trading) await require('./room-trade').verifyTrade(database.pool,post,session,peer,streams);
        console.log('Verified registration, login, SSE, player details, friends, dimensions, room entry and ping');
    } finally { controller.abort(); }
}

async function main() {
    const content = assets(resolve(__dirname,'../../../pocket-mortys-php-server'),!!preview);
    database = await createDatabase();
    let launching;
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async ()=>{
        try { await launching; } catch {}
        await stop(0);
    });
    if (events) await events.schedule(database.pool);
    if (preview) await preview.prepare(database.pool);
    for (let world=1;world<=7;world++) {
        await database.pool.execute('INSERT INTO room_ids (room_id,room_udp_host,room_udp_port,world_id,zone_id) VALUES (?,?,?,?,?)',
            [randomUUID(),udpHost,'13001',String(world),'1']);
    }
    Object.assign(process.env,{PM_NODE_TRADING:trading?'exchange-v1':'',PM_NODE_GROWTH:'campaign-v1',PM_NODE_CHALLENGES:'rotate-v1',
        PM_NODE_BOTS:'campaign-v1',PM_NODE_ARENA:'encounter-v1',PM_NODE_RAID:'asteroid-v1',
        PM_NODE_MOVING:'hunt-v1',PM_NODE_DIMENSIONS:'quests-v1',JWT_SECRET:randomUUID()});
    runtime.android = {pool:database.pool,port,udpHost,install(app) {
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
    if (index!==-1) {
        launching = require('./emulator-movement').bridge(...process.argv.slice(index+1,index+3));
        emulator = await launching;
        emulator.child.once('exit',(code,signal)=>{
            if (stopping) return;
            console.error('Emulator movement relay exited unexpectedly',code,signal);
            void stop(1);
        });
    }
    if (checkOnly) {
        await verify(content);
        await stop(0);
    } else console.log('Isolated Android fixture ready at '+origin+' with loopback UDP 13001. Ctrl+C discards the temporary database.');
}
main().catch(err=>{
    console.error('Isolated launch failed',err.code ?? err.name,err.message.split('?')[0]);
    void stop(1);
});
