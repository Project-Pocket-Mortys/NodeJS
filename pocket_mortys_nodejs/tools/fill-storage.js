'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');

// Disposable MariaDB fixtures only. Model older storage rows without growth
// records. Keep the starter, existing captures and deck membership intact.
async function fillStorage(db,player) {
    const [[account]] = await db.execute('SELECT morty_slots FROM users WHERE player_id=?',[player]);
    assert.equal(account.morty_slots,350);
    const [[{total}]] = await db.execute('SELECT COUNT(*) AS total FROM owned_morties WHERE player_id=?',[player]);
    assert.ok(total>0 && total<350);
    const attacks = JSON.stringify([{attack_id:'AttackOutburst',position:0,pp:12,pp_stat:12}]);
    const rows = Array.from({length:350-total},()=>[
        player,randomUUID(),'MortyDefault','Normal',5,125,125,216,21,21,11,11,10,0,attacks
    ]);
    const [result] = await db.query('INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,variant,'+
        'level,xp,xp_lower,xp_upper,hp,hp_stat,attack_stat,defence_stat,speed_stat,evolution_points,attacks_array) VALUES ?',[rows]);
    assert.equal(result.affectedRows,rows.length);
}
module.exports = {fillStorage};
