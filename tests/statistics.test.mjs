import test from 'node:test';
import assert from 'node:assert/strict';
import {freshState,freshMatch,setLineup,setFormation,start,pause,changeAvailability,validateState,deleteHistory} from '../dist/model.js';
import {playerStatistics,seasons,seasonKey} from '../dist/statistics.js';

const min=60000;
const find=(rows,id)=>rows.find(p=>p.id===id);
function fixture(){
 const s=freshState();
 s.players=[...'abcdefgh'].map(id=>({id,name:id.toUpperCase(),present:true}));
 return s;
}
function begin(s,date='2026-09-10T09:00'){
 s.match=freshMatch();
 s.match.date=date;
 s.match.opponent='Team B';
 setLineup(s.match,[...'abcdef']);
 start(s.match,0);
 return s.match;
}
function finish(s){
 pause(s.match,50*min);
 s.match.status='ended';
 s.undoHistory=[];
 const players=s.players.map(({id,name,present})=>({id,name,present:present||s.match.availability.some(e=>e.id===id)}));
 s.history.push({match:structuredClone(s.match),players});
 validateState(s);
}

test('juli start een nieuw seizoen, inclusief ongedateerde historie als aparte selectie',()=>{
 const s=fixture();
 for(const date of ['2026-06-30T23:59','2026-07-01T00:00','2027-01-02','']){
  begin(s,date);finish(s);
 }
 begin(s,'2028-07-03');
 assert.deepEqual(seasons(s),[2026,2025,'undated']);
 assert.equal(seasonKey({date:'2026-02-30'}),'undated');
 assert.equal(seasonKey({date:'onbekend'}),'undated');
 const a=filter=>find(playerStatistics(s,filter),'a');
 assert.equal(a().total,200*min);
 assert.deepEqual(a({season:2026}).games.map(g=>g.date),['2026-07-01T00:00','2027-01-02']);
 assert.equal(a({season:2025}).total,50*min);
 assert.equal(a({season:'undated'}).total,50*min);
});

test('telt basis, keeper en linies op werkelijke tijd, ook bij meerdere keeperwissels en een andere formatie',()=>{
 const s=fixture(),m=begin(s);
 setFormation(m,'1-2-1-2',10*min);
 setLineup(m,[...'ebcdaf'],20*min);
 setLineup(m,[...'abcdef'],30*min);
 setLineup(m,[...'abcdeg'],40*min);
 finish(s);
 const before=structuredClone(s),rows=playerStatistics(s);
 assert.deepEqual(s,before);
 assert.equal(find(rows,'a').keeperMatches,1);
 assert.equal(find(rows,'a').lines.keeper,40*min);
 const e=find(rows,'e');
 assert.deepEqual(e.lines,{keeper:10*min,defence:0,midfield:10*min,attack:30*min});
 assert.equal(e.total,50*min);
 assert.equal(e.keeperMatches,1);
 assert.equal(e.starts,1);
 const g=find(rows,'g');
 assert.equal(g.played,1);
 assert.equal(g.starts,0);
 assert.equal(g.last,10*min);
 assert.equal(g.games[0].target,37.5*min);
});

test('aanwezig op bank, expliciet afwezig, oude onbekende aanwezigheid en pas later in team zijn verschillend',()=>{
 const s=fixture();
 begin(s);finish(s);
 for(const p of s.history[0].players)delete p.present;
 delete s.history[0].match.availability;
 find(s.players,'g').present=false;
 begin(s);finish(s);
 find(s.players,'g').present=true;
 begin(s);finish(s);
 begin(s);setLineup(s.match,[...'abcdeg'],30*min);finish(s);
 s.match=freshMatch();
 s.players=s.players.filter(p=>p.id!=='b');
 s.players.push({id:'i',name:'I',present:true});
 const rows=playerStatistics(validateState(s)),g=find(rows,'g');
 assert.deepEqual(g.games.map(m=>m.attended),[null,false,true,true]);
 assert.equal(g.matches,2);
 assert.equal(g.missed,1);
 assert.equal(g.played,1);
 assert.equal(g.average,10*min);
 assert.equal(find(rows,'i').missed,0);
 assert.equal(find(rows,'i').games.length,0);
 assert.equal(find(rows,'b').matches,4);
 assert.equal(find(rows,'b').games[0].target,50*min);
});

test('laat arriveren, uitvallen en terugkeren tellen alleen over beschikbare speelminuten',()=>{
 const s=fixture();
 find(s.players,'h').present=false;
 begin(s);
 changeAvailability(s,'h',true,null,7*min);
 changeAvailability(s,'a',false,'g',15*min);
 changeAvailability(s,'a',true,null,22*min);
 changeAvailability(s,'b',false,'a',36*min);
 finish(s);
 const rows=playerStatistics(s),game=id=>find(rows,id).games[0];
 assert.equal(game('h').eligibleStart,false);
 assert.equal(game('h').available,43*min);
 assert.equal(game('h').target,(6+6+10.5+12)*min);
 assert.equal(game('a').eligibleStart,true);
 assert.equal(game('a').available,43*min);
 assert.equal(game('a').minutes,29*min);
 assert.equal(game('b').available,36*min);
 assert.equal(game('b').attended,true);
 assert.equal(game('b').target,(6+6+6+10.5)*min);
 assert.equal(game('g').started,false);
 assert.equal(game('g').eligibleStart,true);
 assert.equal(rows.reduce((sum,p)=>sum+p.games[0].target,0),6*50*min);
});

test('geen fictieve speeltijd bij een kleinere selectie of een bankspeler die pas bij het eindsignaal aansluit',()=>{
 const s=fixture();
 for(const p of s.players.slice(5))p.present=false;
 const m=begin(s);
 m.lineup[5]=m.initialLineup[5]=null;
 changeAvailability(s,'h',true,null,50*min);
 finish(s);
 const rows=playerStatistics(s);
 assert.equal(find(rows,'a').games[0].target,50*min);
 assert.equal(find(rows,'h').games[0].target,0);
 assert.equal(find(rows,'h').played,0);
});

test('laatste correctie en huidige naam winnen; live, verwijderde en onbekende goals worden niet meegeteld',()=>{
 const s=fixture(),m=begin(s);
 m.events.push({id:'1',type:'goal',at:min,side:'us',scorerId:'a'},
  {id:'2',type:'goal',at:min,side:'us'},{id:'3',type:'goal',at:min,side:'them'});
 assert.equal(find(playerStatistics(s),'a').goals,0);
 finish(s);
 m.events[0].scorerId='b';
 find(s.players,'b').name='Nieuwe naam';
 const rows=playerStatistics(s);
 assert.equal(find(rows,'a').goals,0);
 assert.equal(find(rows,'b').goals,1);
 assert.equal(find(rows,'b').name,'Nieuwe naam');
 assert.equal(find(rows,'b').matches,1);
 deleteHistory(s,m.id);
 assert.equal(find(playerStatistics(s),'b').goals,0);
 assert.deepEqual(seasons(s),[]);
});
