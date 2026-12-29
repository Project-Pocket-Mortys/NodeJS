'use strict';
const {randomUUID} = require('node:crypto');

// Legacy reserves with no usable moves and with an exhausted, unnumbered attack.
module.exports = async function reserves(sql,player,lead) {
    const broken=randomUUID(), valid=randomUUID();
    for (const [id,moves] of [[broken,[]],[valid,{attack_id:'AttackOutburst',pp:0,pp_stat:2}]]) {
        await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attack_stat,defence_stat,speed_stat,attacks_array) "+
            "VALUES (?,?,'MortyDefault',5,21,21,11,11,10,?)",[player,id,JSON.stringify(moves)]);
    }
    await sql('UPDATE decks SET owned_morty_ids=? WHERE player_id=? AND deck_id=0',
        [JSON.stringify([lead,broken,valid]),player]);
    return {broken,valid};
};
