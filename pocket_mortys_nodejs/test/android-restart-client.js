'use strict';
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {openStream}=require('./stream');
function client(t,env,{hunt=false,pit=false}={}) {
    const {start}=require('../tools/android-capture-restart');
    let origin,session_id;
    const children=[],streams=[];
    t.after(async ()=>{
        // A worker exit can also reject the reader's close promise.
        await Promise.allSettled(streams.map(close=>close()));
        await Promise.all(children.map(child=>child.close()));
    });
    const post=async (path,fields={})=>fetch(origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...fields}),signal:AbortSignal.timeout(10000)});
    const request=async (path,fields)=>{
        const response=await post(path,fields);
        assert.equal(response.status,200,path);
        return response.json();
    };
    const launch=async crash=>{
        const child=await start(env.connection,{crash,hunt,pit,port:0,udpPort:0});
        children.push(child);
        origin='http://127.0.0.1:'+child.port;
        return child;
    };
    async function login(secret){
        const {session_url}=await request('user/login',{secret,consent_identifier:randomUUID()});
        const url=new URL(session_url);
        const stream=await openStream({origin},{after:close=>streams.push(close)},url.pathname+url.search);
        session_id=stream.messages.find(([name])=>name==='session:start')[1].session_id;
        return stream;
    }
    return {post,request,launch,login,session:()=>session_id};
}
module.exports=client;
