import {rotationContext,nextRotation,MINUTE,MIN_BLOCK} from './rotation.js';
import {elapsed,minutes,setLineup,changeGame} from './model.js';

export const PREFERRED_LINES={any:'Geen voorkeur',defence:'Verdediging',midfield:'Middenveld',attack:'Aanval'};
export function positionLine(formation,index){
 if(index===0)return 'keeper';
 if(index<3)return 'defence';
 return index<(formation==='1-2-1-2'?4:5)?'midfield':'attack';
}
// Integrate actual intervals, including changes in formation and goalkeeping.
export function lineMinutes(m,now=Date.now()){
 const result={},end=elapsed(m,now);let at=0,lineup=m.initialLineup,formation=m.initialFormation||'1-2-2-1';
 const add=until=>{for(let i=0;i<lineup.length;i++){const id=lineup[i];if(!id)continue;result[id]??={keeper:0,defence:0,midfield:0,attack:0};result[id][positionLine(formation,i)]+=Math.max(0,until-at);}at=until;};
 for(const e of m.events){if(e.at>end)break;if(e.type==='lineup'||e.type==='formation'){add(e.at);if(e.type==='lineup')lineup=e.lineup;else formation=e.formation;}}
 add(end);return result;
}
export function playingStatistics(s){
 const games=new Map(s.history.map(h=>[h.match.id,h]));
 if(s.match.status==='ended')games.set(s.match.id,{match:s.match,players:games.get(s.match.id)?.players||s.players});
 const rows=new Map();
 const ensure=p=>{if(!rows.has(p.id))rows.set(p.id,{id:p.id,name:p.name,total:0,matches:0,last:null,average:0});return rows.get(p.id);};
 for(const h of games.values())for(const p of h.players)ensure(p);
 for(const p of s.players)ensure(p).name=p.name;
 const all=[...games.values()];
 for(let i=0;i<all.length;i++){
  const h=all[i],times=minutes(h.match),used=new Set([...h.match.initialLineup,...h.match.lineup,...h.match.events.filter(e=>e.type==='lineup').flatMap(e=>e.lineup)]);
  for(const p of h.players){const row=ensure(p),played=times[p.id]||0,attended=p.present===true||used.has(p.id)||played>0;
   row.total+=played;if(attended)row.matches++;if(i===all.length-1&&attended)row.last=played;
  }
 }
 for(const row of rows.values())row.average=row.matches?row.total/row.matches:0;
 return [...rows.values()].sort((a,b)=>a.total-b.total||a.name.localeCompare(b.name,'nl'));
}
export {needsKeeperChange} from './rotation.js';
const stamp=s=>JSON.stringify([s.match.id,s.match.half,s.match.formation,s.match.lineup,s.match.secondKeeperId,
 s.match.events.at(-1)?.id,s.players.filter(p=>p.present).map(p=>p.id)]);

function nextAdvice(s,c,now){
 let next=nextRotation(s,c);
 // A keeper coming off the bench can itself balance the half-time round.
 // Evaluate at the *scheduled* instant, not whenever the screen refreshes.
 if(next!==null&&c.keeperSwap&&c.keeperSwap.at>Math.max(c.lastSwap,s.match.availability?.at(-1)?.at||0)){
  const at=Math.max(c.keeperSwap.at,next);
  const preview={players:s.players,match:{...s.match,startedAt:null,elapsed:at}};
  if(!fieldChanges(preview,rotationContext(preview,now),2,now,true).length){
   next=nextRotation(s,{...c,lastSwap:c.keeperSwap.at});
  }
 }
 if(next===null)return null;
 if(next<=c.at+1&&!fieldChanges(s,c,2,now,true).length)return null;
 return Math.max(c.at,next);
}
export function playingTimePlan(s,{now=Date.now()}={}){
 const m=s.match,c=rotationContext(s,now),next=nextAdvice(s,c,now);
 return {plannedDurationMs:c.plannedDurationMs,elapsedMs:c.at,remainingMs:c.remainingMs,targetMinutes:c.targetMs/MINUTE,
  players:c.rows.map(({id,name,actualMs,targetMs,reservedKeeperMs,remainingFieldMs,availableFieldMs})=>({id,name,actualMs,targetMs,reservedKeeperMs,remainingFieldMs,availableFieldMs})),
  keeper:{currentKeeperId:m.lineup[0],nextKeeperId:c.nextKeeperId,provisional:c.provisional,changeAtMs:c.halftime,changeDue:c.changeDue},
  nextSwapAtMs:next,nextSwapInMs:next===null?null:Math.max(0,next-c.at),
  status:m.status==='ended'||!c.remainingMs?'complete':next===null?'unavailable':next<=c.at+1?'due':'scheduled',
  equalityFeasible:c.equalityFeasible};
}

