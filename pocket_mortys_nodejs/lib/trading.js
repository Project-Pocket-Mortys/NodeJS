'use strict';
const {checkEventParty} = require('./encounter-windows');
const {randomUUID,randomBytes} = require('node:crypto');
const {Rejection} = require('./account');
const {readReceipt} = require('./commit-receipt');
const {reserveParty,inBattle,decodeDeck,checkDeckReferences,tradeLocked,requireUnreserved,markCaught} = require('./evolution');
const growth = require('./growth');
const board = require('./trade-board');
const config = {config_id:'DEFAULT',premium_trade_cost:3,max_trades:3,trade_cooldown_minutes:1440};
const {Battles} = require('./world');
const enabled = ()=>growth.enabled() && process.env.PM_NODE_TRADING==='exchange-v1';
function check(ok,status=409,code='FAILED') {
    if (!ok) throw new Rejection(status,code);
}
function id(value) {
    check(typeof value==='string' && value.length && value.trim()===value && Buffer.byteLength(value)<=64,400);
    return value;
}
function credential(req) {
    const tokens = [];
    const auth = req.headers.authorization;
    if (auth!==undefined) {
        const match = /^Bearer ([^\s,]+)$/i.exec(auth);
        check(match,401);
        tokens.push(match[1]);
    }
    for (const field of (req.headers.cookie??'').split(';')) {
        const part = field.trim();
        if (part.startsWith('session_id=')) tokens.push(part.slice(11));
    }
    check(tokens[0] && tokens.every(value=>value===tokens[0]),401);
    return tokens[0];
}
async function rows(db,sql,params=[]) {
    return (await db.query(sql,params))[0];
}
async function listing(db,key,offer=false,lock=true) {
    const field = offer?'trade_offer_id':'trade_id';
    const table = offer?'trade_offers':'trades';
    const matches = await rows(db,'SELECT * FROM '+table+' WHERE '+field+'=? LIMIT 2'+(lock?' FOR UPDATE':''),[key]);
    check(matches.length,404,offer?'TRADE_NO_OFFER_EXISTS':'TRADE_NO_TRADE_EXISTS');
    check(matches.length===1 && matches[0][field]===key);
    return matches[0];
}
async function participant(db,player) {
    const matches = await rows(db,'SELECT id,player_id,session_id,active_deck_id,state,username,coupons,expiry_trade FROM users WHERE player_id=? LIMIT 2 FOR UPDATE',[player]);
    check(matches.length===1 && matches[0].player_id===player);
    return matches[0];
}
async function spare(db,user,key,incoming) {
    const matches = await rows(db,'SELECT * FROM owned_morties WHERE owned_morty_id=? LIMIT 2 FOR UPDATE',[key]);
    check(matches.length===1 && matches[0].owned_morty_id===key);
    const [m] = matches;
    check(m.player_id===user.player_id,403);
    check(!tradeLocked(m.is_locked) && !tradeLocked(m.is_trading_locked) && (!m.fight_pit_id || m.fight_pit_id==='null'));
    const decks = await rows(db,'SELECT * FROM decks WHERE player_id=? ORDER BY id FOR UPDATE',[user.player_id]);
    const active = decks.filter(d=>d.deck_id===user.active_deck_id);
    check(active.length===1 && decodeDeck(active[0]).length);
    const affected = [];
    const groups = [];
    for (const deck of decks) {
        check(deck.player_id===user.player_id);
        const ids = decodeDeck(deck);
        groups.push(ids);
        if (ids.includes(key)) {
            check(deck.deck_id!==user.active_deck_id);
            affected.push([deck.id,ids.filter(value=>value!==key)]);
        }
    }
    // A stale slot must not silently equip the incoming spare.
    await checkDeckReferences(db,groups,[key],incoming);
    const inputs = await growth.read(db,m);
    board.tradeSlots(m,!inputs);
    return {m,affected,inputs};
}
function criteria(parent,offered) {
    const species = parent.requested_morty_id || 'any';
    check(species==='any' || (species===offered.morty_id && (parent.request_variant||'Normal')===(offered.variant??'Normal')),
        409,'TRADE_MORTY_NOT_MATCH_CRITERIA');
}
async function transfer(db,{m,affected,inputs},recipient) {
    for (const [key,remaining] of affected) {
        await db.execute('UPDATE decks SET owned_morty_ids=? WHERE id=?',[JSON.stringify(remaining),key]);
    }
    const [updated] = await db.execute('UPDATE owned_morties SET player_id=? WHERE id=? AND player_id=?',
        [recipient,m.id,m.player_id]);
    check(updated.affectedRows===1);
    if (inputs) {
        const [changed] = await db.execute('UPDATE morty_growth SET player_id=? WHERE owned_row_id=? AND player_id=?',
            [recipient,m.id,m.player_id]);
        check(changed.affectedRows===1);
    }
    await markCaught(db,recipient,m.morty_id);
}
async function accept(db,parent,offer,owner,bidder) {
    const a = await spare(db,owner,parent.morty_trade_id,offer.morty_offer_id);
    const b = await spare(db,bidder,offer.morty_offer_id,parent.morty_trade_id);
    criteria(parent,b.m);
    const ids = [a.m.owned_morty_id,b.m.owned_morty_id];
    const listings = await rows(db,'SELECT id FROM trades WHERE morty_trade_id IN (?) FOR UPDATE',[ids]);
    const offers = await rows(db,'SELECT id FROM trade_offers WHERE morty_offer_id IN (?) FOR UPDATE',[ids]);
    check(listings.length===1 && listings[0].id===parent.id && offers.length===1 && offers[0].id===offer.id);
    const prior = await rows(db,'SELECT id FROM completed_trades WHERE trade_request_id=? OR trade_offer_id=? LIMIT 1 FOR UPDATE',
        [parent.trade_id,offer.trade_offer_id]);
    check(!prior.length);
    await transfer(db,a,bidder.player_id);
    await transfer(db,b,owner.player_id);
    const receipt = {
        completed_trade_id:randomBytes(16).toString('hex'),request_player_id:owner.player_id,offer_player_id:bidder.player_id,
        morty_request_id:parent.morty_trade_id,morty_offer_id:offer.morty_offer_id,trade_request_id:parent.trade_id,
        trade_offer_id:offer.trade_offer_id,is_free_trade:parent.is_free_trade
    };
    const [insert] = await db.query('INSERT INTO completed_trades SET ?',receipt);
    return {id:insert.insertId,...receipt};
}
async function removeParent(db,parent,notify) {
    const children = await rows(db,'SELECT * FROM trade_offers WHERE trade_id=? FOR UPDATE',[parent.trade_id]);
    for (const child of children) {
        check(child.trade_id===parent.trade_id);
        notify.set(child.player_id,'trade:offer-rejected');
    }
    await db.execute('DELETE FROM trade_offers WHERE trade_id=?',[parent.trade_id]);
    await db.execute('DELETE FROM trades WHERE id=?',[parent.id]);
}
function metadata(owner,requested,offered) {
    return {request_user_name:owner.username,request_morty_id:requested.morty_id,offering_morty_id:offered.morty_id};
}
async function create(db,actor,body) {
    check(body.player_id===actor.player_id,403);
    const {requested_morty_id:species,request_variant:variant,is_free_trade:free} = body;
    id(species);
    check(typeof free==='boolean' && ['Normal','Shiny','Pulsing'].includes(variant),400);
    check(species==='any' || Object.hasOwn(require('./growth.json'),species));
    // The isolated profile only exercises the existing Node free slot.
    check(free);
    check(!actor.expiry_trade || Date.parse(actor.expiry_trade)<=Date.now());
    const open = await rows(db,'SELECT id FROM trades WHERE player_id=? FOR UPDATE',[actor.player_id]);
    check(open.length<config.max_trades);
    const {m} = await spare(db,actor,id(body.owned_morty_id));
    await requireUnreserved(db,[m.owned_morty_id]);
    const expiry = new Date(Date.now()+config.trade_cooldown_minutes*60000).toISOString();
    await db.execute('UPDATE users SET expiry_trade=? WHERE id=?',[expiry,actor.id]);
    const trade = {trade_id:randomUUID(),player_id:actor.player_id,morty_trade_id:m.owned_morty_id,
        requested_morty_id:species,request_variant:variant,is_free_trade:1};
    await db.query('INSERT INTO trades SET ?',[trade]);
    return {error:'None',trade:board.request(await listing(db,trade.trade_id)),coupons:actor.coupons,
        cooldown:board.cooldown(expiry)};
}

