'use strict';
const {once} = require('node:events');
const {fork} = require('node:child_process');

module.exports = async function startWorker(t,env,options) {
    const worker = fork(require.resolve('./restart-worker'),[],{execArgv:[],silent:true});
    worker.stdout.resume();
    worker.stderr.pipe(process.stderr,{end:false});
    const exit = once(worker,'exit');
    const stop = async ()=>{
        if (worker.exitCode===null && !worker.signalCode) worker.kill();
        await exit;
    };
    t.after(stop);
    const port = once(worker,'message',{signal:AbortSignal.timeout(10000)});
    worker.send({connection:env.connection,...options});
    const [number] = await Promise.race([port,exit.then(([code])=>{throw Error('Early worker exit '+code);})]);
    return {origin:'http://127.0.0.1:'+number,exit,stop};
};