// If a substitute takes the gloves, make a field spot for the outgoing
// keeper. Choose a vacancy first, then a player with the most time played.
export function keeperLineup(s,id,now=Date.now()){
 const m=s.match,line=[...m.lineup],old=line[0],from=line.indexOf(id);
 if(!id||id===old||!s.players.some(p=>p.id===id&&p.present))throw Error('Kies een andere aanwezige keeper.');
 line[0]=id;
 if(from>0)line[from]=old;
 else if(old&&s.players.some(p=>p.present&&p.id===old)){
  const times=minutes(m,now);
  const slot=[1,2,3,4,5].sort((a,b)=>(line[b]?times[line[b]]||0:Infinity)-(line[a]?times[line[a]]||0:Infinity))[0];
  line[slot]=old;
 }
 return line;
}

function fieldChanges(s,c,count,now,planned){
 const m=s.match,byLine=lineMinutes(m,now),changes=[];
 const waiting=c.rows.filter(r=>!m.lineup.includes(r.id)&&c.at-(c.lastExit.get(r.id)||0)>=MINUTE);
 const slots=m.lineup.map((id,index)=>({id,index,row:c.byId.get(id)}))
  .filter(x=>x.index>0&&(!x.row||c.at-(c.lastEntry.get(x.id)||0)>=MINUTE));
 // Use up remaining bench time first for children with the most minutes
 // still to rest. A future keeper has only the first half to take that rest.
 const urgency=r=>r.rest/(r.availableFieldMs||1);
 const compare=(a,b)=>Math.round((urgency(a)-urgency(b))*100000)||
  Math.round(a.rest-b.rest)||Math.round(a.actualMs-b.actualMs);
 waiting.sort((a,b)=>(planned?compare(a,b):a.actualMs-b.actualMs)||(c.lastExit.get(a.id)||0)-(c.lastExit.get(b.id)||0));
 const prior=c.keeperSwap&&c.at-c.keeperSwap.at<MIN_BLOCK?c.keeperSwap.before[0]:null;
 for(const incoming of waiting){
  if(changes.length>=count||!slots.length)break;
  const fit=x=>{const line=positionLine(m.formation,x.index);return (byLine[incoming.id]?.[line]||0)/MIN_BLOCK-(incoming.preferredLine===line?1:0);};
  slots.sort((a,b)=>Number(!!a.row)-Number(!!b.row)||Number(a.id===prior)-Number(b.id===prior)||
   (a.row&&b.row?compare(b.row,a.row):0)||fit(a)-fit(b)||a.index-b.index);
  const out=slots[0];
  if(planned&&out.row&&(out.id===prior||out.row.rest<=incoming.rest+1&&urgency(out.row)<=urgency(incoming)+1e-6))continue;
  slots.shift();
  changes.push({index:out.index,outId:out.id,inId:incoming.id});
 }
 return changes;
}
export function proposeSubstitutions(s,{count=2,keeper=false,now=Date.now()}={}){
 const m=s.match,p={matchId:m.id,stamp:stamp(s),keeper,changes:[]};
 if(m.status!=='live'||keeper&&m.half!==2)return p;
 const c=rotationContext(s,now);
 if(keeper){
  const id=c.nextKeeperId===m.lineup[0]?c.rows.find(x=>x.id!==m.lineup[0])?.id:c.nextKeeperId;
  if(id)p.changes.push({index:0,outId:m.lineup[0],inId:id});
 }else{
  const next=nextAdvice(s,c,now);
  p.changes=fieldChanges(s,c,Math.max(1,Math.min(2,count)),now,next!==null&&next<=c.at+1);
 }
 return p;
}
function proposalLineup(s,p,now){
 const m=s.match;if(m.status!=='live'||!p||p.stamp!==stamp(s)||p.matchId!==m.id)throw Error('De wedstrijd of opstelling is gewijzigd. Maak een nieuw voorstel.');
 if(!Array.isArray(p.changes)||!p.changes.length||p.changes.length>(p.keeper?1:2)||p.keeper&&m.half!==2)throw Error('Geen geldige wissels gekozen.');
 let next=[...m.lineup];const incoming=new Set(),positions=new Set();
 for(const c of p.changes){
  if(!Number.isInteger(c.index)||c.index<0||c.index>5||(p.keeper?c.index!==0:c.index===0)||positions.has(c.index)||incoming.has(c.inId)||!s.players.some(x=>x.id===c.inId&&x.present)||c.outId!==m.lineup[c.index]||c.inId===c.outId)throw Error('Kies verschillende aanwezige spelers en posities.');
  const from=m.lineup.indexOf(c.inId);if(!p.keeper&&from!==-1)throw Error('Kies een speler van de bank.');
  if(p.keeper)next=keeperLineup(s,c.inId,now);
  next[c.index]=c.inId;positions.add(c.index);incoming.add(c.inId);
 }
 if(new Set(next.filter(Boolean)).size!==next.filter(Boolean).length)throw Error('Een speler staat dubbel opgesteld.');
 return next;
}
export function applySubstitutionProposal(s,p,now=Date.now()){
 const next=proposalLineup(s,p,now);
 changeGame(s,p.keeper?'keeperwissel':'wisselvoorstel',m=>{
  if(p.keeper)m.secondKeeperId=next[0];
  setLineup(m,next,now);
 });
 return next;
}

