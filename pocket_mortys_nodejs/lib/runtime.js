'use strict';
// Only local launchers inject a runtime before loading the entry point.
function serverInterval(callback,ms) {
    const fixture = module.exports.android;
    if (!fixture) return setInterval(callback,ms);
    fixture.timers ??= new Set();
    fixture.pending ??= new Set();
    const timer = setInterval(()=>{
        const work = callback();
        if (work?.then) {
            fixture.pending.add(work);
            work.finally(()=>fixture.pending.delete(work));
        }
    },ms);
    fixture.timers.add(timer);
    return timer;
}

async function stopIntervals() {
    const fixture = module.exports.android;
    if (!fixture?.timers) return;
    for (const timer of fixture.timers) clearInterval(timer);
    fixture.timers.clear();
    await Promise.allSettled(fixture.pending);
}

module.exports = {android:null,serverInterval,stopIntervals};
