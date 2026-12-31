'use strict';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync,existsSync} = require('node:fs');
const {execFileSync} = require('node:child_process');
const {join,resolve} = require('node:path');
const root = resolve(__dirname,'../..');
const baseline = '3c3709ccc1097bc4bf8d1301d201a07e59c11bb9';
const directory = 'AssetBundles/AssetBundle-android_1011-ios_1011__7b175320/Android';
const manifestPath = 'Aliases/rat/Android/manifest.json';
const git = (...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,maxBuffer:64000000});
const hash = data=>createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');

function assets(cache,shopPreview=false,huntText=false) {
    const base = 'sub-domain/assets/';
    const tree = new Map(git('ls-tree','-r',baseline,base).toString().trim().split('\n').map(line=>{
        const [details,name] = line.split('\t');
        return [name.slice(base.length),details.split(' ')[2]];
    }));
    // A sibling checkout is only a byte cache. Accept a file only when its Git blob matches Node.
    function load(path) {
        const expected = tree.get(path);
        assert.ok(expected,'Missing pinned asset '+path);
        for (const source of [join(root,base),cache]) {
            if (!source || !existsSync(join(source,path))) continue;
            const bytes = readFileSync(join(source,path));
            if (hash(bytes)===expected) return bytes;
        }
        const bytes = git('show',baseline+':'+base+path);
        assert.equal(hash(bytes),expected);
        return bytes;
    }
    const manifest = JSON.parse(load(manifestPath));
    const files = new Map();
    for (const [id,entry] of Object.entries(manifest)) {
        if (!entry.url) continue;
        const path = directory+'/'+id+'.assetbundle';
        assert.equal(id,entry.id);
        assert.ok(entry.url.endsWith('/'+path));
        files.set('/'+path,load(path));
        entry.url = 'http://localhost:8087/'+path;
    }
    assert.equal(files.size,155);
    // Emulator cache namespace after the PHP 1014/1052 diagnostic release.
    manifest.version = '1015';
    manifest.mpdata.version = '1053';
    manifest.spdata.version = '1047';
    let serumOffer;
    if (shopPreview) {
        const path = new URL(manifest.mpdata.url).pathname;
        files.set(path,require('./shop-preview').build(files.get(path)));
        serumOffer = require('./shop-preview').serumOffer(files.get(path));
        manifest.version = '1016';
        manifest.mpdata.version = '1054';
    }
    if (huntText) {
        const {easy,hard}=require('../lib/moving');
        assert.deepEqual([easy.currency,easy.cost_of_entry,hard.currency,hard.cost_of_entry],
            ['coins',1000,'coupons',5],'Hunt prices changed. Review the preview labels.');
        const bytes=readFileSync(join(root,'.research/hunt-en-v3.bundle'));
        assert.equal(createHash('sha256').update(bytes).digest('hex'),
            'da8bcfb86efa997292b756f71780eee1c0f2730aade146cb7d7e7ffe474d3d62','Unexpected hunt preview');
        files.set(new URL(manifest.text.url).pathname,bytes);
        manifest.version=shopPreview?'1022':'1021';
        manifest.text.version='1007';
    }
    files.set('/'+manifestPath,Buffer.from(JSON.stringify(manifest)));
    files.set('/Status/rat.json',load('Status/rat.json'));
    for (const id of ['Cust1605801386392','Cust1605801458922']) {
        const path = 'Media/Promos/GachaBackgrounds/'+id+'.png';
        files.set('/'+path,load(path));
    }
    // A cold Unity launch needs exactly one offline SDK probe, even when
    // the same isolated database and asset server survive the app process.
    let offlinePending = true;
    function rearmProbe() { offlinePending = true; }
    function install(app) {
        app.get('/time',(req,res)=>res.set('Cache-Control','no-store').json({utc_timestamp:Date.now()}));
        // Static PHP test profile for isolated synthetic accounts only.
        app.get('/is-gdpr',(req,res)=>res.json({countryCode:'US',GDPR:false,CCPA:false}));
        app.get('/_research/online',(req,res)=>{
            const status = offlinePending ? 503 : 204;
            offlinePending = false;
            res.set('Cache-Control','no-store').status(status).end();
        });
        app.use((req,res,next)=>{
            if (!['GET','HEAD'].includes(req.method) || !files.has(req.path)) return next();
            res.type(req.path.endsWith('.json')?'json':req.path.endsWith('.png')?'png':'application/octet-stream');
            return res.send(files.get(req.path));
        });
    }
    const versionReport = `Android manifest ${manifest.version}, mpdata ${manifest.mpdata.version}, `+
        `spdata ${manifest.spdata.version}, text ${manifest.text.version}`;
    return {install,files,manifestPath,serumOffer,rearmProbe,versionReport};
}
module.exports = {assets};
