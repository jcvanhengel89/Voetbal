import test from 'node:test';
import assert from 'node:assert/strict';
import {freshState,start,pause,resetMatch} from '../dist/model.js';
import {suggestStartingLineup,applyStartingLineup} from '../dist/starting.js';
import {rotationSchedule,proposeSubstitutions,applySubstitutionProposal} from '../dist/coaching.js';
import {playerStatistics} from '../dist/statistics.js';

for(const size of [7,8,9])test(`${size} spelers: basisplaatsen en minuten blijven over 24 wedstrijden eerlijk verdeeld bij volgen van het schema`,()=>{
 const s=freshState(),games=24;
 s.players=Array.from('abcdefghi'.slice(0,size),(id,i)=>({
  id,name:id,present:true,preferredLine:['defence','attack','midfield'][i%3]
 }));
 const keeperId=s.players[0].id;
 for(let i=0;i<games;i++){
  const m=s.match;
  m.secondKeeperId=s.players[1+i%(size-1)].id;
  applyStartingLineup(s,suggestStartingLineup(s,{keeperId}));
  const plan=rotationSchedule(s,0);
  start(m,0);
  for(const {at,keeper} of plan.steps){
   if(keeper){m.half=2;m.halfStartedAt=at;}
   applySubstitutionProposal(s,proposeSubstitutions(s,{keeper,now:at}),at);
  }
  pause(m,plan.end);
  m.status='ended';
  s.history.push({match:m,players:structuredClone(s.players)});
  resetMatch(s);
 }
 const rows=playerStatistics(s);
 const starts=rows.filter(p=>p.id!==keeperId).map(p=>p.starts);
 assert.ok(Math.max(...starts)-Math.min(...starts)<=1,`Basisplaatsen veldspelers: ${starts}`);
 for(const p of rows){
  assert.ok(Math.abs(p.total-games*50*60000*6/size)<1000,`Speeltijd inclusief keepen voor ${p.id}`);
  assert.ok(p.games.every((g,i)=>!i||g.started||p.games[i-1].started),`${p.id} begon tweemaal achter elkaar op de bank`);
 }
});
