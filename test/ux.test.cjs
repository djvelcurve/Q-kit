const test=require('node:test');
const assert=require('node:assert/strict');
const {load}=require('./helpers.cjs');
function button(){return {disabled:false,textContent:'Save',attrs:{},setAttribute(k,v){this.attrs[k]=String(v)},removeAttribute(k){delete this.attrs[k]}}}
test('report only explicit text and allowlisted metadata',()=>{
 const K=load({globals:{_qdnName:'Fascicle',_qdnService:'APP'}});K.configure({supportName:'OldOwner',app:'Fascicle',appVersion:'1.23.5',secret:'must not leak'});
 const d=K.ux.reportDraft({to:'OldDeveloper',password:'secret'},'Button not working');
 assert.equal(d.to,'Fascicle');assert.match(d.subject,/Fascicle 1.23.5/);assert.match(d.text,/Published name: Fascicle/);
 assert.match(d.text,/Button not working/);assert.doesNotMatch(JSON.stringify(d),/secret|password/);
 assert.throws(()=>K.ux.reportDraft({to:'Mugician'},' '),{code:'INVALID'});
});
test('action disables duplicate clicks and distinguishes submitted and confirmed',async()=>{
 const K=load(),b=button(),states=[];let release,calls=0;
 const p=K.ux.action(b,{run:()=>{calls++;return new Promise(r=>release=r)},verify:async()=>true,onState:s=>states.push(s),labels:{working:'Saving',submitted:'Waiting',confirmed:'Saved'}});
 assert.equal(b.disabled,true);assert.equal(b.textContent,'Saving');
 assert.equal((await K.ux.action(b,{run:()=>calls++})).state,'busy');
 release('sig');assert.equal((await p).state,'confirmed');assert.equal(calls,1);
 assert.deepEqual(states,['working','submitted','confirmed']);assert.equal(b.disabled,false);assert.equal(b.textContent,'Saved');
});
test('unverified and timeout do not claim confirmed',async()=>{
 const K=load(),b=button();
 assert.equal((await K.ux.action(b,{run:async()=>true,verify:async()=>false})).state,'uncertain');
 assert.equal(b.attrs['data-qk-state'],'uncertain');
 await assert.rejects(K.ux.action(b,{run:async()=>{throw K.error('TIMEOUT')}}),{code:'TIMEOUT'});
 assert.equal(b.disabled,false);assert.equal(b.attrs['data-qk-state'],'uncertain');
});

test('report button previews before sending, suppresses duplicate clicks and retains draft on decline',async()=>{
 const K=load({bridge:async()=>true,globals:{_qdnName:'Fascicle',_qdnService:'APP'}});await K.bridge.detect();
 const b=button(),handlers={},sent=[],notes=[];
 b.addEventListener=(k,f)=>{handlers[k]=f};b.removeEventListener=k=>{delete handlers[k]};
 K.identity.connect=async()=>{};K.identity.requireName=()=> 'Fan';
 let confirm=false,mode='ok',drafts=[];
 K.ui.prompt=async(msg,previous,opts)=>{drafts.push(previous);assert.equal(opts.multiline,true);return 'Bug details'};
 K.ui.confirm=async(msg)=>{assert.match(msg,/Fascicle/);assert.match(msg,/Bug details/);return confirm};
 K.ui.toast=(msg,opts)=>notes.push([msg,opts.type]);
 let resolveSend;
 K.social.sendMail=async(report)=>{sent.push(report);if(mode==='timeout')throw K.error('TIMEOUT');return new Promise(r=>resolveSend=r)};
 K.ux.bindReport(b,{to:'Mugician',app:'Fascicle',version:'1.23.3'});
 await handlers.click();assert.equal(sent.length,0);
 confirm=true;const p=handlers.click();
 await new Promise(r=>setImmediate(r));assert.equal(sent.length,1);assert.equal(b.disabled,true);
 await handlers.click();assert.equal(sent.length,1);
 resolveSend({signature:'sig'});await p;
 assert.equal(b.attrs['data-qk-state'],'submitted');assert.equal(b.disabled,false);
 assert.match(notes.at(-1)[0],/Delivery is not verified/);
 assert.equal(drafts[1],'Bug details');
 mode='timeout';await handlers.click();
 assert.equal(b.attrs['data-qk-state'],'uncertain');assert.match(notes.at(-1)[0],/Check Q-Mail/);
 assert.equal(sent.length,2);
});

test('missing publication identity fails closed, including legacy recipient',()=>{
 const K=load();K.configure({supportName:'OldOwner'});
 assert.throws(()=>K.ux.reportDraft({to:'OldOwner'},'bug'),{code:'NO_APP_NAME'});
 const other=load({globals:{_qdnName:'PrivateDoc',_qdnService:'DOCUMENT_PRIVATE'}});
 assert.throws(()=>other.ux.reportDraft({},'bug'),{code:'NO_APP_NAME'});
});
test('same published name routes to new owner key after transfer',async()=>{
 const {fakeFetch}=require('./helpers.cjs');let owner='Qold123456';const sent=[];
 const K=load({globals:{_qdnName:'Fascicle',_qdnService:'APP'},fetch:fakeFetch({
   '/names/Fascicle':()=>({name:'Fascicle',owner}),
   '/addresses/publickey/Qold123456':'OLD_OWNER_PUBLIC_KEY_1234567890',
   '/addresses/publickey/Qnew654321':'NEW_OWNER_PUBLIC_KEY_1234567890'
 }),bridge:async p=>{sent.push(p);return {signature:'test'}}});
 await K.bridge.detect();
 const d=K.ux.reportDraft({to:'OldOwner'},'bug');
 await K.social.sendMail({...d,from:'Fan'});
 owner='Qnew654321';
 await K.social.sendMail({...d,from:'Fan'});
 const mails=sent.filter(p=>p.service==='MAIL_PRIVATE');
 assert.equal(mails.length,2);
 assert.equal(mails[0].publicKeys[0],'OLD_OWNER_PUBLIC_KEY_1234567890');
 assert.equal(mails[1].publicKeys[0],'NEW_OWNER_PUBLIC_KEY_1234567890');
 assert.match(mails[1].identifier,/_Fascicle_654321_mail_/);
});

