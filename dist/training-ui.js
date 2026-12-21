import {BLOCKS,defaultStart,schedule} from './training.js';
import {esc} from './format.js';

export const trainingDateLabel=t=>new Date(`${t.date}T12:00:00`).toLocaleDateString('nl-NL',{weekday:'long',day:'numeric',month:'long'});
function trainingForm(d){
 const date=d.date;
 return `<section class="card"><h2>${d?.id?'Training aanpassen':'Nieuwe training'}</h2>
  <p class="muted small">Vier vaste onderdelen, samen 70 minuten. Vul de drie oefenlinks in. Je concept wordt automatisch bewaard.</p>
  <form id="training-form" class="stack">
  <label>Trainingsdatum<input name="date" type="date" value="${esc(date)}" required></label>
  <div class="training-time-preview small muted" id="training-time-preview">${esc(d?.start??defaultStart(date))} · ${esc(d?.field??'Veld 5')}</div>
  ${BLOCKS.map((b,i)=>`<label>${b.name} · ${b.minutes} min${i===3?' (link optioneel)':''}<input name="link${i}" type="url" value="${esc(d?.links?.[i]||'')}" maxlength="2048" placeholder="https://rinus.knvb.nl/…" ${i<3?'required':''} autocapitalize="off" autocomplete="off"></label>`).join('')}
  <details><summary>Thema, begintijd of veld aanpassen</summary><div class="stack"><label>Thema (optioneel)<input name="theme" maxlength="200" value="${esc(d?.theme||'')}" placeholder="Bijvoorbeeld: aanvallen"></label><label>Begintijd<input name="start" type="time" required value="${esc(d?.start??defaultStart(date))}"></label><label>Veld<input name="field" maxlength="100" value="${esc(d?.field??'Veld 5')}"></label></div></details>
  <button class="primary" type="submit">Schema opslaan</button>
  <button type="button" data-action="cancel-training">Annuleren</button>
  </form></section>`;
}
function trainingDetail(t,canReuse){
 const blocks=schedule(t),r=t.run,b=blocks[r.index];
 const last=r.index===BLOCKS.length-1,live=r.status==='live';
 const next=last?finishButton(t,'Afronden'):`<button data-action="training-next" ${live?'':'disabled'}>Volgende</button>`;
 return `<section class="card">
  <div class="card-head"><h2>${esc(trainingDateLabel(t))}</h2><span class="pill">${r.status==='ended'?'Afgerond':'70 minuten'}</span></div>
  <p class="muted small">${t.start}–${blocks[3].end} · ${esc(t.field)}${t.theme?' · '+esc(t.theme):''}</p>
  ${r.status!=='ended'?`<div class="training-active"><p class="eyebrow">${r.status==='ready'?'Begin met':'Nu aan de beurt'}</p><h2>${b.name}</h2>
  <div class="clock" id="training-clock" role="timer" aria-label="Resterende tijd"></div>
  <p class="small muted" id="training-timer-label"></p>
  ${b.url?`<a class="button-link wide" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">Open oefening in Rinus ↗</a>`:'<p class="small muted">Partijspel naar eigen invulling.</p>'}
  <div class="row"><button class="primary" data-action="training-clock">${r.startedAt!==null?'Ⅱ Pauze':r.status==='ready'?'▶ Start training':'▶ Hervatten'}</button>${next}</div>
  ${live&&!last?finishButton(t,'Training afronden','text-button'):''}
 </div>`:'<p>Training afgerond. Bewaar hieronder wat goed ging en wat je nog wilt oefenen.</p>'}
  <ol class="training-schedule">${blocks.map((x,i)=>`<li class="${r.status!=='ready'&&r.status!=='ended'&&r.index===i?'current':''}"><span class="schedule-time">${x.start}–${x.end}</span><span><strong>${x.name}</strong><small>${x.minutes} minuten</small></span>${x.url?`<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" aria-label="${x.name} openen in Rinus">Rinus ↗</a>`:''}</li>`).join('')}</ol>
  ${r.status==='ended'?'':'<p class="hint">De timer volgt jouw start en pauzes. Je kiest zelf wanneer je doorgaat of afrondt.</p>'}
  <div class="row"><button data-action="share-training">Schema delen</button>${canReuse?'<button data-action="reuse-training">Hergebruiken</button>':''}</div>
  ${r.status==='ready'?'<button class="text-button" data-action="edit-training">Links of datum aanpassen</button>':''}
  <details><summary>Notities & materialen</summary>
  <label class="stack">Voorbereiding en terugblik<textarea data-training-notes maxlength="10000" rows="4" placeholder="Materialen, coachpunten, wat ging goed…">${esc(t.notes)}</textarea></label><p class="hint">Wordt automatisch bewaard. Je notities blijven privé bij delen en hergebruik.</p></details></section>`;
}

