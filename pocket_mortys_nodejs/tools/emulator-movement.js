'use strict';
const {spawn,execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {once} = require('node:events');
const {Transform} = require('node:stream');

// Use ASCII hex so Windows adb cannot translate arbitrary binary payloads.
// An ADB read can end midway through an encoded byte.
function decode() {
    let carry = '';
    return new Transform({
        transform(chunk,encoding,done) {
            const data = carry+chunk.toString('latin1');
            if (/[^a-f0-9]/.test(data)) return done(Error('Unexpected movement helper output'));
            carry = data.length%2 ? data.slice(-1) : '';
            done(null,Buffer.from(data,'hex'));
        },
        flush(done) { done(carry ? Error('Incomplete movement helper byte') : null); }
    });
}
function encode() {
    return new Transform({transform(chunk,encoding,done) { done(null,chunk.toString('hex')); }});
}
const {createSocket} = require('node:dgram');
const {randomUUID} = require('node:crypto');
const {mkdtemp,rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const assert = require('node:assert/strict');
const exec = promisify(execFile);
const image = 'golang@sha256:c8c5f95d64aa79b6547f3b626eb84b16a7ce18a139e3e9ca19a8c078b85ba80d';

function reversePorts(run) {
    const reverses = new Map();
    async function map(devicePort,port) {
        const local = 'tcp:'+devicePort;
        const host = 'tcp:'+port;
        await run('reverse','--no-rebind',local,host);
        reverses.set(local,host);
    }
    async function routeApp(port) {
        for (const devicePort of [8087,8089]) await map(devicePort,port);
    }
    async function release() {
        if (!reverses.size) return;
        const current = (await run('reverse','--list')).toString().trim().split(/\r?\n/);
        await Promise.all([...reverses].map(async ([local,host])=>{
            if (current.some(line=>line.trim().endsWith(' '+local+' '+host)))
                await run('reverse','--remove',local);
            reverses.delete(local);
        }));
    }
    return {map,routeApp,release};
}

function fixturePorts(checkOnly) {
    return checkOnly ? {port:8172,udpPort:13002} : {port:8171,udpPort:13001};
}

async function bridge(adb,serial,checkOnly=false) {
    const {port:hostPort,udpPort} = fixturePorts(checkOnly);
    assert.match(serial,/^emulator-[0-9]+$/);
    const args = ['-P','5038','-s',serial];
    const run = async (...params)=>(await exec(adb,[...args,...params],
        {windowsHide:true,timeout:15000,encoding:'buffer',maxBuffer:4000000})).stdout;
    assert.equal((await run('shell','uname','-m')).toString().trim(),'x86_64');
    const dir = await mkdtemp(join(tmpdir(),'movement-'));
    const remote = '/data/local/tmp/movement-'+randomUUID();
    const udp = createSocket('udp4');
    let child,probe,pushed,closing,listener;
    const {map,routeApp,release} = reversePorts(run);
    const connections = new Set();
    // Each check connection travels through a device TCP socket and its own ADB reverse.
    async function http(port) {
        assert.ok(checkOnly && port===hostPort);
        await map(port,port);
        listener = require('node:net').createServer(socket=>{
            const tunnel = spawn(adb,[...args,'shell','-T',remote,'http',String(port)],
                {windowsHide:true,stdio:['pipe','pipe','inherit']});
            connections.add(socket);
            tunnel.once('error',()=>socket.destroy());
            tunnel.stdin.on('error',()=>socket.destroy());
            socket.on('error',()=>socket.destroy());
            socket.once('close',()=>{
                connections.delete(socket);
                tunnel.stdin.end();
            });
            tunnel.once('close',()=>socket.destroy());
            socket.pipe(encode()).pipe(tunnel.stdin);
            tunnel.stdout.pipe(decode()).on('error',()=>socket.destroy()).pipe(socket);
        });
        listener.listen(0,'127.0.0.1');
        await once(listener,'listening');
        return 'http://127.0.0.1:'+listener.address().port;
    }
    async function start(mode,receive) {
        const proc = spawn(adb,[...args,'shell','-T',remote,...mode],{windowsHide:true});
        let pending = Buffer.alloc(0);
        proc.stdout.pipe(decode()).on('error',()=>proc.kill()).on('data',chunk=>{
            pending = Buffer.concat([pending,chunk]);
            while (pending.length>=24 && !closing) {
                receive(pending.subarray(0,24));
                pending = pending.subarray(24);
            }
        });
        proc.stdin.on('error',()=>proc.kill());
        try {
            const ready = await Promise.race([
                once(proc.stderr,'data',{signal:AbortSignal.timeout(8000)}),
                once(proc,'exit').then(()=>{throw Error('Movement helper exited before startup');})
            ]);
            assert.equal(ready[0].toString().trim(),'ready');
            return proc;
        } catch (error) {
            proc.kill();
            throw error;
        }
    }
    async function close() {
        closing = true;
        listener?.close();
        for (const socket of connections) socket.destroy();
        for (const proc of [probe,child]) {
            if (!proc || proc.exitCode!==null || proc.signalCode) continue;
            proc.stdin.end();
            try { await once(proc,'close',{signal:AbortSignal.timeout(2000)}); }
            catch { proc.kill(); }
        }
        try { udp.close(); } catch {}
        try {
            const tasks = [release()];
            if (pushed) tasks.push(run('shell','rm','-f',remote));
            await Promise.all(tasks);
        }
        finally { await rm(dir,{recursive:true,force:true}); }
    }
    try {
        await exec('docker',['run','--rm','--network=none','-v',join(__dirname,'movement.go')+':/src/movement.go:ro',
            '-v',dir+':/out','-e','CGO_ENABLED=0','-e','GOARCH=amd64',image,
            'go','build','-trimpath','-o','/out/movement','/src/movement.go'],{windowsHide:true,timeout:120000});
        await run('push',join(dir,'movement'),remote);
        pushed = true;
        await run('shell','chmod','700',remote);
        udp.connect(udpPort,'127.0.0.1');
        await once(udp,'connect');
        child = await start(['relay',String(udpPort)],frame=>udp.send(frame));
        udp.on('message',packet=>{
            if (!closing && packet.length===24) child.stdin.write(packet.toString('hex'));
        });
        return {http,routeApp,close,child,serial,probe:async receive=>{
            probe = await start(['probe',String(udpPort)],receive);
            return probe;
        }};
    } catch (error) {
        await close();
        throw error;
    }
}
module.exports = {bridge,reversePorts,fixturePorts};
