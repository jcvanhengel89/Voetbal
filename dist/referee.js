export const refereeSide = side => side==='home'||side==='away';
export const refereeTeam = (m,side) => (side==='home'?m.home:m.away)||(side==='home'?'Thuis':'Uit');
export const freshReferee = () => ({home:'',away:'',periodMinutes:25,periods:2,period:1,status:'ready',elapsed:0,startedAt:null,goals:[]});
export const refereeElapsed = (m,now=Date.now()) => m.elapsed+(m.startedAt===null?0:Math.max(0,now-m.startedAt));

export function pauseReferee(m,now=Date.now()){
 m.elapsed=refereeElapsed(m,now);
 m.startedAt=null;
}
export function toggleRefereeClock(m,now=Date.now()){
 if(m.status==='ended')return false;
 if(m.startedAt!==null)pauseReferee(m,now);
 else {m.status='live';m.startedAt=now;}
 return true;
}
export function nextRefereePeriod(m){
 if(m.status!=='live'||m.period>=m.periods)return false;
 m.period++;m.elapsed=0;m.startedAt=null;
 return true;
}
export function finishReferee(m,now=Date.now()){
 if(m.status!=='live')return false;
 pauseReferee(m,now);m.status='ended';
 return true;
}
export const scoreEditable=(m,correction=null)=>m.status==='live'||(m.status==='ended'&&correction===m);

export function refereeGoal(m,side,now=Date.now(),correction=null){
 if(!refereeSide(side)||!scoreEditable(m,correction))return null;
 if(m.goals.length>=2000)throw Error('Maximaal 2000 doelpunten per wedstrijd.');
 const goal={id:globalThis.crypto.randomUUID(),side,period:m.period,at:refereeElapsed(m,now),scorer:''};
 m.goals.push(goal);
 delete m.removedGoal;
 return goal;
}
export function removeRefereeGoal(m,side,correction=null){
 if(!refereeSide(side)||!scoreEditable(m,correction))return false;
 const index=m.goals.findLastIndex(g=>g.side===side);
 if(index<0)return false;
 const [goal]=m.goals.splice(index,1);
 m.removedGoal={goal,index};
 return true;
}
export function restoreRefereeGoal(m,correction=null){
 if(!m.removedGoal||!scoreEditable(m,correction))return false;
 const {index,goal}=m.removedGoal;
 m.goals.splice(index,0,goal);
 delete m.removedGoal;
 return true;
}
const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
export function validateReferee(m){
 const fail=()=>{throw Error('De scheidsrechterswedstrijd in deze back-up is ongeldig.');};
 const str=(v,max)=>typeof v==='string'&&v.length<=max;
 const millis=v=>Number.isSafeInteger(v)&&v>=0;
 if(!m||!str(m.home,80)||!str(m.away,80)||!integer(m.periodMinutes,1,120)||!integer(m.periods,1,4)||!integer(m.period,1,m.periods)
  ||!['ready','live','ended'].includes(m.status)||!millis(m.elapsed)||!(m.startedAt===null||(m.status==='live'&&millis(m.startedAt)))
  ||!Array.isArray(m.goals)||m.goals.length>2000)fail();
 if(m.status==='ready'&&(m.period!==1||m.elapsed!==0||m.goals.length))fail();
 const undo=m.removedGoal;
 if(undo!==undefined&&(!undo||m.status==='ready'||m.goals.length>=2000||!integer(undo.index,0,m.goals.length)))fail();
 const ids=new Set();
 for(const g of undo?[...m.goals,undo.goal]:m.goals){
  if(!g||!str(g.id,80)||!g.id||ids.has(g.id)||!refereeSide(g.side)||!integer(g.period,1,m.period)||!millis(g.at)||!str(g.scorer,60))fail();
  ids.add(g.id);
 }
 return m;
}
