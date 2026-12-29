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
    if (require('./raid').enabled())
        include('asteroid','asteroid_calendar.cleanup_at<='+ms+' OR asteroid_calendar.ranks_frozen=1');
    if (require('./moving').enabled())
        include('moving','moving.teleport_at<=UNIX_TIMESTAMP() OR moving_calendar.event_end<=UNIX_TIMESTAMP()');
    if (!joins.length) return [];
    const [rows]=await db.execute('SELECT w.battle_id,w.turn_number,CAST(COALESCE('+owners.join(',')+',NULL) AS UNSIGNED) AS owner,'+
        '('+expired.join(' OR ')+') AS expired FROM wild_encounters w '+joins.join(' ')+
        " WHERE w.player_id=? AND w.outcome='ACTIVE' AND w.updated_at>NOW()-INTERVAL 181 SECOND",[player]);
    return rows;
}

// Only a committed replacement admission retires expired matches. A pass
// purchase and the in-memory bot path inspect the same calendar read-only.
async function prepare(db,user,ordinary) {
    for (const row of await recent(db,user.player_id)) {
        if (row.owner===null) continue;
        if (!row.expired || row.owner!==user.id) {
            if (ordinary) throw new Rejection(409,'FAILED');
            continue; // Mode-specific admission still checks corrected stops and active conflicts.
        }
        const [closed]=await db.execute("UPDATE wild_encounters SET outcome='ABANDONED' "+
            "WHERE battle_id=? AND player_id=? AND turn_number=? AND outcome='ACTIVE'",
            [row.battle_id,user.player_id,row.turn_number]);
        if (closed.affectedRows!==1) throw new Rejection(409,'FAILED');
    }
}

module.exports = {recent,prepare};
