import {clock,initials,esc} from './format.js';
import {suggestStartingLineup,applyStartingLineup} from './starting.js';
import {statisticsPanel,playerProfile,parseSeason} from './profiles.js';
import {freshReferee,refereeElapsed,refereeTeam,validateReferee,pauseReferee,toggleRefereeClock,nextRefereePeriod,finishReferee,refereeGoal,removeRefereeGoal,restoreRefereeGoal,scoreEditable} from './referee.js';
import {PREFERRED_LINES,playingTimePlan,proposeSubstitutions,applySubstitutionProposal,needsKeeperChange,keeperLineup,rotationSchedule} from './coaching.js';
import {createPersistence} from './persistence.js';
import {BLOCKS,defaultStart,createTraining,schedule,trainingElapsed,startTraining,pauseTraining,finishTraining,nextBlock,trainingText,makeTrainingDraft} from './training.js';
import {freshState,uid,elapsed,score,matchSides,minutes,start,pause,setLineup,setFormation,positionNames,FORMATIONS,normalizeTeamUrl,undo,validateState,removeGoal,matchSummary,changeGame,undoGame,reminders,backupDue,deleteHistory,changeAvailability,resetMatch} from './model.js';
const APP_VERSION='1.11.0';
const KEY='zijlijn-v1', $=s=>document.querySelector(s), app=$('#app'), dialog=$('#dialog');
let state=freshState(), storageError='', tab=location.hash.slice(1)||'wedstrijd', toastTimer, wakeLock=null, wakePending=false, presentationOpen=false, presentationFullscreen=false;
let swRegistration, waitingWorker, updateCheck='Nog niet gecontroleerd', latestVersion='', lastUpdateCheck=0, checkingUpdate=false;
const persistence=createPersistence(()=>localStorage,KEY);
state=persistence.load(state,validateState);storageError=persistence.error;
const name=id=>state.players.find(p=>p.id===id)?.name||'Lege plek';
const present=()=>state.players.filter(p=>p.present);
const bench=()=>{const t=minutes(state.match);return present().filter(p=>!state.match.lineup.includes(p.id)).sort((a,b)=>(t[a.id]||0)-(t[b.id]||0)||a.name.localeCompare(b.name,'nl'));};
const dateLabel=m=>m.date?new Date(m.date).toLocaleString('nl-NL',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'Nog geen aftraptijd';
function toast(s){$('#toast').textContent=storageError||s;$('#toast').style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').style.display='none',4000);}
function storageNotice(){return storageError?`<div class="warning" role="alert"><span>${esc(storageError)}</span>${persistence.canRetry?'<button data-action="retry-save">Opnieuw opslaan</button>':'<button data-action="settings">Herstelbestand & back-up</button>'}</div>`:'';}
function save(){const before=storageError,success=persistence.save(state);storageError=persistence.error;if(storageError!==before){const host=$('#storage-status');if(host)host.innerHTML=storageNotice();if(storageError)toast(storageError);else $('#toast').style.display='none';}return success;}
function update(){save();render();}
function modal(title,html){$('#dialog-content').innerHTML=`<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button class="close" data-action="close" aria-label="Sluiten">×</button></div>${html}`;if(!dialog.open)dialog.showModal();}
function confirmAction(title,text,action,label='Bevestigen'){modal(title,`<p>${text}</p><div class="row"><button data-action="close">Annuleren</button><button class="primary" data-action="${action}">${label}</button></div>`);}
const views=['wedstrijd','opstelling','training','team','scheidsrechter'];
// A correction belongs to this screen and the current match object only.
// Reloading, replacing a match or leaving the screen locks the result again.
let scoreCorrection=null;
function correctionButton(m){
 if(scoreCorrection===m)return '<button class="primary" data-action="lock-score">Klaar</button>';
 return `<button class="${m===state.match?'ghost':''}" data-action="correct-score">Corrigeren</button>`;
}
function availableUndo(){
 const last=state.undoHistory.at(-1),m=state.match;
 if(last?.before.events&&m.status==='ended'&&!scoreEditable(m,scoreCorrection)){
  // A scorer correction may still be undone without unlocking the score.
  const before=score(last.before),after=score(m);
  if(before.us!==after.us||before.them!==after.them)return null;
 }
 return last;
}
function navigate(next){
 scoreCorrection=null;
 if(!views.includes(next))next='wedstrijd';
 tab=next;
 if(location.hash!=='#'+next)location.hash=next;
 render();
 window.scrollTo?.(0,0);
}
function render(){
 if(!views.includes(tab))tab='wedstrijd';
 const referee=tab==='scheidsrechter';
 document.documentElement.classList?.toggle('referee-mode',referee);
 document.querySelectorAll('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab===tab);b.setAttribute('aria-current',b.dataset.tab===tab?'page':'false');});
 app.innerHTML=`<div id="storage-status">${storageNotice()}</div>`+(tab==='wedstrijd'?matchView():tab==='opstelling'?lineupView():tab==='training'?trainingView():referee?refereeView():teamView());tick();
}
function refereeScorerLabel(value){
 return !value?'Maker onbekend':/^\d+$/.test(value)?'Rugnummer '+value:value;
}
function refereeView(){
 const m=state.referee,ready=m.status==='ready',ended=m.status==='ended',running=m.startedAt!==null;
 const locked=ended&&!scoreEditable(m,scoreCorrection);
 const counts={home:0,away:0};
 for(const goal of m.goals)counts[goal.side]++;
 const side=key=>{
  const label=esc(refereeTeam(m,key));
  return `<div class="ref-team"><span class="ref-side">${key==='home'?'Thuis':'Uit'}</span><strong class="ref-team-name">${m[key]?label:'&nbsp;'}</strong>
    <strong class="ref-score" aria-label="Score ${label}: ${counts[key]}">${counts[key]}</strong>
    ${locked?'':`<button class="primary ref-goal" data-action="ref-goal" data-side="${key}" aria-label="Doelpunt voor ${label}" ${ready?'disabled':''}>+ Goal</button>
    <button class="ref-minus" data-action="ref-minus" data-side="${key}" aria-label="Laatste doelpunt van ${label} verwijderen" ${counts[key]?'':'disabled'}>− Goal</button>`}</div>`;
 };
 return `<div class="single referee-screen">
  <div class="ref-header"><button class="text-button" data-action="ref-exit">‹ Wedstrijd</button><button class="text-button" data-action="ref-settings">${ready?'Instellen':'Teamnamen'}</button></div>
  <div class="heading"><h1>Scheidsrechter</h1></div>
  <section class="ref-board" aria-label="Scheidsrechtersklok en score">
   <div class="ref-timer"><span class="ref-period">${m.periods===2?`${m.period}e helft`:`Periode ${m.period} van ${m.periods}`} · ${m.periodMinutes} min</span>
    <div class="ref-clock" id="ref-clock" aria-label="Speeltijd in deze periode">00:00</div>
    <p class="ref-status" id="ref-status"></p>
    ${ended?'':`<button class="ref-clock-button" data-action="ref-clock">${ready?'Aftrap':running?'Pauze':m.elapsed?'Hervatten':'Start periode'}</button>`}
   </div>
   <div class="ref-scores">${side('home')}<span class="ref-divider" aria-hidden="true">:</span>${side('away')}</div>
  </section>
  <div class="row ref-actions">
    ${ended?correctionButton(m)+(locked?'<button data-action="ref-new">Nieuwe wedstrijd</button>':''):m.status==='live'?`${m.period<m.periods?'<button data-action="ref-next">Volgende periode</button>':''}<button data-action="ref-finish">Afronden</button>`:''}
    ${m.removedGoal&&!locked?`<button data-action="ref-undo">Herstel goal · ${esc(refereeTeam(m,m.removedGoal.goal.side))}</button>`:''}
    ${m.goals.length?`<button data-action="ref-log">Doelpunten (${m.goals.length})</button>`:''}
  </div>
  ${m.goals.length?`<p class="ref-last">Laatste goal · ${esc(refereeTeam(m,m.goals.at(-1).side))} · ${esc(refereeScorerLabel(m.goals.at(-1).scorer))}</p>`:ready?'<p class="hint">Tik op Aftrap om te beginnen. Met + Goal noteer je daarna de maker.</p>':''}
 </div>`;
}
function tickReferee(){
 const display=$('#ref-clock'),status=$('#ref-status');if(!display||!status)return;
 const m=state.referee,t=refereeElapsed(m,Date.now());
 const label=m.status==='ready'?'Voor de aftrap':m.status==='ended'?'Afgelopen':m.startedAt===null?'Gepauzeerd':'Loopt';
 const text=label+(t>=m.periodMinutes*60000&&m.status!=='ended'?' · Richttijd bereikt':'');
 const time=clock(t);
 if(display.textContent!==time)display.textContent=time;
 if(status.textContent!==text)status.textContent=text;
}
function refereeSettings(){
 const m=state.referee;
 modal('Scheidsrechterswedstrijd instellen',`<form id="ref-config-form" class="stack">
  <label>Thuisteam<input name="home" maxlength="80" placeholder="Thuis" value="${esc(m.home)}"></label>
  <label>Uitteam<input name="away" maxlength="80" placeholder="Uit" value="${esc(m.away)}"></label>
  ${m.status==='ready'? `<label>Aantal speelperiodes<select name="periods">${[1,2,3,4].map(n=>`<option value="${n}" ${m.periods===n?'selected':''}>${n}</option>`).join('')}</select></label>
  <label>Minuten per periode<input type="number" name="periodMinutes" min="1" max="120" value="${m.periodMinutes}" required></label>`:''}
  <button class="primary" type="submit">Opslaan</button>
 </form>`);
}
function saveRefereeSettings(data){
 const m=state.referee,configuration={...m,home:String(data.get('home')??'').trim(),away:String(data.get('away')??'').trim()};
 if(m.status==='ready')Object.assign(configuration,{periods:Number(data.get('periods')),periodMinutes:Number(data.get('periodMinutes'))});
 state.referee=validateReferee(configuration);dialog.close();update();
}
function refereeScorer(id,fromLog=false){
 const m=state.referee,g=m.goals.find(x=>x.id===id);if(!g)return;
 modal('Wie scoorde?',`<form id="ref-scorer-form" data-id="${esc(id)}" data-from-log="${fromLog}" class="stack ref-scorer-form">
  <p class="hint">${esc(refereeTeam(m,g.side))} · ${clock(g.at)} · Doelpunt telt al mee.</p>
  <label>Naam of rugnummer<input name="scorer" maxlength="60" autofocus placeholder="Bijv. 12 of Sam" value="${esc(g.scorer)}" autocomplete="off"></label>
  <button class="primary" type="submit">Maker opslaan</button>
  <button type="button" data-action="${fromLog?'ref-log':'close'}">${fromLog?'Terug':'Later invullen'}</button>
 </form>`);
}
function saveRefereeScorer(data,form){
 const g=state.referee.goals.find(x=>x.id===form.dataset.id);if(!g)return;
 const value=String(data.get('scorer')??'').trim();
 if(value.length>60)throw Error('Gebruik maximaal 60 tekens.');
 g.scorer=value;update();if(form.dataset.fromLog==='true')refereeLog();else dialog.close();
}
function refereeLog(){
 const m=state.referee;
 modal('Doelpunten',`<p class="hint">Tik op een doelpunt om de maker aan te passen.</p>${[...m.goals].reverse().map(g=>`<button class="history-row wide ref-log-row" data-action="ref-edit-goal" data-id="${esc(g.id)}">
  <span><strong>${esc(refereeTeam(m,g.side))} · ${esc(refereeScorerLabel(g.scorer))}</strong><small class="muted block">Periode ${g.period} · ${clock(g.at)}</small></span><span aria-hidden="true">›</span>
 </button>`).join('')}`);
}

function pitch(readOnly=false,m=state.match){
 const labels=positionNames(m), tag=readOnly?'div':'button';
 return `<div class="pitch formation-${m.formation}" aria-label="Opstelling ${m.formation}">${m.lineup.map((id,i)=>`<${tag} class="position pos-${i} ${id?'':'empty'}" ${readOnly?'':`data-action="position" data-index="${i}" ${m.status==='ended'?'disabled':''}`} aria-label="${labels[i]}: ${esc(name(id))}"><span class="shirt">${id?esc(initials(name(id))):'+'}</span><span class="position-name">${labels[i]}</span><span class="player-name">${id?esc(name(id)):readOnly?'Vrije plek':'Kies speler'}</span></${tag}>`).join('')}</div>`;
}
function formationSelect(){return `<label class="formation-select">Formatie<select id="formation" ${state.match.status==='ended'?'disabled':''}>${Object.keys(FORMATIONS).map(f=>`<option value="${f}" ${state.match.formation===f?'selected':''}>${f}</option>`).join('')}</select></label>`;}

function suggestionButtons(){
 const m=state.match,live=m.status==='live';
 if(m.status==='ended'||!state.players.length)return '';
 const choose=m.half===1&&present().length>1;
 const chosen=present().find(p=>p.id===m.secondKeeperId&&p.id!==m.lineup[0]);
 const pending=needsKeeperChange(m);
 return `<div class="row suggestion-buttons">
  ${pending?'<button data-action="suggest-keeper">Kies of loot keeper</button>':live&&bench().length?'<button data-action="suggest-subs">Wisselvoorstel</button>':''}
  ${present().length>1?'<button data-action="rotation-schedule">Wisselschema</button>':''}
 </div><div class="rotation-links">
  ${choose?`<button class="text-button" data-action="choose-keeper">Keeper na rust: ${chosen?esc(chosen.name):'nog open'} ›</button>`:''}
  ${live?'<button class="text-button" data-action="availability">Aanwezigheid ›</button>':''}
 </div>`;
}
const planClock=ms=>clock(Math.round(ms/1000)*1000);
function showRotationSchedule(){
 const m=state.match;
 if(m.status==='ended')return;
 if(!m.lineup[0]||m.lineup.filter(Boolean).length<Math.min(present().length,6)){
  modal('Wisselschema','<p>Vul eerst de keeper en de beschikbare veldposities in.</p><button class="wide primary" data-action="plan-lineup">Naar opstelling</button>');
  return;
 }
 const forecast=rotationSchedule(state),{steps,totals,start,end}=forecast;
 const who=id=>esc(name(id));
 const row=(at,html)=>`<li><time>${planClock(at)}</time><div>${html}</div></li>`;
 const rows=[row(start,`<strong>${m.status==='ready'?'Aftrap':'Nu'}</strong> · ${who(m.lineup[0])} op doel`)];
 for(const step of steps){
  if(step.keeper){
   const id=step.changes[0].inId;
   rows.push(row(step.at,`<strong>Keeper na rust</strong> · ${who(id)}${forecast.provisional?' (voorbeeld)':''}${step.bench?`<br>Uit: ${who(step.bench)}`:''}`));
  }else{
   const inNames=step.changes.map(c=>who(c.inId)).join(', ');
   const outNames=step.changes.filter(c=>c.outId).map(c=>who(c.outId)).join(', ');
   rows.push(row(step.at,`<strong>In:</strong> ${inNames}${outNames?`<br>Uit: ${outNames}`:''}`));
  }
 }
 rows.push(row(Math.max(start,end),'<strong>Eindsignaal</strong>'));
 const players=state.players.filter(p=>p.present||totals[p.id]>0);
 modal('Wisselschema',`<p class="muted small">Totale wedstrijdtijd vanaf de aftrap. Alleen bevestigde wissels tellen mee.</p>
  ${forecast.provisional?'<p class="plan-note">De tweede keeper staat nog niet vast. Dit voorbeeld verandert zodra je kiest of loot.</p>':''}
  <ol class="rotation-list">${rows.join('')}</ol>
  <h3>Verwachte speeltijd</h3>
  <p class="hint">Inclusief keepen, als je dit schema volgt.</p>
  ${players.map(p=>`<div class="history-row"><span>${esc(p.name)}${p.present?'':' · uitgevallen'}</span><strong>${planClock(totals[p.id]||0)}</strong></div>`).join('')}
  ${m.half===1||needsKeeperChange(m)?'<button class="text-button wide" data-action="choose-keeper">Keeper kiezen of loten ›</button>':''}
  <button class="wide" data-action="close">Sluiten</button>`);
 dialog.scrollTop=0;
}
function benchButtons(){const times=minutes(state.match);return bench().map(p=>`<button data-action="bench" data-id="${esc(p.id)}" ${state.match.status==='ended'?'disabled':''}><strong>${esc(p.name)}</strong><small>${clock(times[p.id]||0)} gespeeld</small></button>`).join('');}
let startingDraft=null;
function startingButton(){
 if(state.match.status!=='ready'||!present().length)return '';
 return '<button class="wide suggest-start" data-action="suggest-start">Basisopstelling voorstellen</button>';
}
function showStartingProposal(options={}){
 const m=state.match;
 if(m.status!=='ready')return;
 try{startingDraft=suggestStartingLineup(state,options);}
 catch(err){
  startingDraft=null;
  modal('Basisopstelling',`<p>${esc(err.message)}</p><button class="wide" data-action="close">Sluiten</button>`);
  return;
 }
 const d=startingDraft,line=d.lineup,labels=positionNames(m);
 const fixed=m.lineup.slice(1).filter(Boolean);
 const canKeep=fixed.length&&present().some(p=>p.id!==m.secondKeeperId&&!fixed.includes(p.id));
 const bank=present().filter(p=>!line.includes(p.id)).map(p=>esc(p.name));
 const reason=row=>{
  const i=line.indexOf(row.id);
  const position=i<0?'Bank':labels[i];
  const diff=Math.round(Math.abs(row.balance)/60000);
  const time=diff?` · ${diff} min ${row.balance>0?'onder':'boven'} richttijd`:'';
  return `<div class="history-row"><span>${esc(name(row.id))}<small class="block muted">${row.opportunities?`${row.starts} van ${row.opportunities} keer in de basis`:'Geen eerdere startkans'}${time}</small></span><strong>${position}</strong></div>`;
 };
 modal('Basisopstelling',`<label class="formation-select starting-keeper">Eerste keeper
  <select id="start-keeper">${d.keeperOptions.map(id=>`<option value="${esc(id)}" ${id===line[0]?'selected':''}>${esc(name(id))}</option>`).join('')}</select></label>
  ${canKeep?`<label class="check keep-field"><input type="checkbox" id="keep-field" ${d.keepField?'checked':''}> Ingevulde veldposities behouden</label>`:''}
  ${pitch(true,{...m,lineup:line})}
  <p class="start-bank"><strong>Bank</strong> ${bank.join(', ')||'Geen wisselspelers'}</p>
  ${m.secondKeeperId?`<p class="hint">Keeper na rust: ${esc(name(m.secondKeeperId))}</p>`:''}
  <div class="row start-actions"><button data-action="close">Annuleren</button><button class="primary" data-action="use-start">Overnemen</button></div>
  <details><summary>Waarom deze basis?</summary>
  <p class="hint">${d.sample?`De laatste ${d.sample===1?'wedstrijd':d.sample+' wedstrijden'}: wie minder speelde dan zijn aandeel of vaker op de bank begon, krijgt voorrang. De richttijd hangt af van wie er op dat moment bij was.`:'Nog geen gespeelde wedstrijden. De volgorde van de spelerslijst bepaalt voorlopig wie start.'} Bij gelijke kansen telt wie vaker op de bank begon. ${d.sample?'De app houdt je eerste keeper aan of stelt de meest gebruikte beschikbare keeper voor. ':''} Voorkeur en afwisseling bepalen de veldposities. Je kunt na overnemen iedereen nog verplaatsen.</p>
  ${d.form.map(reason).join('')}</details>`);
 dialog.scrollTop=0;
}
function useStartingProposal(){
 if(!startingDraft)return;
 try{applyStartingLineup(state,startingDraft);}
 catch(err){dialog.close();startingDraft=null;toast(err.message);return;}
 startingDraft=null;dialog.close();update();toast('Basisopstelling opgeslagen');
}
function lineupCard(showBench=true){return `<section class="card"><div class="card-head"><h2>Op het veld</h2><span class="pill">${state.match.lineup.filter(Boolean).length} / 6</span></div>${formationSelect()}${startingButton()}${pitch()}<button class="wide presentation-button" data-action="show-lineup">${expandIcon()} Opstelling tonen</button>${showBench?`<div class="subtle-row"><h3>Wisselbank</h3><span class="small muted">${bench().length} spelers</span></div><div class="bench">${benchButtons()}</div>${suggestionButtons()}`:''}<p class="hint">${state.players.length?'Tik op een positie of bankspeler om te wisselen.':'Voeg je spelers toe bij Mijn team en tik op een positie.'}</p></section>`;}
function matchView(){
 const m=state.match,s=score(m),live=m.status==='live',ended=m.status==='ended',last=availableUndo();
 const locked=ended&&!scoreEditable(m,scoreCorrection);
 const absent=m.status==='ready'?state.players.filter(p=>!p.present):[];
 const team=(side,label)=>`<div class="score-team ${side==='us'?'our-team':''}"><span class="team-owner">${side==='us'?'Ons team':m.home?'Uit':'Thuis'}</span><span class="team-name">${esc(label)}</span><strong class="score-value">${s[side]}</strong>${locked?'':`<div class="score-controls"><button class="goal-minus" data-action="minus-${side}" aria-label="Doelpunt verwijderen voor ${esc(label)}" ${s[side]===0?'disabled':''}>−</button><button class="goal ${side==='us'?'us':''}" data-action="goal-${side}" aria-label="Doelpunt voor ${esc(label)}" ${!live&&!ended?'disabled':''}>+ Goal</button></div>`}</div>`;
 return `<div class="single match-screen">
  <div class="heading"><h1>Wedstrijd</h1><div class="match-heading-actions"><button data-action="ref-open" class="text-button">Scheidsrechter</button>${!ended?'<button data-action="edit-match" class="ghost">Instellen</button>':''}</div></div>
  <section class="card scoreboard">
   <div class="card-head"><span class="small muted">${esc(dateLabel(m))} · ${m.home?'Thuis':'Uit'}</span><span class="pill match-status ${m.startedAt!==null?'running':''}">${ended?'Afgelopen':live?m.startedAt===null?'Gepauzeerd':'Loopt':'Voor de aftrap'}</span></div>
   <div class="score-line">${matchSides(m).map(x=>team(x.side,x.name)).join('<span class="separator">:</span>')}</div>
   <div class="timer"><div class="clock" id="clock">00:00</div><p class="timer-label" id="timer-label"></p>
    <div class="row">${ended?correctionButton(m)+(locked?'<button class="primary" data-action="new-match">Nieuwe wedstrijd</button>':''):`<button class="primary" data-action="clock">${m.startedAt!==null?'Ⅱ Pauze':m.status==='ready'?'▶ Aftrap':'▶ Hervatten'}</button>${live?m.half===1?'<button class="ghost" data-action="second-half">2e helft</button>':'<button class="ghost" data-action="finish">Afronden</button>':''}`}</div>
   </div>
  </section>
  ${(last||live&&m.half===1)?`<div class="match-tools">${last?`<button class="text-button" data-action="undo">Herstel: ${esc(last.label)}</button>`:''}${live&&m.half===1?'<button class="text-button" data-action="finish">Wedstrijd afronden</button>':''}</div>`:''}
  <div id="match-reminders" aria-live="polite"></div>
  ${!ended?`<section class="card quick-bench"><div class="card-head"><h2>Wisselbank</h2><span class="small muted">Minste speeltijd eerst</span></div><div class="bench">${benchButtons()||`<span class="muted small">${!state.players.length?'Voeg spelers toe via Mijn team.':'Geen bankspelers aanwezig.'}</span>`}</div>${suggestionButtons()}<p class="rotation-advice" id="rotation-advice"></p>${m.status==='ready'?'<p class="hint">Stel je team op via het tabblad Opstelling.</p>':''}${absent.length?`<button class="text-button kickoff-presence" data-action="kickoff-presence">Afwezig: ${absent.map(p=>esc(p.name)).join(', ')} · Wijzigen</button>`:''}</section>`:''}
  <details class="card match-report" ${ended?'open':''}><summary>Verslag & samenvatting</summary>
   <button class="wide summary-button" data-action="summary">Samenvatting voor ouders</button>
   <label class="stack">Coachnotities<textarea data-match-notes maxlength="10000" rows="3" placeholder="Mooie momenten of aandachtspunten…">${esc(m.notes)}</textarea></label><p class="hint">Privé voor jou. Deze notities komen niet in het ouderbericht.</p>
   <details><summary>Wedstrijdverloop · ${m.events.length} acties</summary>${timeline()}</details>
  </details>
  ${ended?backupNotice():''}
  <p class="offline-note" id="connection"></p>
 </div>`;
}
function eventDescription(e){if(e.type==='formation')return `<strong>Formatie gewijzigd</strong><small>${e.beforeFormation} → ${e.formation}</small>`;if(e.type==='goal')return `<strong>Doelpunt ${e.side==='us'?'Nieuwerkerk':esc(state.match.opponent||'tegenstander')}</strong>${e.side==='us'?scorerButton(state.match,e):''}`;const out=e.before.filter(id=>id&&!e.lineup.includes(id)),incoming=e.lineup.filter(id=>id&&!e.before.includes(id));return `<strong>${out.length||incoming.length?'Wissel':'Posities gewisseld'}</strong><small>${incoming.length?'In: '+incoming.map(id=>esc(name(id))).join(', '):''}${incoming.length&&out.length?' · ':''}${out.length?'Uit: '+out.map(id=>esc(name(id))).join(', '):''}</small>`;}
function timeline(){return state.match.events.length?`<ol class="timeline">${[...state.match.events].reverse().map(e=>`<li><time>${clock(e.at)}</time><div>${eventDescription(e)}</div></li>`).join('')}</ol>`:'<div class="empty-state">Klaar voor de aftrap.<br>Doelpunten en wissels verschijnen hier.</div>';}
function playingTimes(){const activeIds=new Set([...present().map(p=>p.id),...state.match.availability.map(e=>e.id),...state.match.initialLineup,...state.match.events.filter(e=>e.type==='lineup').flatMap(e=>e.lineup)]);const players=state.players.filter(p=>activeIds.has(p.id));return players.length?players.map(p=>`<div class="player-row"><span class="avatar">${esc(initials(p.name))}</span><div class="player-info"><strong>${esc(p.name)}</strong><small>${state.match.lineup.includes(p.id)?positionNames(state.match)[state.match.lineup.indexOf(p.id)]:p.present?'Op de bank':'Uitgevallen'}</small><div class="bar"><span data-bar="${esc(p.id)}"></span></div></div><span class="player-time" data-time="${esc(p.id)}">00:00</span></div>`).join(''):'<div class="empty-state">Voeg eerst je spelers toe.</div>';}
function lineupView(){return `<div class="single"><div class="heading"><h1>Opstelling</h1><span class="pill">${state.match.formation}</span></div>${lineupCard()}<section class="card"><h2>Speeltijd per speler</h2><p class="hint">De klok telt alleen mee wanneer de wedstrijd loopt. Herstel je een wissel, dan wordt de speeltijd opnieuw berekend.</p>${playingTimes()}</section></div>`;}
let teamPanel='players',statsSeason=null;
function teamView(){
 const panels={players:'Spelers',statistics:'Statistieken',history:'Historie'};
 return `<div class="single team-screen"><div class="heading"><h1>Mijn team</h1><button class="text-button" data-action="settings">Instellingen</button></div>
  ${backupNotice()}
  <nav class="team-subnav" aria-label="Teamoverzicht">${Object.entries(panels).map(([key,label])=>`<button data-action="team-panel" data-panel="${key}" aria-current="${teamPanel===key?'page':'false'}">${label}</button>`).join('')}</nav>
  <div id="team-${teamPanel}" aria-label="${panels[teamPanel]}">${teamPanel==='players'?playersSection():teamPanel==='history'?historySection():statisticsPanel(state,statsSeason)}</div>
 </div>`;
}
function availabilityHint(m,id){
 return (m.availability||[]).filter(e=>e.id===id).map(e=>`${e.present?'Erbij':'Uitgevallen'} ${clock(e.at)}`).join(' · ');
}
function availabilityLabel(p){
 if(p.present)return 'Meld uitval';
 return state.match.availability?.some(e=>e.id===p.id)?'Weer erbij':'Nu erbij';
}
function openAvailability(){
 if(state.match.status!=='live')return;
 const times=minutes(state.match);
 const row=p=>{
  const i=state.match.lineup.indexOf(p.id);
  const status=!p.present?'Niet beschikbaar':i<0?'Wisselbank':positionNames(state.match)[i];
  return `<button class="history-row" data-action="change-presence" data-id="${esc(p.id)}"><span>${esc(p.name)}<small class="block muted">${status} · <span data-time="${esc(p.id)}">${clock(times[p.id]||0)}</span> gespeeld</small></span><strong>${availabilityLabel(p)} ›</strong></button>`;
 };
 const absent=state.players.filter(p=>!p.present);
 modal('Aanwezigheid',`<p class="hint">Een wijziging geldt vanaf dit moment. Gespeelde minuten blijven staan.</p>${[...absent,...present()].map(row).join('')}`);
}
function chooseAvailability(id){
 const m=state.match,p=state.players.find(x=>x.id===id);
 if(!p||m.status!=='live')return;
 const index=m.lineup.indexOf(id);
 const button=(label,replace='')=>`<button data-action="confirm-presence" data-id="${esc(id)}" data-join="${!p.present}" data-replace="${esc(replace)}">${label}</button>`;
 const title=esc(p.name);
 if(!p.present){
  modal(`${title} erbij?`,`<p>Speelt vanaf nu mee en begint op de bank.</p><div class="row"><button data-action="close">Annuleren</button>${button('Nu aansluiten')}</div>`);
 }else if(index<0){
  modal(`${title} uitgevallen?`,`<p>Komt niet meer voor in de wisselvoorstellen.</p><div class="row"><button data-action="close">Annuleren</button>${button('Uitgevallen')}</div>`);
 }else{
  const times=minutes(m);
  const sub=x=>button(`${esc(x.name)} · ${clock(times[x.id]||0)} gespeeld`,x.id);
  const field=index===0?present().filter(x=>m.lineup.slice(1).includes(x.id)):[];
  modal(`${title} uitgevallen?`,`<p>${positionNames(m)[index]} · Kies direct een vervanger of laat de positie open.</p>
   <div class="stack">${bench().map(sub).join('')}${button('Zonder vervanger')}
   ${field.length?`<details><summary>Veldspeler laten keepen</summary><p class="hint">Zijn veldpositie komt vrij.</p><div class="stack">${field.map(sub).join('')}</div></details>`:''}
   <button class="text-button" data-action="close">Annuleren</button></div>`);
 }
}
function confirmPresence({dataset:{id,join,replace}}){
 if(!changeAvailability(state,id,join==='true',replace||null))return;
 dialog.close();update();
 toast(`${name(id)} ${join==='true'?'is erbij':'is uitgevallen'}${replace?' · '+name(replace)+' erin':''}`);
}
function openPlayerProfile(id,season){
 const profile=playerProfile(state,id,season);
 if(!profile)return;
 modal(esc(profile.name),profile.html);
 dialog.scrollTop=0;
}
function playersSection(){
 const locked=state.match.status==='ended',live=state.match.status==='live';
 const presence=p=>live?`<div><button class="text-button small" data-action="change-presence" data-id="${esc(p.id)}">${availabilityLabel(p)} ›</button></div>`:
  `<label class="check small muted"><input type="checkbox" data-present="${esc(p.id)}" ${p.present?'checked':''} ${locked?'disabled':''}> Aanwezig</label>`;
 return `<section class="card"><div class="card-head"><h2>Spelers</h2><span class="small muted">${present().length} van ${state.players.length} aanwezig</span></div>
 <form id="add-player" class="form-inline"><input name="name" aria-label="Naam nieuwe speler" placeholder="Voornaam speler" maxlength="40" required><button type="submit" class="primary">Toevoegen</button></form>
 ${!state.players.length?'<div class="empty-state">Voeg je team toe om te beginnen.</div>':state.players.map(p=>`<div class="player-row ${p.present?'':'absent'}"><span class="avatar">${esc(initials(p.name))}</span><div class="player-info"><button class="player-link" data-action="player-profile" data-id="${esc(p.id)}" aria-label="Statistieken van ${esc(p.name)}">${esc(p.name)} <span aria-hidden="true">›</span></button><small>${live&&!p.present?'Niet beschikbaar':PREFERRED_LINES[p.preferredLine||'any']}</small>${presence(p)}</div><button class="text-button" data-action="edit-player" data-id="${esc(p.id)}">Bewerk</button></div>`).join('')}
 <p class="hint">${locked?'Aanwezigheid kun je aanpassen bij een nieuwe wedstrijd.':live?'Wijzigingen gelden vanaf nu voor deze wedstrijd.':'Vink voor elke wedstrijd aan wie erbij is.'}</p></section>`;
}
function historySection(){
 return `<section class="card"><div class="card-head"><h2>Vorige wedstrijden</h2><span class="small muted">${state.history.length}</span></div>${state.history.length?[...state.history].reverse().map(h=>{const sides=matchSides(h.match);return `<button class="history-row history-match wide" data-action="history" data-id="${esc(h.match.id)}"><span>${esc(h.match.opponent||'Tegenstander')}<small class="block muted">${esc(dateLabel(h.match))} · ${h.match.home?'Thuis':'Uit'}</small></span><strong class="history-score">${sides[0].goals} – ${sides[1].goals}</strong><span class="history-chevron" aria-hidden="true">›</span></button>`;}).join(''):'<p class="muted small">Je afgeronde wedstrijden verschijnen hier.</p>'}</section>${backupNotice()}`;
}
function showSettings(){
 modal('Instellingen',`<section class="settings-section"><h3>Voetbal.nl</h3><p class="hint">Open het programma en neem je volgende wedstrijd over.</p><div class="row"><a class="button-link" href="${esc(state.teamUrl||'https://www.voetbal.nl/')}" target="_blank" rel="noopener noreferrer">${state.teamUrl?'Open JO10-8 ↗':'Open voetbal.nl ↗'}</a><button data-action="team-link">Teamlink</button></div></section>
 <section class="settings-section"><h3>Wisselherinnering</h3><label class="stack">Extra herinnering na<select id="swap-interval">${[0,5,7,10,12,15].map(n=>`<option value="${n}" ${state.swapInterval===n?'selected':''}>${n?n+' speelminuten':'Uit'}</option>`).join('')}</select></label><p class="hint">Het speeltijdadvies staat altijd bij de bank. Deze extra herinnering begint opnieuw na een wissel.</p></section>
 <section class="settings-section"><h3>Gegevens & back-up</h3><p class="small muted">Laatste back-up: ${state.backupAt?esc(new Date(state.backupAt).toLocaleString('nl-NL')):'nog niet gemaakt'}</p><p class="hint">Je gegevens staan in deze browser. Bewaar ook een kopie van je spelers, wedstrijden en trainingen.</p><div class="row"><button data-action="export">Back-up opslaan</button><button data-action="import">Back-up terugzetten</button></div>${storageError?'<button class="wide" data-action="recovery">Oorspronkelijke opslag downloaden</button>':''}<input type="file" id="import-file" accept="application/json,.json" hidden></section>
 <details class="settings-section"><summary>Gebruiken als app</summary><p class="small muted">iPhone: open in Safari → Deel → Zet op beginscherm. Android: browsermenu → App installeren. Open eerst met internet en wacht tot ‘Offline beschikbaar’ onder de wedstrijd staat.</p><p class="small muted">Gebruik één tabblad. De klok telt door wanneer je de app sluit; pauzeer bij rust of een time-out.</p></details>
 <button class="text-button" data-action="version">Versie ${APP_VERSION} & updates</button>`);
}
let scorerSelection=null;
function matchById(id){return id===state.match.id?state.match:state.history.find(h=>h.match.id===id)?.match;}
function matchPlayers(m){return m.id===state.match.id?state.players:state.history.find(h=>h.match.id===m.id)?.players||[];}
function scorerButton(m,e,history=false){
 const scorer=matchPlayers(m).find(p=>p.id===e.scorerId);
 return `<button class="text-button scorer-edit" data-action="edit-scorer" data-match="${esc(m.id)}" data-event="${esc(e.id)}" data-history="${history}">${scorer?esc(scorer.name)+' · Wijzigen':'Maker kiezen'}</button>`;
}
function historyScorers(m){
 const goals=m.events.filter(e=>e.type==='goal'&&e.side==='us');
 return goals.length?`<details open><summary>Doelpuntenmakers</summary>${goals.map((e,i)=>`<div class="history-row"><span>Goal ${i+1} · ${clock(e.at)}</span>${scorerButton(m,e,true)}</div>`).join('')}</details>`:'';
}
function chooseScorer(matchId,eventId,newGoal=false,history=false){
 const m=matchById(matchId),event=m?.events.find(e=>e.id===eventId&&e.type==='goal'&&e.side==='us');if(!event)return;
 scorerSelection={matchId,eventId,newGoal,history};
 const players=matchPlayers(m),field=newGoal?players.filter(p=>m.lineup.includes(p.id)):[],others=players.filter(p=>!field.includes(p));
 const choice=p=>`<button class="choice" data-action="assign-scorer" data-id="${esc(p.id)}"><span class="avatar">${esc(initials(p.name))}</span><span class="choice-info"><strong>${esc(p.name)}</strong>${event.scorerId===p.id?'<small>Huidige doelpuntenmaker</small>':''}</span></button>`;
 modal('Wie scoorde?',`<p class="muted small">${newGoal?'Het doelpunt telt al mee. Kies de maker of sla over.':'Pas alleen de maker aan; de stand blijft gelijk.'}</p>${field.length?`<h3 class="choice-heading">Op het veld</h3>${field.map(choice).join('')}`:''}${others.length?`${field.length?'<h3 class="choice-heading">Overige spelers</h3>':''}${others.map(choice).join('')}`:''}<button class="wide" data-action="assign-scorer" data-id="">${newGoal?'Onbekend / overslaan':'Zonder doelpuntenmaker'}</button>${history?`<button class="wide text-button" data-action="history" data-id="${esc(m.id)}">Terug naar wedstrijd</button>`:''}`);
}
function assignScorer(id){
 const selection=scorerSelection;scorerSelection=null;if(!selection)return;
 const m=matchById(selection.matchId),event=m?.events.find(e=>e.id===selection.eventId&&e.type==='goal'&&e.side==='us');
 if(!event){dialog.close();toast('Dit doelpunt is niet meer beschikbaar.');return;}
 if(id&&!matchPlayers(m).some(p=>p.id===id))throw Error('Kies een speler uit deze wedstrijd.');
 const apply=()=>{event.scorerId=id;};
 if(m===state.match){
  // Choosing the maker immediately is part of the same undoable goal action.
  const latest=state.undoHistory.at(-1),sameGoal=selection.newGoal&&m.events.at(-1)?.id===event.id&&latest&&!latest.before.events.some(e=>e.id===event.id);
  if(sameGoal)apply();else changeGame(state,'doelpuntenmaker',apply);
  syncHistory();
 }else apply();
 dialog.close();update();if(selection.history)showHistory({dataset:{id:m.id}});toast('Doelpuntenmaker opgeslagen');
}
function tick(){if(tab==='scheidsrechter'){tickReferee();return;}tickTraining();if(tab==='wedstrijd'){
 const plan=state.match.status!=='ended'&&present().length>6?playingTimePlan(state):null;
 tickReminders(plan);tickRotationAdvice(plan);
}const m=state.match,t=elapsed(m),c=$('#clock');if(c)c.textContent=clock(Math.max(0,t-m.halfStartedAt));const l=$('#timer-label');if(l)l.textContent=`${m.half}e helft · totaal ${clock(t)}${m.startedAt===null?' · Klok staat stil':''}${t-m.halfStartedAt>=m.halfMinutes*60000?' · Richttijd bereikt':''}`;const times=minutes(m);document.querySelectorAll('[data-time]').forEach(el=>el.textContent=clock(times[el.dataset.time]||0));document.querySelectorAll('[data-bar]').forEach(el=>el.style.width=`${t?Math.min(100,(times[el.dataset.bar]||0)/t*100):0}%`);const connection=$('#connection');if(connection)connection.textContent=storageError?'Wijzigingen niet opgeslagen':!navigator.onLine?'Offline · gegevens blijven op dit toestel':offlineReady?'Offline beschikbaar · opgeslagen op dit toestel':'Opgeslagen op dit toestel';}
function choosePosition(index){showSwap({index});}
function showSwap({index=null,incoming=null}={}){
 const m=state.match;if(m.status==='ended')return;
 if(incoming&&!bench().some(p=>p.id===incoming))return;
 const labels=positionNames(m),times=minutes(m),selected=index!==null?m.lineup[index]:incoming;
 const time=id=>`<small class="swap-time" data-time="${esc(id)}">${clock(times[id]||0)}</small>`;
 const field=m.lineup.map((id,i)=>{
  const disabled=index!==null&&(i===index||!id);
  return `<button class="position pos-${i} ${i===index?'selected':''}" data-action="assign" data-index="${index===null?i:index}" data-id="${esc(incoming||id||'')}" ${disabled?'disabled':''} aria-label="${labels[i]}: ${esc(name(id))}"><span class="shirt">${id?esc(initials(name(id))):'+'}</span><span class="position-name">${labels[i]}</span><span class="player-name">${esc(id?name(id):'Vrije plek')}</span>${time(id)}</button>`;
 }).join('');
 const bank=bench().map(p=>`<button class="${p.id===incoming?'selected':''}" data-action="${index===null?'bench':'assign'}" ${index===null?'':`data-index="${index}" `}data-id="${esc(p.id)}" aria-pressed="${p.id===incoming}"><strong>${esc(p.name)}</strong>${time(p.id)}</button>`).join('');
 modal(incoming?`${esc(name(incoming))} inbrengen`:`${labels[index]} wisselen`, `<p class="hint swap-help">${incoming?'Tik op de veldspeler die naar de bank gaat.':`Kies een grijze bankspeler voor ${esc(selected?name(selected):'deze positie')}, of tik op een veldspeler om van plek te ruilen.`} Tijd = totaal gespeeld deze wedstrijd.</p><div class="pitch swap-pitch formation-${m.formation}">${field}</div><h3 class="choice-heading">Wisselbank</h3><div class="bench swap-bench">${bank||'<p class="hint">Geen bankspelers beschikbaar.</p>'}</div>${index!==null&&selected?`<button class="wide text-button" data-action="assign" data-index="${index}" data-id="">Naar de bank · positie leegmaken</button>`:''}`);
 tick();
}
function assign(index,id){const m=state.match;if(m.status==='ended')return;if(id&&!present().some(p=>p.id===id))throw Error('Deze speler is niet aanwezig.');const line=[...m.lineup];if(line[index]===id){dialog.close();return;}const oldIndex=line.indexOf(id);if(id&&oldIndex!==-1)line[oldIndex]=line[index];line[index]=id||null;changeGame(state,m.status==='ready'?'opstelling':'wissel',()=>setLineup(m,line));dialog.close();update();toast(m.status==='ready'?'Opstelling opgeslagen':'Wissel opgeslagen');}
function editMatch(){const m=state.match;modal('Wedstrijd instellen',`<form id="match-form" class="stack"><label>Tegenstander<input name="opponent" value="${esc(m.opponent)}" maxlength="80" placeholder="Bijvoorbeeld: tegenstander JO10-…"></label><label>Aftrap<input type="datetime-local" name="date" value="${esc(m.date)}"></label><label>Thuis of uit<select name="home"><option value="true" ${m.home?'selected':''}>Thuis</option><option value="false" ${!m.home?'selected':''}>Uit</option></select></label><label>Minuten per helft<input type="number" name="halfMinutes" min="1" max="60" value="${m.halfMinutes}" required></label><button class="primary" type="submit">Opslaan</button></form>`);}
function wantsWakeLock(){return presentationOpen||state.referee.startedAt!==null||state.match.startedAt!==null||state.trainings.some(t=>t.run.startedAt!==null);}
async function keepAwake(){
 try{
  if(wantsWakeLock()&&document.visibilityState==='visible'&&navigator.wakeLock&&!wakeLock&&!wakePending){
   wakePending=true;
   try{
    const lock=await navigator.wakeLock.request('screen');
    if(!wantsWakeLock()||document.visibilityState!=='visible'){await lock.release();return;}
    wakeLock=lock;lock.addEventListener('release',()=>{if(wakeLock===lock)wakeLock=null;});
   }finally{wakePending=false;}
  }else if(!wantsWakeLock()&&wakeLock){const lock=wakeLock;wakeLock=null;await lock.release();}
 }catch{}
}
function expandIcon(){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg>';}
function endPresentation(){
 if(!presentationOpen)return;
 presentationOpen=false;dialog.classList.remove('presentation');
 if(presentationFullscreen&&document.fullscreenElement===document.documentElement)document.exitFullscreen?.().catch(()=>{});
 presentationFullscreen=false;
 keepAwake();
}
async function showLineup(){
 presentationOpen=true;dialog.classList.add('presentation');
 $('#dialog-content').innerHTML=`<header class="presentation-head"><div><p class="eyebrow">Voorbespreking · ${state.match.formation}</p><h2 id="dialog-title">Nieuwerkerk JO10-8</h2></div><button class="close" data-action="close" aria-label="Voorbespreking sluiten">×</button></header>${pitch(true)}<footer class="presentation-bench"><strong>Wisselbank</strong><div>${bench().map(p=>`<span>${esc(p.name)}</span>`).join('')||'<span>Geen bankspelers</span>'}</div></footer>`;
 if(!dialog.open)dialog.showModal();
 keepAwake();
 try{
  if(!document.fullscreenElement&&document.documentElement.requestFullscreen){
   await document.documentElement.requestFullscreen();
   if(presentationOpen&&dialog.open){
    presentationFullscreen=true;
    // Fullscreen puts the root on top; re-open the dialog above that layer.
    dialog.close();dialog.showModal();
   }
   else if(document.fullscreenElement===document.documentElement)await document.exitFullscreen?.();
  }
 }catch{}
}
dialog.addEventListener('close',()=>{
 if(dialog.open)return;
 pendingImport=null;pendingExport=null;startingDraft=null;
 endPresentation();
});
function download(text,filename){const u=URL.createObjectURL(new Blob([text],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
let pendingImport=null,pendingExport=null;
function finishMatch(){const m=state.match;if(m.status!=='live')return;pause(m);m.status='ended';state.undoHistory=[];state.history.push({match:structuredClone(m),players:state.players.map(p=>({id:p.id,name:p.name,present:p.present||m.availability.some(e=>e.id===p.id)}))});keepAwake();dialog.close();update();toast('Wedstrijd bewaard');}
function startNewMatch(){if(state.match.status!=='ended')return;resetMatch(state);dialog.close();update();}
function openKickoffLineup(){
 if(dialog.open)dialog.close();
 navigate('opstelling');
 document.querySelector('.pitch .position.empty')?.focus();
}
function toggleMatchClock(startShort=false){
 const m=state.match;if(m.status==='ended')return;
 if(m.startedAt!==null)pause(m);
 else{
  if(m.status==='ready'){
   const field=m.lineup.filter(Boolean).length,available=Math.min(m.lineup.length,present().length);
   if(!field){openKickoffLineup();toast('Zet eerst spelers in de opstelling.');return;}
   if(field<available&&!startShort){
    const players=field===1?'speler':'spelers';
    modal('Opstelling nog niet compleet',`<p>Er ${field===1?'staat':'staan'} ${field} van de ${available} mogelijke spelers op het veld. Alleen opgestelde spelers krijgen vanaf de aftrap speeltijd.</p><div class="stack"><button class="primary" data-action="kickoff-lineup">Opstelling aanpassen</button><button data-action="confirm-kickoff">Start met ${field} ${players}</button></div>`);return;
   }
   state.undoHistory=[];
  }
  start(m);
 }
 keepAwake();update();
}
const actions={
 'correct-score':()=>{
  const m=tab==='scheidsrechter'?state.referee:tab==='wedstrijd'?state.match:null;
  if(m?.status==='ended'){scoreCorrection=m;render();}
 },
 'lock-score':()=>{scoreCorrection=null;render();},
 'ref-open':()=>navigate('scheidsrechter'),
 'ref-exit':()=>navigate('wedstrijd'),
 'ref-settings':refereeSettings,
 'ref-clock':()=>{if(toggleRefereeClock(state.referee,Date.now())){keepAwake();update();}},
 'ref-goal':b=>{const g=refereeGoal(state.referee,b.dataset.side,Date.now(),scoreCorrection);if(g){update();refereeScorer(g.id);}},
 'ref-minus':b=>{if(removeRefereeGoal(state.referee,b.dataset.side,scoreCorrection)){update();toast('Doelpunt verwijderd. Vergist? Tik op Herstel goal.');}},
 'ref-undo':()=>{if(restoreRefereeGoal(state.referee,scoreCorrection)){update();toast('Doelpunt hersteld');}},
 'ref-edit-goal':b=>refereeScorer(b.dataset.id,true),
 'ref-log':refereeLog,
 'ref-next':()=>confirmAction('Volgende periode','De klok stopt. Tik bij de nieuwe aftrap op Start periode.','ref-confirm-next','Volgende periode'),
 'ref-confirm-next':()=>{if(nextRefereePeriod(state.referee)){dialog.close();keepAwake();update();}},
 'ref-finish':()=>confirmAction('Wedstrijd afronden','De klok stopt en de eindstand blijft op dit scherm staan.','ref-confirm-finish','Afronden'),
 'ref-confirm-finish':()=>{if(finishReferee(state.referee,Date.now())){dialog.close();keepAwake();update();}},
 'ref-new':()=>confirmAction('Nieuwe scheidsrechterswedstrijd','Hiermee wis je de stand en doelpuntenmakers van deze scheidsrechterswedstrijd.','ref-confirm-new','Nieuwe wedstrijd'),
 'ref-confirm-new':()=>{if(state.referee.status!=='ended')return;const {periods,periodMinutes}=state.referee;state.referee={...freshReferee(),periods,periodMinutes};dialog.close();update();},
 'settings':showSettings,
 'player-profile':b=>openPlayerProfile(b.dataset.id,teamPanel==='statistics'?statsSeason:null),
 'team-panel':b=>{if(['players','statistics','history'].includes(b.dataset.panel)){teamPanel=b.dataset.panel;render();}},
 'suggest-start':()=>showStartingProposal(),
 'use-start':useStartingProposal,
 'show-lineup':showLineup, 'close':()=>{endPresentation();dialog.close();}, 'edit-match':editMatch,
 'team-link':()=>modal('Link naar JO10-8',`<form id="team-link-form" class="stack"><p class="muted small">Plak de link van de teampagina uit voetbal.nl. Deze wordt alleen op dit toestel opgeslagen. Of de link de voetbal.nl-app opent, hangt af van je telefoon en de link.</p><label>Voetbal.nl-teamlink<input name="teamUrl" type="url" value="${esc(state.teamUrl)}" maxlength="2048" placeholder="https://…" autocomplete="off"></label><button class="primary" type="submit">Opslaan</button><p class="hint">Laat het veld leeg om de algemene voetbal.nl-pagina te gebruiken. Een link openen haalt geen wedstrijden op in Zijlijn.</p></form>`), 'version':showVersion, 'check-update':()=>checkForUpdate(true), 'apply-update':applyUpdate,
 'position':b=>choosePosition(Number(b.dataset.index)),
 'assign':b=>assign(Number(b.dataset.index),b.dataset.id),
 'bench':b=>showSwap({incoming:b.dataset.id}),
 'clock':()=>toggleMatchClock(),
 'confirm-kickoff':()=>{if(state.match.status!=='ready')return;dialog.close();toggleMatchClock(true);},
 'kickoff-lineup':openKickoffLineup,
 'kickoff-presence':()=>{teamPanel='players';navigate('team');},
 'availability':openAvailability,
 'rotation-schedule':showRotationSchedule,
 'plan-lineup':()=>{dialog.close();navigate('opstelling');},
 'change-presence':b=>chooseAvailability(b.dataset.id),
 'confirm-presence':confirmPresence,
 'goal-us':()=>goal('us'),'goal-them':()=>goal('them'),
 'minus-us':()=>subtractGoal('us'),'minus-them':()=>subtractGoal('them'),
 'edit-scorer':b=>chooseScorer(b.dataset.match,b.dataset.event,false,b.dataset.history==='true'),
 'assign-scorer':b=>assignScorer(b.dataset.id||null),
 'summary':showSummary,'copy-summary':copySummary,'share-summary':shareSummary,
 'undo':()=>{if(!availableUndo())return;const label=undoGame(state);if(label){syncHistory();update();toast(label+' hersteld');}},
 'second-half':()=>confirmAction('Tweede helft','De klok wordt gepauzeerd. Tik bij de aftrap van de tweede helft op Hervatten. De totale speeltijd blijft behouden.','confirm-half','Naar 2e helft'),
 'confirm-half':()=>{if(state.match.status!=='live'||state.match.half!==1)return;pause(state.match);changeGame(state,'tweede helft',m=>{m.half=2;m.halfStartedAt=elapsed(m);});keepAwake();dialog.close();update();if(needsKeeperChange(state.match))showKeeperPicker();},
 'finish':()=>confirmAction('Wedstrijd afronden','De klok stopt en de wedstrijd wordt bewaard. Controleer eerst de score en de wissels.','confirm-finish','Afronden'),
 'confirm-finish':finishMatch,
 'new-match':()=>confirmAction('Nieuwe wedstrijd','Je team blijft bewaard. De score, klok en opstelling beginnen opnieuw.','confirm-new','Nieuwe wedstrijd'),
 'confirm-new':startNewMatch,
 'edit-player':b=>{const p=state.players.find(p=>p.id===b.dataset.id);modal('Speler bewerken',`<form id="player-form" data-id="${esc(p.id)}" class="stack"><label>Voornaam<input name="name" value="${esc(p.name)}" maxlength="40" required></label><label>Voorkeurslinie<select name="preferredLine">${Object.entries(PREFERRED_LINES).map(([key,label])=>`<option value="${key}" ${(p.preferredLine||'any')===key?'selected':''}>${label}</option>`).join('')}</select></label><p class="hint">Een voorkeur, geen vaste plek. Speeltijd en afwisseling blijven leidend.</p><button type="submit" class="primary">Opslaan</button></form>${state.match.status==='ready'?`<button class="text-button danger" data-action="delete-player" data-id="${esc(p.id)}">Speler verwijderen</button>`:''}`);},
 'delete-player':b=>{
  const player=state.players.find(p=>p.id===b.dataset.id);
  if(!player||state.match.status!=='ready')return;
  modal('Speler verwijderen',`<p>Wil je <strong>${esc(player.name)}</strong> uit je team verwijderen? Eerder gespeelde wedstrijden blijven bewaard.</p><div class="row"><button data-action="edit-player" data-id="${esc(player.id)}">Annuleren</button><button class="danger" data-action="confirm-delete-player" data-id="${esc(player.id)}">Verwijderen</button></div>`);
 },
 'confirm-delete-player':b=>{const id=b.dataset.id;if(state.match.status!=='ready'||!state.players.some(p=>p.id===id))return;state.undoHistory=[];if(state.match.secondKeeperId===id)state.match.secondKeeperId=null;state.players=state.players.filter(p=>p.id!==id);setLineup(state.match,state.match.lineup.map(x=>x===id?null:x));dialog.close();update();},
 'export':exportBackup,
 'confirm-export':confirmExport,
 'import':()=>$('#import-file').click(),
 'confirm-import':restoreBackup,
 'retry-save':()=>{update();if(!storageError)toast('Alle wijzigingen zijn opgeslagen.');},
 'recovery':()=>{try{download(persistence.recovery(),'zijlijn-herstelbestand.json');}catch{toast('De browser geeft geen toegang tot de opslag.');}}
};
function restoreBackup(){
 const candidate=pendingImport;
 if(!candidate)return;
 pauseSnapshot(candidate);
 if(!persistence.replaceWithBackup(candidate)){
  modal('Terugzetten mislukt',`<p role="alert">De browser kon de back-up niet opslaan. Je huidige gegevens staan nog in dit scherm. Controleer de vrije ruimte en probeer het opnieuw.</p>
   <div class="row"><button data-action="close">Annuleren</button><button class="primary" data-action="confirm-import">Opnieuw proberen</button></div>`);
  return;
 }
 state=candidate;pendingImport=null;storageError='';
 keepAwake();dialog.close();render();toast('Back-up teruggezet. Alle klokken staan op pauze.');
}
function goal(side){const m=state.match;if(!scoreEditable(m,scoreCorrection))return;const event={id:uid(),type:'goal',side,at:elapsed(m)};changeGame(state,side==='us'?'doelpunt Nieuwerkerk':'doelpunt tegenstander',()=>m.events.push(event));syncHistory();update();toast(side==='us'?'Doelpunt Nieuwerkerk!':'Doelpunt tegenstander');if(side==='us')chooseScorer(m.id,event.id,true);}
document.addEventListener('click',e=>{const nav=e.target.closest('[data-tab]');if(nav){navigate(nav.dataset.tab);return;}const b=e.target.closest('[data-action]');if(b&&!b.disabled){try{actions[b.dataset.action]?.(b);}catch(err){toast(err.message);}}});
function saveTeamLink(d){state.teamUrl=normalizeTeamUrl(String(d.get('teamUrl')));dialog.close();update();toast('Teamlink opgeslagen');}
function addPlayer(d){
 const n=String(d.get('name')).trim();if(!n)return;
 const live=state.match.status==='live';
 const existing=live&&state.players.find(p=>p.name.toLocaleLowerCase('nl')===n.toLocaleLowerCase('nl'));
 if(existing){
  if(!existing.present)chooseAvailability(existing.id);
  else toast('Deze speler doet al mee. Gebruik voor een naamgenoot ook een initiaal.');
  return;
 }
 if(state.players.length>=100)throw Error('Maximaal 100 spelers.');
 const player={id:uid(),name:n,present:!live,preferredLine:'any'};
 state.players.push(player);
 if(live)changeAvailability(state,player.id,true);
 update();$('#add-player input').focus();
}
function saveMatch(d){const m=state.match;if(m.status==='ended')return;const duration=Number(d.get('halfMinutes'));if(!Number.isInteger(duration)||duration<1||duration>60)return;Object.assign(m,{opponent:String(d.get('opponent')).trim(),date:String(d.get('date')),home:d.get('home')==='true',halfMinutes:duration});dialog.close();update();}
function savePlayer(d,f){const n=String(d.get('name')).trim(),preferredLine=String(d.get('preferredLine')||'any');if(!n||!Object.hasOwn(PREFERRED_LINES,preferredLine))return;const player=state.players.find(p=>p.id===f.dataset.id);if(!player)return;Object.assign(player,{name:n,preferredLine});dialog.close();update();}
const formActions={'ref-config-form':saveRefereeSettings,'ref-scorer-form':saveRefereeScorer,'team-link-form':saveTeamLink,'add-player':addPlayer,'match-form':saveMatch,'player-form':savePlayer};
document.addEventListener('submit',e=>{const action=formActions[e.target.id];if(!action)return;e.preventDefault();try{action(new FormData(e.target),e.target);}catch(err){toast(err.message);}});
function setPresence(id,checked){if(state.match.status!=='ready')return;const p=state.players.find(p=>p.id===id);if(!p)return;p.present=checked;if(!p.present){state.undoHistory=[];if(state.match.secondKeeperId===id)state.match.secondKeeperId=null;setLineup(state.match,state.match.lineup.map(x=>x===p.id?null:x));}update();}
async function prepareImport(file){
 if(!file)return;
 pendingImport=null;
 try{
  if(file.size>25*1024*1024)throw Error('Bestand is te groot (maximaal 25 MB).');
  pendingImport=validateState(JSON.parse(await file.text()));
  confirmAction('Back-up terugzetten',`Dit vervangt je huidige gegevens door ${pendingImport.players.length} spelers, ${pendingImport.history.length} wedstrijden en ${pendingImport.trainings.length} trainingen. ${storageError?'Er is een opslagprobleem. Bewaar eerst je huidige wijzigingen als back-up.':'Maak zo nodig eerst een back-up van je huidige gegevens.'}`,'confirm-import','Terugzetten');
 }catch(err){
  pendingImport=null;
  modal('Back-up niet geopend',`<p role="alert">${esc(err.message)}</p><button class="wide" data-action="settings">Terug naar instellingen</button>`);
 }
}
document.addEventListener('change',async e=>{
 if(startingDraft&&e.target.id==='start-keeper'){
  showStartingProposal({keeperId:e.target.value,keepField:startingDraft.keepField});$('#start-keeper')?.focus();return;
 }
 if(startingDraft&&e.target.id==='keep-field'){
  const keeper=startingDraft.lineup[0],keepField=e.target.checked;
  showStartingProposal({keepField,keeperId:keepField&&state.match.lineup.slice(1).includes(keeper)?undefined:keeper});$('#keep-field')?.focus();return;
 }
 if(e.target.id==='stats-season'){
  statsSeason=parseSeason(e.target.value);render();$('#stats-season')?.focus();return;
 }
 if(e.target.id==='profile-season'){
  openPlayerProfile(e.target.dataset.id,parseSeason(e.target.value));$('#profile-season')?.focus();return;
 }
 if(e.target.id==='formation'){try{changeGame(state,'formatie',m=>setFormation(m,e.target.value));update();toast('Formatie opgeslagen');}catch(err){toast(err.message);}return;}
 if(e.target.dataset.present)setPresence(e.target.dataset.present,e.target.checked);
 if(e.target.id==='import-file'){await prepareImport(e.target.files[0]);e.target.value='';}
});
window.addEventListener('hashchange',()=>{const next=location.hash.slice(1)||'wedstrijd';if(next!==tab)navigate(next);});
window.addEventListener('storage',e=>{if(e.key===KEY&&e.newValue){try{const incoming=validateState(JSON.parse(e.newValue));if(!persistence.observeExternal(e.newValue)){storageError=persistence.error;$('#storage-status').innerHTML=storageNotice();tick();return;}state=incoming;dialog.close();render();keepAwake();toast('Gegevens bijgewerkt vanuit een ander tabblad.');}catch{}}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){tick();keepAwake();checkForUpdate();}});
window.addEventListener('online',()=>{tick();checkForUpdate(true);});window.addEventListener('offline',tick);
let offlineReady=false;
function versionContent(){return `<p>Je gebruikt <strong>Zijlijn ${APP_VERSION}</strong>.</p><p class="muted small" id="update-status" role="status">${esc(updateCheck)}</p><div class="stack"><button data-action="check-update">Controleer op updates</button>${waitingWorker?'<button class="primary" data-action="apply-update">Update laden</button>':''}</div><p class="hint">Je spelers en wedstrijden blijven bewaard bij een update.</p>`;}
function showVersion(){modal('Versie & updates',versionContent());checkForUpdate();}
function refreshVersion(){const badge=$('#app-version');if(badge){badge.textContent=`v${APP_VERSION}${waitingWorker?' · Update':''}`;badge.setAttribute('aria-label',`Zijlijn versie ${APP_VERSION}. ${waitingWorker?'Update beschikbaar. ':''}Versie en updates bekijken`);}if(dialog.open&&$('#update-status'))modal('Versie & updates',versionContent());}
function observeRegistration(reg){swRegistration=reg;const found=()=>{if(reg.waiting){waitingWorker=reg.waiting;updateCheck='Er staat een update klaar. Tik op Update laden.';refreshVersion();}};found();reg.addEventListener('updatefound',()=>{const worker=reg.installing;worker?.addEventListener('statechange',()=>{if(worker.state==='installed'&&(reg.waiting||navigator.serviceWorker.controller)){waitingWorker=reg.waiting||worker;updateCheck='Er staat een update klaar. Tik op Update laden.';refreshVersion();}});});}
const workerUrl=version=>`./sw.js?v=${encodeURIComponent(version)}`;
async function checkForUpdate(force=false){
 if(checkingUpdate||(!force&&Date.now()-lastUpdateCheck<60000))return;
 checkingUpdate=true;lastUpdateCheck=Date.now();
 try{
  if(!navigator.onLine)throw Error('offline');
  const response=await fetch(`./release.json?t=${Date.now()}`,{cache:'no-store'});
  if(!response.ok)throw Error('release');
  const release=await response.json();if(!/^\d+\.\d+\.\d+$/.test(release.version))throw Error('release');
  latestVersion=release.version;
  if(swRegistration){
   if(latestVersion!==APP_VERSION){const reg=await navigator.serviceWorker.register(workerUrl(latestVersion),{updateViaCache:'none'});observeRegistration(reg);}
   else await swRegistration.update();
   if(swRegistration.waiting){waitingWorker=swRegistration.waiting;}
  }
  updateCheck=waitingWorker?'Er staat een update klaar. Tik op Update laden.':latestVersion===APP_VERSION?`Nieuwste versie bevestigd om ${new Date().toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'})}.`:`Versie ${latestVersion} is beschikbaar. De update wordt voorbereid; controleer zo nog eens.`;
 }catch{updateCheck=navigator.onLine?'De nieuwste versie kon niet worden gecontroleerd. Probeer het later opnieuw.':'Je bent offline. Controleer de nieuwste versie zodra je internet hebt.';}
 finally{checkingUpdate=false;refreshVersion();}
}
function applyUpdate(){
 if(!waitingWorker){checkForUpdate(true);return;}
 save();if(storageError){toast('Maak eerst een back-up; je gegevens konden niet worden opgeslagen.');return;}
 waitingWorker.postMessage({type:'ACTIVATE_UPDATE'});toast('Update wordt geladen…');
}
if('serviceWorker' in navigator){
 let controlled=!!navigator.serviceWorker.controller;
 navigator.serviceWorker.addEventListener('controllerchange',()=>{if(controlled&&!storageError)location.reload();controlled=true;});
 navigator.serviceWorker.register(workerUrl(APP_VERSION),{updateViaCache:'none'}).then(reg=>{observeRegistration(reg);return navigator.serviceWorker.ready;}).then(()=>{offlineReady=true;tick();checkForUpdate();}).catch(()=>{});
}
refreshVersion();checkForUpdate();
const modelContext=document.modelContext;
if(modelContext?.registerTool){const lifecycle=new AbortController();window.addEventListener('pagehide',()=>lifecycle.abort(),{once:true});try{Promise.resolve(modelContext.registerTool({name:'read_match',title:'Wedstrijd bekijken',description:'Lees score, klok, opstelling en speeltijd van de huidige wedstrijd.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,untrustedContentHint:true},execute(input){if(!input||typeof input!=='object'||Object.keys(input).length)throw Error('Geen parameters toegestaan.');return {opponent:state.match.opponent,status:state.match.status,score:score(state.match),elapsedMs:elapsed(state.match),players:state.players.map(p=>({name:p.name,onField:state.match.lineup.includes(p.id),playedMs:minutes(state.match)[p.id]||0}))};}},{signal:lifecycle.signal})).catch(()=>{});}catch{}}


function syncHistory(){
 if(state.match.status!=='ended')return;
 const entry=state.history.find(h=>h.match.id===state.match.id);
 if(entry){entry.match=structuredClone(state.match);for(const p of state.players)if(!entry.players.some(x=>x.id===p.id))entry.players.push({id:p.id,name:p.name});}
}
function subtractGoal(side){
 if(!scoreEditable(state.match,scoreCorrection)||!score(state.match)[side])return;changeGame(state,'doelpunt verwijderd',m=>removeGoal(m,side));
 syncHistory();update();toast('Doelpunt verwijderd. Vergist? Gebruik Herstel.');
}
const composeSummary=m=>matchSummary(m,matchPlayers(m)).slice(0,10000);
let summaryTargetId='';
function summaryMatch(){return summaryTargetId===state.match.id?state.match:state.history.find(h=>h.match.id===summaryTargetId)?.match;}
function showSummary(b){
 summaryTargetId=b?.dataset.id||state.match.id;const m=summaryMatch();if(!m)return;
 const basis=composeSummary(m),text=m.summarySaved?m.summary:basis;
 const stale=m.summarySaved&&m.summaryBasis!==basis;
 const [left,right]=matchSides(m);
 const warning=m.summaryBasis===undefined?'Controleer dit eerder bewerkte bericht ook op privénotities.':'De wedstrijd is gewijzigd. Controleer de stand en doelpuntenmakers.';
 modal('Samenvatting voor ouders',`
  ${stale?`<div class="warning" role="alert"><span>${warning} Nu: <strong>${left.goals}–${right.goals}</strong>.</span><button data-action="check-summary">Gecontroleerd</button></div>`:''}
  <p class="muted small">Je wijzigingen worden automatisch bewaard.</p>
  <label class="stack" for="summary-text">Jouw bericht<textarea id="summary-text" maxlength="10000" rows="10">${esc(text)}</textarea></label>
  <div class="row"><button class="primary" data-action="copy-summary">Kopiëren</button>${navigator.share?'<button data-action="share-summary">Delen…</button>':''}</div>
  <button class="text-button" data-action="regenerate-summary">Opnieuw maken met de huidige stand</button>`);
}
async function copySummary(){
 const field=$('#summary-text');if(!field)return;
 try{await navigator.clipboard.writeText(field.value);toast('Gekopieerd! Plak het bericht in de oudergroep.');}
 catch{field.focus();field.select();field.setSelectionRange(0,field.value.length);toast('Selecteer Kopieer in het tekstmenu en plak het bericht in de oudergroep.');}
}
async function shareSummary(){
 const field=$('#summary-text');if(!field)return;
 try{await navigator.share({text:field.value});}
 catch(err){if(err.name!=='AbortError')toast('Delen lukt niet. Gebruik Kopiëren om het bericht te delen.');}
}

function backupNotice(){return backupDue(state)?'<div class="backup-notice"><span>Bewaar je team, wedstrijden en trainingen in een back-up.</span><button data-action="export">Back-up opslaan</button></div>':'';}
function pauseSnapshot(snapshot,now=Date.now()){
 snapshot.undoHistory=[];
 pause(snapshot.match,now);
 pauseReferee(snapshot.referee,now);
 snapshot.trainings.forEach(t=>pauseTraining(t,now));
}
function exportBackup(){
 const snapshot=structuredClone(state);
 const info={backupAt:Date.now(),backupMatches:snapshot.history.length,backupTrainings:snapshot.trainings.length};
 Object.assign(snapshot,info);
 pauseSnapshot(snapshot,info.backupAt);
 const filename=`zijlijn-backup-${new Date(info.backupAt).toISOString().slice(0,10)}.json`;
 try{download(JSON.stringify(snapshot,null,2),filename);}
 catch{
  modal('Download niet gestart','<p role="alert">Je gegevens zijn niet gewijzigd. Controleer of je browser downloads toestaat.</p><button class="wide" data-action="settings">Terug naar instellingen</button>');
  return;
 }
 pendingExport=info;
 modal('Back-up bewaard?',`<p>Controleer of <strong>${filename}</strong> in je bestanden staat. De herinnering blijft staan tot je dit bevestigt.</p>
  <div class="row"><button data-action="close">Nog niet</button><button class="primary" data-action="confirm-export">Ja, bewaard</button></div>`);
}
function confirmExport(){
 if(!pendingExport)return;
 Object.assign(state,pendingExport);pendingExport=null;
 dialog.close();update();toast('Back-up bevestigd.');
}
function tickRotationAdvice(plan){
 const host=$('#rotation-advice');if(!host)return;
 const m=state.match;
 const ready=m.status==='ready';
 let advice='';
 if(plan&&m.lineup.filter(Boolean).length===6){
  const next=plan.nextSwapInMs;
  if(plan.keeper.changeDue)advice='Kies eerst de keeper voor de tweede helft.';
  else if(m.half===1&&plan.elapsedMs>=m.halfMinutes*60000)advice='Tik bij rust op 2e helft voor de keeperkeuze.';
  else if(next===null)advice=ready?'':'Geen wissel meer gepland.';
  else if(ready)advice=`Eerste wissel na ${planClock(next)} · richttijd ${planClock(plan.targetMinutes*60000)} per speler.`;
  else if(plan.status!=='due')advice=`Wisselen over ${clock(Math.ceil(next/1000)*1000)}${m.startedAt===null?' · gepauzeerd':''}`;
 }
 if(host.textContent!==advice)host.textContent=advice;
}
function tickReminders(plan){
 const host=$('#match-reminders');if(!host)return;
 const r=reminders(state),m=state.match,t=elapsed(m);
 const active=m.status==='live'&&!needsKeeperChange(m)&&t-m.halfStartedAt<m.halfMinutes*60000;
 const advised=active&&plan?.status==='due';
 const html=(r.timeout?'<div class="reminder"><span>Tijd voor de time-out van deze helft.</span><button data-action="timeout">Time-out starten</button></div>':'')+
 (advised?'<div class="reminder"><span>Wisseladvies: nu wisselen voor een gelijkere speeltijd.</span><button data-action="suggest-subs">Voorstel bekijken</button><button data-action="snooze-swap">Over 2 minuten</button></div>':active&&r.swap?'<div class="reminder"><span>Je ingestelde wisselherinnering. Bekijk ook het speeltijdadvies bij de bank.</span><button data-action="suggest-subs">Voorstel bekijken</button><button data-action="snooze-swap">Later</button></div>':'');
 if(host.innerHTML!==html)host.innerHTML=html;
}
function historyPlayingTimes(h){
 const m=h.match,times=minutes(m),used=new Set([...m.initialLineup,...m.lineup,...m.events.filter(e=>e.type==='lineup').flatMap(e=>e.lineup)]);
 return `<details open class="history-minutes"><summary>Speeltijd deze wedstrijd</summary><p class="hint">Minuten:seconden, inclusief keepen.</p>${h.players.map(p=>`<div class="history-row"><span>${esc(p.name)}<small class="block muted">${availabilityHint(m,p.id)}</small></span><strong>${used.has(p.id)||times[p.id]||p.present===true?clock(times[p.id]||0):p.present===false?'Afwezig':'Niet vastgelegd'}</strong></div>`).join('')||'<p>Geen spelers geregistreerd.</p>'}</details>`;
}
// Pick a keeper without changing the lineup until the separate confirmation.
// Keep an unconfirmed draw when the dialog is dismissed and opened again.
let keeperDraft=null;
function keeperCandidates(){
 return present().filter(p=>p.id!==state.match.lineup[0]);
}
function keeperKey(){
 const m=state.match;
 return JSON.stringify([m.id,m.half,m.lineup,m.secondKeeperId,keeperCandidates().map(p=>p.id)]);
}
function showKeeperPicker(){
 const m=state.match;
 if(m.status==='ended'||(m.half===2&&m.status!=='live'))return;
 const candidates=keeperCandidates(),key=keeperKey();
 if(keeperDraft?.key!==key){
  const planned=candidates.find(p=>p.id===m.secondKeeperId);
  keeperDraft={key,volunteers:new Set(),lottery:false,selected:planned?.id};
 }
 if(keeperDraft.selected){showKeeperResult();return;}
 const d=keeperDraft,times=minutes(m),labels=positionNames(m);
 const list=candidates.map(p=>{
  const index=m.lineup.indexOf(p.id);
  const info=`<span class="player-info"><strong>${esc(p.name)}</strong><small>${index<0?'Bank':labels[index]}</small></span><span class="player-time" data-time="${esc(p.id)}">${clock(times[p.id]||0)}</span>`;
  return d.lottery?`<label class="keeper-option"><input type="checkbox" data-volunteer="${esc(p.id)}" ${d.volunteers.has(p.id)?'checked':''}>${info}</label>`:
   `<button class="keeper-option" data-action="pick-keeper" data-id="${esc(p.id)}">${info}<span aria-hidden="true">›</span></button>`;
 }).join('');
 const options=`<div class="team-subnav" role="group" aria-label="Hoe kies je de keeper?">
   <button data-action="keeper-manual" aria-current="${!d.lottery?'page':'false'}">Zelf kiezen</button>
   <button data-action="keeper-lottery" aria-current="${d.lottery?'page':'false'}">Loten</button>
  </div>
  <p class="hint">${d.lottery?'Vink de vrijwilligers aan. Geen vrijwilligers? Dan kun je onder iedereen loten, behalve de huidige keeper.':'Tik op een speler. De tijd is de totale speeltijd tot nu toe.'}</p>
  ${list}
  ${d.lottery?`<div class="keeper-draw"><button class="primary wide" data-action="draw-keeper">${drawLabel()}</button></div>`:''}`;
 modal('Keeper voor de tweede helft',`${list?options:'<p>Er is geen andere aanwezige speler om te keepen.</p>'}
  ${m.half===1?'<button class="text-button wide" data-action="defer-keeper">Beslis in de rust</button>':'<button class="text-button wide" data-action="close">Later kiezen</button>'}`);
 dialog.scrollTop=0;
}
function drawLabel(){
 const n=keeperDraft.volunteers.size;
 if(n===1)return 'Kies de enige vrijwilliger';
 if(n)return `Loot onder ${n} vrijwilligers`;
 const total=keeperCandidates().length;
 return total===1?'Kies de enige kandidaat':`Loot onder alle ${total} spelers`;
}
document.addEventListener('change',({target})=>{
 const id=target.dataset?.volunteer;
 if(!id||!keeperDraft?.lottery||keeperDraft.key!==keeperKey())return;
 if(target.checked)keeperDraft.volunteers.add(id);else keeperDraft.volunteers.delete(id);
 $('[data-action="draw-keeper"]').textContent=drawLabel();
});
function drawKeeper(){
 const d=keeperDraft;
 if(!d?.lottery||d.selected||d.key!==keeperKey())return;
 const pool=keeperCandidates().filter(p=>!d.volunteers.size||d.volunteers.has(p.id));
 if(!pool.length)return;
 // Discard the incomplete final group so each candidate has exactly equal odds.
 const n=pool.length,limit=Math.floor(2**32/n)*n,random=new Uint32Array(1);
 if(n>1)do{crypto.getRandomValues(random);}while(random[0]>=limit);
 d.selected=pool[random[0]%n].id;
 showKeeperResult();
}
function showKeeperResult(changed=false){
 const m=state.match,d=keeperDraft,id=d.selected;
 const current=m.lineup[0],time=minutes(m)[id]||0;
 const pool=d.volunteers.size||keeperCandidates().length;
 const total=time+Math.max(0,m.halfMinutes*60000-(elapsed(m)-m.halfStartedAt));
 const target=playingTimePlan(state).targetMinutes*60000;
 const warning=m.half===2&&total>target+120000
  ?`<p class="plan-note">Met de resterende keeperstijd komt ${esc(name(id))} op ${planClock(total)}. De gemiddelde speeltijd is ${planClock(target)}.</p>`:'';
 const title=d.lottery?(pool===1?'Enige kandidaat':'Uitslag loting'):'Keeper voor de tweede helft';
 const source=d.lottery&&pool>1?`Geloot uit ${pool} ${d.volunteers.size?'vrijwilligers':'spelers'}`:'Keeper tweede helft';
 let effect='In de rust bevestig je de keeperwissel. Je kunt dan nog iemand anders kiezen.';
 if(m.half===2){
  const next=keeperLineup(state,id),out=m.lineup.find(x=>x&&!next.includes(x));
  d.preview=next;
  const position=current?next.indexOf(current):-1;
  effect=position>0?`${esc(name(current))} gaat naar ${positionNames(m)[position].toLowerCase()}.`:'';
  if(out)effect+=` ${esc(name(out))} gaat naar de bank.`;
 }
 modal(title,`<div class="keeper-result" role="status"><span>${source}</span><strong>${esc(name(id))}</strong>
  <small><span data-time="${esc(id)}">${clock(time)}</span> gespeeld</small></div>
  ${changed?'<p role="alert" class="warning">Het wisseladvies is veranderd. Controleer wie naar de bank gaat.</p>':''}
  ${warning}
  ${effect?`<p class="small">${effect}</p>`:''}
  <button class="primary wide" data-action="confirm-keeper">${m.half===1?'Keuze bewaren':'Keeperwissel bevestigen'}</button>
  <button class="text-button wide" data-action="change-keeper">Andere keuze</button>
  ${m.half===1?'<button class="text-button wide" data-action="defer-keeper">Beslis in de rust</button>':''}`);
 dialog.scrollTop=0;
}
function confirmKeeper(defer=false){
 const m=state.match,d=keeperDraft;
 if(!d||m.status==='ended'||(defer&&m.half!==1))return;
 if(d.key!==keeperKey())return showKeeperPicker();
 const id=defer?null:d.selected;
 if(!defer&&!keeperCandidates().some(p=>p.id===id))return;
 if(m.half===1){
  if((m.secondKeeperId??null)!==id)changeGame(state,'keeper tweede helft',()=>{m.secondKeeperId=id;});
 }else{
  const now=Date.now(),next=keeperLineup(state,id,now);
  if(!d.preview||next.some((v,i)=>v!==d.preview[i]))return showKeeperResult(true);
  const proposal=proposeSubstitutions(state,{keeper:true,now});
  if(!proposal.changes.length)return;
  proposal.changes[0].inId=id;
  applySubstitutionProposal(state,proposal,now);
 }
 keeperDraft=null;dialog.close();update();
 toast(defer?'Je kiest de keeper in de rust.':m.half===1?'Keuze bewaard voor de rust.':'Keeper gewisseld. Vergist? Gebruik Herstel.');
}
Object.assign(actions,{
 'choose-keeper':showKeeperPicker,
 'suggest-keeper':showKeeperPicker,
 'keeper-manual':()=>{keeperDraft.lottery=false;showKeeperPicker();},
 'keeper-lottery':()=>{keeperDraft.lottery=true;showKeeperPicker();},
 'draw-keeper':drawKeeper,
 'pick-keeper':b=>{
  if(keeperDraft.key!==keeperKey()||!keeperCandidates().some(p=>p.id===b.dataset.id))return showKeeperPicker();
  keeperDraft.selected=b.dataset.id;showKeeperResult();
 },
 'change-keeper':()=>{keeperDraft.selected=null;showKeeperPicker();},
 'confirm-keeper':()=>confirmKeeper(),
 'defer-keeper':()=>confirmKeeper(true)
});

let substitutionDraft=null;
function proposalPreview(c){
 const labels=positionNames(state.match),times=minutes(state.match);
 const person=(id,role)=>`<strong>${esc(id?name(id):'Overslaan')}</strong><small>${role} · <span data-time="${esc(id)}">${clock(times[id]||0)}</span> gespeeld</small>`;
 return `<div>${person(c.inId,'Erin')}</div><span class="proposal-arrow" aria-hidden="true">→</span><div>${person(c.outId,labels[c.index]+' · Eruit')}</div>`;
}
function showSuggestions(){
 if(state.match.status!=='live')return;
 substitutionDraft=proposeSubstitutions(state);const p=substitutionDraft,m=state.match,times=minutes(m),labels=positionNames(m),plan=playingTimePlan(state);
 if(!p.changes.length){modal('Wisselvoorstel',`<p>Nog geen wisselvoorstel beschikbaar.</p><p class="hint">Handmatig wisselen kan altijd via de bank of Opstelling.</p><button class="wide" data-action="close">Sluiten</button>`);return;}
 const incoming=bench();
 modal('Wisselvoorstel',`<p class="muted small">Richtwaarde: ${clock(plan.targetMinutes*60000)} per speler, inclusief keepen. Het voorstel kijkt naar resterende tijd, linie en afwisseling.</p><form id="substitution-form" class="stack">${p.changes.map((c,i)=>`<fieldset class="suggestion"><legend>Wissel ${i+1}</legend><div class="proposal-summary" id="proposal-preview-${i}">${proposalPreview(c)}</div><details><summary>Keuze aanpassen</summary><div class="stack"><label>Erin<select name="in${i}" data-proposal-index="${i}"><option value="">Deze wissel overslaan</option>${incoming.map(x=>`<option value="${esc(x.id)}" ${x.id===c.inId?'selected':''}>${esc(x.name)} · ${clock(times[x.id]||0)}</option>`).join('')}</select></label><label>Eruit / positie<select name="position${i}" data-proposal-index="${i}">${m.lineup.map((id,index)=>index?`<option value="${index}" ${index===c.index?'selected':''}>${esc(name(id))} · ${clock(times[id]||0)} · ${labels[index]}</option>`:'').join('')}</select></label></div></details></fieldset>`).join('')}<p id="proposal-error" class="danger" role="alert"></p><button class="primary" type="submit">Wissels bevestigen</button><button type="button" data-action="close">Annuleren</button></form><p class="hint">Je bepaalt zelf wanneer je wisselt. Herstellen kan op het wedstrijdscherm.</p>`);
}
function updateProposalPreview(i){
 if(!substitutionDraft?.changes[i])return;
 const input=$(`[name="in${i}"]`),position=$(`[name="position${i}"]`);
 if(!input||!position)return;
 const index=Number(position.value),c={index,inId:input.value,outId:state.match.lineup[index]};
 const preview=$(`#proposal-preview-${i}`);if(preview)preview.innerHTML=proposalPreview(c);
}
function confirmDeleteHistory(b){
 const h=state.history.find(h=>h.match.id===b.dataset.id);if(!h)return;
 const m=h.match,s=score(m),current=m.id===state.match.id;
 if(current&&state.match.status!=='ended')return;
 modal('Wedstrijd verwijderen',`<p><strong>${esc(matchSides(m)[0].name)} ${matchSides(m)[0].goals} – ${matchSides(m)[1].goals} ${esc(matchSides(m)[1].name)}</strong><br>${esc(dateLabel(m))}</p><p>Deze wedstrijd, het verslag en de bijbehorende doelpunten verdwijnen uit de historie en topscorers. Dit kun je niet ongedaan maken.</p>${current?'<p>Deze wedstrijd staat ook op het wedstrijdscherm. Dat wordt leeggemaakt voor de volgende wedstrijd. Je spelers en trainingen blijven bewaard.</p>':''}<div class="row"><button data-action="history" data-id="${esc(m.id)}">Annuleren</button><button class="danger" data-action="confirm-delete-history" data-id="${esc(m.id)}">Verwijderen</button></div>`);
}
function historySubstitution(e,player){
 const incoming=e.lineup.filter(id=>id&&!e.before.includes(id)),out=e.before.filter(id=>id&&!e.lineup.includes(id));
 if(incoming.length||out.length)return ['Wissel',incoming.length?'Erin: '+incoming.map(player).join(', '):'',out.length?'Eruit: '+out.map(player).join(', '):''].filter(Boolean).join(' · ');
 const moved=e.lineup.filter((id,i)=>id&&id!==e.before[i]);
 return moved.length?'Posities gewisseld: '+moved.map(player).join(', '):'Opstelling ongewijzigd';
}
function showHistory(b){
 const h=state.history.find(h=>h.match.id===b.dataset.id);if(!h)return;
 const m=h.match,player=id=>h.players.find(p=>p.id===id)?.name||'Onbekende speler';
 const events=m.events.map(e=>e.type==='goal'?`Doelpunt ${e.side==='us'?'Nieuwerkerk'+(e.scorerId?' · '+player(e.scorerId):''):m.opponent||'tegenstander'}`:e.type==='formation'?`Formatie ${e.beforeFormation} → ${e.formation}`:historySubstitution(e,player));
 modal('Wedstrijd terugkijken',`<p class="eyebrow">${esc(dateLabel(m))}</p><h3>${esc(matchSides(m)[0].name)} ${matchSides(m)[0].goals} – ${matchSides(m)[1].goals} ${esc(matchSides(m)[1].name)}</h3><p class="muted small">${m.home?'Thuis':'Uit'} · ${clock(elapsed(m))} gespeeld</p>${historyScorers(m)}${historyPlayingTimes(h)}<details><summary>Eindopstelling · ${m.formation}</summary>${m.lineup.map((id,i)=>`<div class="history-row"><span>${positionNames(m)[i]}</span><strong>${esc(id?player(id):'Lege plek')}</strong></div>`).join('')}</details><details><summary>Wissels & doelpunten</summary><ol class="timeline">${m.events.map((e,i)=>`<li><time>${clock(e.at)}</time><span>${esc(events[i])}</span></li>`).join('')}</ol></details>${m.notes?`<p class="preserve-lines">${esc(m.notes)}</p>`:''}<button class="wide" data-action="summary" data-id="${esc(m.id)}">Samenvatting bekijken</button><button class="wide text-button danger" data-action="delete-history" data-id="${esc(m.id)}">Wedstrijd verwijderen</button>`);
}
Object.assign(actions,{
 'suggest-subs':showSuggestions,
 'history':showHistory,
 'delete-history':confirmDeleteHistory,
 'confirm-delete-history':b=>{if(!deleteHistory(state,b.dataset.id))return;dialog.close();update();toast('Wedstrijd verwijderd');},
 'timeout':()=>{pause(state.match);changeGame(state,'time-out',m=>{m.timeouts=[...new Set([...m.timeouts,m.half])];});keepAwake();update();toast('Klok gepauzeerd. Tik op Hervatten bij de aftrap.');},
 'snooze-swap':()=>{state.match.swapSnoozeAt=elapsed(state.match);update();},
 'regenerate-summary':()=>confirmAction('Bericht opnieuw maken','Dit vervangt jouw bewerkte tekst door een nieuw bericht met de actuele stand en doelpuntenmakers.','confirm-summary','Opnieuw maken'),
 'check-summary':()=>{const m=summaryMatch();if(!m?.summarySaved)return;m.summaryBasis=composeSummary(m);syncHistory();save();showSummary({dataset:{id:m.id}});},
 'confirm-summary':()=>{const m=summaryMatch();if(!m)return;m.summary='';m.summarySaved=false;delete m.summaryBasis;syncHistory();save();showSummary({dataset:{id:m.id}});}
});
document.addEventListener('submit',e=>{
 if(e.target.id!=='substitution-form')return;e.preventDefault();
 if(!substitutionDraft)return;
 const data=new FormData(e.target),p=structuredClone(substitutionDraft);
 p.changes=p.changes.map((c,i)=>{const index=Number(data.get('position'+i));return {index,inId:String(data.get('in'+i)||''),outId:state.match.lineup[index]};}).filter(c=>c.inId);
 try{applySubstitutionProposal(state,p);substitutionDraft=null;dialog.close();update();toast('Wissel opgeslagen. Vergist? Gebruik Herstel.');}
 catch(err){$('#proposal-error').textContent=err.message;}
});
document.addEventListener('input',e=>{
 if(e.target.id==='summary-text'){const m=summaryMatch();if(m){if(!m.summarySaved)m.summaryBasis=composeSummary(m);m.summary=e.target.value;m.summarySaved=true;syncHistory();save();}}
 if(e.target.hasAttribute('data-match-notes')){state.match.notes=e.target.value;syncHistory();save();}
 if(e.target.hasAttribute('data-training-notes')){const t=currentTraining();if(t){t.notes=e.target.value;save();}}
});
document.addEventListener('change',e=>{if(e.target.dataset.proposalIndex!==undefined)updateProposalPreview(Number(e.target.dataset.proposalIndex));if(e.target.id==='swap-interval'){state.swapInterval=Number(e.target.value);state.match.swapSnoozeAt=elapsed(state.match);update();}});

const currentTraining=()=>state.trainings.find(t=>t.id===state.selectedTrainingId);
const trainingDateLabel=t=>new Date(`${t.date}T12:00:00`).toLocaleDateString('nl-NL',{weekday:'long',day:'numeric',month:'long'});
function trainingForm(){
 const d=state.trainingDraft,date=d.date;
 return `<section class="card"><h2>${d?.id?'Training aanpassen':'Nieuwe training'}</h2><p class="muted small">Vier vaste onderdelen, samen 70 minuten. Vul de drie oefenlinks in. Je concept wordt automatisch bewaard.</p><form id="training-form" class="stack"><label>Trainingsdatum<input name="date" type="date" value="${esc(date)}" required></label><div class="training-time-preview small muted" id="training-time-preview">${esc(d?.start??defaultStart(date))} · ${esc(d?.field??'Veld 5')}</div>${BLOCKS.map((b,i)=>`<label>${b.name} · ${b.minutes} min${i===3?' (link optioneel)':''}<input name="link${i}" type="url" value="${esc(d?.links?.[i]||'')}" maxlength="2048" placeholder="https://rinus.knvb.nl/…" ${i<3?'required':''} autocapitalize="off" autocomplete="off"></label>`).join('')}<details><summary>Thema, begintijd of veld aanpassen</summary><div class="stack"><label>Thema (optioneel)<input name="theme" maxlength="200" value="${esc(d?.theme||'')}" placeholder="Bijvoorbeeld: aanvallen"></label><label>Begintijd<input name="start" type="time" required value="${esc(d?.start??defaultStart(date))}"></label><label>Veld<input name="field" maxlength="100" value="${esc(d?.field??'Veld 5')}"></label></div></details><button class="primary" type="submit">Schema opslaan</button><button type="button" data-action="cancel-training">Annuleren</button></form></section>`;
}
function trainingView(){
 const t=currentTraining(),{trainingDraft}=state;
 return `<div class="single"><div class="heading"><h1>Training</h1>${!trainingDraft&&t?'<button data-action="new-training">Nieuwe training</button>':''}</div>${trainingDraft?trainingForm():t?trainingDetail(t):`<section class="card"><h2>Je training in vier stappen</h2><p>Warming-up, twee oefeningen en afsluiten met partijen. Voeg Rinus-links toe en het schema staat klaar.</p><p class="small muted">Woensdag 17.30–18.40 · vrijdag 17.45–18.55<br>Veld 5 · tijden zijn aanpasbaar</p><button class="primary wide" data-action="new-training">Eerste training maken</button></section>`}${trainingDraft?'':`<section class="card"><h2>Bewaarde trainingen</h2>${state.trainings.length?[...state.trainings].sort((a,b)=>b.date.localeCompare(a.date)).map(x=>`<button class="history-row wide" data-action="open-training" data-id="${esc(x.id)}" ${!trainingDraft&&x.id===t?.id?'aria-current="true"':''}><span>${esc(trainingDateLabel(x))}<small class="block muted">${esc(x.theme||'Warming-up · oefeningen · partijen')}</small></span><span class="small">${x.run.status==='ended'?'Afgerond':x.run.status==='live'?(x.run.startedAt===null?'Gepauzeerd':'Loopt'):'Gepland'} ›</span></button>`).join(''):'<p class="muted small">Je opgeslagen schema’s verschijnen hier.</p>'}</section>`}<p class="offline-note">Schema en notities blijven op dit toestel. Rinus-instructies openen met internet.</p></div>`;
}
function trainingDetail(t){
 const blocks=schedule(t),r=t.run,b=blocks[r.index];
 return `<section class="card"><div class="card-head"><h2>${esc(trainingDateLabel(t))}</h2><span class="pill">${r.status==='ended'?'Afgerond':'70 minuten'}</span></div><p class="muted small">${t.start}–${blocks[3].end} · ${esc(t.field)}${t.theme?' · '+esc(t.theme):''}</p>${r.status!=='ended'?`<div class="training-active"><p class="eyebrow">${r.status==='ready'?'Begin met':'Nu aan de beurt'}</p><h2>${b.name}</h2><div class="clock" id="training-clock" role="timer" aria-label="Resterende tijd"></div><p class="small muted" id="training-timer-label"></p>${b.url?`<a class="button-link wide" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">Open oefening in Rinus ↗</a>`:'<p class="small muted">Partijspel naar eigen invulling.</p>'}<div class="row"><button class="primary" data-action="training-clock">${r.startedAt!==null?'Ⅱ Pauze':r.status==='ready'?'▶ Start training':'▶ Hervatten'}</button><button data-action="training-next" ${r.status==='ready'?'disabled':''}>${r.index===3?'Afronden':'Volgende'}</button></div></div>`:'<p>Training afgerond. Bewaar hieronder wat goed ging en wat je nog wilt oefenen.</p>'}<ol class="training-schedule">${blocks.map((x,i)=>`<li class="${r.status!=='ready'&&r.status!=='ended'&&r.index===i?'current':''}"><span class="schedule-time">${x.start}–${x.end}</span><span><strong>${x.name}</strong><small>${x.minutes} minuten</small></span>${x.url?`<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" aria-label="${x.name} openen in Rinus">Rinus ↗</a>`:''}</li>`).join('')}</ol><p class="hint">Dit zijn geplande tijden. De timer volgt jouw start en pauzes; tik zelf op Volgende om door te gaan.</p><div class="row"><button data-action="share-training">Schema delen</button><button data-action="reuse-training">Hergebruiken</button></div>${r.status==='ready'?'<button class="text-button" data-action="edit-training">Links of datum aanpassen</button>':''}<details><summary>Notities & materialen</summary><label class="stack">Voorbereiding en terugblik<textarea data-training-notes maxlength="10000" rows="4" placeholder="Materialen, coachpunten, wat ging goed…">${esc(t.notes)}</textarea></label><p class="hint">Wordt automatisch bewaard. Je notities blijven privé bij delen en hergebruik.</p></details></section>`;
}
function tickTraining(){
 const el=$('#training-clock'),t=currentTraining();if(!el||!t)return;
 const remaining=BLOCKS[t.run.index].minutes*60000-trainingElapsed(t);
 el.textContent=clock(Math.max(0,remaining));
 $('#training-timer-label').textContent=remaining<=0?`Tijd verstreken · tik op ${t.run.index===BLOCKS.length-1?'Afronden':'Volgende'} wanneer je klaar bent`:t.run.startedAt!==null?'Resterende tijd':t.run.status==='ready'?'Klaar om te beginnen':'Gepauzeerd';
}
function startTrainingForm(source,edit=false){
 if(!edit&&state.trainings.length>=500){toast('Maximaal 500 trainingen.');return;}
 state.trainingDraft=makeTrainingDraft(source,edit);update();
}
const otherLiveTraining=()=>state.trainings.find(t=>t.id!==state.selectedTrainingId&&t.run.status==='live');
function toggleTrainingClock(){
 const t=currentTraining();if(!t||t.run.status==='ended')return;
 const prev=otherLiveTraining();
 if(prev){
  const paused=prev.run.startedAt===null;
  modal('Vorige training nog open',`<p>De training van ${esc(trainingDateLabel(prev))} ${paused?'is gepauzeerd':'loopt nog'} bij ${BLOCKS[prev.run.index].name}. Wat wil je doen?</p>
   <div class="stack"><button class="primary" data-action="resume-previous-training">${paused?'Vorige hervatten':'Terug naar vorige training'}</button>
   <button data-action="switch-training">Vorige afronden en deze starten</button><button class="text-button" data-action="close">Annuleren</button></div>`);
  return;
 }
 if(t.run.startedAt!==null)pauseTraining(t);else startTraining(t);
 keepAwake();update();
}
function resolveTrainingConflict(startNew){
 const t=currentTraining(),prev=otherLiveTraining();
 if(!prev||t?.run.status!=='ready')return;
 const now=Date.now();
 if(startNew){finishTraining(prev,now);startTraining(t,now);}
 else {state.selectedTrainingId=prev.id;startTraining(prev,now);}
 dialog.close();keepAwake();update();
}
Object.assign(actions,{
 'new-training':()=>startTrainingForm(),
 'cancel-training':()=>{delete state.trainingDraft;update();},
 'open-training':b=>{state.selectedTrainingId=b.dataset.id;update();},
 'edit-training':()=>{const t=currentTraining();if(t?.run.status==='ready')startTrainingForm(t,true);},
 'reuse-training':()=>{const t=currentTraining();if(t)startTrainingForm(t);},
 'training-clock':toggleTrainingClock,
 'resume-previous-training':()=>resolveTrainingConflict(false),
 'switch-training':()=>resolveTrainingConflict(true),
 'training-next':()=>{const t=currentTraining();if(!t||t.run.status!=='live')return;confirmAction(t.run.index===3?'Training afronden':'Volgende onderdeel',t.run.index===3?'De training wordt afgerond en blijft bewaard.':'Je sluit dit onderdeel af. De timer begint opnieuw voor het volgende onderdeel.','confirm-training-next',t.run.index===3?'Afronden':'Volgende');},
 'confirm-training-next':()=>{const t=currentTraining();if(!t)return;nextBlock(t);dialog.close();keepAwake();update();},
 'share-training':()=>{const t=currentTraining();if(!t)return;modal('Trainingsschema delen',`<label class="stack">Bericht<textarea id="summary-text" rows="12">${esc(trainingText(t))}</textarea></label><div class="row"><button class="primary" data-action="copy-summary">Kopiëren</button>${navigator.share?'<button data-action="share-summary">Delen…</button>':''}</div>`);summaryTargetId='';}
});
function rememberTrainingInput({target}){
 const form=target.form,d=state.trainingDraft;
 if(form?.id!=='training-form'||!d)return;
 const {name,value}=target;
 if(/^link[0-3]$/.test(name)){d.links[Number(name.slice(-1))]=value;save();return;}
 if(!['date','start','field','theme'].includes(name))return;
 d[name]=value;
 if(name==='start')d.customStart=true;
 if(name==='date'&&value&&!d.customStart){form.elements.start.value=defaultStart(value);d.start=form.elements.start.value;}
 const {start,field}=form.elements;
 $('#training-time-preview').textContent=[start.value,field.value].filter(Boolean).join(' · ');
 save();
}
document.addEventListener('input',rememberTrainingInput);
document.addEventListener('change',rememberTrainingInput);
document.addEventListener('submit',e=>{
 if(e.target.id!=='training-form')return;e.preventDefault();
 const f=e.target,d=new FormData(f),{trainingDraft}=state;
 if(!trainingDraft)return;
 try{
  const t=createTraining({date:String(d.get('date')),start:String(d.get('start')),field:String(d.get('field')).trim(),theme:String(d.get('theme')).trim(),links:BLOCKS.map((_,i)=>String(d.get('link'+i)))});
  if(trainingDraft?.id){const old=state.trainings.find(x=>x.id===trainingDraft.id);if(!old||old.run.status!=='ready')throw Error('Deze training kan niet meer worden aangepast.');Object.assign(old,{date:t.date,start:t.start,field:t.field,theme:t.theme,links:t.links});state.selectedTrainingId=old.id;}
  else {if(state.trainings.length>=500)throw Error('Maximaal 500 trainingen.');state.trainings.push(t);state.selectedTrainingId=t.id;}
  delete state.trainingDraft;update();toast('Trainingsschema opgeslagen');
 }catch(err){toast(err.message);}
});

render();setInterval(tick,1000);keepAwake();
