'use strict';
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const {resolve} = require('node:path');
const {assets} = require('./android-assets');
const {createDatabase} = require('./isolated-db');
const runtime = require('../lib/runtime');
const checkOnly = process.argv.includes('--check');
const port = 8171;
const origin = 'http://127.0.0.1:'+port;
let database,stopping;
async function stop(code) {
    if (stopping) return;
    stopping = true;
    const server = runtime.android;
    server?.listener?.close();
    server?.listener?.closeAllConnections();
    try { server?.udpServer?.close(); } catch {}
    try { await database?.close(); }
    finally { process.exit(code); }
}

async function movement(session,content) {
    const packet = Buffer.alloc(24);
    Buffer.from(session.session_id.replaceAll('-',''),'hex').copy(packet);
    packet.writeUInt16LE(1,16);
    packet[18] = 37;
    packet[20] = 58;
    const index = process.argv.indexOf('--emulator');
    if (index!==-1) {
        const [adb,serial] = process.argv.slice(index+1);
        assert.ok(adb && /^emulator-[0-9]+$/.test(serial));
        const execFile = require('node:util').promisify(require('node:child_process').execFile);
        const run = async (...args)=>(await execFile(adb,
            ['-P','5038','-s',serial,...args],{encoding:'buffer',timeout:15000,windowsHide:true,maxBuffer:4000000})).stdout;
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
    const socket = require('node:dgram').createSocket('udp4');
    try {
        await new Promise((ok,fail)=>socket.send(packet,13001,'127.0.0.1',err=>err?fail(err):ok()));
    } finally { socket.close(); }
    const positions = require('../lib/world').livePlayerPositions;
    for (let i=0;i<80 && !positions.has(session.player_id);i++) await new Promise(resolve=>setTimeout(resolve,25));
    const saved = positions.get(session.player_id);
    assert.ok(saved && saved.x===37 && saved.y===58,'UDP position was not recorded');
    console.log('Verified synthetic UDP position from host loopback');
}

async function verify(content) {
    async function post(path,fields) {
        const response = await fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify(fields),signal:AbortSignal.timeout(10000)});
        assert.equal(response.status,200,path);
        return response.json();
    }
    for (const expected of [503,204]) assert.equal((await fetch(origin+'/_research/online')).status,expected);
    const manifest = await (await fetch(origin+'/'+content.manifestPath)).json();
    assert.equal(manifest.version,'1015');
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
    const registered = await post('/user/register',{username:'DeviceCheck',player_avatar_ids:['AvatarRickDefault']});
    assert.ok(registered.secret);
    const login = await post('/user/login',{secret:registered.secret,consent_identifier:randomUUID()});
    const url = new URL(login.session_url);
    assert.equal(url.origin,'http://localhost:8087');
    const controller = new AbortController();
    try {
        const response = await fetch(origin+url.pathname+url.search,
            {signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
        assert.equal(response.status,200);
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let text = '';
        while (!text.includes('\n\n')) {
            const {done,value} = await reader.read();
            assert.ok(!done);
            text += value;
        }
        assert.ok(text.startsWith('event: session:start\n'));
        const session = JSON.parse(text.split('\n')[1].slice(6));
        assert.equal(session.ping_url,'http://localhost:8087/session/ping-dynamic');
        const auth = {session_id:session.session_id};
        const profile = await post('/session/player-details',auth);
        assert.equal(profile.player_id,session.player_id);
        assert.equal(profile.owned_morties[0].hp,21);
        await post('/session/friend/list',auth);
        assert.equal((await post('/session/dimensions/query',auth)).dimension_1_owned,true);
        const room = await post('/session/join-room',{...auth,world_id:'1'});
        assert.equal(room.world_id,'1');
        assert.equal(room.room_udp_host,'10.0.2.2');
        assert.ok(room.wild_morties.length && room.bots.length);
        await post('/session/ping-dynamic',auth);
        await movement(session,content);
        console.log('Verified registration, login, SSE, player details, friends, dimensions, room entry and ping');
    } finally { controller.abort(); }
}

async function main() {
    const content = assets(resolve(__dirname,'../../../pocket-mortys-php-server'));
    database = await createDatabase();
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>void stop(0));
    for (let world=1;world<=7;world++) {
        await database.pool.execute('INSERT INTO room_ids (room_id,room_udp_host,room_udp_port,world_id,zone_id) VALUES (?,?,?,?,?)',
            [randomUUID(),'10.0.2.2','13001',String(world),'1']);
    }
    Object.assign(process.env,{PM_NODE_GROWTH:'campaign-v1',PM_NODE_CHALLENGES:'rotate-v1',
        PM_NODE_BOTS:'campaign-v1',PM_NODE_ARENA:'encounter-v1',PM_NODE_RAID:'asteroid-v1',
        PM_NODE_MOVING:'hunt-v1',PM_NODE_DIMENSIONS:'quests-v1',JWT_SECRET:randomUUID()});
    runtime.android = {pool:database.pool,port,install:content.install};
    require('../official_game_server');
    const {listener,udpServer} = runtime.android;
    await Promise.all([once(listener,'listening'),once(udpServer,'listening')]);
    assert.equal(listener.address().address,'127.0.0.1');
    assert.equal(udpServer.address().address,'127.0.0.1');
    if (checkOnly) {
        await verify(content);
        await stop(0);
    } else console.log('Isolated Android fixture ready at '+origin+' with loopback UDP 13001. Ctrl+C discards the temporary database.');
}
main().catch(err=>{
    console.error('Isolated launch failed',err.code ?? err.name,err.message.split('?')[0]);
    void stop(1);
});
