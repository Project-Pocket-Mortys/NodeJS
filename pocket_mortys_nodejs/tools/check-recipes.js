'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const recipes = require('../lib/recipes.json');
const revision = 'e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251';
const repo = process.argv[2];
if (!repo) throw new Error('Pass the PHP repository directory as the first argument');
const android = JSON.parse(execFileSync('git',['-C',repo,'show',revision+':config/crafting_recipes.json'],
    {encoding:'utf8'}));
assert.equal(Object.keys(recipes).length,22);
assert.deepEqual(recipes,android);
for (const {ingredients,result} of Object.values(recipes)) {
    assert.equal(result.quantity,1);
    assert.ok(!Object.hasOwn(ingredients,result.item_id));
    // The default handler assumes a single unit for each distinct input.
    assert.ok(Object.values(ingredients).every(count=>count===1));
}
console.log('Verified all 22 recipes against the Android multiplayer export');

const captured = JSON.parse(execFileSync('git',['-C',repo,'show',revision+':docs/protocol/crafting-capture.json'],
    {encoding:'utf8'}));
assert.deepEqual(require('../test/quick-craft.json'),{recipe_id:captured.request.request.recipe_id,
    before:captured.fixture.before,response:captured.request.response});
console.log('Verified the Android Quick Craft fixture against the PHP capture');
