import test from 'node:test';
import assert from 'node:assert/strict';
import {freshState,start,pause,setLineup,minutes,changeAvailability,changeGame,validateState,undoGame} from '../dist/model.js';
import {playingTimePlan,proposeSubstitutions,applySubstitutionProposal,rotationSchedule,needsKeeperChange} from '../dist/coaching.js';
import {playerStatistics} from '../dist/statistics.js';

const min=60000;
const reload=s=>validateState(JSON.parse(JSON.stringify(s)));
function kickOff(){
 const s=freshState();
 s.players=Array.from('abcdefgh',id=>({id,name:id,present:true}));
 setLineup(s.match,[...'abcdef']);
 s.match.secondKeeperId='g';
 start(s.match,0);
 return s;
}
function swap(s,now,keeper){
 const proposal=proposeSubstitutions(s,{now,keeper:!!keeper});
 if(keeper)proposal.changes[0].inId=keeper;
 applySubstitutionProposal(s,proposal,now);
}
function secondHalf(s,keeper,offset=0){
 pause(s.match,25*min+offset);
 changeGame(s,'tweede helft',m=>{m.half=2;m.halfStartedAt=m.elapsed;});
 assert.ok(needsKeeperChange(s.match));
 swap(s,25*min+offset,keeper);
 assert.ok(s.match.lineup.slice(1).includes('a'));
 start(s.match,25*min+offset);
}
function finish(s,at,offset=0){
 const preview=rotationSchedule(s,at+offset);
 for(const step of preview.steps){
  assert.ok(!step.keeper,'geen extra keeperwissel na een bewuste keuze');
  const now=step.at+offset;
  assert.equal(playingTimePlan(s,{now}).status,'due');
  swap(s,now);
 }
 pause(s.match,50*min+offset);
 s.match.status='ended';
 assert.deepEqual(minutes(s.match),preview.totals);
 const rows=playerStatistics(reload(s));
 assert.equal(Math.round(rows.reduce((total,row)=>total+row.total,0)),300*min);
 return Object.fromEntries(rows.map(row=>[row.id,row]));
}

test('uitstel, pauze, uitval van de geplande keeper en een andere bankkeeper na rust',()=>{
 let s=kickOff();
 const due=playingTimePlan(s,{now:0}).nextSwapAtMs;
 s.match.swapSnoozeAt=due;
 pause(s.match,due+30000);
 const offset=4*min;
 s=reload(s);
 start(s.match,due+30000+offset);
 assert.equal(playingTimePlan(s,{now:due+30000+offset}).nextSwapInMs,90000);
 const late=due+2*min+7000;
 swap(s,late+offset);
 assert.ok(s.match.lineup.includes('g'));
 const bench=()=>s.players.find(p=>p.present&&!s.match.lineup.includes(p.id)).id;
 changeAvailability(s,'g',false,bench(),16*min+offset);
 s=reload(s);
 assert.equal(s.match.secondKeeperId,null);
 const next=playingTimePlan(s,{now:16*min+offset}).nextSwapAtMs;
 assert.ok(next>=21*min&&next<25*min);
 swap(s,next+offset);
 const replacement=bench();
 secondHalf(s,replacement,offset);
 s=reload(s);
 assert.equal(s.match.lineup[0],replacement);
 changeAvailability(s,'g',true,null,29*min+offset);
 assert.equal(minutes(s.match,29*min+offset).g,16*min-late);
 const rows=finish(s,29*min,offset);
 assert.equal(rows[replacement].lines.keeper,25*min);
 assert.equal(rows.g.keeperMatches,0);
 assert.equal(rows.g.games[0].available,37*min);
 assert.ok(rows.g.total>16*min-late,'de teruggekeerde speler speelt weer mee');
});

test('na uitval van de tweede keeper mag de eerste opnieuw keepen zonder nieuwe loting',()=>{
 let s=kickOff();
 swap(s,12.5*min);
 secondHalf(s,'g');
 swap(s,25*min);
 swap(s,37.5*min);
 assert.ok(!s.match.lineup.includes('a'));
 changeAvailability(s,'g',false,null,39*min);
 assert.ok(needsKeeperChange(s.match),'zonder keeper blijft de keuze open');
 undoGame(s);
 changeAvailability(s,'g',false,'a',39*min);
 s=reload(s);
 assert.equal(needsKeeperChange(s.match),false);
 const rows=finish(s,39*min);
 assert.equal(rows.a.lines.keeper,36*min);
 assert.equal(rows.g.lines.keeper,14*min);
 assert.equal(rows.g.total,26.5*min);
});
