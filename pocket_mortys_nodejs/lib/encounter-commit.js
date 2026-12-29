'use strict';

// The original connection must already be discarded. Lock the specific
// receipt on a fresh connection so an in-flight COMMIT or rollback finishes
// before we decide whether the server can publish the staged result.
class UnknownCommit extends Error {
    constructor(cause,replaceSpawn) {
        super('Could not confirm encounter commit',{cause});
        this.replaceSpawn = replaceSpawn;
    }
}

async function readReceipt(pool,sql,id,replaceSpawn) {
    let db;
    try {
        db = await pool.getConnection();
        await db.beginTransaction();
        const [[row]] = await db.execute(sql+' FOR UPDATE',[id]);
        await db.rollback();
        db.release();
        return row;
    } catch (error) {
        db?.destroy();
        throw new UnknownCommit(error,replaceSpawn);
    }
}
module.exports = {readReceipt,UnknownCommit};
