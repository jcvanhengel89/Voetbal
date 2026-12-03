import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as model from '../dist/model.js';
import * as training from '../dist/training.js';
import * as coaching from '../dist/coaching.js';
import * as referee from '../dist/referee.js';
import * as persistence from '../dist/persistence.js';
const code=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
// A small DOM adapter exercises event handlers and persistence without a browser.
function app(initial=model.freshState(),hash='',environment={}){
 const storage=new Map([['zijlijn-v1',JSON.stringify(initial)]]),elements=new Map(),handlers={};
 const element=selector=>{if(!elements.has(selector))elements.set(selector,{innerHTML:'',textContent:'',value:'',style:{},dataset:{},open:false,classList:{values:new Set(),add(v){this.values.add(v)},remove(v){this.values.delete(v)},contains(v){return this.values.has(v)}},listeners:{},addEventListener(t,f){(this.listeners[t]??=[]).push(f)},setAttribute(){},showModal(){this.open=true;},close(){this.open=false;queueMicrotask(()=>{for(const f of this.listeners.close||[])f();});},focus(){},click(){}});return elements.get(selector);};
 const context=vm.createContext({...model,...training,...coaching,...persistence,...referee,console,URL,Blob,structuredClone,crypto,Date,JSON,Set,Map,FormData:class{constructor(form){this.data=form.data;}get(key){return this.data[key];}},navigator:{onLine:false},location:{hash},document:{documentElement:{},querySelector:element,querySelectorAll:()=>[],addEventListener:(type,fn)=>(handlers[type]??=[]).push(fn),visibilityState:'visible',createElement:()=>element('a')},window:{addEventListener(){}},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},setTimeout:()=>0,clearTimeout(){},setInterval(){},fetch:async()=>{throw Error('offline');},...environment});
 environment.beforeBoot?.(context);
 vm.runInContext(code,context);
 return {run:s=>vm.runInContext(s,context),stored:()=>JSON.parse(storage.get('zijlijn-v1')),element,emit:async(type,target)=>{for(const h of handlers[type]||[])await h({target,preventDefault(){}});}};
}
test('startschermen laden en trainingformulier bewaart drie links met correcte vrijdagtijd',async()=>{
 const a=app(undefined,'#training');assert.match(a.element('#app').innerHTML,/Eerste training maken/);
 a.run("actions['new-training']()");assert.match(a.element('#app').innerHTML,/training-form/);
 const links=['https://rinus.knvb.nl/exercise/id/1','https://rinus.knvb.nl/exercise/id/2','https://rinus.knvb.nl/exercise/id/3'];
 await a.emit('submit',{id:'training-form',data:{date:'2026-09-18',start:'17:45',field:'Veld 5',theme:'Aanvallen',link0:links[0],link1:links[1],link2:links[2],link3:''}});
 assert.equal(a.stored().trainings.length,1);assert.match(a.element('#app').innerHTML,/18:55/);assert.match(a.element('#app').innerHTML,/Open oefening in Rinus/);
 a.run("actions['training-clock']()");assert.equal(a.stored().trainings[0].run.status,'live');
 a.run("actions['training-clock']()");assert.equal(a.stored().trainings[0].run.startedAt,null);
 a.run("actions['confirm-training-next']()");assert.equal(a.stored().trainings[0].run.index,1);
});
test('samenvatting bewaart wijzigingen en blijft na heropenen en nieuwe wedstrijd beschikbaar',async()=>{
 const s=model.freshState();s.match.status='ended';s.match.opponent='Testclub';s.history.push({match:structuredClone(s.match),players:[]});
 const a=app(s);a.run("actions.summary()");
 await a.emit('input',{id:'summary-text',value:'Mooi samengespeeld!',hasAttribute:()=>false});
 assert.equal(a.stored().match.summary,'Mooi samengespeeld!');assert.equal(a.stored().history[0].match.summary,'Mooi samengespeeld!');
 a.run("actions.close();actions.summary()");assert.match(a.element('#dialog-content').innerHTML,/Mooi samengespeeld!/);
 a.run("actions['confirm-new']()");a.run(`actions.history({dataset:{id:${JSON.stringify(s.match.id)}}})`);assert.match(a.element('#dialog-content').innerHTML,/Testclub/);
 a.run(`actions.summary({dataset:{id:${JSON.stringify(s.match.id)}}})`);assert.match(a.element('#dialog-content').innerHTML,/Mooi samengespeeld!/);
});
test('scorecorrectie na afronden en herstellen werken door in archief',()=>{
 const s=model.freshState();s.match.status='ended';s.match.events.push({id:'g',type:'goal',at:0,side:'us'});s.history.push({match:structuredClone(s.match),players:[]});
 const a=app(s);a.run("actions['minus-us']()");assert.equal(model.score(a.stored().history[0].match).us,0);
 a.run("actions.undo()");assert.equal(model.score(a.stored().history[0].match).us,1);model.validateState(a.stored());
});
test('alleen bekijken van de samenvatting houdt de stand actueel tot na afronden en herladen',()=>{
 const s=model.freshState();s.match.status='live';s.match.events.push({id:'g',type:'goal',at:0,side:'us'});
 const a=app(s);a.run('actions.summary()');assert.match(a.element('#dialog-content').innerHTML,/Tussenstand: 1–0/);
 a.run("actions.close();actions['goal-us']();actions['confirm-finish']();actions.summary()");
 assert.match(a.element('#dialog-content').innerHTML,/Eindstand: 2–0/);
 const reloaded=app(a.stored());reloaded.run(`actions['confirm-new']();actions.summary({dataset:{id:${JSON.stringify(s.match.id)}}})`);
 assert.match(reloaded.element('#dialog-content').innerHTML,/Eindstand: 2–0/);
});
test('handmatig bericht blijft bij scorewijziging bewaard; opnieuw maken volgt daarna weer de score',async()=>{
 const s=model.freshState();s.match.status='live';
 const a=app(s);a.run('actions.summary()');
 await a.emit('input',{id:'summary-text',value:'Mijn eigen tekst',hasAttribute:()=>false});
 a.run("actions.close();actions['goal-us']();actions.summary()");assert.match(a.element('#dialog-content').innerHTML,/Mijn eigen tekst/);
 a.run("actions['confirm-summary']()");assert.match(a.element('#dialog-content').innerHTML,/Tussenstand: 1–0/);
 a.run("actions.close();actions['goal-us']();actions.summary()");assert.match(a.element('#dialog-content').innerHTML,/Tussenstand: 2–0/);
});
test('app registreert dezelfde worker-URL na een update en toont geen onnodige updatebadge',async()=>{
 const version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url))).version;
 const activeUrl=`./sw.js?v=${version}`,registered=[];
 const reg={waiting:null,addEventListener(){},async update(){}};
 const sw={controller:{},ready:Promise.resolve(reg),addEventListener(){},async register(url){registered.push(url);if(url!==activeUrl)reg.waiting={postMessage(){}};return reg;}};
 const a=app(undefined,'',{navigator:{onLine:false,serviceWorker:sw},fetch:async()=>({ok:true,json:async()=>({version:'9.0.0'})})});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(registered[0],activeUrl);assert.doesNotMatch(a.element('#app-version').textContent,/Update/);
 a.run('navigator.onLine=true');await a.run('checkForUpdate(true)');
 assert.equal(registered.at(-1),'./sw.js?v=9.0.0');assert.match(a.element('#app-version').textContent,/Update/);
});
test('mislukte opslag blijft zichtbaar in plaats van een succesbericht',()=>{
 const a=app(undefined,'',{localStorage:{getItem:()=>null,setItem(){throw Error('quota');}}});
 a.run("state.players.push({id:'a',name:'Test',present:true});assign(0,'a')");
 assert.match(a.element('#toast').textContent,/Opslaan lukt niet/);
 assert.match(a.element('#app').innerHTML,/Maak een back-up/);
});
test('tijdelijke opslagfout herstelt bij volgende wijziging zonder gegevensverlies',()=>{
 let writable=false,saved=null;
 const a=app(undefined,'',{localStorage:{getItem:()=>null,setItem(k,v){if(!writable)throw Error('quota');saved=v;}}});
 a.run("state.players.push({id:'a',name:'Ali',present:true});update()");
 assert.match(a.element('#app').innerHTML,/Opslaan lukt niet/);
 writable=true;
 a.run("state.players.push({id:'b',name:'Bo',present:true});update()");
 assert.ok(saved,'alle wijzigingen moeten alsnog worden opgeslagen');
 assert.deepEqual(JSON.parse(saved).players.map(p=>p.name),['Ali','Bo']);
 assert.doesNotMatch(a.element('#app').innerHTML,/Opslaan lukt niet/);
});
test('opslagwaarschuwing biedt opnieuw opslaan en beschermt onleesbare originele opslag',()=>{
 let writable=false,saved=null;
 const a=app(undefined,'',{localStorage:{getItem:()=>null,setItem(k,v){if(!writable)throw Error('quota');saved=v;}}});
 a.run("state.players.push({id:'a',name:'Ali',present:true});update()");
 assert.match(a.element('#app').innerHTML,/data-action="retry-save"/);
 writable=true;a.run("actions['retry-save']()");assert.equal(JSON.parse(saved).players[0].name,'Ali');
 let writes=0;const broken=app(undefined,'',{localStorage:{getItem:()=>'{broken',setItem(){writes++;}}});
 broken.run("state.players.push({id:'a',name:'Ali',present:true});save()");
 assert.equal(writes,0);assert.doesNotMatch(broken.element('#app').innerHTML,/data-action="retry-save"/);
});
test('geblokkeerde browseropslag laat de app laden met een beschermde waarschuwing',()=>{
 const a=app(undefined,'',{beforeBoot:context=>Object.defineProperty(context,'localStorage',{get(){throw Error('SecurityError');}})});
 assert.match(a.element('#app').innerHTML,/opgeslagen gegevens konden niet worden geladen/);
 assert.match(a.element('#app').innerHTML,/Wedstrijd/);
 assert.doesNotMatch(a.element('#app').innerHTML,/data-action="retry-save"/);
 a.run('save()');assert.match(a.run('storageError'),/konden niet worden geladen/);
});
test('team verdeelt spelers statistieken en historie en houdt instellingen uit het overzicht',()=>{
 const a=app(undefined,'#team');const html=a.element('#app').innerHTML;
 assert.match(html,/data-action="settings"/);
 assert.match(html,/data-panel="history"/);assert.match(html,/data-panel="statistics"/);
 assert.doesNotMatch(html,/Gegevens & back-up|Wisselherinnering/);
 a.run("actions['team-panel']({dataset:{panel:'history'}})");
 assert.match(a.element('#app').innerHTML,/id="team-history"[^>]*aria-label="Historie"/);
 a.run('actions.settings()');assert.match(a.element('#dialog-content').innerHTML,/Back-up opslaan/);
});
test('dynamisch wisselmoment geeft ook zonder vaste herinnering een voorstel en kan worden uitgesteld',()=>{
 const s=model.freshState();s.players='abcdefgh'.split('').map(id=>({id,name:id,present:true}));
 model.setLineup(s.match,'abcdef'.split(''));model.start(s.match,0);model.pause(s.match,750000);
 const a=app(s);assert.match(a.element('#match-reminders').innerHTML,/Wisseladvies/);
 assert.match(a.element('#match-reminders').innerHTML,/data-action="suggest-subs"/);
 a.run("actions['snooze-swap']()");assert.doesNotMatch(a.element('#match-reminders').innerHTML,/Wisseladvies/);
 a.run('state.match.elapsed+=120000;tick()');assert.match(a.element('#match-reminders').innerHTML,/Wisseladvies/);
});
test('alle navigatieschermen renderen na herladen met training en wedstrijdgegevens',()=>{
 const s=model.freshState();const t=training.createTraining({date:'2026-09-18',links:['https://rinus.knvb.nl/exercise/id/1','https://rinus.knvb.nl/exercise/id/2','https://rinus.knvb.nl/exercise/id/3','']});s.trainings.push(t);s.selectedTrainingId=t.id;
 for(const tab of ['wedstrijd','opstelling','training','team']){const a=app(s,'#'+tab);assert.ok(a.element('#app').innerHTML.length>300);}
});
test('eigen goal telt direct, maker kiezen telt niet dubbel en verwijderen/herstellen bewaart de maker',()=>{
 const s=model.freshState();s.players=[{id:'a',name:'Ali',present:true},{id:'b',name:'Bo',present:true}];s.match.status='live';s.match.lineup[0]='b';s.match.initialLineup[0]='b';
 const a=app(s);a.run("actions['goal-us']()");assert.equal(model.score(a.stored().match).us,1);
 assert.match(a.element('#dialog-content').innerHTML,/Wie scoorde/);
 assert.ok(a.element('#dialog-content').innerHTML.indexOf('>Bo<')<a.element('#dialog-content').innerHTML.indexOf('>Ali<'));
 a.run("actions['assign-scorer']({dataset:{id:'b'}})");assert.equal(a.stored().match.events[0].scorerId,'b');assert.equal(model.score(a.stored().match).us,1);
 a.run("actions['minus-us']()");assert.equal(model.topScorers(a.stored()).players.length,0);
 a.run('actions.undo()');assert.equal(model.topScorers(a.stored()).players[0].goals,1);
 const restored=app(a.stored());restored.run('actions.undo()');assert.equal(model.score(restored.stored().match).us,0);
});
test('naam achteraf in oud archief aanvullen behoudt score en nieuwe wedstrijd',()=>{
 const s=model.freshState();const past=model.freshMatch();past.status='ended';past.events=[{id:'g',type:'goal',at:0,side:'us'}];s.history=[{match:past,players:[{id:'old',name:'Oud teamlid'}]}];
 const a=app(s,'#team');a.run(`actions.history({dataset:{id:${JSON.stringify(past.id)}}})`);
 assert.match(a.element('#dialog-content').innerHTML,/Maker kiezen/);
 a.run(`actions['edit-scorer']({dataset:{match:${JSON.stringify(past.id)},event:'g',history:'true'}});actions['assign-scorer']({dataset:{id:'old'}})`);
 const saved=a.stored();assert.equal(saved.history[0].match.events[0].scorerId,'old');assert.equal(saved.match.id,s.match.id);assert.equal(model.score(saved.history[0].match).us,1);
 assert.equal(model.topScorers(model.validateState(saved)).players[0].name,'Oud teamlid');
 a.run("actions['team-panel']({dataset:{panel:'statistics'}})");assert.match(a.element('#app').innerHTML,/Topscorers/);assert.match(a.element('#app').innerHTML,/Oud teamlid/);
});
test('overslaan of sluiten bewaart een onbekende goal; tegengoal opent geen keuze',()=>{
 const s=model.freshState();s.match.status='live';const a=app(s);
 a.run("actions['goal-us']();actions.close()");assert.equal(model.topScorers(a.stored()).unknown,1);
 a.run("actions['goal-us']();actions['assign-scorer']({dataset:{id:''}})");assert.equal(model.topScorers(a.stored()).unknown,2);
 a.run("actions['goal-them']()");assert.equal(a.element('#dialog').open,false);assert.equal(model.score(a.stored().match).them,1);
});
test('maker corrigeren via archief van huidige wedstrijd synchroniseert en is herstelbaar',()=>{
 const s=model.freshState();s.players=[{id:'a',name:'Ali',present:true}];s.match.status='ended';s.match.events=[{id:'g',type:'goal',at:0,side:'us'}];s.history=[{match:structuredClone(s.match),players:[]}];
 const a=app(s);a.run(`actions['edit-scorer']({dataset:{match:${JSON.stringify(s.match.id)},event:'g',history:'true'}});actions['assign-scorer']({dataset:{id:'a'}})`);
 const saved=model.validateState(a.stored());assert.equal(saved.history[0].match.events[0].scorerId,'a');assert.equal(model.topScorers(saved).players[0].goals,1);
 a.run('actions.close();actions.undo()');assert.equal(model.topScorers(a.stored()).unknown,1);assert.equal(model.score(a.stored().match).us,1);assert.equal(a.stored().history[0].match.events[0].scorerId,undefined);
});

