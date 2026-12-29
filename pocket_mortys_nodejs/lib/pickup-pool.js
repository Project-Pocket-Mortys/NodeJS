'use strict';

module.exports = {
    count: 3,
    crate: {
        probability: 0.2,
        contains_min: 2,
        contains_max: 3,
        coins_min: 100,
        coins_max: 200,
        contents: [
            { type: "ITEM", amount: 1, item_id: "ItemMortyChip", rarity: 50 },
            { type: "ITEM", amount: 1, item_id: "ItemSerum", rarity: 100 },
            { type: "ITEM", amount: 1, item_id: "ItemHalzinger", rarity: 25 },
            { type: "ITEM", amount: 1, item_id: "ItemPoisonCure", rarity: 75 },
            { type: "ITEM", amount: 1, item_id: "ItemParalysisCure", rarity: 75 },
            { type: "ITEM", amount: 1, item_id: "ItemPlutonicRock", rarity: 100 },
            { type: "ITEM", amount: 1, item_id: "ItemMegaSeedAttack", rarity: 5 },
            { type: "ITEM", amount: 1, item_id: "ItemMegaSeedDefence", rarity: 5 },
            { type: "ITEM", amount: 1, item_id: "ItemMegaSeedSpeed", rarity: 5 }
        ]
    },
    contents: [
        { type: "ITEM", amount: 1, item_id: "ItemBattery", rarity: 100 },
        { type: "ITEM", amount: 1, item_id: "ItemFleeb", rarity: 100 },
        { type: "ITEM", amount: 1, item_id: "ItemBacteriaCell", rarity: 100 },
        { type: "ITEM", amount: 1, item_id: "ItemCircuitBoard", rarity: 100 },
        { type: "ITEM", amount: 1, item_id: "ItemDarkEnergyBall", rarity: 100 },
        { type: "ITEM", amount: 1, item_id: "ItemTinCan", rarity: 100 },
        { type: "ITEM", amount: 1, item_id: "ItemCable", rarity: 100 },
        { type: "ITEM", amount: 1, item_id: "ItemTurbulentJuiceTube", rarity: 100 }
    ]
};
