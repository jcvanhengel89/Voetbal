import {freshReferee,validateReferee,linkedReferees} from './referee.js';
import {validateTraining,validTrainingDraft} from './training.js';
export const VERSION = 1;
export const FORMATIONS = {
  '1-2-2-1':['Keeper','Linksachter','Rechtsachter','Linksmidden','Rechtsmidden','Spits'],
  '1-2-1-2':['Keeper','Linksachter','Rechtsachter','Middenvelder','Linksspits','Rechtsspits']
};
export const positionNames = m => FORMATIONS[m.formation || '1-2-2-1'];
export function normalizeTeamUrl(value) {
  if(typeof value!=='string'||value.length>2048)throw Error('Gebruik de link van de teampagina op voetbal.nl.');
  if(!value.trim())return '';
  let url;try{url=new URL(value.trim());}catch{throw Error('Gebruik een volledige https-link naar voetbal.nl.');}
  if(url.protocol!=='https:'||!(url.hostname==='voetbal.nl'||url.hostname.endsWith('.voetbal.nl'))||url.username||url.password||url.port||url.pathname==='/'||/^\/(inloggen|gebruiker)(\/|$)/.test(url.pathname))throw Error('Gebruik de link van de teampagina op voetbal.nl, zonder inloggegevens.');
  return url.href;
}
export const uid = () => globalThis.crypto.randomUUID();
export function freshMatch() { return { id:uid(), opponent:'', date:'', home:true, halfMinutes:25, half:1, elapsed:0, startedAt:null, status:'ready', halfStartedAt:0, timeouts:[], swapSnoozeAt:0, secondKeeperId:null, summary:'', summarySaved:false, notes:'', formation:'1-2-2-1', initialFormation:'1-2-2-1', lineup:Array(6).fill(null), initialLineup:Array(6).fill(null), availability:[], events:[] }; }
export function freshState() { return {version:VERSION, teamUrl:'', players:[], match:freshMatch(), referee:freshReferee(), refereeHistory:[], backupReferees:0, history:[], undoHistory:[], trainings:[], selectedTrainingId:'', swapInterval:0, backupAt:0, backupMatches:0, backupTrainings:0}; }
export function elapsed(m, now=Date.now()) {
  const current=m.elapsed+(m.startedAt===null?0:Math.max(0,now-m.startedAt));
  if(m.status!=='live'||m.startedAt===null)return current;
  return Math.max(current,m.halfStartedAt||0,m.events.at(-1)?.at||0,m.availability?.at(-1)?.at||0);
}
export function score(m) { return m.events.reduce((s,e)=>{if(e.type==='goal') s[e.side]++; return s;},{us:0,them:0}); }
function countScorers(matches,players) {
  const names=new Map(players.map(p=>[p.id,p.name])),counts=new Map();let unknown=0;
  for(const m of matches)for(const e of m.events){
    if(e.type!=='goal'||e.side!=='us')continue;
    if(!e.scorerId||!names.has(e.scorerId)){unknown++;continue;}
    counts.set(e.scorerId,(counts.get(e.scorerId)||0)+1);
  }
  return {players:[...counts].map(([id,goals])=>({id,name:names.get(id),goals})).sort((a,b)=>b.goals-a.goals||a.name.localeCompare(b.name,'nl')||a.id.localeCompare(b.id)),unknown};
}
export function goalScorers(m,players) {return countScorers([m],players);}
export function topScorers(s,include=()=>true) {
  const matches=new Map(s.history.map(h=>[h.match.id,h.match])),players=new Map();
  const linked=linkedReferees(s,true).filter(include);
  for(const m of linked)for(const p of m.players)players.set(p.id,p);
  for(const h of s.history)for(const p of h.players)players.set(p.id,p);
  for(const p of s.players)players.set(p.id,p);
  // The current finished match can also be in history; its latest correction wins.
  matches.set(s.match.id,s.match);
  const goals=linked.map(m=>({events:m.goals.filter(g=>g.side===m.teamSide).map(g=>({type:'goal',side:'us',scorerId:g.scorerId}))}));
  return countScorers([...matches.values()].filter(include).concat(goals),[...players.values()]);
}
// Remove the finished current copy too, so deleted goals cannot keep counting.
export function deleteHistory(s,id) {
 const index=s.history.findIndex(h=>h.match.id===id);
 if(index<0||(s.match.id===id&&s.match.status!=='ended'))return false;
 s.history.splice(index,1);
 if(s.match.id===id)resetMatch(s);
 s.backupMatches=Math.min(Math.max(0,s.backupMatches-(index<s.backupMatches?1:0)),s.history.length);
 return true;
}
export function resetMatch(s) {
 const changed=new Set(s.match.availability?.map(e=>e.id));
 for(const p of s.players)if(changed.has(p.id))p.present=true;
 s.match=freshMatch();s.undoHistory=[];
}
// Match time spent available, on the bench or on the field. The first
// transition tells us whether this player was present at kick-off.
export function availableMs(s,id,now=Date.now()) {
 const end=elapsed(s.match,now);
 let from=0,total=0,present=s.players.find(p=>p.id===id)?.present;
 for(const e of s.match.availability||[]){
  if(e.id!==id)continue;
  const until=Math.min(e.at,end);
  if(!e.present)total+=until-from;
  from=until;present=e.present;
 }
 return total+(present?end-from:0);
}
export function changeAvailability(s,id,present,replacementId=null,now=Date.now()) {
 const m=s.match,p=s.players.find(x=>x.id===id);
 if(m.status!=='live'||!p||typeof present!=='boolean'||p.present===present)return false;
 const index=m.lineup.indexOf(id),replacement=m.lineup.indexOf(replacementId);
 if(replacementId!==null&&(present||index<0||id===replacementId||(index!==0&&replacement>=0)||!s.players.some(x=>x.id===replacementId&&x.present)))throw Error('Kies een beschikbare vervanger.');
 if(m.availability?.length>=10000)throw Error('Maximaal aantal aanwezigheidswijzigingen bereikt.');
 changeGame(s,present?'aansluiten':'uitvallen',()=>{
  const at=elapsed(m,now);
  if(!present&&index!==-1){
   const next=[...m.lineup];
   if(replacementId!==null&&replacement>=0)next[replacement]=null;
   next[index]=replacementId;
   setLineup(m,next,now);
  }
  (m.availability??=[]).push({id,at,present});
  if(!present&&m.secondKeeperId===id)m.secondKeeperId=null;
  p.present=present;
 });
 return true;
}
export function minutes(m, now=Date.now()) {
  const total=elapsed(m,now), result={}; let previous=0, lineup=m.initialLineup;
  const add = until => { for(const id of lineup) if(id) result[id]=(result[id]||0)+Math.max(0,until-previous); previous=until; };
  for(const e of m.events) if(e.type==='lineup') {add(Math.min(total,e.at));lineup=e.lineup;}
  add(total);return result;
}
export function start(m, now=Date.now()) {
  if(m.status==='ended'||m.startedAt!==null) return;
  if(m.status==='ready') {m.initialLineup=[...m.lineup];m.status='live';}
  m.startedAt=now;
}
export function pause(m, now=Date.now()) {m.elapsed=elapsed(m,now);m.startedAt=null;}
export function setFormation(m, formation, now=Date.now()) {
  if(m.status==='ended') throw Error('Deze wedstrijd is afgelopen.');
  if(!Object.hasOwn(FORMATIONS,formation)) throw Error('Kies een beschikbare formatie.');
  if(m.formation===formation) return;
  if(m.status==='ready') m.initialFormation=formation;
  else m.events.push({id:uid(),type:'formation',at:elapsed(m,now),beforeFormation:m.formation,formation});
  m.formation=formation;
}
export function setLineup(m, lineup, now=Date.now()) {
  if(m.status==='ended') throw Error('Deze wedstrijd is afgelopen.');
  if(lineup.length!==6 || new Set(lineup.filter(Boolean)).size!==lineup.filter(Boolean).length) throw Error('Een speler kan maar op één positie staan.');
  if(m.status==='ready') m.initialLineup=[...lineup];
  else m.events.push({id:uid(),type:'lineup',at:elapsed(m,now),before:[...m.lineup],lineup:[...lineup]});
  m.lineup=[...lineup];
  if(m.half===1&&m.secondKeeperId===lineup[0])m.secondKeeperId=null;
}
export function undo(m) {
  if(m.status==='ended') return false;
  const e=m.events.pop();if(!e) return false;
  if(e.type==='lineup') m.lineup=[...e.before];
  if(e.type==='formation') m.formation=e.beforeFormation;
  return true;
}
export function validateState(s) {
  const fail=()=>{throw Error('Dit is geen geldige Zijlijn-back-up (versie 1).');};
  const str=v=>typeof v==='string' && v.length<=200;
  const id=v=>str(v)&&!!v.trim();
  const num=v=>Number.isFinite(v)&&v>=0;
  if(!s||s.version!==1||!Array.isArray(s.players)||s.players.length>100||!Array.isArray(s.history)||s.history.length>1000) fail();
  s.referee=s.referee===undefined?freshReferee():validateReferee(s.referee);
  if(s.timeSound!==undefined&&typeof s.timeSound!=='boolean')fail();
  if(s.refereeHistory===undefined)s.refereeHistory=[];
  if(s.backupReferees===undefined)s.backupReferees=0;
  if(!Array.isArray(s.refereeHistory)||s.refereeHistory.length>1000||!Number.isInteger(s.backupReferees)||s.backupReferees<0)fail();
  const linkedIds=new Set(s.referee.teamSide&&s.referee.status!=='ready'?[s.referee.id]:[]);
  for(const m of s.refereeHistory){
   validateReferee(m);
   if(!m.teamSide||m.status!=='ended'||linkedIds.has(m.id))fail();
   linkedIds.add(m.id);
  }
  s.teamUrl=normalizeTeamUrl(s.teamUrl===undefined?'':s.teamUrl);
  function roster(players,presentRequired) {
    if(!Array.isArray(players))fail();
    const ids=new Set();
    for(const p of players) {
      if(!p||!id(p.id)||!str(p.name)||!p.name.trim()||ids.has(p.id)||((presentRequired||p.present!==undefined)&&typeof p.present!=='boolean'))fail();
      ids.add(p.id);
    }
    return ids;
  }
  const ids=roster(s.players,true);
  for(const p of s.players)if(p.preferredLine!==undefined&&!['any','defence','midfield','attack'].includes(p.preferredLine))fail();
  const line=(l,ids)=>Array.isArray(l)&&l.length===6&&l.every(v=>v===null||(id(v)&&ids.has(v)))&&new Set(l.filter(Boolean)).size===l.filter(Boolean).length;
  function match(m,ids) {
    if(!m||!id(m.id)||!str(m.opponent)||!str(m.date)||typeof m.home!=='boolean'||!Number.isInteger(m.halfMinutes)||m.halfMinutes<1||m.halfMinutes>60||![1,2].includes(m.half)||!num(m.elapsed)||!(m.startedAt===null||num(m.startedAt))||!['ready','live','ended'].includes(m.status)||!line(m.lineup,ids)||!line(m.initialLineup,ids)||!Array.isArray(m.events)||m.events.length>10000)fail();
    if(m.availability===undefined)m.availability=[];
    if(!Array.isArray(m.availability)||m.availability.length>10000||(m.status==='ready'&&m.availability.length))fail();
    const presence=new Map();let changedAt=0;
    for(const e of m.availability){
      if(!e||!ids.has(e.id)||!num(e.at)||e.at<changedAt||e.at>elapsed(m)+1000||typeof e.present!=='boolean'||presence.get(e.id)===e.present)fail();
      changedAt=e.at;presence.set(e.id,e.present);
    }
    if(m.lineup.some(id=>presence.get(id)===false))fail();
    m.halfStartedAt??=m.half===2?Math.min(m.elapsed,m.halfMinutes*60000):0;
    m.secondKeeperId??=null;
    if(m.secondKeeperId!==null&&!ids.has(m.secondKeeperId))fail();
    m.timeouts??=[];m.swapSnoozeAt??=0;m.summary??='';m.summarySaved??=!!m.summary;m.notes??='';
    if(m.summaryBasis!==undefined&&(typeof m.summaryBasis!=='string'||m.summaryBasis.length>10000))fail();
    if(!num(m.halfStartedAt)||m.halfStartedAt>elapsed(m)+1000||!num(m.swapSnoozeAt)||!Array.isArray(m.timeouts)||m.timeouts.length>2||m.timeouts.some(v=>![1,2].includes(v))||typeof m.summarySaved!=='boolean'||typeof m.summary!=='string'||m.summary.length>10000||typeof m.notes!=='string'||m.notes.length>10000)fail();
    if(m.formation===undefined)m.formation='1-2-2-1';
    if(m.initialFormation===undefined)m.initialFormation='1-2-2-1';
    if(!Object.hasOwn(FORMATIONS,m.formation)||!Object.hasOwn(FORMATIONS,m.initialFormation))fail();
    let last=0, current=[...m.initialLineup], formation=m.initialFormation;
    const eventIds=new Set();
    for(const e of m.events) {if(!e||!id(e.id)||eventIds.has(e.id)||!num(e.at)||e.at<last||e.at>elapsed(m)+1000)fail();last=e.at;eventIds.add(e.id);
      if(e.type==='goal'){if(!['us','them'].includes(e.side))fail();if(e.scorerId!==undefined&&e.scorerId!==null&&(!id(e.scorerId)||e.side!=='us'||!ids.has(e.scorerId)))fail();}
      else if(e.type==='lineup'){if(!line(e.before,ids)||!line(e.lineup,ids)||JSON.stringify(e.before)!==JSON.stringify(current))fail();current=e.lineup;}
      else if(e.type==='formation'){if(e.beforeFormation!==formation||!Object.hasOwn(FORMATIONS,e.formation))fail();formation=e.formation;}
      else fail();
    }
    if(JSON.stringify(current)!==JSON.stringify(m.lineup))fail();
    if(formation!==m.formation)fail();
    if(m.status!=='live'&&m.startedAt!==null)fail();
  }
  match(s.match,ids);
  const latest=new Map(s.match.availability.map(e=>[e.id,e.present]));
  if(s.players.some(p=>latest.has(p.id)&&latest.get(p.id)!==p.present))fail();
  s.undoHistory??=[];s.trainings??=[];s.selectedTrainingId??='';s.swapInterval??=0;s.backupAt??=0;s.backupMatches??=0;s.backupTrainings??=0;
  if(!Number.isInteger(s.backupTrainings)||s.backupTrainings<0)fail();
  if(!Array.isArray(s.undoHistory)||s.undoHistory.length>20||!Array.isArray(s.trainings)||s.trainings.length>500||!str(s.selectedTrainingId)||!Number.isInteger(s.swapInterval)||s.swapInterval<0||s.swapInterval>60||!num(s.backupAt)||!Number.isInteger(s.backupMatches)||s.backupMatches<0)fail();
  for(const u of s.undoHistory){if(!u||!str(u.label)||!u.before)fail();match({...s.match,availability:[],...u.before},ids);}
  const trainingIds=new Set();for(const t of s.trainings){validateTraining(t);if(trainingIds.has(t.id))fail();trainingIds.add(t.id);}
  if(s.trainings.filter(t=>t.run.status==='live').length>1)fail();
  if(s.selectedTrainingId&&!trainingIds.has(s.selectedTrainingId))s.selectedTrainingId='';
  // An unusable unfinished form must never block loading the team and its history.
  if(!validTrainingDraft(s.trainingDraft,s.trainings))delete s.trainingDraft;
  const historyIds=new Set();
  for(const h of s.history){
    if(!h)fail();
    match(h.match,roster(h.players,false));
    if(h.match.status!=='ended'||historyIds.has(h.match.id))fail();
    historyIds.add(h.match.id);
  }
  return s;
}

