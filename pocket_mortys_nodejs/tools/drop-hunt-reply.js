'use strict';

// Disposable Android rehearsal. Interrupt one successful pass response after
// commit. Keep errors visible and let all retries use the normal response.
module.exports = function dropHuntReply() {
    let armed=true;
    return function (req,res,next) {
        if (armed && req.method==='POST' && req.path==='/moving-mortys/purchase-pass') {
            const json=res.json;
            res.json=function (payload) {
                if (armed && this.statusCode===200 && payload?.shard_id) {
                    armed=false;
                    console.log('[fixture] Dropped one successful Moving Mortys pass response.');
                    return this.destroy();
                }
                return json.call(this,payload);
            };
        }
        next();
    };
};
