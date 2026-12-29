'use strict';
const {randomUUID} = require('node:crypto');
const {readReceipt} = require('./commit-receipt');

// Insert under the same transaction as the grants. A stale room may still
// display a paid pickup if the previous worker lost its commit response.
async function reserve(db,user,room,id) {
    const [[table]] = await db.query("SELECT ENGINE FROM information_schema.TABLES "+
        "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pickup_receipts'");
    if (!table) return null;
    if (table.ENGINE!=='InnoDB') throw Error('Pickup receipts require InnoDB');
    const receipt = randomUUID();
    try {
        await db.execute('INSERT INTO pickup_receipts (room_id,pickup_id,receipt_id,user_id) VALUES (?,?,?,?)',
            [room,id,receipt,user.id]);
    } catch (error) {
        if (error.code!=='ER_DUP_ENTRY') throw error;
        const [[prior]] = await db.execute('SELECT receipt_id FROM pickup_receipts WHERE room_id=? AND pickup_id=? FOR UPDATE',
            [room,id]);
        if (!prior) throw error;
        return {collected:true};
    }
    return {receipt};
}

async function confirmed(pool,receipt,user,room,id) {
    const row = await readReceipt(pool,'SELECT room_id,pickup_id,user_id FROM pickup_receipts WHERE receipt_id=?',receipt);
    return row?.user_id===user.id && row.room_id===room && row.pickup_id===id;
}

module.exports = {reserve,confirmed};
