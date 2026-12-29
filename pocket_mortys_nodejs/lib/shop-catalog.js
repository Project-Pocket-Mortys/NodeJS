'use strict';

// Android mpdata blob 87c73334. Keep Sensational Serum off sale until the displayed price agrees.
const offers = new Map([
    ['ItemShinyPotion',      { level: 0, coupons: 5 }],
    ['ItemMortyChip',        { level: 0, coins: 500 }],
    ['ItemSerum',            { level: 0, coins: 250 }],
    ['ItemGreatSerum',       { level: 4, coins: 500 }],
    ['ItemPoisonCure',       { level: 0, coins: 500 }],
    ['ItemParalysisCure',    { level: 0, coins: 500 }],
    ['ItemPlutonicRock',     { level: 0, coins: 200 }],
    ['ItemPurePlutonicRock', { level: 7, coins: 800 }]
]);

module.exports = {get:item=>offers.get(item)};
