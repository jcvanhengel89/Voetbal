import test from 'node:test';
import assert from 'node:assert/strict';
import {freshState,topScorers,validateState,backupDue} from '../dist/model.js';
import {playerStatistics,seasons} from '../dist/statistics.js';
import {suggestStartingLineup} from '../dist/starting.js';
import {toggleRefereeClock,refereeGoal,assignRefereeScorer,finishReferee,removeRefereeGoal,restoreRefereeGoal,
 linkedReferees,newRefereeGame,deleteRefereeHistory} from '../dist/referee.js';

const at=new Date(2026,8,2,9).getTime();
function linked(side='away'){
 const s=freshState();
 s.players=Array.from('abcdefgh',id=>({id,name:id.toUpperCase(),present:true}));
 s.referee.teamSide=side;
 toggleRefereeClock(s.referee,at,s.players);
 return s;
}
function goalFor(s,id){
 const m=s.referee,g=refereeGoal(m,m.teamSide,at+1000);
 assert.ok(assignRefereeScorer(m,g.id,id));
 return g;
}

test('een gekoppelde uitwedstrijd telt live en na afronden nooit dubbel of als gespeelde tijd',()=>{
 const s=linked(),m=s.referee,before=suggestStartingLineup(s);
 const goal=goalFor(s,'g');
 refereeGoal(m,'home',at+2000).scorer='G';
 refereeGoal(m,'away',at+3000);
 assert.deepEqual(topScorers(s),{players:[{id:'g',name:'G',goals:1}],unknown:1});
 assert.ok(playerStatistics(s).every(p=>!p.goals));
 finishReferee(m,at+50000);
 assert.deepEqual(seasons(s),[2026]);
 const record=year=>playerStatistics(s,{season:year}).find(p=>p.id==='g');
 assert.equal(record(2025).goals,0);
 assert.equal(record(2026).goals,1);
 for(const p of playerStatistics(s)){
  assert.equal(p.total+p.matches+p.starts+p.played+p.missed+p.keeperMatches,0);
  assert.deepEqual(p.games,[]);
 }
 assert.deepEqual(suggestStartingLineup(s),before);
 assert.ok(backupDue(s));
 assert.ok(newRefereeGame(s));
 assert.equal(linkedReferees(s).length,1);
 assert.equal(topScorers(s).players[0].goals,1);
 assert.ok(assignRefereeScorer(s.refereeHistory[0],goal.id,'a'));
 assert.equal(topScorers(s).players[0].id,'a');
 assert.equal(record(2026).goals,0);
 assert.ok(deleteRefereeHistory(s,m.id));
 assert.deepEqual(topScorers(s),{players:[],unknown:0});
 assert.deepEqual(seasons(s),[]);
 assert.deepEqual(suggestStartingLineup(s),before);
});

test('herstel en een naamswijziging behouden de juiste speler-ID in een gekoppelde thuiswedstrijd',()=>{
 const s=linked('home'),m=s.referee;
 goalFor(s,'h');finishReferee(m,at+2000);
 assert.equal(removeRefereeGoal(m,'home'),false);
 assert.equal(removeRefereeGoal(m,'home',m),true);
 assert.equal(topScorers(s).players.length,0);
 const restored=validateState(structuredClone(s));
 restored.players[7].name='Nieuwe naam';
 assert.ok(restoreRefereeGoal(restored.referee,restored.referee));
 assert.equal(topScorers(restored).players[0].name,'Nieuwe naam');
 restored.players.pop();
 assert.deepEqual(topScorers(restored).players,[{id:'h',name:'H',goals:1}]);
 assert.ok(deleteRefereeHistory(restored,m.id));
 assert.equal(restored.referee.status,'ready');
 assert.deepEqual(topScorers(restored).players,[]);
});

test('oude losse wedstrijden blijven los, ongeldige koppelingen in een back-up worden afgewezen',()=>{
 const old=freshState();delete old.refereeHistory;delete old.backupReferees;
 toggleRefereeClock(old.referee,at);refereeGoal(old.referee,'home',at).scorer='G';
 finishReferee(old.referee,at+100);
 assert.deepEqual(topScorers(validateState(old)),{players:[],unknown:0});
 assert.ok(newRefereeGame(old));assert.deepEqual(old.refereeHistory,[]);
 const s=linked();goalFor(s,'b');finishReferee(s.referee,at+2000);
 for(const change of [
  m=>m.teamSide='bad',m=>m.players.splice(1,1),
  m=>m.goals[0].scorerId='unknown',m=>m.goals[0].side='home',m=>m.players.push(m.players[1])
 ]){
  const copy=structuredClone(s);change(copy.referee);assert.throws(()=>validateState(copy));
 }
 s.refereeHistory.push(structuredClone(s.referee));
 assert.throws(()=>validateState(s));
});
