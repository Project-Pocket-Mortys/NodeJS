'use strict';
const {execFileSync} = require('node:child_process');
const revision = 'f7b2a96aaaa134555790ff053660d2599c624de4';

// Only read the data literal at the reviewed commit. Never load the TypeScript module.
module.exports = function readDimensions(repo) {
    const source = execFileSync('git',['-C',repo,'show',revision+':src/mpDimensions.ts'],{encoding:'utf8'});
    const literal = source.match(/^export const MP_DIMENSIONS: .* = (\{.*\});/m);
    if (!literal) throw new Error('Missing dimension data');
    return JSON.parse(literal[1]);
};
