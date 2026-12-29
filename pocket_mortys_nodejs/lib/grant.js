'use strict';
const {randomUUID} = require('node:crypto');
const {readReceipt} = require('./commit-receipt');
const {Rejection} = require('./account');
function check(ok) {
    if (!ok) throw new Rejection(409,'FAILED');
}

module.exports = function grant(db,user,type,amount,item_id,fullCode='FAILED') {
    return applyGrant(db,user,type,amount,item_id,fullCode,false);
};

// Stage before the last deadline check. For challenge claims eventId is the assignment UUID.
async function stageReceipt(db,user,kind,eventId) {
    const [[table]] = await db.query("SELECT ENGINE FROM information_schema.TABLES "+
        "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='ranked_payout_receipts'");
    let receipt;
    if (table) {
        if (table.ENGINE!=='InnoDB') throw new Error('Payout receipts require InnoDB');
        receipt = {receipt_id:randomUUID(),user_id:user.id,kind,event_id:eventId};
        await db.query('INSERT INTO ranked_payout_receipts SET ?',receipt);
    }
    return receipt;
}
module.exports.stageReceipt = stageReceipt;

// A first direct claim can settle standings. On a capacity error, commit
// those places but undo every grant and return the rejection to the route.
module.exports.rankedPayout = async function rankedPayout(db,user,kind,eventId,pay) {
    await db.query('SAVEPOINT ranked_payout');
    try {
        const receipt = await stageReceipt(db,user,kind,eventId);
        return {receipt,payload:await pay()};
    } catch (err) {
        if (!(err instanceof Rejection) || err.message!=='NOT_ENOUGH_SPACE') throw err;
        await db.query('ROLLBACK TO SAVEPOINT ranked_payout');
        return err;
    }
};

// Takes ownership of the connection only for a complete payout. A competing
// retry can pay the same player, so verify this attempt's UUID.
module.exports.commitPayout = async function commitPayout(pool,db,{receipt,payload}) {
    try {
        await db.commit();
    } catch (error) {
        db.destroy();
        if (!receipt) throw error;
        const saved = await readReceipt(pool,
            'SELECT user_id,kind,event_id FROM ranked_payout_receipts WHERE receipt_id=?',receipt.receipt_id);
        if (saved?.user_id!==receipt.user_id || saved.kind!==receipt.kind || saved.event_id!==receipt.event_id)
            throw error;
        return payload;
    }
    db.release();
    return payload;
};

// World pickups allow a capped receipt. Event and challenge grants stay all-or-nothing.
module.exports.grantPickup = function grantPickup(db,user,{type,amount,item_id}) {
    check(type==='COIN' || (type==='ITEM' && typeof item_id==='string' && item_id.length>0));
    return applyGrant(db,user,type,amount,item_id,'FAILED',true);
};

async function applyGrant(db,user,type,amount,item_id,fullCode,capPickup) {
    check(Number.isSafeInteger(amount) && amount>0);
    const result = {type,amount,amount_received:amount};
    if (type === 'ITEM') {
        const [stock] = await db.execute('SELECT id,player_id,item_id,quantity FROM owned_items '+
            'WHERE player_id=? AND item_id=? LIMIT 2 FOR UPDATE',[user.player_id,item_id]);
        const item = stock[0];
        check(!item || (stock.length === 1 && item.player_id === user.player_id && item.item_id === item_id &&
            Number.isInteger(item.quantity) && item.quantity >= 0));
        const current = item?.quantity ?? 0;
        if (capPickup) {
            check(current<=10);
            result.amount_received = Math.min(amount,10-current);
            if (!result.amount_received) return {...result,item_id,quantity:current};
        }
        const quantity = current+result.amount_received;
        if (quantity>10) throw new Rejection(409,fullCode);
        if (item) await db.execute('UPDATE owned_items SET quantity=? WHERE id=?',[quantity,item.id]);
        else await db.execute('INSERT INTO owned_items (player_id,item_id,quantity) VALUES (?,?,?)',
            [user.player_id,item_id,quantity]);
        return {...result,item_id,quantity};
    }
    check(type === 'COIN' || type === 'COUPON');
    const column = type === 'COIN' ? 'coins' : 'coupons';
    const balance = user[column];
    check(Number.isInteger(balance) && balance >= 0 && balance <= 2147483647-amount);
    const quantity = balance+amount;
    await db.execute('UPDATE users SET '+column+'=? WHERE id=?',[quantity,user.id]);
    user[column] = quantity;
    return {...result,quantity};
}
