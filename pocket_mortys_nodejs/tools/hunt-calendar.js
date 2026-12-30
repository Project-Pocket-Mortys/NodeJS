'use strict';
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {validateReward} = require('../lib/moving');

// Deterministic UUIDv8 per UTC start. Changing a reward or duration cannot
// silently create a different pass for the same scheduled start.
function eventId(start) {
    const bytes=createHash('sha256').update('moving-mortys:'+start).digest().subarray(0,16);
    bytes[6]=(bytes[6]&15)|128;
    bytes[8]=(bytes[8]&63)|128;
    const h=bytes.toString('hex');
    return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}

function plan({start,activeMinutes,graceMinutes,intervalMinutes,count,rewards}) {
    const first=Date.parse(start)/1000;
    if (typeof start!=='string' || !Number.isInteger(first) || first<0 ||
        new Date(first*1000).toISOString().replace('.000Z','Z')!==start)
        throw Error('Use UTC start YYYY-MM-DDTHH:mm:ssZ');
    if (![activeMinutes,graceMinutes,intervalMinutes,count].every(Number.isSafeInteger) ||
        activeMinutes<1 || graceMinutes<0 || intervalMinutes<activeMinutes+graceMinutes ||
        count<1 || count>1000 || first+60*((count-1)*intervalMinutes+activeMinutes+graceMinutes)>253402300799)
        throw Error('Invalid hunt count, duration or overlapping interval');
    if (!Array.isArray(rewards) || !rewards.length) throw Error('Expected a reward rotation');
    for (const id of rewards) {
        if (typeof id!=='string' || !Object.hasOwn(require('../lib/growth.json'),id))
            throw Error('Unknown hunt reward');
        validateReward(id);
    }
    return Array.from({length:count},(_,i)=>{
        const active_start=first+i*intervalMinutes*60;
        const grace_start=active_start+activeMinutes*60;
        return {event_id:eventId(active_start),reward_morty_id:rewards[i%rewards.length],
            active_start,grace_start,event_end:grace_start+graceMinutes*60};
    });
}

async function install(pool,config) {
    const events=plan(config);
    const db=await pool.getConnection();
    try {
        const [[table]]=await db.query("SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='moving_events'");
        if (table?.ENGINE!=='InnoDB') throw Error('Expected migration 011 and InnoDB');
        // Lock existing rows and gaps, including an empty calendar. A competing
        // writer may deadlock during insertion. Restart the entire check then.
        for (let attempt=0;;attempt++) {
            await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
            await db.beginTransaction();
            try {
                const [existing]=await db.query('SELECT * FROM moving_events ORDER BY event_id FOR UPDATE');
                const pending=[];
                for (const event of events) {
                    const matches=existing.filter(row=>row.event_id===event.event_id ||
                        (row.active_start<event.event_end && event.active_start<row.event_end));
                    if (!matches.length) pending.push(event);
                    else if (matches.length!==1 || !Object.keys(event).every(k=>matches[0][k]===event[k]))
                        throw Error('Calendar conflict at '+new Date(event.active_start*1000).toISOString());
                }
                for (const event of pending) await db.query('INSERT INTO moving_events SET ?',event);
                await db.commit();
                return {inserted:pending.length,unchanged:events.length-pending.length};
            } catch (error) {
                await db.rollback();
                if (error.code!=='ER_LOCK_DEADLOCK' || attempt>=2) throw error;
            }
        }
    } finally { db.release(); }
}

async function main([file,flag,...extra]) {
    if (!file || extra.length || (flag!==undefined && flag!=='--apply'))
        throw Error('Usage: node tools/hunt-calendar.js calendar.json [--apply]');
    const config=JSON.parse(readFileSync(file,'utf8'));
    if (!flag) return console.log(JSON.stringify(plan(config),null,2));
    const {PM_HUNT_DB_PORT,PM_HUNT_DB_NAME:database,PM_HUNT_DB_USER:user,PM_HUNT_DB_PASSWORD:password}=process.env;
    const port=Number(PM_HUNT_DB_PORT);
    if (!Number.isInteger(port) || port<1 || port>65535 || !database || !user || !password)
        throw Error('Set PM_HUNT_DB_PORT, PM_HUNT_DB_NAME, PM_HUNT_DB_USER and PM_HUNT_DB_PASSWORD for the isolated database');
    const pool=require('mysql2/promise').createPool({host:'127.0.0.1',port,database,user,password});
    try { console.log(JSON.stringify(await install(pool,config))); }
    finally { await pool.end(); }
}
if (require.main===module) main(process.argv.slice(2)).catch(error=>{
    console.error(error.message);
    process.exitCode=1;
});
module.exports={plan,install};
