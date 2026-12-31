'use strict';

// Disposable Android rehearsal. Interrupt one successful hunt response after
// commit. Keep errors visible and let all retries use the normal response.
module.exports = function dropHuntReply(move=false) {
    let armed=true;
    return function (req,res,next) {
        if (!armed || req.method!=='POST') return next();
        const match=move
            ? req.path==='/session/battle/move' && require('../lib/world').Battles.get(req.body?.battle_id)?.huntEvent
            : req.path==='/moving-mortys/purchase-pass';
        if (match) {
            const json=res.json;
            res.json=function (payload) {
                if (armed && this.statusCode===200 && (move ? payload?.success===true : payload?.shard_id)) {
                    armed=false;
                    console.log('[fixture] Dropped one successful Moving Mortys '+(move?'move':'pass')+' response.');
                    return this.destroy();
                }
                return json.call(this,payload);
            };
        }
        next();
    };
};