test('accepted but unacknowledged publication cannot be sent again from a bound or remounted button',async()=>{
 const K=load({bridge:async()=>true,globals:{_qdnName:'Fascicle',_qdnService:'APP'}});await K.bridge.detect();
 const b=button(),second=button(),bind=(target)=>{let click;target.addEventListener=(_k,f)=>{click=f};K.ux.bindReport(target);return click;};
 const click=bind(b),prompted=[],accepted=[],toasts=[];let previews=0;
 K.identity.connect=async()=>{};K.identity.requireName=()=> 'Fan';
 K.ui.prompt=async(msg,previous)=>{prompted.push([msg,previous]);return previous||'Original draft'};
 K.ui.confirm=async()=>{previews++;return true};
 K.ui.toast=(msg)=>toasts.push(msg);
 K.social.sendMail=async(report)=>{accepted.push(report);throw K.error('TIMEOUT')};
 await click();
 assert.equal(b.attrs['data-qk-state'],'uncertain');assert.match(toasts.at(-1),/Sending is paused/);
 await click();
 const clickAgain=bind(second);
 assert.equal(second.attrs['data-qk-state'],'uncertain');
 await clickAgain();
 assert.equal(accepted.length,1);assert.equal(previews,1);
 assert.deepEqual(prompted.slice(1).map(([,draft])=>draft),['Original draft','Original draft']);
 assert.match(prompted.at(-1)[0],/Sending is paused/);
});

test('definite rejection and pre-send identity timeout retain the draft without blocking recovery',async()=>{
 const K=load({bridge:async()=>true,globals:{_qdnName:'Fascicle',_qdnService:'APP'}});await K.bridge.detect();
 const b=button(),drafts=[];let click,identityCalls=0,sendCalls=0;
 b.addEventListener=(_k,f)=>{click=f};K.ux.bindReport(b);
 K.identity.connect=async()=>{if(++identityCalls===1)throw K.error('TIMEOUT')};
 K.identity.requireName=()=> 'Fan';
 K.ui.prompt=async(_msg,previous)=>{drafts.push(previous);return previous||'Original draft'};
 K.ui.confirm=async()=>true;
 K.ui.toast=()=>{};
 K.social.sendMail=async()=>++sendCalls===1?{success:false}:{signature:'fake'};
 await click();assert.equal(b.attrs['data-qk-state'],'failed');assert.equal(sendCalls,0);
 await click();assert.equal(b.attrs['data-qk-state'],'failed');assert.equal(sendCalls,1);
 await click();assert.equal(b.attrs['data-qk-state'],'submitted');assert.equal(sendCalls,2);
 assert.deepEqual(drafts,['','Original draft','Original draft']);
});

test('missing publish acknowledgement is uncertain rather than retryable',async()=>{
 const K=load({bridge:async()=>true,globals:{_qdnName:'Fascicle',_qdnService:'APP'}});await K.bridge.detect();
 const b=button();let click,sends=0;
 b.addEventListener=(_k,f)=>{click=f};K.ux.bindReport(b);
 K.identity.connect=async()=>{};K.identity.requireName=()=> 'Fan';
 K.ui.prompt=async()=> 'Original draft';K.ui.confirm=async()=>true;K.ui.toast=()=>{};
 K.social.sendMail=async()=>{sends++};
 await click();await click();
 assert.equal(b.attrs['data-qk-state'],'uncertain');assert.equal(sends,1);
});

test('ready starts the kit once and tries again after a failure',async()=>{
 const K=load({bridge:async()=>true});let n=0;const init=K.init;
 K.init=async()=>{if(++n===1)throw new Error('x');return init({demo:false});};
 await assert.rejects(K.ready());
 assert.equal(await K.ready(),'hub');assert.equal(await K.ready(),'hub');assert.equal(n,2);
});

test('autoReport serves elements rendered later, through one bound button',async()=>{
 const listeners=new Set();let clicks=0,bound=0;
 const doc={documentElement:{lang:'de'},createElement:()=>({setAttribute(){},removeAttribute(){},addEventListener(_k,f){bound++;this.f=f;},click(){clicks++;}}),
  addEventListener:(_k,f)=>listeners.add(f),removeEventListener:(_k,f)=>listeners.delete(f)};
 const K=load({bridge:async()=>true,globals:{document:doc,_qdnName:'Courier',_qdnService:'APP'}});
 assert.equal(K.bridge.mode,'unknown');
 const off=K.ux.autoReport({app:'Courier',version:'1',init:{app:'courier',demo:false}});
 const fire=async(hit)=>{let stopped=0;for(const f of listeners)await f({target:{closest:()=>hit},preventDefault(){stopped++;}});return stopped;};
 assert.equal(await fire(null),0);assert.equal(clicks,0);
 assert.equal(await fire({}),1);assert.equal(await fire({}),1);
 assert.equal(K.bridge.mode,'hub');assert.equal(clicks,2);assert.equal(bound,1);
 assert.equal(K.ux.reportLabel(),'Fehler melden');
 off();assert.equal(listeners.size,0);
});
