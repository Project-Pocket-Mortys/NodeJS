'use strict';
const assert = require('node:assert/strict');
const delay = require('node:timers/promises').setTimeout;

async function until(predicate) {
    for (let i=0;i<150;i++) {
        if (await predicate()) return;
        await delay(20);
    }
    assert.fail('Timed out waiting for SSE state');
}
async function stream(env,t,id) {
    const token = require('jsonwebtoken').sign({session_id:id},'local-fixture');
    return openStream(env,t,'/sse?since=1&token='+encodeURIComponent(token));
}
async function openStream(env,t,path) {
    const controller = new AbortController();
    const response = await fetch(env.origin+path,{signal:controller.signal});
    assert.equal(response.status,200);
    const messages = [];
    const done = (async () => {
        let pending = '';
        try {
            for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
                pending += chunk;
                const frames = pending.split('\n\n');
                pending = frames.pop();
                for (const frame of frames) {
                    const [name,data] = frame.split('\n');
                    messages.push([name.slice(7),JSON.parse(data.slice(6))]);
                }
            }
        } catch (err) { if (!controller.signal.aborted) throw err; }
    })();
    const close = async () => {controller.abort(); await done;};
    t.after(close);
    await until(()=>messages.some(([n])=>n==='session:start'));
    return {messages,close,done};
}

module.exports = {until,stream,openStream};
