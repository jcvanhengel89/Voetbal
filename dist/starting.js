import {changeGame,setLineup} from './model.js';
import {playerStatistics} from './statistics.js';
import {positionLine} from './positions.js';

const MINUTE=60000, WINDOW=5;

// Compare minutes to each child's own share, not the team's raw totals.
// Starting on the bench is worth an extra chance, not guaranteed selection.
function recentForm(s){
 const history=s.history.filter(h=>h.match.status==='ended'&&h.match.elapsed>0).slice(-WINDOW);
 const recent=new Set(history.map(h=>h.match.id));
 const rows=playerStatistics(s);
 const eligible=new Map();
 for(const {games} of rows)for(const g of games){
  if(recent.has(g.id)&&g.eligibleStart&&g.available)eligible.set(g.id,(eligible.get(g.id)||0)+1);
 }
 const form=new Map();
 for(const row of rows){
  let opportunities=0,starts=0,balance=0,priority=0,benchStarts=0,streak=0;
  const lines={defence:0,midfield:0,attack:0};
  for(const g of row.games){
   if(!g.available)continue;
   if(g.eligibleStart&&!g.started)benchStarts++;
   if(!recent.has(g.id))continue;
   for(const line of Object.keys(lines))lines[line]+=g.lines[line];
   balance+=g.target-g.minutes;
   if(!g.eligibleStart)continue;
   opportunities++;
   starts+=Number(g.started);
   priority+=Math.min(1,6/eligible.get(g.id))-Number(g.started);
   streak=g.started?0:streak+1;
  }
  // A missed start and a recent bench start each weigh about six minutes.
  // Round off small sideline clock differences. Avoid a third bench start.
  const rank=Math.round(balance/MINUTE)+Math.round(600*priority)/100+6*streak;
  form.set(row.id,{id:row.id,opportunities,starts,benchStarts,streak,balance,rank,lines});
 }
 return {history,form};
}

// At most 5! assignments. Score the whole field so a flexible player
// cannot take the only available slot from someone with a preference.
function placeField(formation,lineup,players){
 const slots=[1,2,3,4,5].filter(i=>!lineup[i]);
 const choices=[...players,...Array(slots.length-players.length).fill(null)];
 let best=[...lineup],bestScore=-Infinity;
 function visit(left,score){
  if(!left.length){
   if(score>bestScore){bestScore=score;best=[...lineup];}
   return;
  }
  const i=slots[slots.length-left.length],line=positionLine(formation,i);
  for(const [j,p] of left.entries()){
   if(!p&&j!==left.indexOf(null))continue;
   lineup[i]=p?.id||null;
   let fit=0;
   if(p){
    const t=p.form.lines,field=t.defence+t.midfield+t.attack;
    fit=(p.preferredLine===line?0.5:0)-t[line]/Math.max(field,25*MINUTE);
    // Keep at least one player on each line when playing short.
    if(!lineup.some((id,k)=>id&&k!==i&&positionLine(formation,k)===line))fit+=2;
   }
   visit(left.filter((_,k)=>k!==j),score+fit);
   lineup[i]=null;
  }
 }
 visit(choices,0);
 return best;
}

function stamp(s){
 const m=s.match;
 return JSON.stringify([m.id,m.formation,m.lineup,m.secondKeeperId,
  s.players.map(p=>[p.id,p.present,p.preferredLine,p.name]),s.history.map(h=>h.match.id)]);
}

export function suggestStartingLineup(s,{keeperId,keepField}={}){
 const m=s.match;
 if(m.status!=='ready')throw Error('Alleen mogelijk vóór de aftrap.');
 const {history,form}=recentForm(s);
 const players=s.players.filter(p=>p.present).map(p=>({...p,form:form.get(p.id)}));
 const fixed=m.lineup.slice(1).filter(id=>players.some(p=>p.id===id));
 keepField??=fixed.length>0&&fixed.length<5;
 const possible=players.filter(p=>p.id!==m.secondKeeperId);
 if(!possible.some(p=>!fixed.includes(p.id)))keepField=false;
 const candidates=possible.filter(p=>!keepField||!fixed.includes(p.id));
 const allowed=id=>candidates.some(p=>p.id===id);
 const keepers=new Map();
 for(const h of [...history].reverse()){
  const id=h.match.initialLineup[0];
  if(allowed(id))keepers.set(id,(keepers.get(id)||0)+1);
 }
 const previous=[...keepers].sort((a,b)=>b[1]-a[1])[0]?.[0];
 const ranked=players.sort((a,b)=>Number(b.form.streak>=2)-Number(a.form.streak>=2)||
  b.form.rank-a.form.rank||b.form.benchStarts-a.form.benchStarts);
 const first=keeperId??[m.lineup[0],previous,...ranked.map(p=>p.id)].find(allowed);
 if(!allowed(first))throw Error('Geen eerste keeper beschikbaar. Controleer je opstelling en de keeper na rust.');
 const lineup=m.lineup.map((id,i)=>i===0?first:keepField&&fixed.includes(id)?id:null);
 const field=ranked.filter(p=>!lineup.includes(p.id)).slice(0,lineup.filter(id=>!id).length);
 return {stamp:stamp(s),lineup:placeField(m.formation,lineup,field),keepField,
  keeperOptions:candidates.map(p=>p.id),form:ranked.map(p=>p.form),sample:history.length};
}

export function applyStartingLineup(s,draft){
 const line=draft?.lineup;
 if(s.match.status!=='ready'||draft?.stamp!==stamp(s)||!Array.isArray(line)||line.length!==6||
   !line[0]||line[0]===s.match.secondKeeperId||new Set(line.filter(Boolean)).size!==Math.min(6,s.players.filter(p=>p.present).length)||
   line.some(id=>id!==null&&!s.players.some(p=>p.id===id&&p.present))){
  throw Error('De selectie of opstelling is gewijzigd. Maak een nieuw voorstel.');
 }
 changeGame(s,'basisopstelling',m=>setLineup(m,line));
}
