'use strict';
// This launcher owns the disposable database and emulator relay. Only the
// loopback game worker is lost at the selected campaign commit boundary.
const assert=require('node:assert/strict');
const {fork}=require('node:child_process');
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');
const exits={before:71,after:72,pass:74,damage:75,reward:76,pitWin:78,pitClaim:79};
const labels={71:'Exited before commit.',72:'Capture committed.',74:'Pass committed.',
    75:'Hunt damage committed.',76:'Hunt reward committed.',
    78:'Pit victory committed.',79:'Pit payout committed.'};

async function scheduleHunt(pool) {
    const event=randomUUID();
    await pool.execute("INSERT INTO moving_events(event_id,reward_morty_id,active_start,grace_start,event_end) "+
        "VALUES (?,'MortyBacterium',UNIX_TIMESTAMP(),UNIX_TIMESTAMP()+3600,UNIX_TIMESTAMP()+7200)",[event]);
    return event;
}

async function schedulePit(pool) {
    const event_id=randomUUID();
    const now=await require('../lib/arena').clock(pool);
    await pool.query('INSERT INTO pit_events SET ?',{event_id,visible_at:now,starts_at:now,
        closes_at:now+3600000,kickout_at:now+3900000,rewards_at:now+3960000,ends_at:now+7560000});
    return event_id;
}

async function worker({connection,port,udpPort,crash,preview,huntText,hunt,pit}) {
    assert.equal(connection.host,'127.0.0.1');
    assert.equal(connection.database,'shop_test');
    assert.equal(connection.user,'fixture');
    const pool=require('mysql2/promise').createPool(connection);
    Object.assign(process.env,{PM_NODE_GROWTH:'campaign-v1',PM_NODE_CHALLENGES:'rotate-v1',
        PM_NODE_ARENA:pit?'encounter-v1':'',
        PM_NODE_MOVING:hunt?'hunt-v1':'',PM_NODE_DIMENSIONS:'quests-v1',PM_NODE_BOTS:'campaign-v1',JWT_SECRET:randomUUID()});
    const runtime=require('../lib/runtime');
    if (port===0 && (crash==='damage' || crash==='reward')) {
        // The HTTP test has one room and needs a reproducible nonlethal hit.
        runtime.pickHuntShard=require('./android-events').swapStopShard;
        require('node:test').mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    }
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
    if (crash==='pitClaim') {
        const grant=require('../lib/grant');
        const payout=grant.commitPayout;
        grant.commitPayout=async (pool,db,staged)=>{
            if (staged.receipt?.kind!=='arena') return payout(pool,db,staged);
            const commit=db.commit.bind(db);
            db.commit=async ()=>{
                await commit();
                process.exit(exits[crash]);
            };
            return payout(pool,db,staged);
        };
    } else if (crash) {
        const turns=new WeakSet();
        const combat=crash==='damage' || crash==='reward';
        if (combat) {
            const moving=require('../lib/moving');
            const save=moving.save;
            moving.save=async (db,user,pass,enemy,...rest)=>{
                await save(db,user,pass,enemy,...rest);
                if (crash==='reward' ? enemy.hp===0 : enemy.hp>0 && enemy.hp<pass.remaining_hp)
                    turns.add(db);
            };
        }
        const challenges=require('../lib/challenges');
        const commit=challenges.commit;
        challenges.commit=async (db,user,actions,...rest)=>{
            const interrupt=crash==='pitWin' ? actions?.BattleWinArena===1 : combat ? turns.delete(db) : crash==='pass'
                ? payment.getStore() && (actions?.SpendGrind>0 || actions?.SpendPremium>0)
                : actions?.BattleCatchPvWM===1;
            if (!interrupt) return commit(db,user,actions,...rest);
            const original=db.commit;
            db.commit=async ()=>{
                if (crash==='before') process.exit(71);
                await original.call(db);
                process.exit(exits[crash]);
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
    assert.ok(flags.every(f=>['--shop-preview','--hunt-text-preview','--before-commit','--hunt-pass','--hunt-combat','--resume-hunt','--pit'].includes(f)));
    require('./unity-preflight').preflight(adb,serial,'--free',undefined,'0');
    const {bridge,fixturePorts}=require('./emulator-movement');
    const {port,udpPort}=fixturePorts(false);
    const modes=['--hunt-pass','--hunt-combat','--resume-hunt','--pit','--before-commit'].filter(f=>flags.includes(f));
    assert.ok(modes.length<=1,'Choose one interruption point');
    const combat=flags.includes('--hunt-combat') || flags.includes('--resume-hunt');
    const hunt=combat || flags.includes('--hunt-pass');
    const pit=flags.includes('--pit');
    const phases=pit?['pitWin','pitClaim']:combat?['damage','reward']:[hunt?'pass':flags.includes('--before-commit')?'before':'after'];
    let crash=phases.shift();
    const options={port,udpPort,hunt,pit,preview:flags.includes('--shop-preview'),huntText:flags.includes('--hunt-text-preview')};
    const db=await require('./isolated-db').createDatabase(true,{raidSeasons:true});
    let relay,current,commands;
    const stop=Promise.withResolvers();
    for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>stop.resolve('stop'));
    try {
        if (pit) await schedulePit(db.pool);
        if (hunt && !flags.includes('--resume-hunt')) await scheduleHunt(db.pool);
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
        while(true){
            const result=await Promise.race([current.exit,stop.promise]);
            if(result==='stop') break;
            assert.ok(crash && result===exits[crash],'Unexpected launcher exit '+result);
            current=null;
            console.log(new Date().toISOString(),labels[result],
                'Restarting the game worker.');
            crash=phases.shift() || false;
            current=await start(db.connection,{...options,crash});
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
module.exports={start,scheduleHunt,schedulePit};