function finishButton(t,label,style=''){
 return `<button class="${style}" data-action="finish-training" data-id="${esc(t.id)}">${label}</button>`;
}
export function finishTrainingPrompt(t){
 return `<p>${esc(trainingDateLabel(t))} · ${BLOCKS[t.run.index].name}</p>
  <p>De timer stopt. Het schema en je notities blijven bewaard.</p>
  <div class="row"><button data-action="close">Annuleren</button>
  <button class="primary" data-action="confirm-training-finish" data-id="${esc(t.id)}">Afronden</button></div>`;
}
function activeNotice(t){
 return `<div class="reminder"><span><strong>Training ${t.run.startedAt===null?'gepauzeerd':'loopt'}</strong>
  <small class="block">${esc(trainingDateLabel(t))} · ${BLOCKS[t.run.index].name}</small></span>
  <button data-action="show-active-training">Open</button>${finishButton(t,'Afronden')}</div>`;
}
function savedTraining(t,selected){
 const label=t.run.status==='ended'?'Afgerond':t.run.status==='live'?(t.run.startedAt===null?'Gepauzeerd':'Loopt'):'Gepland';
 return `<button class="history-row wide" data-action="open-training" data-id="${esc(t.id)}" ${selected?'aria-current="true"':''}>
  <span>${esc(trainingDateLabel(t))}<small class="block muted">${esc(t.theme||'Warming-up · oefeningen · partijen')}</small></span>
  <span class="small">${label} ›</span></button>`;
}
function firstTraining(){
 return `<section class="card"><h2>Je training in vier stappen</h2>
  <p>Warming-up, twee oefeningen en afsluiten met partijen. Voeg Rinus-links toe en het schema staat klaar.</p>
  <p class="small muted">Woensdag 17.30–18.40 · vrijdag 17.45–18.55<br>Veld 5 · tijden zijn aanpasbaar</p>
  <button class="primary wide" data-action="new-training">Eerste training maken</button></section>`;
}
export function trainingScreen({trainings,trainingDraft},selected,active,preview){
 const editing=trainingDraft&&!preview;
 const action=preview?'<button data-action="return-training-draft">Terug naar concept</button>':
  !editing&&selected?'<button data-action="new-training">Nieuwe training</button>':'';
 const list=trainingDraft?'':[...trainings].sort((a,b)=>b.date.localeCompare(a.date)).map(t=>savedTraining(t,t===selected)).join('');
 return `<div class="single"><div class="heading"><h1>Training</h1>${action}</div>
  ${active&&(editing||active!==selected)?activeNotice(active):''}
  ${editing?trainingForm(trainingDraft):selected?trainingDetail(selected,!trainingDraft):firstTraining()}
  ${trainingDraft?'':`<section class="card"><h2>Bewaarde trainingen</h2>${list||'<p class="muted small">Je opgeslagen schema’s verschijnen hier.</p>'}</section>`}
  <p class="offline-note">Schema en notities blijven op dit toestel. Rinus-instructies openen met internet.</p></div>`;
}
