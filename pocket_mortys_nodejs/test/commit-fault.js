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