// Walk the same decisions as live play, on a private, stopped match clock.
// No timer, draw, history or undo records are changed by opening the preview.
export function rotationSchedule(s,now=Date.now()){
 const start=elapsed(s.match,now);
 const m={...s.match,events:[...s.match.events],startedAt:null,elapsed:start};
 const sim={match:m,players:s.players};
 if(m.status==='ready'){m.initialLineup=[...m.lineup];m.status='live';}
 const first=playingTimePlan(sim,{now}),end=first.plannedDurationMs,steps=[];
 const totals=()=>minutes(m,now);
 const commit=(keeper,at)=>{
  m.elapsed=at;
  const proposal=proposeSubstitutions(sim,{keeper,now});
  if(!proposal.changes.length)return false;
  const before=m.lineup,lineup=proposalLineup(sim,proposal,now);
  m.events.push({id:'preview-'+steps.length,type:'lineup',at,before,lineup});
  m.lineup=lineup;
  steps.push({at,keeper,changes:proposal.changes,bench:before.find(id=>id&&!lineup.includes(id))});
  return true;
 };
 if(m.status!=='ended'){
  if(first.keeper.changeDue)commit(true,start);
  // Each iteration advances by a full block except for the single break.
  for(let i=0;i<Math.ceil(end/MIN_BLOCK)+3&&m.elapsed<end;i++){
   const plan=playingTimePlan(sim,{now}),next=plan.nextSwapAtMs;
   if(m.half===1&&(next===null||plan.keeper.changeAtMs<=next+1)){
    m.half=2;m.halfStartedAt=m.elapsed=plan.keeper.changeAtMs;
    if(!commit(true,m.elapsed))break;
   }else if(next===null||!commit(false,next))break;
  }
  m.elapsed=Math.max(start,end);
 }
 return {start,end,steps,totals:totals(),provisional:first.keeper.provisional};
}
