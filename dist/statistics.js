import {linkedReferees} from './referee.js';
import {elapsed} from './model.js';
import {lineMinutes} from './positions.js';

const emptyLines=()=>({keeper:0,defence:0,midfield:0,attack:0});

// Keep archive order (also for matches without a date). Corrections to the
// most recently finished match take precedence over its saved copy.
function finishedGames(s){
 const games=new Map(s.history.filter(h=>h.match.status==='ended').map(h=>[h.match.id,h]));
 if(s.match.status==='ended')games.set(s.match.id,{match:s.match,players:games.get(s.match.id)?.players||s.players});
 return [...games.values()];
}

// Kick-off is stored as a local datetime. Avoid moving a game to another
// season on a device with a different time zone.
export function seasonKey({date}){
 const parts=/^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(date);
 if(!parts||!Number.isFinite(Date.parse(date)))return 'undated';
 const [,year,month,day]=parts.map(Number);
 if(day>new Date(Date.UTC(year,month,0)).getUTCDate())return 'undated';
 return month>=7?year:year-1;
}

export function seasons(s){
 const keys=new Set(finishedGames(s).map(h=>seasonKey(h.match)));
 for(const m of linkedReferees(s))keys.add(seasonKey(m));
 const undated=keys.delete('undated');
 const years=[...keys].sort((a,b)=>b-a);
 if(undated)years.push('undated');
 return years;
}

function gameStatistics({match:m,players}){
 const byLine=lineMinutes(m),goals=new Map(),first=new Map(),changes=m.availability||[];
 for(const e of m.events){
  if(e.type==='goal'&&e.side==='us'&&e.scorerId)goals.set(e.scorerId,(goals.get(e.scorerId)||0)+1);
 }
 for(const e of changes)if(!first.has(e.id))first.set(e.id,e);

 const games=new Map(),present=new Set();
 for(const p of players){
  const lines=byLine[p.id]||emptyLines(),minutes=Object.values(lines).reduce((sum,time)=>sum+time,0);
  // Snapshots record whether someone was ever present. The first change
  // tells us if they were already available at kick-off. Blank legacy
  // records without evidence of participation remain unknown, not absent.
  const started=m.initialLineup.includes(p.id);
  const seen=first.has(p.id)||!!byLine[p.id]||started||m.lineup.includes(p.id);
  const attended=seen?true:p.present??null;
  const eligibleStart=attended===true&&!first.get(p.id)?.present;
  if(eligibleStart)present.add(p.id);
  games.set(p.id,{id:m.id,date:m.date,opponent:m.opponent,home:m.home,attended,played:minutes>0,
   started,minutes,available:0,target:0,eligibleStart,lines,goals:goals.get(p.id)||0});
 }
 // Split the six places between those available during each interval.
 // Time spent absent or injured never creates a deficit to make up later.
 const end=elapsed(m);
 let from=0;
 function until(to){
  const duration=to-from;
  if(duration>0&&present.size){
   const share=duration*Math.min(1,6/present.size);
   for(const id of present){
    const game=games.get(id);
    game.available+=duration;
    game.target+=share;
   }
  }
  from=to;
 }
 for(const change of changes){
  until(Math.min(change.at,end));
  if(change.present)present.add(change.id);else present.delete(change.id);
 }
 until(end);
 return games;
}

// All durations in milliseconds. An unused substitute counts for the
// attendance-based average, but not for the number of matches played.
export function playerStatistics(s,{season}={}){
 const all=finishedGames(s),rows=new Map(),names=new Map(),linked=linkedReferees(s);
 for(const m of linked)for(const p of m.players)names.set(p.id,p.name);
 for(const h of all)for(const p of h.players)names.set(p.id,p.name);
 for(const p of s.players)names.set(p.id,p.name);
 function rowFor(id){
  if(!rows.has(id))rows.set(id,{id,name:names.get(id),total:0,matches:0,last:null,average:0,played:0,
   missed:0,starts:0,keeperMatches:0,goals:0,refereeGoals:0,lines:emptyLines(),games:[]});
  return rows.get(id);
 }
 for(const p of s.players)rowFor(p.id);
 const selected=season==null?all:all.filter(h=>seasonKey(h.match)===season);
 for(const h of selected){
  for(const [id,game] of gameStatistics(h)){
   const row=rowFor(id);
   row.games.push(game);
   row.total+=game.minutes;
   if(game.attended)row.matches++;
   if(game.attended===false)row.missed++;
   if(game.played)row.played++;
   if(game.started)row.starts++;
   if(game.lines.keeper>0)row.keeperMatches++;
   if(h===selected.at(-1)&&game.attended)row.last=game.minutes;
   row.goals+=game.goals;
   for(const line of Object.keys(row.lines))row.lines[line]+=game.lines[line];
  }
 }
 // Only goals cross over. In particular these games must not enter the
 // attendance, formation, starting-lineup or playing-time samples.
 for(const m of linked){
  if(season!=null&&seasonKey(m)!==season)continue;
  for(const g of m.goals)if(g.side===m.teamSide&&g.scorerId){
   const row=rowFor(g.scorerId);
   row.goals++;
   row.refereeGoals++;
  }
 }
 for(const row of rows.values())if(row.matches)row.average=row.total/row.matches;
 return [...rows.values()].sort((a,b)=>a.total-b.total||a.name.localeCompare(b.name,'nl')||a.id.localeCompare(b.id));
}
