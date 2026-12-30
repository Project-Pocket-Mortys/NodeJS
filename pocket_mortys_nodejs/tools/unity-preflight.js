'use strict';
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');

const pkg = 'com.turner.pocketmorties';
const files = new Map([
    ['base.apk','515cf2e13ea677d546533ad09dd19ceb19aa5893aa7a40c252dc8b3bf713542e'],
    ['split_config.armeabi_v7a.apk','7791db3aa47c5477e9693251941fb91ed71c4f9e6715968709f993ad2ece8bc8']
]);

function preflight(adb,serial,mode,run = execFileSync,user) {
    assert.match(serial || '',/^emulator-\d+$/);
    assert.ok(adb && ['--free','--attached','--launch'].includes(mode),
        'Usage: node tools/unity-preflight.js ADB EMULATOR_SERIAL --free|--attached|--launch [--user ID]');
    const profile = user===undefined ? [] : ['--user',user];
    if (profile.length) assert.match(user,/^(0|[1-9][0-9]*)$/,'Invalid Android user ID');
    const call = (...args) => run(adb,['-P','5038','-s',serial,...args],
        {encoding:'utf8',timeout:30000,windowsHide:true}).trim();
    assert.equal(call('emu','avd','name').split(/[\r\n]/)[0],'PocketMortys_API30_Node');
    assert.equal(call('shell','getprop','sys.boot_completed'),'1','Wait for Android to finish booting');
    if (profile.length) {
        assert.equal(call('shell','am','get-current-user'),user,'Wrong foreground Android user');
    }
    const info = call('shell','dumpsys','package',pkg);
    assert.match(info,/^\s*versionCode=602\b/m);
    assert.match(info,/^\s*versionName=2\.41\.0\s*$/m);
    const paths = call('shell','pm','path',...profile,pkg).split(/[\r\n]+/);
    const remaining = new Map(files);
    for (const line of paths) {
        const match = /^package:(\/data\/app\/[a-zA-Z0-9_./=~+-]+\/([^/]+))$/.exec(line);
        assert.ok(match && remaining.has(match[2]),'Unexpected installed APK');
        const [,path,name] = match;
        assert.equal(call('shell','sha256sum',path).split(/\s+/)[0],remaining.get(name),name+' hash mismatch');
        remaining.delete(name);
    }
    assert.equal(remaining.size,0,'Missing required APK');
    const routes = call('reverse','--list').split(/[\r\n]+/).map(line=>line.trim().split(/\s+/));
    for (const port of ['tcp:8087','tcp:8089']) {
        const targets = routes.filter(row=>row[1]===port).map(row=>row[2]);
        assert.deepEqual(targets,mode==='--free' ? [] : ['tcp:8171'],'Unexpected reverse mapping for '+port);
    }
    if (mode==='--launch') {
        const output = call('shell','am','start',...profile,'-W','-n',pkg+'/com.braze.unity.prime31compatible.BrazeUnityPlayerActivity');
        assert.match(output,/^Status: ok\s*$/m,'Android failed to start Unity');
    }
}

if (require.main === module) {
    try {
        const [adb,serial,mode,...args] = process.argv.slice(2);
        assert.ok(!args.length || (args.length===2 && args[0]==='--user'),'Expected --user ID');
        preflight(adb,serial,mode,execFileSync,args[1]);
        console.log(serial,'Android 2.41.0 (602) verified',mode);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
module.exports = {preflight};
