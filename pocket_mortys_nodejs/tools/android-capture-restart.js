'use strict';
// This launcher owns the disposable database and emulator relay. Only the
// loopback game worker is lost at the selected chip or hunt pass commit boundary.
const assert=require('node:assert/strict');
const {fork}=require('node:child_process');
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');

async function scheduleHunt(pool) {
    const event=randomUUID();
    await pool.execute("INSERT INTO moving_events(event_id,reward_morty_id,active_start,grace_start,event_end) "+
        "VALUES (?,'MortyBacterium',UNIX_TIMESTAMP(),UNIX_TIMESTAMP()+3600,UNIX_TIMESTAMP()+7200)",[event]);
    return event;
}

async function worker({connection,port,udpPort,crash,preview,huntText,hunt}) {
    assert.equal(connection.host,'127.0.0.1');
    assert.equal(connection.database,'shop_test');
    assert.equal(connection.user,'fixture');
    const pool=require('mysql2/promise').createPool(connection);
    Object.assign(process.env,{PM_NODE_GROWTH:'campaign-v1',PM_NODE_CHALLENGES:'rotate-v1',
        PM_NODE_MOVING:hunt?'hunt-v1':'',PM_NODE_DIMENSIONS:'quests-v1',PM_NODE_BOTS:'campaign-v1',JWT_SECRET:randomUUID()});
    const runtime=require('../lib/runtime');
    const payment=new (require('node:async_hooks').AsyncLocalStorage)();
    const content=port ? require('./android-assets').assets(
        require('node:path').resolve(__dirname,'../../../pocket-mortys-php-server'),preview,huntText) : null;
    runtime.serumOffer=content?.serumOffer;
    runtime.android={pool,port,udpPort,udpHost:'127.0.0.1',useDefaultGachaBanner:true,install(app){
        if (crash==='pass') app.post('/moving-mortys/purchase-pass',(req,res,next)=>payment.run(true,next));
        if (!content) return;
        console.log(content.versionReport);
        app.use((req,res,next)=>{
            res.once('finish',()=>console.log('[app]',new Date().toISOString(),req.method,req.route?.path??'asset',res.statusCode));
            next();
        });
        content.install(app);
        process.on('message',msg=>{if(msg==='rearm') content.rearmProbe();});
    }};
    if (crash) {
        const challenges=require('../lib/challenges');
        const commit=challenges.commit;
        challenges.commit=async (db,user,actions,...rest)=>{
            const interrupt=crash==='pass'
                ? payment.getStore() && (actions?.SpendGrind>0 || actions?.SpendPremium>0)
                : actions?.BattleCatchPvWM===1;
            if (!interrupt) return commit(db,user,actions,...rest);
            const original=db.commit;
            db.commit=async ()=>{
                if (crash==='before') process.exit(71);
                await original.call(db);
                process.exit(crash==='pass'?74:72);
            };
            try { return await commit(db,user,actions,...rest); }
            finally { db.commit=original; }
        };
    }
    require('../official_game_server');
    const {listener,udpServer}=runtime.android;
    await Promise.all([once(listener,'listening'),once(udpServer,'listening')]);
    assert.equal(listener.address().address,'127.0.0.1');
    assert.equal(udpServer.address().address,'127.0.0.1');
    process.send(listener.address().port);
}

async function start(connection,options) {
    const child=fork(__filename,['worker'],{execArgv:[],silent:true});
    if (options.port) child.stdout.pipe(process.stdout,{end:false});
    else child.stdout.resume();
    child.stderr.pipe(process.stderr,{end:false});
    const exit=once(child,'exit').then(([code])=>code);
    const close=async ()=>{
        if (child.exitCode===null && !child.signalCode) child.kill();
        await exit;
    };
    try {
        const ready=once(child,'message',{signal:AbortSignal.timeout(30000)});
        child.send({...options,connection});
        const [port]=await Promise.race([ready,exit.then(code=>{throw Error('Early worker exit '+code);})]);
        return {port,exit,close,rearm:()=>{if(child.connected) child.send('rearm',()=>{});}};
    } catch (error) { await close(); throw error; }
}

async function main(){
    const [adb,serial,...flags]=process.argv.slice(2);
    assert.match(serial,/^emulator-[0-9]+$/);
    assert.ok(flags.every(f=>['--shop-preview','--hunt-text-preview','--before-commit','--hunt-pass'].includes(f)));
    require('./unity-preflight').preflight(adb,serial,'--free',undefined,'0');
    const {bridge,fixturePorts}=require('./emulator-movement');
    const {port,udpPort}=fixturePorts(false);
    const hunt=flags.includes('--hunt-pass');
    assert.ok(!hunt || !flags.includes('--before-commit'),'Choose one interruption point');
    const crash=hunt?'pass':flags.includes('--before-commit')?'before':'after';
    const options={port,udpPort,hunt,preview:flags.includes('--shop-preview'),huntText:flags.includes('--hunt-text-preview')};
    const db=await require('./isolated-db').createDatabase(true,{raidSeasons:true});
    let relay,current,commands;
    const stop=Promise.withResolvers();
    for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>stop.resolve('stop'));
    try {
        if (hunt) await scheduleHunt(db.pool);
        for(let world=1;world<=7;world++) await db.pool.execute(
            'INSERT INTO room_ids(room_id,room_udp_host,room_udp_port,world_id,zone_id) VALUES (?,?,?,?,?)',
            [randomUUID(),'127.0.0.1',String(udpPort),String(world),'1']);
        current=await start(db.connection,{...options,crash});
        relay=await bridge(adb,serial,false);
        relay.child.once('exit',()=>stop.resolve('relay'));
        await relay.routeApp(port);
        commands=require('node:readline').createInterface({input:process.stdin});
        commands.once('close',()=>stop.resolve('stop'));
        commands.on('line',line=>{
            if(line.trim()==='stop') stop.resolve('stop');
            if(line.trim()==='rearm') current?.rearm();
        });
        console.log('Ready on loopback',port,'temporary MariaDB port',db.connection.port);
        for(let attempt=0;attempt<2;attempt++){
            const result=await Promise.race([current.exit,stop.promise]);
            if(result==='stop') break;
            assert.ok(attempt===0 && result===({before:71,after:72,pass:74})[crash],'Unexpected launcher exit '+result);
            current=null;
            console.log(new Date().toISOString(),result===71?'Exited before commit.':result===74?'Pass committed.':'Capture committed.',
                'Restarting the game worker.');
            current=await start(db.connection,{...options,crash:false});
            console.log('Replacement ready. Use Play to reconnect or cold-launch Unity.');
        }
    } finally {
        commands?.close();
        await Promise.all([relay?.close(),current?.close(),db.close()]);
    }
}

if(require.main===module) {
    if(process.argv[2]==='worker' && process.send) {
        process.once('disconnect',()=>process.exit(1));
        process.once('message',opts=>void worker(opts));
    } else main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={start,scheduleHunt};
