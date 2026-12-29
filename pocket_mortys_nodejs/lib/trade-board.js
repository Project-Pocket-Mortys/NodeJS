'use strict';
const {Rejection,lockAccount} = require('./account');
const {slots} = require('./attacks');

function tradeSlots(m,legacy) {
    return slots(m,{legacyPositions:legacy,repairMaxima:legacy});
}

async function friends(db,player) {
    const [rows] = await db.execute("SELECT player_id_a,player_id_b FROM friend_list "+
        "WHERE pending IN ('false','0') AND (player_id_a=? OR player_id_b=?)",[player,player]);
    const peers = new Set();
    for (const {player_id_a:a,player_id_b:b} of rows) {
        if (a===player && b) peers.add(b);
        if (b===player && a) peers.add(a);
    }
    peers.delete(player);
    return peers;
}
const date = value=>new Date(value).toISOString();
function request(row) {
    return {trade_id:row.trade_id,player_id:row.player_id,morty_trade_id:row.morty_trade_id,
        morty_request:row.requested_morty_id||'any',request_variant:row.request_variant||'Normal',
        is_free_trade:!!row.is_free_trade,is_request_morty_shiny:row.request_variant==='Shiny',_created:date(row.created_at)};
}
function cooldown(expiry) {
    const live = Date.parse(expiry)>Date.now();
    return {expiry:live?expiry:null,trades:live?1:0};
}
async function board(db,user,includeFriends) {
    const player = user.player_id;
    const audience = includeFriends ? await friends(db,player) : new Set();
    audience.add(player);
    // Keep cancellation IDs reachable even when newer friend activity fills the page.
    const [parents] = await db.query('SELECT t.*,u.username FROM trades t JOIN users u ON u.player_id=t.player_id '+
        'WHERE t.player_id IN (?) ORDER BY (t.player_id=?) DESC, '+
        '(t.trade_id IN (SELECT trade_id FROM trade_offers WHERE player_id=?)) DESC, '+
        't.created_at DESC,t.id DESC LIMIT 50',[[...audience],player,player]);
    const visible = new Map(parents.filter(row=>audience.has(row.player_id)).map(row=>[row.trade_id,row]));
    const [children] = visible.size ? await db.query('SELECT * FROM trade_offers WHERE trade_id IN (?) '+
        'AND (player_id=? OR trade_id IN (?)) ORDER BY (player_id=?) DESC,created_at DESC,id DESC LIMIT 50',
        [[...visible.keys()],player,parents.filter(t=>t.player_id===player).map(t=>t.trade_id).concat([null]),player]) : [[]];
    const offers = children.filter(o=>visible.has(o.trade_id) &&
        (o.player_id===player || visible.get(o.trade_id).player_id===player));
    const owners = new Map([...visible.values()].map(t=>[t.morty_trade_id,t.player_id]));
    for (const o of offers) owners.set(o.morty_offer_id,o.player_id);
    const [morties] = owners.size ? await db.query(
        'SELECT m.*,g.owned_row_id AS growth_id FROM owned_morties m '+
        'LEFT JOIN morty_growth g ON g.owned_row_id=m.id WHERE m.owned_morty_id IN (?) ORDER BY m.id',
        [[...owners.keys()]]) : [[]];
    const trade_mortys = [],trade_attacks = [],species = new Map();
    for (const m of morties) {
        const net_id = m.owned_morty_id;
        if (owners.get(net_id)!==m.player_id) continue;
        if (species.has(net_id)) throw new Rejection(409,'FAILED');
        species.set(net_id,m.morty_id);
        const {morty_id,xp,level,hp,hp_stat,attack_stat,defence_stat,speed_stat,xp_lower,xp_upper} = m;
        trade_mortys.push({net_id,morty_id,xp,level,level_confirmed:level,hp,hp_stat,attack_stat,defence_stat,
            speed_stat,variant:m.variant??'Normal',xp_lower,xp_upper});
        // Old reservations must remain cancellable even if one loadout cannot be displayed.
        let moves;
        try { moves = tradeSlots(m,m.growth_id===null); }
        catch (error) {
            if (!(error instanceof Rejection) || error.status!==409) throw error;
            continue;
        }
        for (const {attack_id,position,pp,pp_stat} of moves) trade_attacks.push({net_id,attack_id,position,pp,pp_stat});
    }
    const trade_offers = offers.map(o=>{
        const parent = visible.get(o.trade_id);
        return {trade_offer_id:o.trade_offer_id,trade_id:o.trade_id,player_id:o.player_id,morty_offer_id:o.morty_offer_id,
            _created:date(o.created_at),request_user_name:parent.username,request_morty_id:species.get(parent.morty_trade_id),
            offering_morty_id:species.get(o.morty_offer_id)};
    });
    const [history] = await db.execute('SELECT * FROM completed_trades WHERE request_player_id=? OR offer_player_id=? '+
        'ORDER BY fulfilled_at DESC,id DESC LIMIT 20',[player,player]);
    const completed = history.filter(h=>[h.request_player_id,h.offer_player_id].includes(player))
        .map(({id,fulfilled_at,is_free_trade,...rest})=>({...rest,is_free_trade:!!is_free_trade,_fulfilled:date(fulfilled_at)}));
    const [[account]] = await db.execute('SELECT expiry_trade FROM users WHERE id=?',[user.id]);
    return {trade_requests:[...visible.values()].map(request),trade_offers,trade_mortys,trade_attacks,
        player_cooldown_data:cooldown(account.expiry_trade),competed_trades:completed,completed_trades:completed};
}
function installBoard(app,pool,enabled) {
    app.post('/trading/get-trades',async(req,res,next)=>{
        if (!enabled()) return next();
        let db;
        try {
            const {session_id,use_friends=true} = req.body??{};
            if (typeof session_id!=='string' || !session_id) throw new Rejection(401,'NOT_AUTHENTICATED');
            db = await pool.getConnection();
            await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
            await db.beginTransaction();
            const user = await lockAccount(db,session_id);
            const result = await board(db,user,use_friends===true);
            await db.commit();
            return res.json(result);
        } catch (err) {
            if (db) {
                try { await db.rollback(); } catch { db.destroy(); db=null; }
            }
            const status = err instanceof Rejection?err.status:500;
            return res.status(status).json({error:{code:status===401?'NOT_AUTHENTICATED':'FAILED'}});
        } finally { db?.release(); }
    });
}
module.exports = {installBoard,tradeSlots,friends,request,cooldown};
