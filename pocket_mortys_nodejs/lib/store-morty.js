'use strict';
const crypto = require('node:crypto');
const growth = require('./growth');
const {markCaught} = require('./evolution');

module.exports = async function storeMorty(db,user,enemy,inputs) {
    const {owned_attacks,is_poisoned,is_paralysed,...fields} = enemy;
    const row = {...fields,owned_morty_id:crypto.randomUUID(),player_id:user.player_id,is_locked:0,
        is_trading_locked:'false',attacks_array:JSON.stringify(owned_attacks)};
    const [created] = await db.query('INSERT INTO owned_morties SET ?',[row]);
    await growth.record(db,created.insertId,user.player_id,enemy.morty_id,inputs);
    await markCaught(db,user.player_id,enemy.morty_id);
    return {row,id:created.insertId};
};