const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('voorbespreking toont beide formaties alleen-lezen en bewaart wedstrijd ongewijzigd',async()=>{
 for(const formation of ['1-2-2-1','1-2-1-2']){
  const s=model.freshState();s.players=Array.from({length:8},(_,i)=>({id:String(i),name:'Speler '+i,present:true}));s.match.formation=formation;s.match.initialFormation=formation;s.match.lineup=s.players.slice(0,6).map(p=>p.id);s.match.initialLineup=[...s.match.lineup];
  const a=app(s);const before=JSON.stringify(a.stored());
  await a.run("actions['show-lineup']()");
  assert.equal(a.element('#dialog').open,true);assert.equal(a.element('#dialog').classList.contains('presentation'),true);
  const html=a.element('#dialog-content').innerHTML;for(let i=0;i<8;i++)assert.match(html,new RegExp('Speler '+i));
  assert.match(html,new RegExp(formation));assert.doesNotMatch(html,/data-action="(?:position|bench|assign)"/);
  a.run('actions.close()');assert.equal(a.run('presentationOpen'),false);assert.equal(a.element('#dialog').classList.contains('presentation'),false);assert.equal(JSON.stringify(a.stored()),before);
 }
});
test('voorbespreking houdt scherm wakker en sluit ook zonder fullscreen-ondersteuning',async()=>{
 let requests=0,releases=0;const lock={addEventListener(){},async release(){releases++}};
 const a=app(undefined,'',{navigator:{onLine:false,wakeLock:{async request(){requests++;return lock}}}});
 a.run("document.documentElement.requestFullscreen=async()=>{throw Error('unsupported')}");
 await a.run("actions['show-lineup']()");await settle();assert.equal(requests,1);assert.equal(a.element('#dialog').open,true);
 a.run('dialog.close()');await settle();assert.equal(releases,1);assert.equal(a.run('presentationOpen'),false);
 a.run('actions.summary()');assert.equal(a.element('#dialog').classList.contains('presentation'),false);
});
test('sluiten voorbespreking laat actieve wedstrijdklok wakker',async()=>{
 let releases=0;const s=model.freshState();s.match.status='live';s.match.startedAt=Date.now();
 const a=app(s,'',{navigator:{onLine:false,wakeLock:{async request(){return {addEventListener(){},async release(){releases++}}}}}});
 await settle();await a.run("actions['show-lineup']()");a.run('actions.close()');await settle();assert.equal(releases,0);
});
test('late schermvergrendeling wordt vrijgegeven na snel sluiten',async()=>{
 let resolve,releases=0,requests=0;
 const a=app(undefined,'',{navigator:{onLine:false,wakeLock:{request(){requests++;return new Promise(r=>resolve=r)}}}});
 await a.run("actions['show-lineup']()");a.run('keepAwake();actions.close()');assert.equal(requests,1);
 resolve({addEventListener(){},async release(){releases++}});await settle();assert.equal(releases,1);assert.equal(a.run('wakeLock'),null);
});

