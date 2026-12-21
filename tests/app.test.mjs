import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as model from '../dist/model.js';
import * as training from '../dist/training.js';
import * as signals from '../dist/signals.js';
import * as matchScreen from '../dist/match-screen.js';
import * as refereeUI from '../dist/referee-ui.js';
import * as trainingUI from '../dist/training-ui.js';
import * as format from '../dist/format.js';
import * as starting from '../dist/starting.js';
import * as profiles from '../dist/profiles.js';
import * as coaching from '../dist/coaching.js';
import * as referee from '../dist/referee.js';
import * as persistence from '../dist/persistence.js';
const code=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
// A small DOM adapter exercises event handlers and persistence without a browser.
function app(initial=model.freshState(),hash='',environment={}){
 const storage=new Map([['zijlijn-v1',JSON.stringify(initial)]]),elements=new Map(),handlers={};
 const element=selector=>{if(!elements.has(selector))elements.set(selector,{innerHTML:'',textContent:'',value:'',style:{},dataset:{},open:false,classList:{values:new Set(),add(v){this.values.add(v)},remove(v){this.values.delete(v)},contains(v){return this.values.has(v)}},listeners:{},addEventListener(t,f){(this.listeners[t]??=[]).push(f)},setAttribute(){},showModal(){this.open=true;},close(){this.open=false;queueMicrotask(()=>{for(const f of this.listeners.close||[])f();});},focus(){},click(){}});return elements.get(selector);};
 const context=vm.createContext({...model,...training,...coaching,...signals,...matchScreen,...refereeUI,...trainingUI,...format,...starting,...profiles,...persistence,...referee,console,URL,Blob,structuredClone,crypto,Date,JSON,Set,Map,FormData:class{constructor(form){this.data=form.data;}get(key){return this.data[key];}},navigator:{onLine:false},location:{hash},document:{documentElement:{},querySelector:element,querySelectorAll:()=>[],addEventListener:(type,fn)=>(handlers[type]??=[]).push(fn),visibilityState:'visible',createElement:()=>element('a')},window:{addEventListener(){}},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},setTimeout:()=>0,clearTimeout(){},setInterval(){},fetch:async()=>{throw Error('offline');},...environment});
 environment.beforeBoot?.(context);
 vm.runInContext(code,context);
 return {run:s=>vm.runInContext(s,context),stored:()=>JSON.parse(storage.get('zijlijn-v1')),element,emit:async(type,target)=>{for(const h of handlers[type]||[])await h({target,preventDefault(){}});}};
}
test('bij een mislukte import blijven de lopende wedstrijd en de laatste opgeslagen versie behouden',async()=>{
 const previous=model.freshState();previous.match.status='live';
 let disk=JSON.stringify(previous),full=true;
 const a=app(previous,'',{localStorage:{getItem:()=>disk,setItem:(_,raw)=>{if(full)throw Error('quota');disk=raw;}}});
 a.run("actions['goal-them']()");
 const candidate=model.freshState();candidate.match.opponent='Teruggezet';model.start(candidate.match);
 await a.emit('change',{id:'import-file',dataset:{},files:[{size:1024,text:async()=>JSON.stringify(candidate)}]});
 a.run("actions['confirm-import']()");
 assert.match(a.element('#dialog-content').innerHTML,/Terugzetten mislukt/);
 assert.equal(a.run('score(state.match).them'),1);
 assert.equal(a.run('state.match.id'),previous.match.id);
 assert.equal(disk,JSON.stringify(previous));
 assert.equal(a.run('persistence.recovery()'),disk);
 assert.ok(a.run('storageError'));
 full=false;a.run("actions['confirm-import']()");
 assert.equal(a.run('state.match.opponent'),'Teruggezet');
 assert.equal(a.run('storageError'),'');
 const restored=model.validateState(JSON.parse(disk));
 assert.equal(restored.match.id,candidate.match.id);
 assert.equal(restored.match.startedAt,null);
});
test('een back-up telt alleen na bevestigen, ook voor trainingen en na Nieuwe wedstrijd',()=>{
 const s=model.freshState();
 s.trainings.push(training.createTraining({links:['1','2','3'].map(n=>'https://rinus.knvb.nl/exercise/id/'+n).concat('')}));
 assert.equal(model.backupDue(s),true);
 s.match.status='ended';s.history.push({match:structuredClone(s.match),players:[]});
 const a=app(s,'#team');
 a.run("actions['confirm-new']();actions.export();actions.close()");
 const reopened=app(a.stored(),'#team');
 assert.equal(reopened.stored().backupAt,0);
 assert.match(reopened.element('#app').innerHTML,/backup-notice/);
 reopened.run("actions.export();actions['confirm-export']()");
 assert.ok(reopened.stored().backupAt);
 assert.equal(reopened.stored().backupTrainings,1);
 assert.equal(reopened.stored().backupMatches,1);
 assert.doesNotMatch(reopened.element('#app').innerHTML,/backup-notice/);
});
test('download en terugzetten behouden scheidsrechtersherstel en trainingsconcept, alleen de kopie staat stil',async()=>{
 const a=app(undefined,'#scheidsrechter');
 a.run(`actions['ref-clock']();actions['ref-goal']({dataset:{side:'home'}})`);
 const goal=a.stored().referee.goals[0];
 await a.emit('submit',{id:'ref-scorer-form',dataset:{id:goal.id},data:{scorer:'9'}});
 a.run(`actions['ref-minus']({dataset:{side:'home'}});navigate('training');actions['new-training']()`);
 await a.emit('input',{form:{id:'training-form'},name:'link0',value:'https://rinus.knvb.nl/exercise/id/8',hasAttribute:()=>false});
 const raw=a.run("let result;download=text=>{result=text;};actions.export();result");
 assert.notEqual(a.stored().referee.startedAt,null);
 assert.equal(JSON.parse(raw).referee.startedAt,null);
 const b=app();
 await b.emit('change',{id:'import-file',dataset:{},files:[{size:raw.length,text:async()=>raw}]});
 b.run("actions['confirm-import']();navigate('scheidsrechter');actions['ref-undo']()");
 const restored=model.validateState(b.stored());
 assert.deepEqual(restored.referee.goals,[{...goal,scorer:'9'}]);
 assert.equal(restored.referee.startedAt,null);
 assert.equal(restored.trainingDraft.links[0],'https://rinus.knvb.nl/exercise/id/8');
});
test('coachnotities blijven privé en een verouderd ouderbericht krijgt een waarschuwing zonder tekstverlies',async()=>{
 const s=model.freshState();s.match.status='live';s.match.notes='Privé en niet voor ouders';s.match.home=false;
 const a=app(s);a.run('actions.summary()');
 assert.doesNotMatch(a.element('#dialog-content').innerHTML,/Privé en niet voor ouders/);
 await a.emit('input',{id:'summary-text',value:'Nog 0–0. Goed gespeeld!',hasAttribute:()=>false});
 a.run("actions.close();actions['goal-them']();actions['confirm-finish']();actions['confirm-new']()");
 const b=app(a.stored());
 b.run("actions.summary({dataset:{id:state.history[0].match.id}})");
 const html=b.element('#dialog-content').innerHTML;
 assert.match(html,/wedstrijd is gewijzigd/);assert.match(html,/1–0/);assert.match(html,/Nog 0–0/);
 b.run("actions['check-summary']()");
 assert.doesNotMatch(b.element('#dialog-content').innerHTML,/wedstrijd is gewijzigd/);
 b.run("actions['confirm-summary']()");
 assert.match(b.element('#dialog-content').innerHTML,/Eindstand: 1–0/);
 assert.doesNotMatch(b.element('#dialog-content').innerHTML,/Privé en niet voor ouders/);
});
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
 const a=app(s);a.run("actions['correct-score']();actions['minus-us']()");assert.equal(model.score(a.stored().history[0].match).us,0);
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
 const a=app(s);a.run("actions['correct-score']();actions['minus-us']();navigate('team')");assert.equal(a.stored().undoHistory.length,1);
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
 a.run("actions['pick-keeper']({dataset:{id:'g'}});actions['confirm-keeper']()");assert.equal(a.stored().match.lineup[0],'g');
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

