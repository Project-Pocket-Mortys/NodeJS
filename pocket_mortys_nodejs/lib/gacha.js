'use strict';
const {checkEventParty} = require('./encounter-windows');
const mortyReward = require('./morty-reward');

const {accountAction,inBattle} = require('./evolution');
const {Rejection} = require('./account');
const catalog = require('./gacha-catalog');
const growth = require('./growth');
const divisions = require('./divisions.json');
const {generate} = require('./wild-combat');
const grant = require('./grant');
const storeMorty = require('./store-morty');

function check(condition,code='FAILED') {
    if (!condition) throw new Rejection(409,code);
}

// A draw provider is injected by disposable fixtures only. Never accept rewards,
// odds, prices, placement or the account to charge from a client.
async function purchase(db,user,battles,product,draw,project) {
    check(['WORLD','OCCUPIED'].includes(user.state) && !inBattle(battles,user.player_id));
    await checkEventParty(db,user.player_id);
    check(Number.isSafeInteger(user.coupons) && user.coupons>=0);
    check(user.coupons>=product.cost,'INSUFFICIENT_COUPONS');
    const count = product.gacha_content.reduce((n,c)=>n+(c.reward==='MORTY'?c.quantity:0),0);
    const [[{total}]] = await db.execute('SELECT COUNT(*) AS total FROM owned_morties WHERE player_id=?',[user.player_id]);
    check(Number.isSafeInteger(user.morty_slots) && total+count<=user.morty_slots);
    const [paid] = await db.execute('UPDATE users SET coupons=coupons-? WHERE id=? AND coupons>=?',
        [product.cost,user.id,product.cost]);
    check(paid.affectedRows===1);
    const items = [], morties = [];
    for (const slot of product.gacha_content) for (let i=0;i<slot.quantity;i++) {
        const outcome = draw(product,slot);
        if (slot.reward==='ITEM') {
            check(slot.parameters.ids.includes(outcome.item_id));
            items.push(await grant(db,user,'ITEM',1,outcome.item_id));
            continue;
        }
        const {morty_id,level} = outcome;
        check(slot.reward==='MORTY' && Number.isInteger(level) && level>=product.level[0] && level<=product.level[1]);
        const division = slot.parameters.division_guarantee;
        check(Object.hasOwn(divisions,morty_id) && (!division || divisions[morty_id]===division));
        const inputs = growth.initial(morty_id);
        const {row} = await storeMorty(db,user,generate(morty_id,'Normal',level,inputs),inputs);
        morties.push(mortyReward(project(row)));
    }
    return {coupons:user.coupons-product.cost,result:[...items,...morties]};
}

function install(app,pool,battles,project,android) {
    const draw = require('./runtime').gachaDraw;
    app.post('/session/gacha-info',(req,res)=>{
        res.set({'X-Powered-By':'Express','Access-Control-Allow-Origin':'*','Vary':'Accept-Encoding','Cache-Control':'no-store'});
        return res.json(catalog(android));
    });
    const options = {unauthorized:'FAILED'};
    const unavailable = accountAction(pool,()=>{throw new Rejection(409,'FAILED');},options);
    const handlers = new Map();
    if (draw && growth.enabled()) {
        for (const product of catalog(android).gacha) {
            handlers.set(product.gacha_id,accountAction(pool,
                (db,user)=>purchase(db,user,battles,product,draw,project),
                {...options,collectionOperation:'gacha',refresh:grant.refreshPayout,
                    progress:()=>({SpendPremium:product.cost})}));
        }
    }
    app.post('/session/gacha',(req,res)=>(handlers.get(req.body?.gacha_id)??unavailable)(req,res));
}

module.exports = {install};
