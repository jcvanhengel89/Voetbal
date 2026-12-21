import {linkedReferees} from './referee.js';
import {esc,clock} from './format.js';
import {topScorers} from './model.js';
import {playerStatistics,seasons,seasonKey} from './statistics.js';

export const parseSeason=value=>value==='undated'?value:value?Number(value):null;
const label=key=>key==null?'Alle wedstrijden':key==='undated'?'Zonder datum':`${key}/${key+1}`;
function seasonControl(keys,season,id){
 if(!keys.length)return '';
 return `<label class="formation-select season-picker">Seizoen
  <select ${id?`id="profile-season" data-id="${esc(id)}"`:'id="stats-season"'}>${[null,...keys].map(key=>
   `<option value="${key??''}" ${key===season?'selected':''}>${label(key)}</option>`).join('')}</select>
 </label>`;
}

function scorers(s,season){
 const include=m=>season==null||seasonKey(m)===season;
 const totals=topScorers(s,include);
 let rank=0;
 const list=totals.players.map((p,i)=>{
  if(i===0||totals.players[i-1].goals!==p.goals)rank=i+1;
  return `<li><span class="scorer-rank">${rank}.</span><button class="player-link player-info" data-action="player-profile" data-id="${esc(p.id)}">${esc(p.name)} <span aria-hidden="true">›</span></button><strong>${p.goals} ${p.goals===1?'goal':'goals'}</strong></li>`;
 }).join('');
 return `<section class="card"><h2>Topscorers</h2>
  ${s.match.status==='live'&&include(s.match)||s.referee?.teamSide&&s.referee.status==='live'&&include(s.referee)?'<p class="hint">Inclusief de lopende wedstrijd. De spelersoverzichten tellen die pas na het afronden mee.</p>':''}
  ${list?`<ol class="scorer-ranking">${list}</ol>`:'<p class="muted small">Nog geen doelpuntenmakers geregistreerd.</p>'}
  ${totals.unknown?`<p class="hint">Nog zonder maker: ${totals.unknown} ${totals.unknown===1?'doelpunt':'doelpunten'}. Vul de maker aan bij Wedstrijdverloop of Historie.</p>`:''}</section>`;
}

export function statisticsPanel(s,season){
 const keys=seasons(s);
 if(!keys.includes(season))season=null;
 const rows=playerStatistics(s,{season});
 const list=rows.map(p=>`<button class="history-row stat-player" data-action="player-profile" data-id="${esc(p.id)}">
  <span>${esc(p.name)}<small class="block muted">${p.matches}× aanwezig · Gemiddeld ${p.matches?clock(p.average):'—'}<br>Laatste wedstrijd: ${p.last===null?'—':clock(p.last)}</small></span>
  <strong>${clock(p.total)}</strong><span class="history-chevron" aria-hidden="true">›</span></button>`).join('');
 return `<section class="card">${seasonControl(keys,season)}<h2>Totale speeltijd</h2>
  <p class="hint">Tik op een naam voor alle cijfers. Alleen afgeronde wedstrijden, inclusief keepen (min:sec).</p>
  ${list||'<p class="muted small">Nog geen spelers of wedstrijden.</p>'}</section>${scorers(s,season)}`;
}

const lines={keeper:'Keeper',defence:'Verdediging',midfield:'Middenveld',attack:'Aanval'};
function distribution(p){
 if(!p.total)return '';
 return `<h3>Speeltijd per linie</h3>${Object.entries(lines).map(([key,title])=>{
  const share=100*p.lines[key]/p.total;
  return `<div class="line-share"><span>${title}</span><small>${Math.round(share)}%</small><strong>${clock(p.lines[key])}</strong>
   <div aria-hidden="true" class="bar"><span style="width:${share.toFixed(2)}%"></span></div></div>`;
 }).join('')}`;
}

function playerMatch(g){
 const date=seasonKey(g)==='undated'?'Geen datum':new Date(g.date).toLocaleDateString('nl-NL',{day:'numeric',month:'short',year:'numeric'});
 const role=g.attended==null?'Onbekend':!g.attended?'Afwezig':g.started?'Basis':!g.eligibleStart?'Later erbij':g.played?'Ingevallen':'Op de bank';
 const info=[date,role,g.lines.keeper>0&&'Gekeept',g.goals&&`${g.goals}× gescoord`].filter(Boolean).join(' · ');
 return `<div class="history-row"><span>${esc(g.opponent||'Tegenstander')}<small class="block muted">${info}</small></span><strong>${g.attended?clock(g.minutes):'—'}</strong></div>`;
}

export function playerProfile(s,id,season){
 const keys=seasons(s);
 if(!keys.includes(season))season=null;
 const p=playerStatistics(s,{season}).find(row=>row.id===id);
 const name=p?.name??s.history.flatMap(h=>h.players).findLast(x=>x.id===id)?.name??
  linkedReferees(s,true).flatMap(m=>m.players).findLast(x=>x.id===id)?.name;
 if(!name)return null;
 const picker=seasonControl(keys,season,id);
 if(!p?.games.length&&!p?.goals)return {name,html:picker+'<p class="muted">Geen afgeronde wedstrijden voor deze speler in dit overzicht.</p>'};
 const counts=[['Gespeeld',p.played],['Gemist',p.missed],['Basisplaatsen',p.starts],['Gekeept',p.keeperMatches],['Doelpunten',p.goals],['Aanwezig',p.matches]];
 const unknown=p.games.some(g=>g.attended===null);
 return {name,html:`${picker}<div class="profile">
  <dl class="profile-time"><div><dt>Totale speeltijd</dt><dd>${clock(p.total)}</dd></div><div><dt>Gemiddeld</dt><dd>${p.matches?clock(p.average):'—'}</dd></div></dl>
  <p class="hint">Min:sec, inclusief keepen. Het gemiddelde telt alle afgeronde wedstrijden waarin de speler aanwezig was.</p>
  <dl class="profile-counts">${counts.map(([title,value])=>`<div><dt>${title}</dt><dd>${value}</dd></div>`).join('')}</dl>
  ${p.refereeGoals?`<p class="hint">${p.refereeGoals} ${p.refereeGoals===1?'doelpunt komt':'doelpunten komen'} uit de scheidsrechtersstand. Die wedstrijden tellen alleen mee voor doelpunten.</p>`:''}
  ${distribution(p)}
  ${p.games.length?`<details><summary>Wedstrijden (${p.games.length})</summary>${[...p.games].reverse().map(playerMatch).join('')}</details>`:''}
  <p class="hint">Gemist = afwezig. Gekeept telt één keer per wedstrijd.${unknown?' Wedstrijden zonder bekende aanwezigheid tellen niet mee als gemist.':''}</p>
 </div>`};
}