test('eindstand coach is vergrendeld na afronden, Klaar, tabwissel en herladen',()=>{
 const s=model.freshState();s.match.status='live';const a=app(s);
 a.run("actions['goal-them']();actions['confirm-finish']()");
 const html=()=>a.element('#app').innerHTML;
 assert.match(html(),/data-action="correct-score"/);
 assert.doesNotMatch(html(),/data-action="(minus|goal)-/);
 a.run("actions['minus-them']();actions['goal-us']()");
 assert.deepEqual(model.score(a.stored().match),{us:0,them:1});
 a.run("actions['correct-score']();actions['goal-them']()");
 assert.match(html(),/data-action="lock-score"/);
 assert.equal(model.score(a.stored().history[0].match).them,2);
 const reload=app(a.stored());reload.run("actions['minus-them']();actions.undo()");
 assert.equal(model.score(reload.stored().match).them,2);
 a.run("actions['lock-score']();actions['minus-them']();actions.undo()");
 assert.equal(model.score(a.stored().match).them,2);
 a.run("actions['correct-score']();navigate('team');navigate('wedstrijd');actions['minus-them']()");
 assert.equal(model.score(a.stored().match).them,2);
 a.run("actions['correct-score']();actions.undo()");
 assert.equal(model.score(a.stored().history[0].match).them,1);
});

test('scheidsrechter vergrendelt de eindstand en herstelt een verwijderde goal op de oorspronkelijke plek',async()=>{
 let now=1000;
 class FakeDate extends Date {static now(){return now;}}
 const a=app(undefined,'#scheidsrechter',{Date:FakeDate});
 const home="{dataset:{side:'home'}}",away="{dataset:{side:'away'}}";
 a.run("actions['ref-clock']()");now+=71000;
 a.run("actions['ref-goal']("+home+")");
 const id=a.stored().referee.goals[0].id;
 await a.emit('submit',{id:'ref-scorer-form',dataset:{id},data:{scorer:'12'}});
 a.run("actions['ref-confirm-next']();actions['ref-clock']()");now+=48000;
 a.run("actions['ref-goal']("+away+");actions.close();actions['ref-confirm-finish']()");
 const result=a.stored().referee;
 assert.doesNotMatch(a.element('#app').innerHTML,/data-action="ref-(goal|minus)"/);
 a.run("actions['ref-minus']("+home+");actions['ref-goal']("+away+")");
 assert.deepEqual(a.stored().referee,result);
 a.run("actions['correct-score']();actions['ref-minus']("+home+")");
 assert.match(a.element('#app').innerHTML,/data-action="ref-undo"/);
 assert.deepEqual(a.stored().referee.goals,[result.goals[1]]);
 const reload=app(a.stored(),'#scheidsrechter');
 reload.run("actions['ref-undo']()");
 assert.equal(reload.stored().referee.goals.length,1);
 reload.run("actions['correct-score']();actions['ref-undo']();actions['ref-undo']();actions['lock-score']();actions['ref-minus']("+home+")");
 assert.deepEqual(reload.stored().referee,result);
 await reload.emit('submit',{id:'ref-scorer-form',dataset:{id},data:{scorer:'7'}});
 assert.equal(reload.stored().referee.goals[0].scorer,'7');
});

test('scheidsrechter kan een doelpunt live herstellen; ongeldige hersteldata worden afgewezen',()=>{
 const m=referee.freshReferee();referee.toggleRefereeClock(m,0);
 const goal=referee.refereeGoal(m,'home',500);goal.scorer='Piet';
 referee.removeRefereeGoal(m,'home');
 const bad=structuredClone(m);bad.removedGoal.index=10;
 assert.throws(()=>referee.validateReferee(bad));
 assert.equal(referee.restoreRefereeGoal(m),true);
 assert.deepEqual(m.goals,[goal]);
 referee.finishReferee(m,900);
 assert.equal(referee.removeRefereeGoal(m,'home'),false);
 assert.equal(referee.refereeGoal(m,'away',1200),null);
});

function trainingSetup(){
 const s=model.freshState(),links=['https://rinus.knvb.nl/exercise/id/1','https://rinus.knvb.nl/exercise/id/2','https://rinus.knvb.nl/exercise/id/3',''];
 const t=training.createTraining({date:'2026-09-16',theme:'Passen',links});
 t.notes='Privé terugblik';s.trainings=[t];s.selectedTrainingId=t.id;
 const form={id:'training-form',data:{date:'2026-09-18',start:'17:45',field:'Veld 5',theme:'Passen',link0:links[0],link1:links[1],link2:links[2],link3:''}};
 return {s,t,form};
}
test('trainingsnotities blijven privé bij delen, hergebruik en het bewaren van een nieuw schema',async()=>{
 const {s,form}=trainingSetup(),a=app(s,'#training');
 a.run("actions['share-training']()");
 assert.doesNotMatch(a.element('#dialog-content').innerHTML,/Privé terugblik/);
 a.run("actions.close();actions['reuse-training']()");
 assert.equal(a.stored().trainingDraft.notes,undefined);
 const b=app(a.stored(),'#training');
 assert.match(b.element('#app').innerHTML,/Passen/);
 await b.emit('submit',form);
 const [first,copy]=b.stored().trainings;
 assert.equal(first.notes,'Privé terugblik');assert.equal(copy.notes,'');assert.deepEqual(first.links,copy.links);
 assert.ok(!b.stored().trainingDraft);
});
test('onvolledige Rinus-link en bewerkt concept overleven herladen, annuleren en opslaan ruimen het op',async()=>{
 const {s,t,form}=trainingSetup(),a=app(s,'#training');
 a.run("actions['new-training']()");
 const field={form,name:'link0',value:'https://rinus.knvb.nl/exer',dataset:{},hasAttribute:()=>false};
 await a.emit('input',field);
 const b=app(a.stored(),'#training');
 assert.match(b.element('#app').innerHTML,/value="https:\/\/rinus\.knvb\.nl\/exer"/);
 b.run("actions['cancel-training']()");
 assert.ok(!b.stored().trainingDraft);
 b.run("actions['edit-training']()");
 field.value='https://rinus.knvb.nl/exercise/id/99';
 await b.emit('input',field);
 const c=app(b.stored(),'#training');
 assert.match(c.element('#app').innerHTML,/Training aanpassen/);assert.match(c.element('#app').innerHTML,/id\/99/);
 form.data.link0=field.value;await c.emit('submit',form);
 const saved=c.stored();assert.ok(!saved.trainingDraft);assert.equal(saved.trainings.length,1);
 assert.equal(saved.trainings[0].id,t.id);assert.equal(saved.trainings[0].links[0],field.value);assert.equal(saved.trainings[0].notes,t.notes);
});
test('onbruikbaar concept blokkeert laden van de bewaarde trainingen niet',()=>{
 const {s,t}=trainingSetup();
 s.trainingDraft={links:['x'.repeat(2080),'','',''],date:t.date,start:t.start,field:'',theme:'',customStart:false,id:null};
 const a=app(s,'#training');
 assert.equal(a.run('storageError'),'');assert.match(a.element('#app').innerHTML,/Passen/);
 assert.doesNotMatch(a.element('#app').innerHTML,/training-form/);
});
for(const paused of [true,false])test('andere '+(paused?'gepauzeerde':'lopende')+' training hervatten of direct afsluiten en wisselen',()=>{
 const {s,t}=trainingSetup(),next=training.createTraining({links:t.links,date:'2026-09-18'});
 s.trainings.push(next);s.selectedTrainingId=next.id;
 training.startTraining(t,Date.now()-4000);if(paused)training.pauseTraining(t);
 const a=app(s,'#training');
 a.run("actions['training-clock']()");
 assert.match(a.element('#dialog-content').innerHTML,/Vorige afronden/);
 assert.deepEqual(a.stored().trainings,s.trainings);
 a.run("actions['resume-previous-training']()");
 assert.equal(a.stored().selectedTrainingId,t.id);
 assert.notEqual(a.stored().trainings[0].run.startedAt,null);
 assert.equal(a.stored().trainings[1].run.status,'ready');
 a.run("actions['open-training']({dataset:{id:state.trainings[1].id}});actions['training-clock']();actions['switch-training']()");
 const saved=model.validateState(a.stored()),[finished,started]=saved.trainings;
 assert.equal(finished.run.status,'ended');assert.equal(finished.run.startedAt,null);
 assert.equal(finished.run.index,0);assert.ok(finished.run.elapsed>=4000);assert.equal(finished.notes,t.notes);
 assert.equal(started.run.status,'live');assert.notEqual(started.run.startedAt,null);assert.equal(started.run.index,0);
 assert.equal(saved.selectedTrainingId,next.id);
});

function keeperFixture(){
 const s=model.freshState();
 s.players=Array.from('abcdefgh',id=>({id,name:'Speler '+id,present:id!=='h'}));
 model.setLineup(s.match,Array.from('abcdef'));
 return s;
}
test('keeperloting trekt alleen uit vrijwilligers, bewaart de uitslag bij sluiten en wacht op bevestiging',async()=>{
 const s=keeperFixture();model.start(s.match,0);model.pause(s.match,1500000);
 const rolls=[0xffffffff,2]; // Reject the incomplete group; index 2 is the bench volunteer.
 const a=app(s,'',{crypto:{getRandomValues(v){assert.ok(rolls.length);v[0]=rolls.shift();return v;}}});
 const html=()=>a.element('#dialog-content').innerHTML;
 a.run("actions['confirm-half']();actions['keeper-lottery']()");
 assert.doesNotMatch(html(),/Speler [ah]/);
 assert.match(html(),/Speler g/);assert.match(html(),/25:00/);
 const earlier=a.stored();
 for(const id of ['b','d','g'])await a.emit('change',{dataset:{volunteer:id},checked:true});
 a.run("actions['draw-keeper']()");
 assert.equal(rolls.length,0);assert.match(html(),/Uitslag loting/);
 assert.match(html(),/Speler g/);assert.match(html(),/3 vrijwilligers/);
 assert.match(html(),/gaat naar de bank/);assert.match(html(),/Keeperwissel bevestigen/);
 assert.deepEqual(a.stored(),earlier);
 a.run("actions.close();actions['suggest-keeper']()");
 assert.match(html(),/Uitslag loting/);assert.match(html(),/Speler g/);
 a.run("actions['confirm-keeper']()");
 assert.equal(a.stored().match.lineup[0],'g');
 a.run('actions.undo()');assert.deepEqual(a.stored().match.lineup,s.match.lineup);
});
test('wisselschema op beide schermen en waarschuwing bij een lange tweede keeperbeurt',()=>{
 const s=keeperFixture();s.players.at(-1).present=true;
 const a=app(s);
 assert.match(a.element('#app').innerHTML,/data-action="rotation-schedule"/);
 a.run("navigate('opstelling');actions['rotation-schedule']()");
 const html=a.element('#dialog-content').innerHTML;
 assert.match(html,/12:30/);assert.match(html,/Speler g, Speler h/);
 assert.match(html,/nog niet vast/);assert.match(html,/37:30/);
 assert.deepEqual(a.stored(),s);
 a.run("actions.close();navigate('wedstrijd');actions.clock();actions.clock();state.match.elapsed=1500000;actions['confirm-half']();actions['pick-keeper']({dataset:{id:'b'}})");
 assert.match(a.element('#dialog-content').innerHTML,/50:00/);
 assert.equal(a.stored().match.lineup[0],'a');
 a.run("actions['confirm-keeper']();actions['rotation-schedule']()");
 assert.doesNotMatch(a.element('#dialog-content').innerHTML,/nog niet vast/);
 assert.match(a.element('#app').innerHTML,/data-action="availability"/);
});
test('een gekozen keeper die uitvalt verdwijnt uit de planning; herstellen brengt de keuze terug',()=>{
 const s=keeperFixture(),a=app(s);
 a.run("actions['choose-keeper']();actions['pick-keeper']({dataset:{id:'g'}});actions['confirm-keeper']();actions.clock();actions.clock();actions['confirm-presence']({dataset:{id:'g',join:'false'}})");
 const saved=model.validateState(a.stored());
 assert.equal(saved.match.secondKeeperId,null);
 const b=app(saved);b.run("actions.undo()");
 assert.equal(b.stored().match.secondKeeperId,'g');
 b.run("actions['confirm-half']()");
 assert.match(b.element('#dialog-content').innerHTML,/Speler g/);
});
test('zonder vrijwilligers kan de coach expliciet loten onder alle andere aanwezigen',()=>{
 const s=keeperFixture();model.start(s.match,0);model.pause(s.match,1500000);
 const a=app(s,'',{crypto:{getRandomValues(v){v[0]=0;return v;}}});
 a.run("actions['confirm-half']();actions['keeper-lottery']()");
 assert.match(a.element('#dialog-content').innerHTML,/Loot onder alle 6 spelers/);
 a.run("actions['draw-keeper']();actions['confirm-keeper']()");
 assert.deepEqual(a.stored().match.lineup,Array.from('bacdef'));
});
test('vooraf een keeper kiezen, terug naar beslissen in de rust en pas bij de wissel de opstelling aanpassen',()=>{
 const s=keeperFixture(),a=app(s);
 a.run("actions['choose-keeper']();actions['pick-keeper']({dataset:{id:'e'}});actions['confirm-keeper']()");
 assert.equal(a.stored().match.secondKeeperId,'e');
 assert.deepEqual(a.stored().match.lineup,s.match.lineup);
 const b=app(a.stored());b.run("actions['choose-keeper']();actions['defer-keeper']()");
 assert.equal(b.stored().match.secondKeeperId,null);
 const c=app(a.stored());c.run("actions.clock();actions['confirm-half']()");
 assert.equal(c.stored().match.lineup[0],'a');assert.match(c.element('#dialog-content').innerHTML,/Speler e/);
 c.run("actions['confirm-keeper']()");
 assert.equal(c.stored().match.lineup[0],'e');
 assert.equal(c.stored().match.lineup[4],'a');
});
test('keeperkiezer verwerkt een gewijzigde selectie en toont geen uitgevallen winnaar',async()=>{
 const s=keeperFixture(),a=app(s);
 a.run("actions['choose-keeper']();actions['keeper-lottery']()");
 await a.emit('change',{dataset:{volunteer:'g'},checked:true});
 a.run("actions['draw-keeper']()");
 assert.match(a.element('#dialog-content').innerHTML,/Speler g/);
 a.run("actions.close();setPresence('g',false);actions['choose-keeper']()");
 assert.doesNotMatch(a.element('#dialog-content').innerHTML,/Speler g/);
 assert.equal(a.stored().match.secondKeeperId??null,null);
});

test('aanwezigheid na aftrap: laatkomer, uitval met vervanger, herstel na herladen en historie',()=>{
 const s=model.freshState();
 s.players='abcdefgh'.split('').map(id=>({id,name:id.toUpperCase(),present:id!=='h'}));
 model.setLineup(s.match,'abcdef'.split(''));model.start(s.match,0);model.pause(s.match,600000);
 const a=app(s,'#team');
 assert.match(a.element('#app').innerHTML,/data-action="change-presence"/);
 a.run("actions['change-presence']({dataset:{id:'h'}})");
 assert.match(a.element('#dialog-content').innerHTML,/Nu aansluiten/);
 a.run("actions['confirm-presence']({dataset:{id:'h',join:'true'}});navigate('wedstrijd');actions.availability()");
 assert.match(a.element('#dialog-content').innerHTML,/Wisselbank/);
 a.run("state.match.elapsed+=120000;actions['change-presence']({dataset:{id:'b'}})");
 assert.match(a.element('#dialog-content').innerHTML,/data-replace="h"/);
 a.run("actions['confirm-presence']({dataset:{id:'b',join:'false',replace:'h'}})");
 const b=app(a.stored());
 assert.equal(b.run('state.match.lineup[1]'),'h');
 assert.equal(b.run("present().some(p=>p.id==='b')"),false);
 b.run('actions.undo()');
 assert.equal(b.stored().match.lineup[1],'b');assert.equal(b.stored().players[1].present,true);
 assert.equal(b.stored().players[7].present,true);
 b.run("actions['confirm-presence']({dataset:{id:'b',join:'false',replace:'h'}});state.match.elapsed+=180000;actions['confirm-finish']();actions['confirm-new']()");
 const saved=model.validateState(b.stored()),history=saved.history[0];
 assert.equal(saved.players.length,8);assert.ok(saved.players.every(p=>p.present));
 assert.equal(history.players[1].present,true);assert.equal(model.minutes(history.match).b,720000);
 assert.equal(model.minutes(history.match).h,180000);
 b.run("actions.history({dataset:{id:state.history[0].match.id}})");
 assert.match(b.element('#dialog-content').innerHTML,/Uitgevallen 12:00/);
 assert.match(b.element('#dialog-content').innerHTML,/Erbij 10:00/);
});

test('spelers toevoegen tijdens de wedstrijd: bestaand afwezig teamlid niet dupliceren',async()=>{
 const s=model.freshState();
 s.players=[{id:'p',name:'Piet',present:false}];model.start(s.match,0);model.pause(s.match,600000);
 const a=app(s,'#team');
 await a.emit('submit',{id:'add-player',data:{name:' piet '}});
 assert.match(a.element('#dialog-content').innerHTML,/Nu aansluiten/);
 a.run("actions['confirm-presence']({dataset:{id:'p',join:'true'}})");
 await a.emit('submit',{id:'add-player',data:{name:'Jan'}});
 const saved=model.validateState(a.stored());assert.equal(saved.players.length,2);
 assert.ok(saved.players.every(p=>model.availableMs(saved,p.id)===0));
});

test('beschikbare tijd telt bank en veld, maar geen uitval of pauze; uitval keeper is herstelbaar',()=>{
 const s=model.freshState();
 s.players='abcdefg'.split('').map(id=>({id,name:id,present:true}));
 model.setLineup(s.match,'abcdef'.split(''));model.start(s.match,0);
 assert.throws(()=>model.changeAvailability(s,'b',false,'f',1000));assert.equal(s.players[1].present,true);
 assert.equal(model.changeAvailability(s,'a',false,'c',60000),true);
 assert.deepEqual(s.match.lineup,['c','b',null,'d','e','f']);
 model.pause(s.match,120000);
 model.changeAvailability(s,'a',true,null,300000);
 assert.equal(model.availableMs(s,'a',330000),60000);assert.equal(model.availableMs(s,'g',330000),120000);
 model.start(s.match,360000);
 assert.equal(model.availableMs(s,'a',420000),120000);assert.equal(model.minutes(s.match,420000).a,60000);
 model.pause(s.match,420000);model.validateState(s);
 const invalid=structuredClone(s);invalid.match.availability[0].at=190000;
 assert.throws(()=>model.validateState(invalid));
 model.undoGame(s);assert.equal(s.players[0].present,false);
 model.undoGame(s);assert.equal(s.players[0].present,true);
 assert.deepEqual(s.match.lineup,'abcdef'.split(''));assert.equal(model.minutes(s.match).a,180000);
});

test('basisvoorstel blijft een voorbeeld tot overnemen en beschermt de keeper na rust',async()=>{
 const a=kickoffSetup(8,2);
 a.run("navigate('opstelling');state.match.secondKeeperId='p7';update()");
 const before=a.stored();
 assert.match(a.element('#app').innerHTML,/Basisopstelling voorstellen/);
 a.run("actions['suggest-start']()");
 let html=a.element('#dialog-content').innerHTML;
 assert.match(html,/Waarom deze basis/);assert.match(html,/Keeper na rust: Speler 7/);
 assert.doesNotMatch(html,/<option value="p7"/);
 assert.match(html,/id="keep-field" checked/);
 await a.emit('change',{id:'start-keeper',dataset:{},value:'p2'});
 assert.match(a.element('#dialog-content').innerHTML,/Keeper: Speler 2/);
 a.run('actions.close()');assert.deepEqual(a.stored(),before);
 a.run("actions['suggest-start']()");
 await a.emit('change',{id:'keep-field',dataset:{},checked:false});
 await a.emit('change',{id:'start-keeper',dataset:{},value:'p1'});
 a.run("actions['use-start']()");
 const saved=model.validateState(a.stored());
 assert.equal(saved.match.lineup[0],'p1');assert.equal(saved.match.secondKeeperId,'p7');
 assert.equal(new Set(saved.match.lineup).size,6);
 assert.equal(saved.undoHistory.length,1);
 a.run('actions.undo()');assert.deepEqual(a.stored(),before);
 a.run("actions['suggest-start']();actions['use-start']();actions.clock()");
 assert.equal(a.stored().match.status,'live');
 assert.doesNotMatch(a.element('#app').innerHTML,/Basisopstelling voorstellen/);
});

test('spelerskaart per seizoen verzamelt de juiste linies, wedstrijden en goals; klok overschrijft de kaart niet',async()=>{
 const s=model.freshState();
 s.players=[{id:'p',name:'A&B <Speler>',present:true}];
 for(const [date,index] of [['2026-03-21T09:00',0],['2026-09-10T09:00',5],['',2]]){
  const match=model.freshMatch();
  model.setLineup(match,match.lineup.map((id,i)=>index===i?'p':null));
  Object.assign(match,{date,opponent:'Team <'+index+'>',status:'ended',elapsed:1200000});
  if(index!==0)match.events=[{id:'goal'+index,type:'goal',at:10,side:'us',scorerId:'p'}];
  s.history.push({match,players:structuredClone(s.players)});
 }
 const a=app(s,'#team');
 assert.match(a.element('#app').innerHTML,/Statistieken van A&amp;B &lt;Speler&gt;/);
 a.run("actions['player-profile']({dataset:{id:'p'}})");
 let html=a.element('#dialog-content').innerHTML;
 assert.match(html,/60:00/);assert.match(html,/Zonder datum/);
 assert.doesNotMatch(html,/<Speler>|data-bar=|data-time=/);
 await a.emit('change',{id:'profile-season',value:'2025',dataset:{id:'p'}});
 html=a.element('#dialog-content').innerHTML;
 assert.match(html,/Gekeept<\/dt><dd>1/);assert.match(html,/Team &lt;0&gt;/);
 assert.doesNotMatch(html,/Team &lt;5&gt;|Team &lt;2&gt;/);
 a.run("actions.close();actions['team-panel']({dataset:{panel:'statistics'}})");
 await a.emit('change',{id:'stats-season',dataset:{},value:'2026'});
 assert.match(a.element('#app').innerHTML,/1 goal</);
 a.run("actions['player-profile']({dataset:{id:'p'}});tick()");
 html=a.element('#dialog-content').innerHTML;
 assert.match(html,/Aanval<\/span><small>100%/);assert.match(html,/Team &lt;5&gt;/);
 assert.doesNotMatch(html,/Team &lt;0&gt;|Team &lt;2&gt;/);
 assert.deepEqual(a.stored(),s);
});

for(const paused of [true,false])test('training bij een eerder onderdeel afronden '+(paused?'in pauze':'met lopende klok')+' vereist bevestiging',()=>{
 const {s,t}=trainingSetup();
 training.startTraining(t,Date.now()-4000);
 if(paused)training.pauseTraining(t);
 const a=app(s,'#training');
 assert.match(a.element('#app').innerHTML,/Training afronden/);
 a.run("actions['finish-training']({dataset:{id:state.selectedTrainingId}})");
 assert.match(a.element('#dialog-content').innerHTML,/Warming-up/);
 a.run("actions.close()");
 assert.deepEqual(a.stored(),s);
 a.run("actions['finish-training']({dataset:{id:state.selectedTrainingId}});actions['confirm-training-finish']({dataset:{id:state.selectedTrainingId}})");
 const finished=model.validateState(a.stored()).trainings[0];
 assert.equal(finished.run.status,'ended');
 assert.equal(finished.run.index,0);
 assert.equal(finished.run.startedAt,null);
 assert.ok(finished.run.elapsed>=4000);
 assert.equal(finished.notes,t.notes);assert.deepEqual(finished.links,t.links);
 assert.doesNotMatch(a.element('#app').innerHTML,/data-action="finish-training"/);
});

test('open training bekijken, hervatten en afsluiten zonder nieuw trainingsconcept of geselecteerd schema kwijt te raken',()=>{
 const {s,t}=trainingSetup(),next=training.createTraining({links:t.links,date:'2026-09-18'});
 s.trainings.push(next);s.selectedTrainingId=next.id;
 training.startTraining(t,Date.now()-4000);training.pauseTraining(t);
 const a=app(s,'#training');
 assert.match(a.element('#app').innerHTML,/Training gepauzeerd/);
 a.run("actions['edit-training']()");
 const draft=a.stored().trainingDraft;
 a.run("actions['show-active-training']()");
 assert.match(a.element('#app').innerHTML,/Terug naar concept/);
 assert.doesNotMatch(a.element('#app').innerHTML,/data-action="reuse-training"/);
 a.run("actions['training-clock']();actions['return-training-draft']()");
 assert.notEqual(a.stored().trainings[0].run.startedAt,null);
 assert.match(a.element('#app').innerHTML,/Training aanpassen/);
 const b=app(a.stored(),'#training');
 b.run("actions['finish-training']({dataset:{id:state.trainings[0].id}});actions['confirm-training-finish']({dataset:{id:state.trainings[0].id}})");
 const saved=model.validateState(b.stored());
 assert.equal(saved.trainings[0].run.status,'ended');
 assert.deepEqual(saved.trainingDraft,draft);
 assert.deepEqual(saved.trainings[1],next);
 assert.equal(saved.selectedTrainingId,next.id);
 assert.doesNotMatch(b.element('#app').innerHTML,/show-active-training/);
});

test('scheidsrechter koppelt JO10-8 uit, wijzigt makers in Historie en verwijdert alleen de gekoppelde wedstrijd',async()=>{
 const s=model.freshState();s.players=[{id:'p',name:'A&B',present:false},{id:'q',name:'Jo',present:true}];
 const a=app(s,'#scheidsrechter');
 a.run("actions['ref-settings']()");
 assert.match(a.element('#dialog-content').innerHTML,/JO10-8 speelt uit/);
 await a.emit('change',{id:'ref-link',value:'away',dataset:{}});
 assert.equal(a.element('#ref-away').hidden,true);
 await a.emit('submit',{id:'ref-config-form',data:{home:'FC <test>',away:'',teamSide:'away',periods:'2',periodMinutes:'25'}});
 a.run("actions['ref-clock']();actions['ref-goal']({dataset:{side:'away'}})");
 const ref=a.stored().referee,goal=ref.goals[0].id;
 assert.match(a.element('#dialog-content').innerHTML,/A&amp;B/);
 assert.doesNotMatch(a.element('#dialog-content').innerHTML,/Naam of rugnummer/);
 a.run(`actions['ref-assign']({dataset:{id:'p',goal:'${goal}'}});actions['ref-goal']({dataset:{side:'home'}})`);
 assert.match(a.element('#dialog-content').innerHTML,/Naam of rugnummer/);
 a.run("actions.close();actions['ref-confirm-finish']();actions['ref-confirm-new']()");
 assert.equal(a.stored().referee.teamSide,undefined);
 const b=app(a.stored(),'#team');
 b.run("actions['team-panel']({dataset:{panel:'history'}})");
 assert.match(b.element('#app').innerHTML,/Als scheidsrechter/);
 assert.match(b.element('#app').innerHTML,/FC &lt;test&gt;/);
 b.run(`actions['ref-log']({dataset:{archive:'${ref.id}'}})`);
 assert.match(b.element('#dialog-content').innerHTML,/A&amp;B/);
 b.run(`actions['ref-edit-goal']({dataset:{archive:'${ref.id}',id:'${goal}'}});actions['ref-assign']({dataset:{archive:'${ref.id}',goal:'${goal}',id:'q',fromLog:'true'}})`);
 assert.equal(model.topScorers(b.stored()).players[0].id,'q');
 b.run("actions.close();actions['player-profile']({dataset:{id:'q'}})");
 assert.match(b.element('#dialog-content').innerHTML,/1 doelpunt komt uit de scheidsrechtersstand/);
 b.run(`actions['ref-delete']({dataset:{archive:'${ref.id}'}})`);
 assert.equal(b.stored().refereeHistory.length,1);
 b.run(`actions['ref-confirm-delete']({dataset:{archive:'${ref.id}'}})`);
 assert.deepEqual(model.topScorers(b.stored()).players,[]);
 assert.deepEqual(b.stored().match,s.match);
 assert.deepEqual(b.stored().players,s.players);
});

test('volledig scherm toont bij uitspelen dezelfde goals, de juiste wissel en de uitgestelde tijd zonder automatisch te wisselen',async()=>{
 const s=model.freshState();
 s.players=Array.from('abcdefgh',id=>({id,name:'Speler '+id,present:true}));
 s.match.home=false;s.match.opponent='Veldzicht';
 model.setLineup(s.match,[...'abcdef']);
 model.start(s.match,0);model.pause(s.match,546000);
 const a=app(s),html=()=>a.element('#app').innerHTML;
 assert.match(html(),/Volledig scherm/);
 a.run("document.documentElement.requestFullscreen=async()=>{throw Error('niet ondersteund')}");
 await a.run("actions['enter-focus']()");
 assert.doesNotMatch(html(),/Wisselbank|Coachnotities|Scheidsrechter/);
 assert.ok(html().indexOf('goal-them')<html().indexOf('goal-us'));
 assert.match(a.element('#focus-advice').innerHTML,/Over 3:24 wisselen/);
 assert.match(a.element('#focus-advice').innerHTML,/In: Speler g, Speler h/);
 assert.deepEqual(a.stored(),s);
 a.run("actions['goal-us']();actions['assign-scorer']({dataset:{id:'b'}})");
 assert.equal(model.topScorers(a.stored()).players[0].name,'Speler b');
 a.run('state.match.elapsed+=204000;tick()');
 assert.match(a.element('#focus-advice').innerHTML,/Nu wisselen/);
 a.run("actions['snooze-swap']()");
 assert.match(a.element('#focus-advice').innerHTML,/Over 2:00 wisselen/);
 assert.deepEqual(a.stored().match.lineup,[...'abcdef']);
 a.run("state.match.elapsed+=120000;tick();actions['suggest-subs']()");
 assert.match(a.element('#dialog-content').innerHTML,/Wissels bevestigen/);
 await a.emit('submit',{id:'substitution-form',data:{in0:'g',position0:'5',in1:'h',position1:'1'}});
 assert.equal(a.stored().match.lineup[1],'h');
 assert.match(html(),/exit-focus/);
 a.run("actions['exit-focus']()");
 assert.match(html(),/Wisselbank/);
 assert.equal(a.stored().match.elapsed,870000);
});

test('volledig scherm sluit bij browser-exit en afronden en laat de klok ongemoeid',async()=>{
 const s=model.freshState();
 s.players=Array.from('abcdef',id=>({id,name:id,present:true}));
 model.setLineup(s.match,[...'abcdef']);
 model.start(s.match,0);model.pause(s.match,1500000);
 const a=app(s);
 a.run("document.documentElement.requestFullscreen=async()=>{document.fullscreenElement=document.documentElement};document.exitFullscreen=async()=>{document.fullscreenElement=null}");
 await a.run("actions['enter-focus']()");
 assert.match(a.element('#timer-label').textContent,/Tijd voor rust/);
 a.run("document.fullscreenElement=null");
 await a.emit('fullscreenchange',{});
 assert.equal(a.run('matchFocus'),false);
 assert.deepEqual(a.stored(),s);
 await a.run("actions['enter-focus']()");
 a.run("actions['confirm-half']()");
 assert.match(a.element('#dialog-content').innerHTML,/Keeper voor de tweede helft/);
 a.run("actions.close()");
 assert.match(a.element('#focus-advice').innerHTML,/Kies of loot de keeper/);
 a.run("actions['confirm-finish']()");
 assert.equal(a.run('matchFocus'),false);
 assert.equal(a.run('document.fullscreenElement'),null);
 assert.equal(a.stored().history.length,1);
});

test('zonder audio blijft het tijdsignaal zichtbaar en de training wacht op bevestiging',async()=>{
 const {s,t}=trainingSetup();
 training.startTraining(t,Date.now()-601000);
 const a=app(s,'#team');
 a.run('actions.settings()');
 await a.emit('change',{id:'time-sound',checked:true,dataset:{}});
 assert.match(a.element('#sound-result').textContent,/niet beschikbaar/);
 assert.equal(a.stored().timeSound,true);
 a.run("actions.close();navigate('training')");
 assert.match(a.element('#training-timer-label').textContent,/Tijd verstreken/);
 assert.equal(a.element('#training-clock').textContent,'00:00');
 assert.equal(a.stored().trainings[0].run.index,0);
 assert.ok(a.stored().trainings[0].run.startedAt);
});