async function change(db,route,body,actor,accounts,staged) {
    const {notify} = staged;
    if (route==='request-morty') {
        const result = await create(db,actor,body);
        for (const friend of await board.friends(db,actor.player_id)) notify.set(friend,'trade:request-submit');
        return result;
    }
    const response = route==='offer-response';
    const withdraw = route==='cancel-trade-offer';
    const cancel = route==='cancel-trade';
    const selected = withdraw ? await listing(db,id(body.trade_offer_id),true) : null;
    if (withdraw) {
        check(selected.player_id===actor.player_id,403);
        const parents = await rows(db,'SELECT player_id,trade_id FROM trades WHERE trade_id=? FOR UPDATE',[selected.trade_id]);
        check(parents.length<=1 && (!parents.length || parents[0].trade_id===selected.trade_id));
        await db.execute('DELETE FROM trade_offers WHERE id=?',[selected.id]);
        if (parents.length) notify.set(parents[0].player_id,'trade:offer-submit');
        return {error:'None'};
    }
    const parent = await listing(db,id(cancel?body.trade_id:body.trade_request_id));
    if (route==='offer-morty') {
        check(body.player_id===actor.player_id && parent.player_id!==actor.player_id,403);
        check((await board.friends(db,actor.player_id)).has(parent.player_id),403);
        const owner = accounts.get(parent.player_id);
        check(owner);
        const {m} = await spare(db,actor,id(body.offered_morty_id));
        await requireUnreserved(db,[m.owned_morty_id]);
        const {m:requested} = await spare(db,owner,parent.morty_trade_id);
        criteria(parent,m);
        const offer = {trade_offer_id:randomUUID(),trade_id:parent.trade_id,player_id:actor.player_id,morty_offer_id:m.owned_morty_id};
        await db.query('INSERT INTO trade_offers SET ?',[offer]);
        notify.set(parent.player_id,'trade:offer-submit');
        return {error:'None',offer:{...offer,_created:new Date().toISOString(),...metadata(owner,requested,m)}};
    }
    check(parent.player_id===actor.player_id,403);
    if (cancel) {
        await removeParent(db,parent,notify);
        return {error:'None'};
    }
    check(response && typeof body.request_accepted==='boolean',400);
    const offer = await listing(db,id(body.trade_offer_id),true);
    check(offer.trade_id===parent.trade_id && offer.player_id!==actor.player_id);
    const bidder = accounts.get(offer.player_id);
    check(bidder);
    if (body.request_accepted) {
        staged.receipt = await accept(db,parent,offer,actor,bidder);
        await removeParent(db,parent,notify);
        notify.set(offer.player_id,'trade:offer-accepted');
    } else {
        await db.execute('DELETE FROM trade_offers WHERE id=?',[offer.id]);
        notify.set(offer.player_id,'trade:offer-rejected');
    }
    return [null,null];
}

