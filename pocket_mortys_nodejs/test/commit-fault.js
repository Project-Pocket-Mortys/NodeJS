'use strict';

// Drop the acknowledgement from a real MariaDB commit, or disconnect
// immediately before sending COMMIT. Only affect the next transaction using challenges.commit.
module.exports = function interruptCommit(t,persist,unavailablePool) {
    const challenges = require('../lib/challenges');
    const commit = challenges.commit;
    t.mock.method(challenges,'commit',async (db,...args)=>{
        const save = db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            if (persist) await save();
            if (unavailablePool) t.mock.method(unavailablePool,'getConnection',async ()=>{
                throw new Error('Synthetic receipt read outage');
            },{times:1});
            throw Object.assign(new Error('Synthetic lost commit response'),{code:'ECONNRESET'});
        },{times:1});
        return commit(db,...args);
    },{times:1});
};

// Intercept only the payout transaction. The real grants and capacity checks still run.
module.exports.payout = function interruptPayout(t,mode,pool) {
    const grant = require('../lib/grant');
    const ranked = grant.rankedPayout;
    t.mock.method(grant,'rankedPayout',async (db,...args)=>{
        const payload = await ranked(db,...args);
        const commit = db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            if (mode!=='rollback') await commit();
            if (mode==='outage') t.mock.method(pool,'getConnection',async ()=>{
                throw new Error('Synthetic payout receipt outage');
            },{times:1});
            throw Object.assign(new Error('Synthetic lost payout acknowledgement'),{code:'ECONNRESET'});
        },{times:1});
        return payload;
    },{times:1});
};