// Remove only the latest goal for this side; later substitutions stay intact.
export function removeGoal(m, side) {
  if(!['us','them'].includes(side)||m.status==='ready')return false;
  const index=m.events.findLastIndex(e=>e.type==='goal'&&e.side===side);
  if(index<0)return false;
  m.events.splice(index,1);return true;
}
export function matchSides(m){
 const s=score(m),us={side:'us',name:'Nieuwerkerk JO10-8',goals:s.us},them={side:'them',name:m.opponent||'Tegenstander',goals:s.them};
 return m.home?[us,them]:[them,us];
}
export function matchSummary(m,players=[]) {
  const s=score(m), opponent=m.opponent||'de tegenstander',sides=matchSides(m);
  const fixture=`Nieuwerkerk JO10-8 ${m.home?'thuis tegen':'uit bij'} ${opponent}`;
  if(m.status==='ready')return `⚽ ${fixture}\n\nWe zijn klaar voor de wedstrijd! Kom je ons aanmoedigen? 💚`;
  const result=m.status==='ended'
    ? s.us>s.them?'Gewonnen! 🎉':s.us===s.them?'Gelijkgespeeld! 🤝':'Verloren. Op naar de volgende wedstrijd! 💪'
    :'Een update vanaf de zijlijn! 📣';
  const makers=goalScorers(m,players),goals=makers.players.length?`\n\nDoelpuntenmakers: ${makers.players.map(p=>`${p.name} (${p.goals})`).join(', ')}.${makers.unknown?` Nog zonder naam: ${makers.unknown}.`:''}`:'';
  return `⚽ ${fixture}\n\n${m.status==='ended'?'Eindstand':'Tussenstand'}: ${sides[0].goals}–${sides[1].goals}.\n${result}${goals}\n\n${m.status==='ended'?'Bedankt voor het aanmoedigen, ouders en supporters!':'Moedig je mee aan?'} 💚`;
}

