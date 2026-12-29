'use strict';
const {Rejection} = require('./account');
function check(ok) {
    if (!ok) throw new Rejection(409,'FAILED');
}

module.exports = function grant(db,user,type,amount,item_id,fullCode='FAILED') {
    return applyGrant(db,user,type,amount,item_id,fullCode,false);
};

// A first direct claim can settle standings. On a capacity error, commit
// those places but undo every grant and return the rejection to the route.
module.exports.rankedPayout = async function rankedPayout(db,pay) {
    await db.query('SAVEPOINT ranked_payout');
    try {
        return await pay();
    } catch (err) {
        if (!(err instanceof Rejection) || err.message!=='NOT_ENOUGH_SPACE') throw err;
        await db.query('ROLLBACK TO SAVEPOINT ranked_payout');
        return err;
    }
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
