import {elapsed} from './model.js';

export const PREFERRED_LINES={any:'Geen voorkeur',defence:'Verdediging',midfield:'Middenveld',attack:'Aanval'};
export function positionLine(formation,index){
 if(index===0)return 'keeper';
 if(index<3)return 'defence';
 return index<(formation==='1-2-1-2'?4:5)?'midfield':'attack';
}
// Integrate actual intervals, including changes in formation and goalkeeping.
export function lineMinutes(m,now=Date.now()){
 const result=Object.create(null),end=elapsed(m,now);let at=0,lineup=m.initialLineup,formation=m.initialFormation||'1-2-2-1';
 const add=until=>{for(let i=0;i<lineup.length;i++){const id=lineup[i];if(!id)continue;result[id]??={keeper:0,defence:0,midfield:0,attack:0};result[id][positionLine(formation,i)]+=Math.max(0,until-at);}at=until;};
 for(const e of m.events){if(e.at>end)break;if(e.type==='lineup'||e.type==='formation'){add(e.at);if(e.type==='lineup')lineup=e.lineup;else formation=e.formation;}}
 add(end);return result;
}
