'use strict';
const {spawn,execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {once} = require('node:events');
const {createSocket} = require('node:dgram');
const {randomUUID} = require('node:crypto');
const {mkdtemp,rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const assert = require('node:assert/strict');
const exec = promisify(execFile);
const image = 'golang@sha256:c8c5f95d64aa79b6547f3b626eb84b16a7ce18a139e3e9ca19a8c078b85ba80d';

async function bridge(adb,serial) {
    assert.match(serial,/^emulator-[0-9]+$/);
    const args = ['-P','5038','-s',serial];
    const run = async (...params)=>(await exec(adb,[...args,...params],
        {windowsHide:true,timeout:15000,encoding:'buffer',maxBuffer:4000000})).stdout;
    assert.equal((await run('shell','uname','-m')).toString().trim(),'x86_64');
    const dir = await mkdtemp(join(tmpdir(),'movement-'));
    const remote = '/data/local/tmp/movement-'+randomUUID();
    const udp = createSocket('udp4');
    let child,pushed,closing;
    async function close() {
        closing = true;
        if (child && child.exitCode===null && !child.signalCode) {
            child.stdin.end();
            try { await once(child,'close',{signal:AbortSignal.timeout(2000)}); }
            catch { child.kill(); }
        }
        try { udp.close(); } catch {}
        try { if (pushed) await run('shell','rm','-f',remote); }
        finally { await rm(dir,{recursive:true,force:true}); }
    }
    try {
        await exec('docker',['run','--rm','--network=none','-v',join(__dirname,'movement.go')+':/src/movement.go:ro',
            '-v',dir+':/out','-e','CGO_ENABLED=0','-e','GOARCH=amd64',image,
            'go','build','-trimpath','-o','/out/movement','/src/movement.go'],{windowsHide:true,timeout:120000});
        await run('push',join(dir,'movement'),remote);
        pushed = true;
        await run('shell','chmod','700',remote);
        udp.connect(13001,'127.0.0.1');
        await once(udp,'connect');
        child = spawn(adb,[...args,'shell','-T',remote],{windowsHide:true});
        let pending = Buffer.alloc(0);
        child.stdout.on('data',chunk=>{
            pending = Buffer.concat([pending,chunk]);
            while (pending.length>=24) {
                udp.send(pending.subarray(0,24));
                pending = pending.subarray(24);
            }
        });
        child.stdin.on('error',()=>child.kill());
        udp.on('message',packet=>{
            if (!closing && packet.length===24) child.stdin.write(packet);
        });
        const ready = await Promise.race([
            once(child.stderr,'data',{signal:AbortSignal.timeout(8000)}),
            once(child,'exit').then(()=>{throw Error('Movement relay exited before startup');})
        ]);
        assert.equal(ready[0].toString().trim(),'ready');
        return {run,close,child};
    } catch (error) {
        await close();
        throw error;
    }
}
module.exports = {bridge};
