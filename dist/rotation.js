// All times are on the match clock. Keeper minutes count as playing time.
import {availableMs,elapsed,minutes} from './model.js';
export const MINUTE=60000;
export const MIN_BLOCK=5*MINUTE;

export function needsKeeperChange(m){
 if(m.status!=='live'||m.half!==2)return false;
 if(!m.lineup[0])return true;
 // A keeper was already picked at the break even if the original keeper
 // later returns to replace an injured teammate.
 return !m.events.some(e=>e.type==='lineup'&&e.at>=m.halfStartedAt&&e.lineup[0]&&e.lineup[0]!==e.before[0]);
}

// Divide the remaining player-minutes in proportion to each child's time
// available. Clamp to minutes already played, keeper duty and time left.
// Redistribute any excess/shortfall, instead of chasing an impossible target.
function allocate(rows,remaining){
 const budget=rows.reduce((n,r)=>n+r.actualMs,0)+remaining*Math.min(6,rows.length);
 const weight=rows.reduce((n,r)=>n+r.weight,0);
 const share=weight?budget/weight:0;
 const target=r=>r.weight*share;
 const feasible=rows.every(r=>target(r)>=r.min-1&&target(r)<=r.max+1);
 let ratio=share;
 if(!feasible){
  let low=0,high=1;
  for(let i=0;i<32;i++){
   ratio=(low+high)/2;
   let total=0;
   for(const r of rows)total+=Math.min(r.max,Math.max(r.min,r.weight*ratio));
   if(total<budget)low=ratio;else high=ratio;
  }
 }
 for(const r of rows){
  r.targetMs=Math.min(r.max,Math.max(r.min,r.weight*ratio));
  r.remainingFieldMs=r.targetMs-r.min;
  r.availableFieldMs=remaining-r.reservedKeeperMs;
  r.rest=r.max-r.targetMs;
 }
 return {targetMs:rows.length?budget/rows.length:0,equalityFeasible:feasible};
}

export function rotationContext(s,now){
 const m=s.match,at=elapsed(m,now),halfMs=m.halfMinutes*MINUTE;
 const halftime=m.half===1?Math.max(at,halfMs):m.halfStartedAt;
 const plannedDurationMs=halftime+halfMs,remainingMs=Math.max(0,plannedDurationMs-at);
 const players=s.players.filter(p=>p.present),time=minutes(m,now);
 const changeDue=needsKeeperChange(m),current=m.lineup[0];
 const candidates=players.filter(p=>p.id!==current);
 // The provisional player is only used to preview one possible second half.
 // No keeper is selected, or changed, without the coach's confirmation.
 const chosen=candidates.find(p=>p.id===m.secondKeeperId);
 const placeholder=candidates.find(p=>!m.initialLineup.includes(p.id))||candidates[0];
 const pending=m.half===1||changeDue;
 const nextKeeperId=pending?(chosen||placeholder)?.id??null:current;
 const rows=players.map(p=>{
  const actualMs=time[p.id]||0;
  let reservedKeeperMs=0;
  if(m.half===1&&p.id===current)reservedKeeperMs=halftime-at;
  if(p.id===nextKeeperId)reservedKeeperMs=m.half===1?halfMs:remainingMs;
  return {...p,actualMs,reservedKeeperMs,min:actualMs+reservedKeeperMs,max:actualMs+remainingMs,
   weight:availableMs(s,p.id,now)+remainingMs};
 });
 const byId=new Map(rows.map(r=>[r.id,r]));
 const lastExit=new Map(),lastEntry=new Map();
 let lastSwap=0,keeperSwap=null;
 for(const e of m.events)if(e.type==='lineup'){
  const keeper=m.half===2&&e.before[0]!==e.lineup[0]&&e.at>=halftime;
  if(keeper)keeperSwap=e;
  for(const id of e.before)if(id&&!e.lineup.includes(id)){lastExit.set(id,e.at);if(!keeper)lastSwap=e.at;}
  for(const id of e.lineup)if(id&&!e.before.includes(id)){lastEntry.set(id,e.at);if(!keeper)lastSwap=e.at;}
 }
 return {at,plannedDurationMs,remainingMs,halftime,rows,byId,lastSwap,lastEntry,lastExit,keeperSwap,
  nextKeeperId,changeDue,provisional:pending&&!chosen,...allocate(rows,remainingMs)};
}

