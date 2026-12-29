'use strict';

// One successful grant, with the same owned projection used by its caller.
module.exports = function mortyReward(owned_morty,added_to_active_deck=false) {
    const {morty_id,level,variant} = owned_morty;
    return {type:'MORTY',amount:1,amount_received:1,morty_id,level,variant,
        added_to_active_deck,owned_morty_limit_reached:false,owned_morty};
};
