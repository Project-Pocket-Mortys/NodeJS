'use strict';
const {checkEventParty} = require('./encounter-windows');
const {Rejection} = require('./account');
const {accountAction,inBattle} = require('./evolution');
const recipes = require('./recipes.json');

async function craft(db,user,recipe) {
    const {ingredients,result} = recipe;
    const output = result.item_id;
    const ids = [...Object.keys(ingredients),output];
    const [rows] = await db.query('SELECT id,player_id,item_id,quantity FROM owned_items '+
        'WHERE player_id=? AND item_id IN (?) ORDER BY id FOR UPDATE',[user.player_id,ids]);
    const stock = new Map();
    for (const row of rows) {
        if (row.player_id!==user.player_id || !ids.includes(row.item_id) || stock.has(row.item_id) ||
            !Number.isInteger(row.quantity) || row.quantity<0 || row.quantity>32767) throw new Rejection(409,'FAILED');
        stock.set(row.item_id,row);
    }
    const owned_items = Object.entries(ingredients).map(([item_id,amount])=>{
        const row = stock.get(item_id);
        if (!row || row.quantity<amount) throw new Rejection(409,'RECIPE_ITEM_NOT_OWNED');
        return {item_id,quantity:row.quantity-amount};
    });
    const quantity = (stock.get(output)?.quantity??0)+result.quantity;
    if (quantity>10) throw new Rejection(409,'RECIPE_ITEM_RESULT_LIMIT');

    owned_items.push({item_id:output,quantity});
    for (const item of owned_items) {
        const prior = stock.get(item.item_id);
        const [write] = prior
            ? await db.execute('UPDATE owned_items SET quantity=? WHERE id=? AND player_id=?',
                [item.quantity,prior.id,user.player_id])
            : await db.execute('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,?)',
                [user.player_id,item.item_id,item.quantity]);
        if (write.affectedRows!==1) throw new Rejection(409,'FAILED');
    }
    return {owned_items,result:{type:3,item_id:output,quantity,amount:result.quantity,amount_received:result.quantity}};
}

function install(app,pool,battles) {
    const handle = accountAction(pool,async (db,user,{recipe_id})=>{
        if (typeof recipe_id!=='string' || !recipe_id.trim()) throw new Rejection(400,'FAILED');
        if (!Object.hasOwn(recipes,recipe_id)) throw new Rejection(400,'RECIPE_ID_INVALID');
        // Android enters OCCUPIED while the crafting table is open.
        if (!['WORLD','OCCUPIED'].includes(user.state) || inBattle(battles,user.player_id))
            throw new Rejection(409,'FAILED');
        await checkEventParty(db,user.player_id);
        return craft(db,user,recipes[recipe_id]);
    },{unauthorized:'FAILED',collectionOperation:'craft',progress:()=>({Craft:1})});
    const legacy = accountAction(pool,async (db,user,{recipe_id})=>{
        try {
            const {owned_items,result} = await craft(db,user,recipes[recipe_id.trim()]);
            // The default client receives the output separately from the ingredient counts.
            return {owned_items:owned_items.slice(0,-1),result:{...result,type:'ITEM'}};
        } catch (error) {
            if (error instanceof Rejection) {
                if (error.message==='RECIPE_ITEM_NOT_OWNED') throw new Rejection(400,error.message);
                if (error.message==='RECIPE_ITEM_RESULT_LIMIT') throw new Rejection(400,'ITEM_LIMIT_REACHED');
            }
            throw error;
        }
    },{unauthorized:'INVALID_SESSION',failure:'RECIPE_USE_FAILED',collectionOperation:'craft'});
    app.post('/session/recipe/use',(req,res)=>{
        if (require('./growth').enabled()) return handle(req,res);
        res.set('Access-Control-Allow-Origin','*');
        res.vary('Accept-Encoding');
        const {session_id,recipe_id} = req.body ?? {};
        if (![session_id,recipe_id].every(id=>typeof id==='string' && id.trim()))
            return res.status(400).json({error:{code:'INVALID_REQUEST'}});
        if (!Object.hasOwn(recipes,recipe_id.trim()))
            return res.status(400).json({error:{code:'RECIPE_NOT_FOUND'}});
        return legacy(req,res);
    });
}

module.exports = {install};