test('voorbespreking gebruikt document voor fullscreen en ruimt alleen eigen fullscreen op',async()=>{
 const a=app();a.run('document.documentElement.requestFullscreen=async()=>{document.fullscreenElement=document.documentElement};document.exitFullscreen=async()=>{document.fullscreenElement=null}');
 await a.run("actions['show-lineup']()");assert.equal(a.run('presentationFullscreen'),true);
 a.run('actions.close()');assert.equal(a.run('document.fullscreenElement'),null);
 a.run('document.fullscreenElement=document.documentElement');await a.run("actions['show-lineup']()");a.run('actions.close()');assert.equal(a.run('document.fullscreenElement===document.documentElement'),true);
});

test('voorbespreking blijft bovenop na asynchroon openen van native fullscreen',async()=>{
 const a=app();const order=[];const d=a.element('#dialog'),show=d.showModal.bind(d);d.showModal=()=>{order.push('dialog');show()};
 a.run('document.documentElement.requestFullscreen=async()=>{document.fullscreenElement=document.documentElement}');
 await a.run("actions['show-lineup']()");assert.deepEqual(order,['dialog','dialog']);assert.equal(d.open,true);assert.equal(a.run('presentationOpen'),true);
});

test('historie verwijderen vraagt bevestiging en past topscorers blijvend aan',()=>{
 const s=model.freshState();s.players=[{id:'a',name:'Ali',present:true}];
 const past=model.freshMatch();past.status='ended';past.opponent='Testclub';past.events=[{id:'g',type:'goal',side:'us',at:0,scorerId:'a'}];s.history=[{match:past,players:s.players}];
 const a=app(s,'#team'),before=JSON.stringify(a.stored());
 a.run(`actions.history({dataset:{id:'${past.id}'}})`);assert.match(a.element('#dialog-content').innerHTML,/Wedstrijd verwijderen/);
 a.run(`actions['delete-history']({dataset:{id:'${past.id}'}})`);assert.match(a.element('#dialog-content').innerHTML,/Testclub/);assert.equal(JSON.stringify(a.stored()),before);
 a.run('actions.close()');assert.equal(JSON.stringify(a.stored()),before);
 a.run(`actions['delete-history']({dataset:{id:'${past.id}'}});actions['confirm-delete-history']({dataset:{id:'${past.id}'}})`);
 assert.equal(a.stored().history.length,0);assert.equal(model.topScorers(a.stored()).players.length,0);assert.deepEqual(a.stored().match,s.match);
 const reload=app(a.stored());assert.equal(reload.stored().history.length,0);model.validateState(reload.stored());
});
test('laatst afgeronde wedstrijd verwijderen wist ook de huidige kopie en herstelacties',()=>{
 const s=model.freshState();s.players=[{id:'a',name:'Ali',present:true}];s.match.status='ended';s.match.events=[{id:'g',type:'goal',side:'us',at:0,scorerId:'a'}];s.history=[{match:structuredClone(s.match),players:s.players}];
 const a=app(s,'#team');a.run("actions['minus-us']()");assert.equal(a.stored().undoHistory.length,1);
 a.run(`actions['delete-history']({dataset:{id:'${s.match.id}'}})`);assert.match(a.element('#dialog-content').innerHTML,/wedstrijdscherm/);
 a.run(`actions['confirm-delete-history']({dataset:{id:'${s.match.id}'}});actions.undo()`);
 assert.equal(a.stored().history.length,0);assert.equal(a.stored().match.status,'ready');assert.notEqual(a.stored().match.id,s.match.id);assert.equal(a.stored().undoHistory.length,0);assert.equal(model.topScorers(a.stored()).players.length,0);assert.deepEqual(a.stored().players,s.players);model.validateState(a.stored());
});
test('oude historie verwijderen raakt lopende wedstrijd en training niet',()=>{
 const s=model.freshState();s.match.status='live';s.match.startedAt=Date.now();const old=model.freshMatch();old.status='ended';s.history=[{match:old,players:[]}];
 const t=training.createTraining({date:'2026-09-25',links:['https://rinus.knvb.nl/exercise/id/1','https://rinus.knvb.nl/exercise/id/2','https://rinus.knvb.nl/exercise/id/3','']});s.trainings=[t];
 const a=app(s);a.run(`actions['confirm-delete-history']({dataset:{id:'${old.id}'}})`);assert.deepEqual(a.stored().match,s.match);assert.deepEqual(a.stored().trainings,s.trainings);
 const before=JSON.stringify(a.stored());a.run(`actions['confirm-delete-history']({dataset:{id:'${old.id}'}})`);assert.equal(JSON.stringify(a.stored()),before);
});
test('wedstrijdscherm houdt score en bankwissels direct bereikbaar zonder tweede opstelling',()=>{
 const s=model.freshState();s.players=[{id:'a',name:'Ali',present:true},{id:'b',name:'Bo',present:true}];s.match.lineup[0]='a';s.match.initialLineup[0]='a';s.match.status='live';s.match.half=2;
 const a=app(s),html=a.element('#app').innerHTML;
 assert.doesNotMatch(html,/data-action="position"|id="formation"|Speeltijd per speler/);assert.match(html,/data-action="bench"/);assert.equal((html.match(/data-action="finish"/g)||[]).length,1);
 a.run("actions.bench({dataset:{id:'b'}});actions.assign({dataset:{index:'0',id:'b'}})");assert.equal(a.stored().match.lineup[0],'b');
 a.run("actions['goal-them']()");assert.equal(model.score(a.stored().match).them,1);
 a.run("tab='opstelling';render()");assert.match(a.element('#app').innerHTML,/data-action="position"/);assert.match(a.element('#app').innerHTML,/Speeltijd per speler/);
});
test('historie verwijderen houdt de grens tussen geback-upte en nieuwe wedstrijden correct',()=>{
 for(const index of [0,5]){
  const s=model.freshState();s.backupAt=Date.now();s.backupMatches=3;s.history=Array.from({length:6},()=>({match:{...model.freshMatch(),status:'ended'},players:[]}));
  assert.equal(model.backupDue(s),true);model.deleteHistory(s,s.history[index].match.id);
  assert.equal(s.backupMatches,index===0?2:3);assert.equal(model.backupDue(s),index===0);
 }
});

