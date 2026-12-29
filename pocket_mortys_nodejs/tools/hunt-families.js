'use strict';
// Evolution roots missing from the pinned dimension comparison. No rotation or odds implied.
const roots=Object.freeze(['MortyArtCritic','MortyBaby','MortyBacterium','MortyCandelabra','MortyDapper',
    'MortyHiker','MortyRuby','MortySandsOfTime','MortyStatic','MortyStoneAge','MortyTourist']);

function select(args) {
    const index=args.indexOf('--hunt-family');
    if (index<0) return 'MortyBacterium';
    const root=args[index+1];
    if (!args.includes('--events') || index!==args.lastIndexOf('--hunt-family') || !roots.includes(root))
        throw new Error('Use --events and one --hunt-family from '+roots.join(', '));
    return root;
}
// Only the disposable journey and Android check call this. The starter
// remains first, so the reserve cannot attack until a forced switch.
async function reserve(pool,player_id,root,deck_id,starter,call) {
    if (root!=='MortyCandelabra') return null;
    const inputs=require('../lib/growth').initial('MortyMascot',()=>8);
    const member=require('../lib/wild-combat').generate('MortyMascot','Normal',5,inputs);
    const {row}=await require('../lib/store-morty')(pool,{player_id},member,inputs);
    await call('session/deck/edit',{deck_id,owned_morty_ids:[starter,row.owned_morty_id]});
    return row.owned_morty_id;
}

module.exports={roots,select,reserve};
