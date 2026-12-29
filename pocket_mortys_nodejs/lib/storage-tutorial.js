'use strict';
const {checkEventParty} = require('./encounter-windows');
const {accountAction,inBattle} = require('./evolution');
const {Rejection,storageConfig,expandedCapacity,recordPurchase} = require('./shop');

function install(app,pool,battles) {
    const complete = accountAction(pool,async (db,user,fields,onUncertainCommit)=>{
        const [[receipt]] = await db.execute('SELECT user_id FROM storage_tutorials WHERE user_id=? FOR UPDATE',[user.id]);
        if (receipt) throw new Rejection(409,'ALREADY_COMPLETED_FTUE');
        if (user.state!=='WORLD' || inBattle(battles,user.player_id) ||
            !Number.isInteger(user.morty_slots) || user.morty_slots<1) throw new Rejection(409,'FAILED');
        await checkEventParty(db,user.player_id);
        if (user.morty_slots>=storageConfig.max_morty_slots) throw new Rejection(409,'MAX_DECK_SLOTS');

        const [rows] = await db.execute("SELECT id,player_id,item_id,quantity FROM owned_items "+
            "WHERE player_id=? AND item_id='ItemBattery' LIMIT 2 FOR UPDATE",[user.player_id]);
        const [stack] = rows;
        if (rows.length>1 || (stack && (stack.player_id!==user.player_id || stack.item_id!=='ItemBattery' ||
            !Number.isInteger(stack.quantity)))) throw new Rejection(409,'FAILED');
        const cost = 10;
        if (!stack || stack.quantity<cost) throw new Rejection(409,'NOT_ENOUGH_ITEMS');
        const morty_slots = expandedCapacity(user.morty_slots);
        const [spent] = await db.execute('UPDATE owned_items SET quantity=quantity-? WHERE id=? AND quantity>=?',
            [cost,stack.id,cost]);
        const [expanded] = await db.execute('UPDATE users SET morty_slots=? WHERE id=?',[morty_slots,user.id]);
        if (spent.affectedRows!==1 || expanded.affectedRows!==1) throw new Rejection(409,'FAILED');
        await db.execute('INSERT INTO storage_tutorials(user_id,completed_at,slots_before,slots_after,batteries_spent) '+
            'VALUES (?,UTC_TIMESTAMP(6),?,?,?)',[user.id,user.morty_slots,morty_slots,cost]);
        const confirm = await recordPurchase(db,user,'MORTY_SLOTS_FTUE',0,0);
        if (confirm) onUncertainCommit(confirm);
        return {morty_slots};
    },{unauthorized:'FAILED'});

    app.post('/session/morty/slots/ftue',(req,res)=>{
        // The client proves the eligibility threshold, but not the debit policy.
        if (process.env.PM_NODE_GROWTH!=='campaign-v1' || process.env.PM_NODE_STORAGE_TUTORIAL!=='peer-fixture')
            return res.status(409).json({error:{code:'FAILED'}});
        if (typeof req.body?.session_id!=='string' || Object.keys(req.body).length!==1)
            return res.status(400).json({error:{code:'FAILED'}});
        return complete(req,res);
    });
}
module.exports = {install};