function install(app,pool,send) {
    board.installBoard(app,pool,enabled);
    app.post('/trading/config',(req,res,next)=>enabled()?res.json(config):next());
    for (const route of ['request-morty','offer-morty','offer-response','cancel-trade','cancel-trade-offer']) {
        app.post('/trading/'+route,async (req,res,next)=>{
            if (!enabled()) return next();
            let db,release;
            try {
                const body = req.body??{};
                const session = route.endsWith('-morty')?id(body.session_id):credential(req);
                db = await pool.getConnection();
                await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
                await db.beginTransaction();
                const found = await rows(db,'SELECT id,player_id FROM users WHERE session_id=? LIMIT 2',[session]);
                check(found.length===1,401);
                const player = found[0].player_id;
                const players = new Set([player]);
                // Discover participants first, then re-read the binding under sorted account locks.
                if (route==='offer-response') players.add((await listing(db,id(body.trade_offer_id),true,false)).player_id);
                if (route==='offer-morty') players.add((await listing(db,id(body.trade_request_id),false,false)).player_id);
                const accounts = new Map();
                for (const key of [...players].sort()) accounts.set(key,await participant(db,key));
                const actor = accounts.get(player);
                check(actor.id===found[0].id && actor.session_id===session,401);
                release = reserveParty(...players);
                check(release && [...accounts.values()].every(u=>u.state!=='BATTLE' && !inBattle(Battles,u.player_id)));
                for (const key of players) await checkEventParty(db,key);
                const staged = {notify:new Map()};
                const result = await change(db,route,body,actor,accounts,staged);
                try { await db.commit(); }
                catch (err) {
                    db.destroy();
                    db = null;
                    // Only acceptance creates a durable record. A missing listing
                    // could also mean cancellation, so verify the exact exchange.
                    const {receipt} = staged;
                    if (!receipt) throw err;
                    const saved = await readReceipt(pool,'SELECT * FROM completed_trades WHERE id=?',receipt.id);
                    if (!saved || !Object.keys(receipt).every(key=>saved[key]===receipt[key])) throw err;
                }
                for (const [recipient,event] of staged.notify) if (recipient!==player) send(recipient,event,{});
                return res.json(result);
            } catch (error) {
                if (db) {
                    try { await db.rollback(); } catch { db.destroy(); db=null; }
                }
                const status = error instanceof Rejection?error.status:500;
                if (status===500) console.error('Trade failed',error.code??error.name);
                return res.status(status).json({error:{code:status===500?'FAILED':error.message}});
            } finally { release?.(); db?.release(); }
        });
    }
}
// Only the outgoing snapshot includes live trade reservations. Preserve the stored flag.
async function projectReservations(db,player_id,mortyRows) {
    if (!enabled() || !mortyRows.length) return;
    const [reserved] = await db.execute(
        'SELECT m.id FROM owned_morties m WHERE m.player_id=? AND ('+
        'EXISTS (SELECT 1 FROM trades t WHERE t.morty_trade_id=m.owned_morty_id) OR '+
        'EXISTS (SELECT 1 FROM trade_offers o WHERE o.morty_offer_id=m.owned_morty_id))',[player_id]);
    const ids = new Set(reserved.map(row=>row.id));
    for (const row of mortyRows) if (ids.has(row.id)) row.is_trading_locked = 'true';
}
module.exports = {enabled,install,projectReservations};
