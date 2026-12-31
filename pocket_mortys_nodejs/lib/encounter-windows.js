'use strict';
const {Rejection} = require('./account');

// After a worker restart the SQL encounter can outlive its event. Closing
// registration is not enough: combat remains valid through the grace period.
async function recent(db,player) {
    const joins=[], owners=[], expired=[];
    function include(mode,deadline) {
        joins.push('LEFT JOIN '+mode+'_matches '+mode+' ON '+mode+'.battle_id=w.battle_id',
            'LEFT JOIN '+mode+'_events '+mode+'_calendar ON '+mode+'_calendar.event_id='+mode+'.event_id');
        owners.push(mode+'.user_id');
        expired.push('('+deadline+')');
    }
    const ms='UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000';
    if (require('./arena').enabled())
        include('pit','pit_calendar.kickout_at<='+ms+' OR pit_calendar.settled_rewards IS NOT NULL');
    const raid=require('./raid');
    // A worker can miss the shared final blow. Match the live stream's boss_dead boundary.
    if (raid.enabled())
        include('asteroid','asteroid_calendar.cleanup_at<='+ms+' OR asteroid_calendar.ranks_frozen=1'+
            ' OR asteroid_calendar.total_damage>='+raid.health);
    const moving=require('./moving');
    const hunting=moving.enabled();
    if (hunting)
        include('moving','moving.teleport_at<=UNIX_TIMESTAMP() OR moving_calendar.event_end<=UNIX_TIMESTAMP()');
    if (!joins.length) return [];
    const huntField=hunting ? 'moving.battle_id AS hunt_id,'+
        '(moving_calendar.active_start>UNIX_TIMESTAMP() OR moving_calendar.maintenance=1) AS interrupted,' : '';
    const [rows]=await db.execute('SELECT w.battle_id,w.turn_number,'+huntField+'CAST(COALESCE('+owners.join(',')+',NULL) AS UNSIGNED) AS owner,'+
        '('+expired.join(' OR ')+') AS expired FROM wild_encounters w '+joins.join(' ')+
        " WHERE w.player_id=? AND w.outcome='ACTIVE' AND w.updated_at>NOW()-INTERVAL 181 SECOND",[player]);
    for (const row of rows) {
        if (row.hunt_id && !row.expired) row.expired=await moving.correctedStop(db,row.hunt_id);
    }
    return rows;
}

// Only a committed replacement admission retires expired matches. A pass
// purchase and the in-memory bot path inspect the same calendar read-only.
async function prepare(db,user,ordinary) {
    for (const row of await recent(db,user.player_id)) {
        if (row.owner===null) continue;
        // A live stream ends combat on postponement or maintenance. A lost
        // worker can only release that reversible hold inside a replacement
        // transaction. Party edits still wait until the encounter is retired.
        let retire=row.expired;
        if (!retire && row.interrupted && row.owner===user.id) {
            const [[stillClosed]]=await db.execute('SELECT e.event_id FROM moving_matches m '+
                'JOIN moving_events e ON e.event_id=m.event_id WHERE m.battle_id=? AND m.user_id=? '+
                'AND (e.active_start>UNIX_TIMESTAMP() OR e.maintenance=1) FOR UPDATE',[row.hunt_id,user.id]);
            retire=!!stillClosed;
        }
        if (!retire || row.owner!==user.id) {
            if (ordinary) throw new Rejection(409,'FAILED');
            continue; // Mode-specific admission still checks corrected stops and active conflicts.
        }
        const [closed]=await db.execute("UPDATE wild_encounters SET outcome='ABANDONED' "+
            "WHERE battle_id=? AND player_id=? AND turn_number=? AND outcome='ACTIVE'",
            [row.battle_id,user.player_id,row.turn_number]);
        if (closed.affectedRows!==1) throw new Rejection(409,'FAILED');
    }
}

async function eventPartyBusy(db,player) {
    const rows=await recent(db,player);
    return rows.some(row=>row.owner!==null && !row.expired);
}

// Call after locking each account for party writes. Do not retire an
// expired encounter here. Only a replacement battle owns that transition.
async function checkEventParty(db,player,code='FAILED') {
    if (await eventPartyBusy(db,player)) throw new Rejection(409,code);
}

module.exports = {recent,prepare,checkEventParty,eventPartyBusy};