// Once the second keeper is fixed, choose whole blocks that approximate the
// remaining rest for each field player. Account for the current bench in
// the first block and at most two new players per subsequent change.
function fitSecondHalf(m,c,anchor){
 const remaining=c.plannedDurationMs-anchor;
 let best=Infinity,next=remaining;
 const field=c.rows.filter(r=>r.id!==m.lineup[0]);
 const wanted=field.map(r=>r.rest+(m.lineup.includes(r.id)?0:c.at-anchor));
 for(let n=1;n<=Math.min(8,Math.floor(remaining/MIN_BLOCK));n++){
  const interval=remaining/n;
  const rest=[...wanted];
  const sitting=field.map(p=>!m.lineup.includes(p.id));
  let cost=0,first=remaining;
  for(let turn=0;turn<n;turn++){
   if(turn){
    const order=rest.map((_,i)=>i).sort((a,b)=>Math.round(rest[a]-rest[b]));
    const bench=order.filter(i=>sitting[i]);
    const pitch=order.filter(i=>!sitting[i]).reverse();
    for(let i=0;i<Math.min(2,bench.length,pitch.length);i++){
     if(rest[pitch[i]]-rest[bench[i]]<1)break;
     first=Math.min(first,turn*interval);
     sitting[bench[i]]=false;sitting[pitch[i]]=true;
     cost+=1;
    }
   }
   for(let i=0;i<sitting.length;i++)if(sitting[i])rest[i]-=interval;
  }
  // Avoid an extra stoppage to gain only a few seconds.
  cost+=rest.reduce((sum,t)=>sum+(t/MINUTE)**2,0)+6*n;
  if(cost<best){best=cost;next=first;}
 }
 return next;
}

// Rotate one or two substitutes together. Seven players need seven blocks
// (one rest each), eight need four (two rests at once), nine need six
// (two blocks of rest each). Anchor to completed changes, never the moving clock.
export function nextRotation(s,c){
 const m=s.match;
 const n=c.rows.length,end=c.plannedDurationMs;
 if(n<=6||m.status==='ended'||c.remainingMs<MIN_BLOCK-MINUTE||!m.lineup[0])return null;
 const blocks=({7:7,8:4,9:6,10:5})[n]||Math.ceil(n/2);
 const attendance=m.availability?.at(-1)?.at||0;
 const anchor=Math.max(c.lastSwap,attendance);
 const remaining=end-anchor;
 if(remaining<MIN_BLOCK)return null;
 const count=Math.max(1,Math.min(Math.floor(remaining/MIN_BLOCK),Math.round(remaining*blocks/end)));
 let due=anchor+remaining/count;
 const afterBreak=m.half===2&&anchor>=m.halfStartedAt&&!c.changeDue;
 if(afterBreak||attendance&&anchor===attendance){
  const baseline=anchor===c.at?c:rotationContext({players:s.players,match:{...m,elapsed:anchor,startedAt:null}},0);
  if(afterBreak)due=anchor+fitSecondHalf(m,baseline,anchor);
  // Someone joining must not reset the waiting time of the existing bench.
  if(attendance===anchor)for(const r of baseline.rows){
   if(!m.lineup.includes(r.id))due=Math.min(due,anchor+r.rest);
  }
 }
 const delayed=m.swapSnoozeAt?m.swapSnoozeAt+2*MINUTE:0;
 const next=Math.max(delayed,due,c.lastSwap+MIN_BLOCK);
 // Test the scheduled time, not the next clock tick: a 45:00 reminder
 // should still be actionable when the screen refreshes at 45:00.500.
 return next<=end-MIN_BLOCK+1?next:null;
}