test('voorkeurslinie opslaan blijft na herladen beschikbaar',async()=>{
 const s=model.freshState();s.players=[{id:'a',name:'Ali',present:true}];const a=app(s,'#team');a.run("actions['edit-player']({dataset:{id:'a'}})");assert.match(a.element('#dialog-content').innerHTML,/Voorkeurslinie/);
 await a.emit('submit',{id:'player-form',dataset:{id:'a'},data:{name:'Ali',preferredLine:'midfield'}});assert.equal(a.stored().players[0].preferredLine,'midfield');
 const reloaded=app(a.stored(),'#team');assert.match(reloaded.element('#app').innerHTML,/Middenveld/);
});
test('voorstel vraagt bevestiging, is aanpasbaar en wordt als één herstelbare wissel bewaard',async()=>{
 const s=model.freshState();s.players='abcdefgh'.split('').map(id=>({id,name:id,present:true}));model.setLineup(s.match,'abcdef'.split(''));model.start(s.match,0);model.pause(s.match,600000);
 const a=app(s),before=JSON.stringify(a.stored());a.run("actions['suggest-subs']()");assert.match(a.element('#dialog-content').innerHTML,/Wissels bevestigen/);assert.equal(JSON.stringify(a.stored()),before);
 await a.emit('submit',{id:'substitution-form',data:{'in0':'g','position0':'5','in1':'h','position1':'1'}});
 assert.equal(a.stored().match.lineup[5],'g');assert.equal(a.stored().match.lineup[1],'h');assert.equal(a.stored().match.lineup[0],'a');assert.equal(a.stored().undoHistory.length,1);
 a.run('actions.undo()');assert.deepEqual(a.stored().match.lineup,s.match.lineup);
});
test('rust opent vrijblijvend keepervoorstel en bewaarde wedstrijd toont minuten en totalen',async()=>{
 const s=model.freshState();s.players='abcdefg'.split('').map(id=>({id,name:id,present:true}));model.setLineup(s.match,'abcdef'.split(''));model.start(s.match,0);model.pause(s.match,1500000);
 const a=app(s);a.run("actions['confirm-half']()");assert.equal(a.stored().match.half,2);assert.equal(a.stored().match.lineup[0],'a');assert.match(a.element('#dialog-content').innerHTML,/Keeper voor de tweede helft/);
 await a.emit('submit',{id:'substitution-form',data:{in0:'g',position0:'0'}});assert.equal(a.stored().match.lineup[0],'g');
 a.run("actions['confirm-finish']()");assert.equal(a.stored().history[0].players[0].present,true);
 a.run(`actions.history({dataset:{id:'${s.match.id}'}})`);assert.match(a.element('#dialog-content').innerHTML,/Speeltijd deze wedstrijd/);assert.match(a.element('#dialog-content').innerHTML,/25:00/);
 a.run("dialog.close();navigate('team');actions['team-panel']({dataset:{panel:'statistics'}})");assert.match(a.element('#app').innerHTML,/Totale speeltijd/);assert.match(a.element('#app').innerHTML,/Gemiddeld/);
});
test('uitwedstrijd zet tegenstander links en houdt doelpuntacties bij het juiste team',()=>{
 const s=model.freshState();s.match.home=false;s.match.opponent='VOC';s.match.status='live';
 const a=app(s);let html=a.element('#app').innerHTML;
 assert.ok(html.indexOf('data-action="goal-them"')<html.indexOf('data-action="goal-us"'));assert.match(html,/score-team our-team/);
 a.run("actions['goal-us']()");assert.equal(model.score(a.stored().match).us,1);
});
test('visueel wisselen toont veldposities en grijze bank met minuten in beide richtingen',()=>{
 const s=model.freshState();s.players='abcdefgh'.split('').map(id=>({id,name:id,present:true}));model.setLineup(s.match,'abcdef'.split(''));s.match.status='live';s.match.elapsed=600000;
 const a=app(s);a.run('choosePosition(1)');let html=a.element('#dialog-content').innerHTML;
 assert.match(html,/swap-pitch/);assert.match(html,/swap-bench/);assert.match(html,/10:00/);assert.match(html,/data-index="1" data-id="g"/);
 a.run("actions.bench({dataset:{id:'g'}})");html=a.element('#dialog-content').innerHTML;assert.match(html,/swap-pitch/);assert.match(html,/data-index="2" data-id="g"/);
 a.run("assign(2,'g')");assert.equal(a.stored().match.lineup[2],'g');assert.equal(model.minutes(a.stored().match).c,600000);
});
test('uituitslag in historie en samenvatting is thuis-uit met duidelijk resultaat',()=>{
 const s=model.freshState();Object.assign(s.match,{home:false,opponent:'VOC',status:'ended',events:[{id:'g1',type:'goal',side:'us',at:0},{id:'g2',type:'goal',side:'them',at:0},{id:'g3',type:'goal',side:'them',at:0}]});s.history=[{match:structuredClone(s.match),players:[]}];
 const a=app(s,'#team');a.run("actions['team-panel']({dataset:{panel:'history'}})");assert.match(a.element('#app').innerHTML,/2 – 1/);
 a.run(`showHistory({dataset:{id:${JSON.stringify(s.match.id)}}})`);assert.match(a.element('#dialog-content').innerHTML,/VOC 2 – 1 Nieuwerkerk/);
 const text=model.matchSummary(s.match);assert.match(text,/Eindstand: 2–1/);assert.match(text,/Verloren/);assert.doesNotMatch(text,/Nieuwerkerk eerst/);
});
test('historie toont erin en eruit voor dubbele wissel en herkent positieruil',()=>{
 const s=model.freshState();s.players='abcdefgh'.split('').map(id=>({id,name:'Speler '+id,present:true}));model.setLineup(s.match,'abcdef'.split(''));model.start(s.match,0);model.pause(s.match,60000);
 model.setLineup(s.match,['a','g','h','d','e','f'],60000);model.setLineup(s.match,['g','a','h','d','e','f'],60000);s.match.status='ended';s.history=[{match:structuredClone(s.match),players:structuredClone(s.players)}];
 const a=app(s);a.run(`showHistory({dataset:{id:${JSON.stringify(s.match.id)}}})`);const html=a.element('#dialog-content').innerHTML;
 assert.match(html,/Erin: Speler g, Speler h/);assert.match(html,/Eruit: Speler b, Speler c/);assert.match(html,/Posities gewisseld: Speler g, Speler a/);assert.doesNotMatch(html,/Opstelling: /);
});

