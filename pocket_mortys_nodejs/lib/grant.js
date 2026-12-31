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
        return {receipt,user,payload:await pay()};
    } catch (err) {
        if (!(err instanceof Rejection) || err.message!=='NOT_ENOUGH_SPACE') throw err;
        await db.query('ROLLBACK TO SAVEPOINT ranked_payout');
        return err;
    }
};

// The claim or pack purchase has committed. Another action may already have spent part of
// the grant. Sample all displayed totals together without rewriting history.
async function refreshPayout(pool,user,payload) {
    try {
        const challenge = Object.hasOwn(payload,'reward');
        const rewards = challenge ? [payload.reward] : payload.result;
        const ids = [...new Set(rewards.filter(r=>r.type==='ITEM').map(r=>r.item_id))];
        const [rows] = await pool.query('SELECT u.player_id,u.session_id,u.coins,u.coupons'+
            (challenge ? ',EXISTS(SELECT 1 FROM challenge_assignments WHERE user_id=u.id AND ends_at>UNIX_TIMESTAMP() '+
                'AND claimed_at IS NULL AND progress=target) AS pending' : '')+
            (ids.length ? ',i.player_id AS owner,i.item_id,i.quantity FROM users u LEFT JOIN owned_items i '+
                'ON i.player_id=u.player_id AND i.item_id IN (?)' : ' FROM users u')+
            ' WHERE u.id=?',ids.length ? [ids,user.id] : [user.id]);
        const [account] = rows;
        if (!account || account.player_id!==user.player_id || account.session_id!==user.session_id) return payload;
        const stock = new Map();
        for (const row of rows) if (row.item_id!=null) {
            if (row.owner!==user.player_id || stock.has(row.item_id) || !ids.includes(row.item_id)) return payload;
            stock.set(row.item_id,row.quantity);
        }
        // Android applies components in order. Keep intermediate entries
        // intact and refresh only the last assignment to each balance.
        const result = rewards.slice();
        const seen = new Set();
        for (let i=result.length-1;i>=0;i--) {
            const reward=result[i];
            if (!['COIN','COUPON','ITEM'].includes(reward.type)) continue;
            const key=reward.type==='ITEM' ? 'ITEM:'+reward.item_id : reward.type;
            if (seen.has(key)) continue;
            seen.add(key);
            const quantity=reward.type==='ITEM' ? stock.get(reward.item_id) :
                reward.type==='COIN' ? account.coins : account.coupons;
            if (!Number.isInteger(quantity) || quantity<0 || quantity>(reward.type==='ITEM'?10:2147483647))
                return payload;
            result[i]={...reward,quantity};
        }
        // Coupon packs carry the wallet outside the ordered reward array.
        if (Object.hasOwn(payload,'coupons')) {
            if (!Number.isInteger(account.coupons) || account.coupons<0 || account.coupons>2147483647) return payload;
            return {...payload,coupons:account.coupons,result};
        }
        return challenge ? {...payload,reward:result[0],challenge_reward:!!account.pending} : {...payload,result};
    } catch (error) {
        console.error('Payout refresh failed',error.code ?? error.name);
        return payload;
    }
}

module.exports.refreshPayout = refreshPayout;

// Takes ownership of the connection only for a complete payout. A competing
// retry can pay the same player, so verify this attempt's UUID.
module.exports.commitPayout = async function commitPayout(pool,db,{receipt,user,payload}) {
    try {
        await db.commit();
    } catch (error) {
        db.destroy();
        if (!receipt) throw error;
        const saved = await readReceipt(pool,
            'SELECT user_id,kind,event_id FROM ranked_payout_receipts WHERE receipt_id=?',receipt.receipt_id);
        if (saved?.user_id!==receipt.user_id || saved.kind!==receipt.kind || saved.event_id!==receipt.event_id)
            throw error;
        return refreshPayout(pool,user,payload);
    }
    db.release();
    return refreshPayout(pool,user,payload);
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