const GAME_KEYS=['lineup','initialLineup','formation','initialFormation','events','half','halfStartedAt','timeouts','swapSnoozeAt','availability','secondKeeperId'];
export function changeGame(s,label,change){
 s.match.availability??=[];
 const before=Object.fromEntries(GAME_KEYS.map(k=>[k,structuredClone(s.match[k])]));
 change(s.match);
 if(GAME_KEYS.some(k=>JSON.stringify(before[k])!==JSON.stringify(s.match[k]))){s.undoHistory.push({label,before});s.undoHistory=s.undoHistory.slice(-20);}
}
export function undoGame(s){
 const u=s.undoHistory.pop();if(!u)return false;
 // Roll back only roster changes in this action, never player names or preferences.
 if(u.before.availability){
  for(const e of s.match.availability.slice(u.before.availability.length).reverse()){
   s.players.find(p=>p.id===e.id).present=!e.present;
  }
 }
 for(const k of GAME_KEYS)if(Object.hasOwn(u.before,k))s.match[k]=structuredClone(u.before[k]);
 return u.label;
}
export function reminders(s,now=Date.now()){
 const m=s.match,t=elapsed(m,now),half=t-m.halfStartedAt;
 const lastSwap=m.events.filter(e=>e.type==='lineup'&&(
  e.before.some(id=>id&&!e.lineup.includes(id))||e.lineup.some(id=>id&&!e.before.includes(id))
 )).at(-1)?.at||0;
 return {timeout:m.status==='live'&&!m.timeouts.includes(m.half)&&half>=m.halfMinutes*30000,
 swap:m.status==='live'&&s.swapInterval>0&&s.players.some(p=>p.present&&!m.lineup.includes(p.id))&&t-Math.max(lastSwap,m.swapSnoozeAt)>=s.swapInterval*60000};
}
export function backupDue(s,now=Date.now()){
 const referees=linkedReferees(s).length;
 const added=referees-(s.backupReferees??0)+s.history.length-s.backupMatches+s.trainings.length-(s.backupTrainings??0);
 return added>=3||(!s.backupAt&&(referees>0||s.history.length>0||s.trainings.length>0))||(s.backupAt>0&&now-s.backupAt>=7*86400000);
}
