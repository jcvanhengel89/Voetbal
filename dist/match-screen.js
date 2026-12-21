import {matchSides} from './model.js';
import {needsKeeperChange,proposeSubstitutions} from './coaching.js';
import {clock,esc} from './format.js';

const countdown=ms=>clock(Math.ceil(ms/1000)*1000).replace(/^0(?=\d:)/,'');
export const swapCountdown=ms=>`Over ${countdown(ms)} wisselen`;

function sideView({side,name,goals},m,locked){
 const us=side==='us',label=esc(name);
 return `<div class="score-team ${us?'our-team':''}">
  <span class="team-owner">${us?'Ons team':m.home?'Uit':'Thuis'}</span>
  <span class="team-name">${label}</span>
  <strong class="score-value">${goals}</strong>
  ${locked?'':`<div class="score-controls">
   <button class="goal-minus" data-action="minus-${side}" aria-label="Doelpunt verwijderen voor ${label}" ${goals?'':'disabled'}>−</button>
   <button class="goal ${us?'us':''}" data-action="goal-${side}" aria-label="Doelpunt voor ${label}" ${m.status==='ready'?'disabled':''}>+ Goal</button></div>`}</div>`;
}

export function matchBoard(m,{focus=false,date,locked=false,finishControls=''}){
 const live=m.status==='live',running=m.startedAt!==null,ended=m.status==='ended';
 const status=ended?'Afgelopen':live?running?'Loopt':'Gepauzeerd':'Voor de aftrap';
 const controls=ended?finishControls:`<button class="primary" data-action="clock">${running?'Ⅱ Pauze':live?'▶ Hervatten':'▶ Aftrap'}</button>
  ${!live?'':m.half===1?'<button class="ghost" data-action="second-half">2e helft</button>':'<button class="ghost" data-action="finish">Afronden</button>'}`;
 const title=focus?`<span class="focus-half">${m.half}e helft · ${status}</span>
   <button class="exit-focus" id="exit-focus" data-action="exit-focus" aria-label="Volledig scherm sluiten">Sluiten <span aria-hidden="true">×</span></button>`:
  `<span class="small muted">${esc(date)} · ${m.home?'Thuis':'Uit'}</span><span class="pill match-status ${running?'running':''}">${status}</span>`;
 return `<section class="card scoreboard${focus?' focus-board':''}" aria-label="Score en wedstrijdklok">
  <div class="card-head">${title}</div>
  <div class="score-line">${matchSides(m).map(team=>sideView(team,m,locked)).join('<span class="separator">:</span>')}</div>
  <div class="timer"><div class="clock" id="clock" role="timer">00:00</div><p class="timer-label" id="timer-label"></p>
   <div class="row">${controls}</div>
  </div>
  ${focus?'<div id="focus-advice"></div>':''}
 </section>`;
}

// Rehearse only the next substitution, on a stopped copy of the match.
// At half-time let the coach choose or draw the keeper first.
export function nextChange(s,plan){
 const m=s.match,players=s.players.filter(p=>p.present);
 const names=new Map(players.map(p=>[p.id,p.name]));
 const result=(label,action='',detail='',due=false)=>({label,action,detail,due});
 const atBreak=m.half===1&&plan&&plan.nextSwapAtMs!==null&&plan.nextSwapAtMs>=plan.keeper.changeAtMs-1;
 if(needsKeeperChange(m)&&players.length>1)return result('Kies of loot de keeper','suggest-keeper','',true);
 if(m.lineup.some(id=>!id)&&players.length>m.lineup.filter(Boolean).length)return result('Opstelling aanvullen','kickoff-lineup');
 if(!plan||atBreak||plan.nextSwapInMs===null){
  if(m.half===1&&players.length>1){
   const next=names.get(m.secondKeeperId);
   return result('Keeper na rust','choose-keeper',next?esc(next):'Nog te kiezen');
  }
  return result(players.length<=6?'Geen wisselspelers':'Geen wissel meer gepland');
 }
 const due=plan.status==='due';
 const match={...m,elapsed:plan.nextSwapAtMs,startedAt:null};
 const {changes}=proposeSubstitutions({match,players});
 const who=ids=>ids.filter(Boolean).map(id=>esc(names.get(id))).join(', ');
 const incoming=who(changes.map(c=>c.inId)),outgoing=who(changes.map(c=>c.outId));
 const detail=incoming?`<span>In: ${incoming}</span>${outgoing?`<span>Uit: ${outgoing}</span>`:''}`:'';
 return result(due?'Nu wisselen':swapCountdown(plan.nextSwapInMs),due?'suggest-subs':'rotation-schedule',detail,due);
}

export function focusAdvice({label,action,detail,due}){
 if(!action)return `<span class="focus-empty">${label}</span>`;
 return `<button data-action="${action}" class="focus-next${due?' due':''}">
  <strong id="next-countdown">${label}</strong>
  ${detail?`<small>${detail}</small>`:''}</button>
  ${action==='suggest-subs'?'<button class="focus-delay" data-action="snooze-swap">Over 2 minuten</button>':''}`;
}
