'use strict';

// Move only the transaction's MariaDB clock after the admission writes.
// Reset it before the connection returns to the pool, even on rollback.
module.exports = function lateEntry(t,seconds) {
    const challenges = require('../lib/challenges');
    const commit = challenges.commit;
    t.mock.method(challenges,'commit',async (db,...args)=>{
        await db.query('SET timestamp=?',[seconds]);
        try { return await commit(db,...args); }
        finally { await db.query('SET timestamp=DEFAULT'); }
    },{times:1});
};
