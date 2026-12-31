'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const preview = require('../tools/shop-preview');
const env = require('./fixture').setupServer({growth:true});

test('shop preview funds new registrations without rewriting an imported trainer',async ()=>{
    await preview.prepare(env.pool);
    const register = await fetch(env.origin+'/user/register',{method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({username:'Preview',player_avatar_ids:['AvatarRickDefault']})});
    assert.equal(register.status,200);
    const fields = 'level,xp,xp_lower,xp_upper,coins,coupons';
    const read = async username=>{
        const [[row]] = await env.pool.execute('SELECT '+fields+' FROM users WHERE username=?',[username]);
        return row;
    };
    assert.deepEqual(await read('Preview'),{level:10,xp:4500,xp_lower:4500,xp_upper:5500,coins:1000,coupons:5});
    const saved = {level:17,xp:14582,xp_lower:13600,xp_upper:15300,coins:32106,coupons:124};
    await env.pool.query('INSERT INTO users SET ?',{id:42,username:'Imported',player_id:randomUUID(),
        secret:randomUUID(),player_avatar_id:'AvatarRickDefault',created_with_ip:'127.0.0.1',tags:'[]',...saved});
    assert.deepEqual(await read('Imported'),saved);
});
