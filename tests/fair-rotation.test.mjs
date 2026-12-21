import test from 'node:test';
import assert from 'node:assert/strict';
import {freshState,setLineup,start,pause,minutes,elapsed,changeAvailability,validateState} from '../dist/model.js';
import * as coaching from '../dist/coaching.js';
const MINUTE=60000;
function team(size){
 const s=freshState();s.players='abcdefghi'.slice(0,size).split('').map(id=>({id,name:id,present:true}));
 setLineup(s.match,'abcdef'.split(''));start(s.match,0);return s;
}
function simulate(size,{pauseAt=null,postpone=false,keeperId=null}={}){
 const s=team(size),times=[];let wall=0,offset=0,halfChanged=false,paused=false;
 for(let steps=0;steps<100;steps++){
  const plan=coaching.playingTimePlan(s,{now:wall}),at=elapsed(s.match,wall);
  if(at>=50*MINUTE-1)break;
  let next=Math.min(plan.nextSwapAtMs??50*MINUTE,halfChanged?50*MINUTE:25*MINUTE,50*MINUTE);
  if(!paused&&pauseAt!==null)next=Math.min(next,pauseAt*MINUTE);
  assert.ok(next>=at,'advice cannot move the match clock backwards');
  wall=next+offset;
  if(postpone&&next===plan.nextSwapAtMs){
   s.match.swapSnoozeAt=next;postpone=false;
   assert.equal(Math.round(coaching.playingTimePlan(s,{now:wall}).nextSwapInMs),2*MINUTE);
   continue;
  }
  if(!paused&&pauseAt!==null&&next===pauseAt*MINUTE){pause(s.match,wall);offset+=17*MINUTE;wall+=17*MINUTE;start(s.match,wall);paused=true;continue;}
  if(!halfChanged&&next===25*MINUTE){
   pause(s.match,wall);s.match.half=2;s.match.halfStartedAt=next;
   const keeper=coaching.proposeSubstitutions(s,{keeper:true,now:wall});
   if(keeperId)keeper.changes[0].inId=keeperId;
   coaching.applySubstitutionProposal(s,keeper,wall);
   assert.ok(s.match.lineup.slice(1).includes('a'));
   start(s.match,wall);halfChanged=true;
  }
  const current=coaching.playingTimePlan(s,{now:wall});
  if(current.status==='due'){
   const p=coaching.proposeSubstitutions(s,{now:wall});assert.ok(p.changes.length>0,'due advice includes an eligible substitute');assert.ok(p.changes.length<=2);
   times.push(next/MINUTE);coaching.applySubstitutionProposal(s,p,wall);
  }
  if(next===50*MINUTE)break;
 }
 wall=50*MINUTE+offset;pause(s.match,wall);
 return {s,times,totals:Object.values(minutes(s.match,wall)).map(v=>v/MINUTE)};
}
test('remaining plan reserves both keeper halves and recommends a useful match-clock time',()=>{
 const s=team(8),before=JSON.stringify(s),p=coaching.playingTimePlan(s,{now:0});
 assert.equal(p.plannedDurationMs,50*MINUTE);assert.equal(p.targetMinutes,37.5);assert.equal(p.remainingMs,50*MINUTE);
 assert.equal(p.nextSwapAtMs,12.5*MINUTE);assert.equal(p.status,'scheduled');
 assert.equal(p.keeper.nextKeeperId,'g');assert.equal(p.players.find(x=>x.id==='g').reservedKeeperMs,25*MINUTE);
 assert.equal(p.players.find(x=>x.id==='a').remainingFieldMs,12.5*MINUTE);assert.equal(JSON.stringify(s),before);
});
for(const size of [7,8,9])test(`${size} players finish close to equal time using dynamic advice and a half-time keeper change`,()=>{
 const {s,totals,times}=simulate(size);
 assert.equal(totals.length,size);assert.ok(Math.max(...totals)-Math.min(...totals)<.01,JSON.stringify({size,totals,times}));
 assert.ok(times.some(t=>t%10!==0));assert.equal(s.match.lineup[0],'g');
 assert.ok(Object.values(coaching.lineMinutes(s.match,50*MINUTE)).filter(x=>x.keeper>0).every(x=>x.keeper===25*MINUTE));
});
test('pause and resume preserve recommended match time and final fairness',()=>{
 const normal=simulate(8),paused=simulate(8,{pauseAt:18});assert.deepEqual(paused.times,normal.times);assert.deepEqual(paused.totals,normal.totals);
 const s=team(8);pause(s.match,10*MINUTE);const p=coaching.playingTimePlan(s,{now:10*MINUTE});
 assert.deepEqual(coaching.playingTimePlan(s,{now:40*MINUTE}),p);
});
test('late bench deficit makes advice due immediately and reports unreachable equality',()=>{
 const s=team(8);s.match.half=2;s.match.halfStartedAt=25*MINUTE;
 setLineup(s.match,['g','b','c','d','e','f'],25*MINUTE);
 const plan=coaching.playingTimePlan(s,{now:44*MINUTE});
 assert.equal(plan.status,'due');assert.equal(plan.nextSwapInMs,0);assert.equal(plan.equalityFeasible,false);
 const p=coaching.proposeSubstitutions(s,{now:44*MINUTE});assert.ok(p.changes.some(x=>x.inId==='h'));assert.ok(p.changes.every(x=>x.index!==0));
});
test('one minute protection delays corrective advice after a manual group swap',()=>{
 const s=team(8);const p=coaching.proposeSubstitutions(s,{now:10*MINUTE});coaching.applySubstitutionProposal(s,p,10*MINUTE);
 assert.equal(coaching.proposeSubstitutions(s,{now:10*MINUTE}).changes.length,0);
 assert.ok(coaching.playingTimePlan(s,{now:10*MINUTE}).nextSwapAtMs>=11*MINUTE);
});
test('a manually changed first-half keeper gets one remaining half reserved and a different next keeper',()=>{
 const s=team(8);setLineup(s.match,['g','b','c','d','e','f'],10*MINUTE);
 const plan=coaching.playingTimePlan(s,{now:10*MINUTE});
 assert.notEqual(plan.keeper.nextKeeperId,'g');assert.equal(plan.players.find(x=>x.id==='g').reservedKeeperMs,15*MINUTE);
 s.match.half=2;s.match.halfStartedAt=25*MINUTE;
 const p=coaching.proposeSubstitutions(s,{keeper:true,now:25*MINUTE});
 assert.equal(p.changes[0].inId,plan.keeper.nextKeeperId);
});
test('a player marked absent on the field can be replaced by a present bench player',()=>{
 const s=team(8);s.players.find(p=>p.id==='b').present=false;
 const proposal=coaching.proposeSubstitutions(s,{now:10*MINUTE});
 assert.ok(proposal.changes.some(p=>p.outId==='b'));assert.ok(proposal.changes.every(p=>s.players.find(x=>x.id===p.inId).present));
});

