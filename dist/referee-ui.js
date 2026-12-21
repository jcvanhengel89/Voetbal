import {refereeTeam,linkedReferees} from './referee.js';
import {esc,clock,initials} from './format.js';

export function refereeScorerLabel(m,g){
 if(g.scorerId)return m.players.find(p=>p.id===g.scorerId)?.name||'Maker onbekend';
 return !g.scorer?'Maker onbekend':/^\d+$/.test(g.scorer)?'Rugnummer '+g.scorer:g.scorer;
}
export function refereeSettingsContent(m){
 const ready=m.status==='ready';
 const team=(side,title)=>`<label id="ref-${side}" ${m.teamSide===side?'hidden':''}>${title}<input name="${side}" maxlength="80" placeholder="${side==='home'?'Thuis':'Uit'}" value="${esc(m[side])}"></label>`;
 return `<form id="ref-config-form" class="stack">
  ${ready?`<label>JO10-8 koppelen<select id="ref-link" name="teamSide">
   <option value="">Losse wedstrijd</option>
   <option value="home" ${m.teamSide==='home'?'selected':''}>JO10-8 speelt thuis</option>
   <option value="away" ${m.teamSide==='away'?'selected':''}>JO10-8 speelt uit</option>
  </select></label>
  <p class="hint">Bij koppelen bewaar je de uitslag in Historie en tellen de doelpunten mee. Speeltijd en wissels blijven buiten beschouwing.</p>`:''}
  ${team('home','Thuisteam')}${team('away','Uitteam')}
  ${ready?`<label>Aantal speelperiodes<select name="periods">${[1,2,3,4].map(n=>`<option value="${n}" ${m.periods===n?'selected':''}>${n}</option>`).join('')}</select></label>
  <label>Minuten per periode<input type="number" name="periodMinutes" min="1" max="120" value="${m.periodMinutes}" required></label>`:''}
  <button class="primary" type="submit">Opslaan</button>
 </form>`;
}

export function refereeScorerContent(m,g,fromLog,archive,players){
 const info=`<p class="hint">${esc(refereeTeam(m,g.side))} · ${clock(g.at)} · Doelpunt telt al mee.</p>`;
 const back=`<button class="wide" type="button" data-action="${fromLog?'ref-log':'close'}" data-archive="${esc(archive)}">${fromLog?'Terug':'Later invullen'}</button>`;
 if(g.side!==m.teamSide)return `<form id="ref-scorer-form" data-id="${esc(g.id)}" data-from-log="${fromLog}" data-archive="${esc(archive)}" class="stack ref-scorer-form">
  ${info}<label>Naam of rugnummer<input name="scorer" maxlength="60" autofocus placeholder="Bijv. 12 of Sam" value="${esc(g.scorer)}" autocomplete="off"></label>
  <button class="primary" type="submit">Maker opslaan</button>${back}
 </form>`;
 const options=new Map(m.players.map(p=>[p.id,p]));
 for(const p of players)options.set(p.id,p);
 const choice=`data-action="ref-assign" data-goal="${esc(g.id)}" data-from-log="${fromLog}" data-archive="${esc(archive)}"`;
 return info+`<div class="stack ref-scorer-form">
  ${[...options.values()].map(p=>`<button class="choice" ${choice} data-id="${esc(p.id)}"><span class="avatar">${esc(initials(p.name))}</span><span class="choice-info">${esc(p.name)}${g.scorerId===p.id?'<small>Huidige doelpuntenmaker</small>':''}</span></button>`).join('')||'<p class="hint">Voeg spelers toe bij Mijn team. Je kunt de maker later invullen.</p>'}
  ${g.scorerId?`<button ${choice} data-id="">Zonder doelpuntenmaker</button>`:''}
  ${back}</div>`;
}

const opponent=m=>refereeTeam(m,m.teamSide==='home'?'away':'home');
const fixture=m=>`${esc(opponent(m))} · ${m.teamSide==='home'?'Thuis':'Uit'}`;
const date=m=>new Date(m.date).toLocaleDateString('nl-NL',{day:'numeric',month:'short',year:'numeric'});
const score=m=>{
 const home=m.goals.filter(g=>g.side==='home').length;
 return home+' – '+(m.goals.length-home);
};
export function refereeLogContent(m,archive){
 return `${archive?`<p class="eyebrow">${date(m)} · Scheidsrechter</p><h3>${esc(refereeTeam(m,'home'))} ${score(m)} ${esc(refereeTeam(m,'away'))}</h3>
  <p class="hint">Alleen doelpunten tellen mee voor de statistieken.</p>`:''}
  <p class="hint">${m.goals.length?'Tik op een doelpunt om de maker aan te passen.':'Geen doelpunten.'}</p>
  ${[...m.goals].reverse().map(g=>`<button class="history-row wide ref-log-row" data-action="ref-edit-goal" data-id="${esc(g.id)}" data-archive="${esc(archive)}">
  <span><strong>${esc(refereeTeam(m,g.side))} · ${esc(refereeScorerLabel(m,g))}</strong><small class="muted block">Periode ${g.period} · ${clock(g.at)}</small></span><span aria-hidden="true">›</span>
 </button>`).join('')}
 ${archive?`<button class="wide text-button danger" data-action="ref-delete" data-archive="${esc(archive)}">Wedstrijd verwijderen</button>`:''}`;
}
export function refereeHistorySection(s){
 const games=linkedReferees(s);
 if(!games.length)return '';
 return `<section class="card"><div class="card-head"><h2>Als scheidsrechter</h2><span class="small muted">${games.length}</span></div>
 ${[...games].reverse().map(m=>`<button class="history-row history-match wide" data-action="ref-log" data-archive="${esc(m.id)}"><span>${fixture(m)}<small class="block muted">${date(m)}</small></span><strong class="history-score">${score(m)}</strong><span class="history-chevron" aria-hidden="true">›</span></button>`).join('')}</section>`;
}
