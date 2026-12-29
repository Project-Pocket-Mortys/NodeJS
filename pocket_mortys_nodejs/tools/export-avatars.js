'use strict';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {readFileSync,writeFileSync} = require('node:fs');
const {resolve} = require('node:path');
const root = resolve(__dirname,'../..');
const source = '3c3709ccc1097bc4bf8d1301d201a07e59c11bb9:sub-domain/assets/AssetBundles/AssetBundle-android_1011-ios_1011__7b175320/Android/mpdata.assetbundle';
const bytes = execFileSync('git',['show',source],{cwd:root,maxBuffer:64000000,windowsHide:true});
const digest = data=>createHash('sha256').update(data).digest('hex');
assert.equal(digest(bytes),'f9101d6012defb85545913db6a0f3fa0d1eb06014d604a6f341937a61887b413');
// UnityPy PlayerAvatarInfo TextAsset, path ID 6817760569338222119.
const data = bytes.subarray(1161848,1161848+52985);
assert.equal(digest(data),'adc447fdbd2fcf89d56a6d63879da46ef2a2acda8be5121b6a86c4b049de426c');
const ids = JSON.parse(data).map(row=>{
    assert.equal(row.cost,0);
    assert.equal(row.currency,'coins');
    assert.ok(typeof row.player_avatar_id==='string' && row.player_avatar_id.length);
    return row.player_avatar_id;
});
assert.equal(ids.length,202);
assert.equal(new Set(ids).size,202);
const catalog = resolve(__dirname,'../lib/avatars.json');
if (process.argv.includes('--write')) writeFileSync(catalog,JSON.stringify(ids,null,2)+'\n');
assert.deepEqual(JSON.parse(readFileSync(catalog)),ids);
console.log('Verified 202 zero-coin multiplayer avatar IDs');
