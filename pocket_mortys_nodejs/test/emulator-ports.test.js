'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {reversePorts} = require('../tools/emulator-movement');

function fixture() {
    const ports = new Map();
    const routes = reversePorts(async (command,flag,local,host)=>{
        assert.equal(command,'reverse');
        if (flag==='--list') return [...ports].map(([a,b])=>'host-13 '+a+' '+b).join('\r\n');
        if (flag==='--remove') return ports.delete(local);
        assert.equal(flag,'--no-rebind');
        if (ports.has(local)) throw Error('occupied');
        ports.set(local,host);
    });
    return {ports,...routes};
}

test('second app port conflict leaves previous mapping in place on cleanup',async ()=>{
    const {ports,routeApp,release} = fixture();
    ports.set('tcp:8089','tcp:8149');
    await assert.rejects(routeApp(8171),/occupied/);
    await release();
    assert.deepEqual([...ports],[['tcp:8089','tcp:8149']]);
});

test('cleanup preserves a replaced app reverse and unrelated mappings',async ()=>{
    const {ports,routeApp,release} = fixture();
    await routeApp(8171);
    assert.deepEqual([...ports],[['tcp:8087','tcp:8171'],['tcp:8089','tcp:8171']]);
    ports.set('tcp:8087','tcp:8149');
    ports.set('tcp:9090','tcp:8171');
    await release();
    await release();
    assert.deepEqual([...ports],[['tcp:8087','tcp:8149'],['tcp:9090','tcp:8171']]);
});
