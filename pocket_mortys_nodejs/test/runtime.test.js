'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../lib/runtime');

test('fixture shutdown cancels future ticks and drains an in-flight session sweep',async t=>{
    runtime.android = {};
    t.after(()=>{ runtime.android = null; });
    t.mock.timers.enable({apis:['setInterval']});
    const sweep = Promise.withResolvers();
    let ticks = 0, stopped = false;
    runtime.serverInterval(()=>{ ticks++; return sweep.promise; },15000);
    t.mock.timers.tick(15000);
    const done = runtime.stopIntervals().then(()=>{stopped=true;});
    t.mock.timers.tick(30000);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(ticks,1);
    assert.equal(stopped,false);
    sweep.resolve();
    await done;
    assert.equal(stopped,true);
    assert.equal(runtime.android.pending.size,0);
});