test('concepttraining bewaart ingeplakte links bij tabwissel en houdt een aangepaste begintijd vast',async()=>{
 const a=app(undefined,'#training');a.run("actions['new-training']()");
 const form={id:'training-form',elements:{}};
 for(const [name,value] of Object.entries({date:'2026-11-25',start:'17:30',field:'Veld 5',link0:'',theme:''})){
  form.elements[name]={form,name,value,dataset:{},hasAttribute:()=>false};
 }
 async function enter(name,value){const el=form.elements[name];el.value=value;await a.emit('input',el);await a.emit('change',el);}
 await enter('date','2026-11-27');assert.equal(form.elements.start.value,'17:45');
 await enter('start','18:10');await enter('field','Veld 2');
 await enter('date','2026-12-02');assert.equal(form.elements.start.value,'18:10');
 assert.match(a.element('#training-time-preview').textContent,/18:10 · Veld 2/);
 await enter('link0','https://rinus.knvb.nl/exercise/id/23');
 a.run("tab='wedstrijd';render();tab='training';render()");
 const html=a.element('#app').innerHTML;assert.match(html,/value="https:\/\/rinus\.knvb\.nl\/exercise\/id\/23"/);
 assert.match(html,/18:10 · Veld 2/);assert.equal(a.stored().trainings.length,0);
 a.run("actions['cancel-training']();actions['new-training']()");assert.doesNotMatch(a.element('#app').innerHTML,/exercise\/id\/23/);
});

