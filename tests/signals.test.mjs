import test from 'node:test';
import assert from 'node:assert/strict';
import {freshState,start,pause} from '../dist/model.js';
import {createTraining,startTraining,nextBlock} from '../dist/training.js';
import {toggleRefereeClock,nextRefereePeriod,finishReferee} from '../dist/referee.js';
import {createSignalMonitor,timeSignals} from '../dist/signals.js';

test('eenmaal rust en eindsignaal, geen inhaalsignaal op herladen of hervatten na de richttijd',()=>{
 const s=freshState(),m=s.match,monitor=createSignalMonitor();
 m.halfMinutes=1;
 const check=t=>monitor(timeSignals(s,t));
 start(m,0);assert.deepEqual(check(0),[]);
 pause(m,30000);check(30000);
 assert.deepEqual(check(80000),[]);
 start(m,80000);check(80000);
 assert.deepEqual(check(109999),[]);
 assert.deepEqual(check(110000),['Tijd voor rust']);
 pause(m,115000);check(115000);
 assert.deepEqual(createSignalMonitor()(timeSignals(s,115000)),[]);
 start(m,120000);assert.deepEqual(check(120000),[]);
 pause(m,125000);m.half=2;m.halfStartedAt=m.elapsed;
 start(m,130000);check(130000);
 assert.deepEqual(check(189999),[]);
 assert.deepEqual(check(190100),['Tijd voor het eindsignaal']);
 assert.deepEqual(check(190200),[]);
 assert.equal(m.startedAt,130000);
});

test('alle vier de trainingsblokken hebben een eigen signaal en gaan nooit vanzelf door',()=>{
 const s=freshState(),monitor=createSignalMonitor();
 const t=createTraining({links:[1,2,3].map(n=>'https://rinus.knvb.nl/exercise/id/'+n).concat('')});
 s.trainings=[t];
 let now=0;
 startTraining(t,now);
 for(const [index,minutes] of [10,15,15,30].entries()){
  assert.deepEqual(monitor(timeSignals(s,now)),[]);
  now+=minutes*60000;
  assert.equal(monitor(timeSignals(s,now)).length,1);
  assert.deepEqual(monitor(timeSignals(s,now+1)),[]);
  assert.equal(t.run.index,index);
  nextBlock(t,++now);
 }
 assert.equal(timeSignals(s,now).training,undefined);
});

test('elke scheidsrechtersperiode geeft één melding, de laatste het eindsignaal',()=>{
 const s=freshState(),r=s.referee,monitor=createSignalMonitor();
 r.periods=3;r.periodMinutes=10;
 for(let i=1;i<=3;i++){
  const now=i*900000;
  toggleRefereeClock(r,now);
  assert.deepEqual(monitor(timeSignals(s,now)),[]);
  assert.deepEqual(monitor(timeSignals(s,now+600500)),[i===3?'Tijd voor het eindsignaal':'Einde periode '+i]);
  assert.equal(r.startedAt,now);
  if(i<3)nextRefereePeriod(r);
  else finishReferee(r,now+600500);
 }
 assert.deepEqual(monitor(timeSignals(s,3301000)),[]);
});

test('een andere wedstrijdklok geeft geen vals rustsignaal tijdens het fluiten',()=>{
 const s=freshState(),monitor=createSignalMonitor();
 s.match.halfMinutes=1;s.referee.periodMinutes=2;
 start(s.match,0);toggleRefereeClock(s.referee,0);
 monitor(timeSignals(s,0),'referee');
 assert.deepEqual(monitor(timeSignals(s,60000),'referee'),[]);
 assert.deepEqual(monitor(timeSignals(s,60001),'match'),[]);
 assert.deepEqual(monitor(timeSignals(s,120000),'referee'),['Tijd voor rust']);
});
