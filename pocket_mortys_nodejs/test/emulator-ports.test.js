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

test('shell checks keep both app routes and their movement port separate',async ()=>{
    const {ports,map,release} = fixture();
    const {fixturePorts} = require('../tools/emulator-movement');
    const app = fixturePorts(false), check = fixturePorts(true);
    assert.deepEqual(app,{port:8171,udpPort:13001});
    assert.deepEqual(check,{port:8172,udpPort:13002});
    for (const target of [8149,app.port]) {
        const existing = [['tcp:8087','tcp:'+target],['tcp:8089','tcp:'+target]];
        for (const [from,to] of existing) ports.set(from,to);
        await map(check.port,check.port);
        assert.equal(ports.get('tcp:8172'),'tcp:8172');
        await release();
        assert.deepEqual([...ports],existing);
    }
});
