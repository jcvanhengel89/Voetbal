import {elapsed} from './model.js';
import {refereeElapsed} from './referee.js';
import {BLOCKS,trainingElapsed} from './training.js';

// A period ending is a reminder, never a command to stop the clock.
export function timeSignals(s,now=Date.now()){
 const result={},m=s.match,r=s.referee,t=s.trainings.find(x=>x.run.status==='live');
 if(m.status==='live'){
  result.match={key:m.id+':'+m.half,running:m.startedAt!==null,
   due:elapsed(m,now)-m.halfStartedAt>=m.halfMinutes*60000,
   label:m.half===1?'Tijd voor rust':'Tijd voor het eindsignaal'};
 }
 if(r.status==='live'){
  result.referee={key:(r.id||'ref')+':'+r.period,running:r.startedAt!==null,
   due:refereeElapsed(r,now)>=r.periodMinutes*60000,
   label:r.period===r.periods?'Tijd voor het eindsignaal':r.periods===2?'Tijd voor rust':`Einde periode ${r.period}`};
 }
 if(t){
  const block=BLOCKS[t.run.index];
  result.training={key:t.id+':'+t.run.index,running:t.run.startedAt!==null,
   due:trainingElapsed(t,now)>=block.minutes*60000,
   label:`${block.name} · tijd verstreken`};
 }
 return result;
}

// Signal once on crossing zero, not on initial load of an overdue match,
// redrawing the page, pausing, or resuming past the target.
export function createSignalMonitor(){
 let previous={};
 return (signals,active)=>{
  const alerts=[];
  for(const [kind,item] of Object.entries(signals)){
   if(active&&kind!==active)continue;
   const last=previous[kind];
   if(last?.key===item.key&&!last.due&&last.running&&item.due)alerts.push(item.label);
  }
  previous=signals;
  return alerts;
 };
}

// Unlock audio only from a user gesture. Browser/device restrictions must
// never block the timer or the visual signal.
export function createChime(){
 let context;
 function unlock(){
  try{
   const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
   if(!Audio)return false;
   if(!context||context.state==='closed')context=new Audio();
   if(context.state!=='running')context.resume().catch(()=>{});
   return true;
  }catch{return false;}
 }
 function play(){
  try{
   if(!context||context.state!=='running')return false;
   for(const [delay,hz] of [[0,880],[0.24,1175]]){
    const at=context.currentTime+delay,tone=context.createOscillator(),gain=context.createGain();
    tone.frequency.value=hz;
    gain.gain.setValueAtTime(0,at);
    gain.gain.linearRampToValueAtTime(0.22,at+0.02);
    gain.gain.linearRampToValueAtTime(0,at+0.19);
    tone.connect(gain);gain.connect(context.destination);
    tone.start(at);tone.stop(at+0.2);
   }
   return true;
  }catch{return false;}
 }
 async function test(){
  if(!unlock())return false;
  try{
   if(context.state!=='running')await context.resume();
   return play();
  }catch{return false;}
 }
 return {unlock,play,test};
}