for(const size of [7,8,9])test(size+' spelers: één keer uitstellen geeft geen reeks minuutwissels',()=>{
 const {totals,times}=simulate(size,{postpone:true});
 assert.ok(times.length<=6);
 assert.ok(times.every((t,i)=>!i||t-times[i-1]>=5-1e-6));
 assert.ok(Math.max(...totals)-Math.min(...totals)<3);
 assert.ok(Math.abs(totals.reduce((a,b)=>a+b,0)-300)<.001);
});
test('iedere aanwezige kandidaat kan de tweede helft keepen en de eerste keeper gaat het veld in',()=>{
 for(const id of 'bcdefgh'){
  const {s,times,totals}=simulate(8,{keeperId:id});
  assert.equal(s.match.lineup[0],id);
  assert.equal(coaching.lineMinutes(s.match)[id].keeper,25*MINUTE);
  assert.ok(times.every((t,i)=>!i||t-times[i-1]>=5-1e-6));
  assert.ok(Math.min(...totals)>32);
  validateState(s);
 }
});
test('voorbeeld voor de aftrap verandert de wedstrijd niet en voorspelt de werkelijke eindminuten',()=>{
 for(const size of [7,8,9]){
  const s=team(size);s.match.status='ready';s.match.startedAt=null;
  const before=JSON.stringify(s),forecast=coaching.rotationSchedule(s,0);
  assert.equal(JSON.stringify(s),before);
  assert.ok(forecast.provisional);
  assert.equal(forecast.steps.filter(e=>e.keeper).length,1);
  const {s:played,times}=simulate(size);
  assert.deepEqual(forecast.totals,minutes(played.match));
  assert.deepEqual(forecast.steps.filter(e=>!e.keeper).map(e=>e.at/MINUTE),times);
 }
});
test('bankkeeper na iets vertraagde wissels geeft een stabiel advies en een volledig schema',()=>{
 const s=team(9),m=s.match;
 for(const now of [506000,1011000])coaching.applySubstitutionProposal(s,coaching.proposeSubstitutions(s,{now}),now);
 m.half=2;m.halfStartedAt=1500000;
 const p=coaching.proposeSubstitutions(s,{keeper:true,now:1500000});p.changes[0].inId='c';
 coaching.applySubstitutionProposal(s,p,1500000);
 const plan=coaching.rotationSchedule(s,1500000);
 assert.deepEqual(plan.steps.map(step=>step.at),[2000000,2500000]);
 for(const now of [1500000,1508400,1530000,1999800])assert.equal(coaching.playingTimePlan(s,{now}).nextSwapAtMs,2000000);
 assert.ok(Math.max(...Object.values(plan.totals))-Math.min(...Object.values(plan.totals))<MINUTE);
});
test('speeltijd voor laatkomers is evenredig, uitval wist hun minuten niet',()=>{
 const s=team(8);s.players.at(-1).present=false;
 changeAvailability(s,'h',true,null,10*MINUTE);
 const plan=coaching.playingTimePlan(s,{now:10*MINUTE});
 const target=id=>plan.players.find(p=>p.id===id).targetMs;
 assert.ok(Math.abs(target('h')/target('b')-.8)<.001);
 assert.ok(plan.nextSwapInMs<5*MINUTE);
 changeAvailability(s,'b',false,'h',12*MINUTE);
 const f=coaching.rotationSchedule(s,13*MINUTE);
 assert.equal(f.totals.b,12*MINUTE);
 assert.ok(f.steps.every(step=>step.changes.every(c=>c.inId!=='b')));
 assert.equal(Math.round(Object.values(f.totals).reduce((a,b)=>a+b,0)),300*MINUTE);
});
test('een laatste wisselmoment bij 45:00 blijft zichtbaar bij een latere schermverversing',()=>{
 const s=team(9),m=s.match;
 for(const now of [500000,1000000,1500000,1800000,2100000,2400000]){
  if(now===1500000){
   m.half=2;m.halfStartedAt=now;
   const k=coaching.proposeSubstitutions(s,{keeper:true,now});k.changes[0].inId='b';
   coaching.applySubstitutionProposal(s,k,now);
  }
  coaching.applySubstitutionProposal(s,coaching.proposeSubstitutions(s,{now}),now);
 }
 assert.equal(coaching.playingTimePlan(s,{now:2699000}).nextSwapAtMs,2700000);
 assert.equal(coaching.playingTimePlan(s,{now:2700500}).status,'due');
 assert.equal(coaching.playingTimePlan(s,{now:3000000}).status,'complete');
});