function kickoffSetup(presentCount,fieldCount){
 const s=model.freshState();s.players=Array.from({length:8},(_,i)=>({id:'p'+i,name:'Speler '+i,present:i<presentCount}));
 model.setLineup(s.match,Array.from({length:6},(_,i)=>i<fieldCount?'p'+i:null));return app(s);
}
test('onvolledige opstelling: aanpassen of bewust starten met minder spelers',()=>{
 const a=kickoffSetup(8,1);a.run('actions.clock()');
 assert.equal(a.stored().match.status,'ready');
 assert.match(a.element('#dialog-content').innerHTML,/Start met 1 speler</);
 a.run("actions['kickoff-lineup']()");
 assert.equal(a.run('tab'),'opstelling');assert.equal(a.element('#dialog').open,false);
 assert.equal(a.stored().match.startedAt,null);
 a.run("actions.clock(); actions['confirm-kickoff']()");
 assert.equal(a.stored().match.status,'live');assert.equal(a.stored().match.initialLineup.filter(Boolean).length,1);
 a.run("actions.clock(); actions.clock()");
 assert.equal(a.element('#dialog').open,false);assert.ok(a.stored().match.startedAt);
});
test('aftrap met lege, voltallige en kleinere beschikbare selectie',()=>{
 const empty=kickoffSetup(8,0);empty.run('actions.clock()');
 assert.equal(empty.run('tab'),'opstelling');assert.equal(empty.stored().match.startedAt,null);
 for(const [present,field] of [[5,5],[8,6]]){
  const a=kickoffSetup(present,field);a.run('actions.clock()');
  assert.equal(a.element('#dialog').open,false);assert.equal(a.stored().match.status,'live');
 }
});

