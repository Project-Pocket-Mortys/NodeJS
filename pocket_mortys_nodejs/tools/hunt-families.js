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
module.exports={roots,select};
