'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {preflight} = require('../tools/unity-preflight');

const pkg = 'com.turner.pocketmorties';
const base = '/data/app/~~abc==/'+pkg+'-abc==/';
const paths = ['base.apk','split_config.armeabi_v7a.apk'].map(name=>'package:'+base+name);
const routes = 'host-14 tcp:8087 tcp:8171\nhost-14 tcp:8089 tcp:8171';
function fixture(overrides={}) {
    const replies = {
        'emu avd name':'PocketMortys_API30_Node\r\r\nOK',
        'shell getprop sys.boot_completed':'1',
        ['shell dumpsys package '+pkg]:' versionCode=602 minSdk=28\n versionName=2.41.0',
        ['shell pm path '+pkg]:paths.join('\r\n'),
        ['shell sha256sum '+base+'base.apk']:'515cf2e13ea677d546533ad09dd19ceb19aa5893aa7a40c252dc8b3bf713542e  base.apk',
        ['shell sha256sum '+base+'split_config.armeabi_v7a.apk']:'7791db3aa47c5477e9693251941fb91ed71c4f9e6715968709f993ad2ece8bc8  split.apk',
        'reverse --list':routes,
        ['shell am start -W -n '+pkg+'/com.braze.unity.prime31compatible.BrazeUnityPlayerActivity']:'Status: ok\nComplete',
        ...overrides
    };
    const calls = [];
    function run(file,args) {
        assert.equal(file,'adb');
        assert.deepEqual(args.slice(0,4),['-P','5038','-s','emulator-5620']);
        const command = args.slice(4).join(' ');
        calls.push(command);
        assert.ok(Object.hasOwn(replies,command),command);
        return replies[command];
    }
    return {calls,check:mode=>preflight('adb','emulator-5620',mode,run)};
}

test('Unity preflight only starts the app on explicit launch after both mappings',()=>{
    const free = fixture({'reverse --list':'host-14 tcp:1234 tcp:8149'});
    free.check('--free');
    assert.equal(free.calls.at(-1),'reverse --list');
    const attached = fixture();
    attached.check('--attached');
    assert.equal(attached.calls.at(-1),'reverse --list');
    assert.throws(()=>attached.check('--free'),/8087/);
    attached.check('--launch');
    assert.match(attached.calls.at(-1),/^shell am start /);
});

test('Unity preflight rejects wrong devices, builds and mixed routes before launch',()=>{
    for (const overrides of [
        {'emu avd name':'PocketMortys_API30_Shop'},
        {'shell getprop sys.boot_completed':'0'},
        ['shell dumpsys package '+pkg,'versionCode=601\nversionName=2.41.0'],
        ['shell pm path '+pkg,paths[0]],
        ['shell pm path '+pkg,paths.join('\n')+'\n'+paths[0]],
        ['shell sha256sum '+base+'base.apk','bad'],
        {'reverse --list':routes.replace('8171','8149')},
        {'reverse --list':routes.split('\n')[0]}
    ]) {
        const device = fixture(Array.isArray(overrides) ? Object.fromEntries([overrides]) : overrides);
        assert.throws(()=>device.check('--launch'));
        assert.ok(!device.calls.some(command=>command.startsWith('shell am ')));
    }
});
