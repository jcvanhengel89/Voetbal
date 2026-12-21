import test from 'node:test';
import assert from 'node:assert/strict';
import {freshState,freshMatch,setLineup,setFormation,start,undoGame,validateState} from '../dist/model.js';
import {suggestStartingLineup,applyStartingLineup} from '../dist/starting.js';
const min=60000;
function team(){
 const s=freshState();
 s.players=Array.from('abcdefgh',id=>({id,name:id.toUpperCase(),present:true}));
 return s;
}
function past(s,ids='abcdef',absent=''){
 const match=freshMatch();
 setLineup(match,[...ids]);
 match.elapsed=50*min;match.status='ended';
 s.history.push({match,players:s.players.map(p=>({...p,present:!absent.includes(p.id)}))});
 return match;
}

test('een eerder wisselkind start; gemiste wedstrijden leveren geen kunstmatig tekort op',()=>{
 const s=team();
 past(s,'abcdef','h');
 const m=past(s,'abcdef','h');
 setLineup(s.match,['a',null,null,null,null,null]);
 s.players[5].preferredLine='attack';
 const proposal=suggestStartingLineup(s);
 assert.ok(proposal.lineup.includes('g'));
 const absent=proposal.form.find(p=>p.id==='h');
 assert.equal(absent.opportunities,0);
 assert.equal(absent.balance,0);
 assert.equal(absent.streak,0);
 assert.equal(proposal.form.find(p=>p.id==='g').streak,2);
 // A substitute remains behind a lower-minute starter if he played much longer.
 s.history.shift();
 m.events=[{id:'sub',type:'lineup',at:2*min,before:[...m.lineup],lineup:[...'abcdeg']}];
 m.lineup=[...'abcdeg'];
 const next=suggestStartingLineup(s);
 assert.ok(next.lineup.includes('f'));
 assert.ok(next.form.findIndex(p=>p.id==='f')<next.form.findIndex(p=>p.id==='g'));
 validateState(s);
});

test('gebruikelijke eerste keeper na een invalbeurt, eigen keuze en reservering na rust gaan voor',()=>{
 const s=team();
 past(s);past(s);past(s,'gbcdef','a');
 assert.equal(suggestStartingLineup(s).lineup[0],'a');
 s.match.secondKeeperId='a';
 assert.equal(suggestStartingLineup(s).lineup[0],'g');
 setLineup(s.match,['b',null,null,null,null,null]);
 const d=suggestStartingLineup(s);
 assert.equal(d.lineup[0],'b');
 assert.ok(!d.keeperOptions.includes('a'));
 assert.throws(()=>suggestStartingLineup(s,{keeperId:'a'}));
 applyStartingLineup(s,d);
 assert.equal(s.match.secondKeeperId,'a');
 validateState(s);
});

test('voorkeur verdeelt de gekozen spelers over beide formaties, ook bij minder dan zes aanwezigen',()=>{
 const s=team();
 s.players[1].preferredLine='attack';s.players[2].preferredLine='attack';
 s.players[5].preferredLine='defence';
 s.players[6].present=s.players[7].present=false;
 const first=suggestStartingLineup(s);
 assert.ok(['b','c'].includes(first.lineup[5]));
 assert.ok(first.lineup.slice(1,3).includes('f'));
 setFormation(s.match,'1-2-1-2');
 assert.deepEqual(suggestStartingLineup(s).lineup.slice(4).sort(),['b','c']);
 s.players[4].present=s.players[3].present=false;
 const short=suggestStartingLineup(s);
 assert.equal(short.lineup.filter(Boolean).length,4);
 assert.ok(short.lineup[3]&&short.lineup.slice(4).some(Boolean));
 assert.deepEqual(short.lineup.filter(Boolean).sort(),['a','b','c','f']);
 applyStartingLineup(s,short);
 validateState(s);
});

test('zelf ingevulde posities blijven staan; bevestigen en herstellen zijn elk één stap',()=>{
 const s=team();past(s);
 setLineup(s.match,['a','e',null,null,null,'b']);
 const before=structuredClone(s);
 const draft=suggestStartingLineup(s);
 assert.deepEqual(s,before);
 assert.equal(draft.lineup[1],'e');
 assert.equal(draft.lineup[5],'b');
 applyStartingLineup(s,draft);
 assert.deepEqual(s.match.initialLineup,draft.lineup);
 assert.deepEqual(s.match.events,[]);
 assert.equal(s.undoHistory.length,1);
 undoGame(s);
 assert.deepEqual(s,before);
});

test('verouderde voorstellen na andere bezetting, aftrap of gewijzigde formatie worden niet opgeslagen',()=>{
 for(const change of [s=>s.players[1].present=false,s=>setFormation(s.match,'1-2-1-2'),s=>start(s.match),s=>s.match.secondKeeperId='a']){
  const s=team(),draft=suggestStartingLineup(s);
  change(s);
  const before=structuredClone(s);
  assert.throws(()=>applyStartingLineup(s,draft));
  assert.deepEqual(s,before);
 }
});
