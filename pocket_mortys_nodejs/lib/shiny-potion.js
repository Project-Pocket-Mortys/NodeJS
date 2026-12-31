'use strict';
const {checkEventParty} = require('./encounter-windows');
const {Rejection} = require('./account');
const {accountAction,inBattle} = require('./evolution');
const item = 'ItemShinyPotion';
const enabled = ()=>process.env.PM_NODE_GROWTH==='campaign-v1' && process.env.PM_NODE_SHINY_POTION==='fixtures-v1';

// The isolated rehearsal needs one eligible Normal per room, including replacements.
function eligible(roomMorties) {
    return enabled() && require('./runtime').potionFixture===true &&
        !roomMorties.some(m=>m.shiny_if_potion===true);
}

async function deadline(db,id) {
    if (!enabled()) return null;
    const [[row]] = await db.execute("SELECT DATE_FORMAT(expires_at,'%Y-%m-%dT%H:%i:%s.%f') AS expiry "+
        'FROM shiny_potions WHERE user_id=? AND expires_at>UTC_TIMESTAMP(6)',[id]);
    return row?.expiry ?? null;
}

async function variant(db,id,spawn) {
    const base = spawn.is_shiny ?? spawn.variant ?? 'Normal';
    return base==='Normal' && spawn.shiny_if_potion===true && await deadline(db,id) ? 'Shiny' : base;
}

// Only the live session which observed an activation should clear it.
// Reconnecting after expiry already returns a null player-details field.
const watchers = new Map();
function subscribe(pool,user,send) {
    if (!enabled()) return ()=>{};
    const session=user.session_id;
    let timer,armed=false,revision=0;
    const current=()=>watchers.get(session)===activate;
    function schedule() {
        timer=setTimeout(poll,1000).unref();
    }
    function activate() {
        ++revision;
        armed=true;
        clearTimeout(timer);
        schedule();
    }
    async function poll() {
        const observed=revision;
        if (!current()) return;
        try {
            const active=await deadline(pool,user.id);
            if (!current() || observed!==revision) return;
            if (active) {
                armed=true;
                schedule();
            } else if (armed) {
                armed=false;
                send('shiny-potion:shiny-potion-expired','{}');
            }
        } catch (error) {
            if (current() && observed===revision) {
                console.error('Shiny Potion expiry',error.code ?? error.name);
                schedule();
            }
        }
    }
    watchers.set(session,activate);
    void poll();
    return ()=>{
        if (current()) watchers.delete(session);
        clearTimeout(timer);
    };
}

function install(app,pool,battles) {
    const activate = accountAction(pool,async (db,user)=>{
        if (!['WORLD','OCCUPIED'].includes(user.state) || inBattle(battles,user.player_id)) throw new Rejection(409,'UNKNOWN');
        await checkEventParty(db,user.player_id,'UNKNOWN');
        if (await deadline(db,user.id)) throw new Rejection(409,'ALREADY_ACTIVE_SHINY_POTION');
        const [rows] = await db.execute('SELECT id,player_id,item_id,quantity FROM owned_items '+
            'WHERE player_id=? AND item_id=? LIMIT 2 FOR UPDATE',[user.player_id,item]);
        const [stock] = rows;
        if (rows.length!==1 || stock.player_id!==user.player_id || stock.item_id!==item ||
            !Number.isInteger(stock.quantity) || stock.quantity<1) throw new Rejection(409,'NOT_ENOUGH_SHINY_POTIONS');
        const [spent] = await db.execute('UPDATE owned_items SET quantity=quantity-1 WHERE id=? AND quantity>0',[stock.id]);
        if (spent.affectedRows!==1) throw new Rejection(409,'UNKNOWN');
        await db.execute('INSERT INTO shiny_potions(user_id,expires_at) VALUES (?,UTC_TIMESTAMP(6)+INTERVAL 2 HOUR) '+
            'ON DUPLICATE KEY UPDATE expires_at=VALUES(expires_at)',[user.id]);
        const end = await deadline(db,user.id);
        if (!end) throw new Rejection(409,'UNKNOWN');
        return {quantity:stock.quantity-1,shiny_potion_active:true,end_usage_time:end+'Z',shiny_potion_item_id:item};
    },{unauthorized:'UNKNOWN',failure:'UNKNOWN',collectionOperation:'use-item',progress:()=>({UseItemNumber:1})});
    app.post('/session/use-shiny-potion',(req,res)=>{
        if (!enabled()) return res.status(409).json({error:{code:'SHINY_POTIONS_IN_MAINTENANCE_MODE'}});
        if (typeof req.body?.session_id!=='string' || !req.body.session_id || Object.keys(req.body).length!==1)
            return res.status(400).json({error:{code:'UNKNOWN'}});
        res.once('finish',()=>{
            if (res.statusCode===200) watchers.get(req.body.session_id)?.();
        });
        return activate(req,res);
    });
}
module.exports = {install,deadline,variant,eligible,subscribe};