test('opslagfout en gelijktijdige wijziging: bewaar lokale acties en overschrijf het andere tabblad niet',()=>{
 const listeners={},local=model.freshState(),other=model.freshState();
 let onDisk=JSON.stringify(local),writable=false;
 const a=app(local,'',{window:{addEventListener:(event,fn)=>{listeners[event]=fn;}},localStorage:{getItem:()=>onDisk,setItem:(_,v)=>{if(!writable)throw Error('quota');onDisk=v;}}});
 a.run("state.players.push({id:'a',name:'Ali',present:true});update()");
 assert.match(a.element('#connection').textContent,/niet opgeslagen/i);
 other.match.opponent='Wijziging elders';writable=true;onDisk=JSON.stringify(other);
 listeners.storage({key:'zijlijn-v1',newValue:onDisk});
 assert.equal(a.run('state.players[0]?.name'),'Ali');assert.match(a.run('storageError'),/ander tabblad/);
 assert.equal(a.run('save()'),false);assert.equal(JSON.parse(a.run('persistence.recovery()')).match.opponent,'Wijziging elders');
 assert.equal(JSON.parse(onDisk).match.opponent,'Wijziging elders');
 a.run('pendingImport=structuredClone(state);restoreBackup()');
 assert.equal(JSON.parse(onDisk).players[0].name,'Ali');
});
test('afwezigen zijn voor de aftrap zichtbaar met directe route naar aanwezigheid',()=>{
 const a=kickoffSetup(6,6);a.run("teamPanel='statistics';render()");
 assert.match(a.element('#app').innerHTML,/Afwezig: Speler 6, Speler 7 · Wijzigen/);
 a.run("actions['kickoff-presence']()");
 assert.equal(a.run('tab'),'team');assert.equal(a.run('teamPanel'),'players');
 const b=kickoffSetup(8,6);assert.doesNotMatch(b.element('#app').innerHTML,/data-action="kickoff-presence"/);
});
test('update vanuit ander tabblad herlaadt geen wedstrijd met onopgeslagen gegevens',()=>{
 let change,reloads=0,writable=false;
 const sw={controller:{},addEventListener:(type,fn)=>{if(type==='controllerchange')change=fn;},register:()=>new Promise(()=>{})};
 const a=app(undefined,'',{navigator:{onLine:false,serviceWorker:sw},location:{hash:'',reload:()=>reloads++},localStorage:{getItem:()=>null,setItem(){if(!writable)throw Error('quota');}}});
 a.run("state.match.opponent='Test';update()");change();assert.equal(reloads,0);
 writable=true;a.run('save()');change();assert.equal(reloads,1);
});

