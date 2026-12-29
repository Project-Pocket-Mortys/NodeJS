'use strict';
const {Rejection} = require('./account');
function check(ok) {
    if (!ok) throw new Rejection(409,'FAILED');
}

module.exports = async function grant(db,user,type,amount,item_id,fullCode='FAILED') {
    check(Number.isSafeInteger(amount) && amount>0);
    const result = {type,amount,amount_received:amount};
    if (type === 'ITEM') {
        const [stock] = await db.execute('SELECT id,player_id,item_id,quantity FROM owned_items '+
            'WHERE player_id=? AND item_id=? LIMIT 2 FOR UPDATE',[user.player_id,item_id]);
        const item = stock[0];
        check(!item || (stock.length === 1 && item.player_id === user.player_id && item.item_id === item_id &&
            Number.isInteger(item.quantity) && item.quantity >= 0));
        const quantity = (item?.quantity ?? 0)+amount;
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
