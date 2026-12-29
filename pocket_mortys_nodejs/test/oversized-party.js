'use strict';
const {randomUUID} = require('node:crypto');

// Simulate an imported deck that bypassed the five-member editor.
module.exports = async function oversizedParty(sql,player) {
    const [lead] = await sql('SELECT owned_morty_id FROM owned_morties WHERE player_id=? ORDER BY id',[player]);
    const ids = [lead.owned_morty_id];
    while (ids.length<6) {
        const id = randomUUID();
        await sql("INSERT INTO owned_morties(player_id,owned_morty_id,morty_id,level,hp,hp_stat,attack_stat,defence_stat,speed_stat,attacks_array) "+
            "VALUES (?,?,'MortyDefault',5,21,21,11,11,10,?)",[player,id,JSON.stringify([
                {attack_id:'AttackOutburst',position:0,pp:12,pp_stat:12}
            ])]);
        ids.push(id);
    }
    const save = length=>sql('UPDATE decks SET owned_morty_ids=? WHERE player_id=? AND deck_id=0',
        [JSON.stringify(ids.slice(0,length)),player]);
    await save(6);
    return ()=>save(5);
};