test('speler verwijderen vraagt bevestiging en bewaart de historische selectie',()=>{
 const s=model.freshState();s.players=[{id:'a',name:'Ali',present:true}];model.setLineup(s.match,['a',null,null,null,null,null]);
 const past=model.freshMatch();past.status='ended';s.history=[{match:past,players:structuredClone(s.players)}];
 const a=app(s,'#team');a.run("actions['delete-player']({dataset:{id:'a'}})");
 assert.equal(a.stored().players.length,1);assert.match(a.element('#dialog-content').innerHTML,/Annuleren/);
 a.run("actions['confirm-delete-player']({dataset:{id:'a'}})");
 const after=model.validateState(a.stored());assert.equal(after.players.length,0);assert.ok(after.match.lineup.every(id=>!id));assert.equal(after.history[0].players[0].name,'Ali');
});

test('scheidsrechter bewaart goals met rugnummer of naam apart van de coachwedstrijd',async()=>{
 const s=model.freshState();s.match.status='live';s.match.events=[{id:'team-goal',type:'goal',side:'us',at:0}];
 const a=app(s);
 a.run("actions['ref-open']()");
 assert.match(a.element('#app').innerHTML,/Scheidsrechter/);
 assert.doesNotMatch(a.element('#app').innerHTML,/Wisselbank|Wisselvoorstel/);
 a.run("actions['ref-clock']();actions['ref-goal']({dataset:{side:'home'}})");
 assert.equal(a.stored().referee.goals.length,1);
 const id=a.stored().referee.goals[0].id;
 await a.emit('submit',{id:'ref-scorer-form',dataset:{id},data:{scorer:'12'}});
 a.run("actions['ref-goal']({dataset:{side:'away'}});actions.close()");
 const reload=app(a.stored(),'#scheidsrechter');
 reload.run("actions['ref-log']()");
 assert.match(reload.element('#dialog-content').innerHTML,/Rugnummer 12/);
 const [home,away]=reload.stored().referee.goals;
 assert.deepEqual([home.side,home.scorer,away.side,away.scorer],['home','12','away','']);
 await reload.emit('submit',{id:'ref-scorer-form',dataset:{id:away.id},data:{scorer:'Jules'}});
 assert.equal(reload.stored().referee.goals[1].scorer,'Jules');
 reload.run("actions['ref-minus']({dataset:{side:'home'}});actions['ref-exit']()");
 assert.equal(reload.stored().referee.goals.length,1);
 assert.equal(reload.stored().referee.goals[0].side,'away');
 assert.deepEqual(reload.stored().match,s.match);
 assert.equal(reload.stored().history.length,0);
});

test('scheidsrechtersklok bewaart pauzes en start een volgende periode op nul',async()=>{
 let now=1000;
 class FakeDate extends Date {static now(){return now;}}
 const a=app(undefined,'#scheidsrechter',{Date:FakeDate});
 await a.emit('submit',{id:'ref-config-form',data:{home:'Club A',away:'Club B',periods:'4',periodMinutes:'10'}});
 a.run("actions['ref-clock']()");now+=62000;a.run('tick()');
 assert.equal(a.element('#ref-clock').textContent,'01:02');
 a.run("actions['ref-clock']()");now+=20000;a.run('tick()');
 assert.equal(a.element('#ref-clock').textContent,'01:02');
 a.run("actions['ref-next']()");
 assert.equal(a.stored().referee.period,1);
 a.run("actions['ref-confirm-next']()");
 assert.equal(a.stored().referee.period,2);
 assert.equal(a.stored().referee.startedAt,null);
 assert.equal(a.element('#ref-clock').textContent,'00:00');
 a.run("actions['ref-clock']()");now+=1200000;a.run('tick()');
 assert.equal(a.element('#ref-clock').textContent,'20:00');
 assert.match(a.element('#ref-status').textContent,/Richttijd bereikt/);
 a.run("actions['ref-confirm-finish']()");
 assert.equal(a.stored().referee.status,'ended');
 assert.equal(a.stored().referee.startedAt,null);
});

test('oude back-up zonder scheidsrechtersstand opent en terugzetten pauzeert de nieuwe klok',()=>{
 const s=model.freshState();delete s.referee;
 const a=app(s,'#scheidsrechter');
 assert.match(a.element('#app').innerHTML,/Aftrap/);
 a.run("actions['ref-clock']();pendingImport=structuredClone(state);restoreBackup()");
 assert.equal(a.stored().referee.startedAt,null);
 assert.equal(a.stored().referee.status,'live');
});
