"use strict";
const {localDay}=require("./model");
const {isDate}=require("./facets");
const now=()=>Math.floor(Date.now()/1000);
const id=s=>typeof s==="string"&&/^[a-f0-9-]{1,64}$/.test(s);
const sec=n=>Number.isSafeInteger(n)&&n>0&&n<253402214400;
const short=(s,n)=>typeof s==="string"&&s.length<=n&&!/[\r\n]/.test(s);
const tag=s=>short(s,96)&&!/[#\s,]/.test(s);
const norm=s=>s.trim().normalize("NFC").toLowerCase();
const timerTypes=["daily-log","workout","running","routine","skill-session"];
const pad=n=>String(n).padStart(2,"0");
const elapsed=seconds=>[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(pad).join(":");
function validSpans(spans){
  return Array.isArray(spans)&&spans.length<=1000&&spans.every((r,i)=>Array.isArray(r)&&r.length===2&&
    sec(r[0])&&sec(r[1])&&r[1]>r[0]&&r[1]-r[0]<=366*86400&&(!i||r[0]>=spans[i-1][1]));
}
function validTimer(t){
  return t&&id(t.id)&&short(t.title,300)&&!!t.title.trim()&&tag(t.area)&&tag(t.topic)&&
    (t.focus===undefined||Number.isInteger(t.focus)&&t.focus>=1&&t.focus<=1440)&&
    (t.alerted===undefined||typeof t.alerted==="boolean")&&
    (t.logType===undefined||timerTypes.includes(t.logType))&&
    short(t.path,2048)&&validSpans(t.spans)&&
    (t.pendingTrim===undefined||t.started===null&&Number.isInteger(t.pendingTrim)&&
      t.pendingTrim>0&&t.pendingTrim*60<seconds(t))&&
    (t.started===null||sec(t.started)&&
    (!t.spans.length||t.started>=t.spans.at(-1)[1]));
}
function transition(t,action,at=now()){
  if(!validTimer(t)||!sec(at))throw Error("활동 정보를 확인하세요.");
  if(action==="resume"&&t.started===null&&t.spans.length<1000&&(!t.spans.length||at>=t.spans.at(-1)[1])){
    const {pendingTrim,...measured}=t;
    return {...measured,started:at};
  }
  if(action==="pause"&&t.started!==null&&t.started<=at){
    const spans=at===t.started?t.spans:[...t.spans,[t.started,at]];
    if(validSpans(spans))return {...t,started:null,spans};
  }
  throw Error("기기 시각과 타이머 상태를 확인하세요.");
}
function seconds(t,at=now()){
  return t.spans.reduce((n,[a,b])=>n+b-a,0)+(t.started===null?0:Math.max(0,at-t.started));
}
function focusRemaining(t,at=now()){
  return t.focus?Math.max(0,t.focus*60-seconds(t,at)):null;
}
function timerFields(t,moment){
  const n=seconds(t);
  const minutes=String(Math.round(n/60*100)/100);
  switch(t.logType){
    case "workout":return {minutes,exercise:t.title};
    case "running":return {minutes:String(Math.floor(n/60)),seconds:String(n%60)};
    case "routine":return {minutes,habit:t.title};
    case "skill-session":return {minutes,skill:t.topic||t.title,drill:t.title};
    default:return {moment};
  }
}
function trimEnd(t,minutes){
  let remove=minutes*60;
  if(t.started!==null||!Number.isInteger(minutes)||minutes<0||seconds(t)<=remove)
    throw Error("측정 시간보다 작은 분 단위로 입력하세요.");
  const spans=t.spans.slice();
  while(remove){
    const [a,b]=spans.pop();
    if(b-a>remove)spans.push([a,b-remove]);
    remove=Math.max(0,remove-(b-a));
  }
  const {pendingTrim,...measured}=t;
  return {...measured,spans};
}
function manual(day,time,minutes,at=now()){
  const d=new Date(day+"T"+time+":00");
  if(!isDate(day)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!Number.isFinite(+d)||localDay(0,d)!==day||
    pad(d.getHours())+":"+pad(d.getMinutes())!==time||!Number.isInteger(minutes)||minutes<1||minutes>1440)
    throw Error("날짜, 시작 시각과 소요 시간(1~1440분)을 확인하세요.");
  const start=+d/1000,end=start+minutes*60;
  if(end>at)throw Error("끝난 활동만 기록하세요.");
  return [[start,end]];
}
function session(row){
  if(!row.fields.$activity)return null;
  try{
    const s=JSON.parse(row.fields.$activity);
    if(s.v===1&&id(s.id)&&validSpans(s.spans)&&s.spans.length)return s;
  }catch{}
  return null;
}
function sameSession(a,b){
  return a.title===b.title&&a.area===b.area&&a.topic===b.topic&&
    JSON.stringify(a.spans)===JSON.stringify(b.spans);
}
function sessions(rows){
  const byId=new Map();
  let invalid=0;
  for(const row of rows){
    if(!row.fields.$activity)continue;
    const s=session(row);
    if(!s){invalid++;continue;}
    const part=k=>row.tags.find(t=>t.startsWith(k))?.slice(k.length)||"";
    const current={row,path:row.path,title:row.title,tags:row.tags,area:part("area/"),topic:part("topic/"),actual:true,spans:s.spans};
    if(byId.has(s.id)){
      invalid++;
      const prev=byId.get(s.id);
      if(!prev)continue;
      if(!sameSession(prev,current)){byId.set(s.id,null);invalid++;continue;}
      if(prev.path<=current.path)continue;
    }
    byId.set(s.id,current);
  }
  return {byId,invalid};
}
function alreadyLogged(rows,t){
  const {byId}=sessions(rows);
  if(!byId.has(t.id))return false;
  const existing=byId.get(t.id);
  if(!existing||!sameSession(existing,t))throw Error("같은 ID의 활동 내용이 다릅니다. 원본과 타이머를 확인하세요.");
  return true;
}
// Split by local calendar days, not fixed 24-hour windows. Epoch seconds
// remain the accounting unit on days that skip or repeat a clock hour.
function collect(rows){
  const entries=[];
  let {byId,invalid}=sessions(rows);
  for(const s of byId.values()){
    if(!s)continue;
    const {spans,...data}=s;
    for(const [a,b] of spans){
      let start=a;
      while(start<b){
        const d=new Date(start*1000);
        const day=localDay(0,d);
        d.setHours(24,0,0,0);
        const end=Math.min(b,+d/1000);
        if(!(end>start)){invalid++;break;}
        entries.push({...data,day,start,end});
        start=end;
      }
    }
  }
  return {entries,invalid};
}
function union(rows){
  let total=0,end=-Infinity;
  for(const t of [...rows].sort((a,b)=>a.start-b.start)){
    total+=Math.max(0,t.end-Math.max(t.start,end));
    end=Math.max(end,t.end);
  }
  return total;
}
const goalKinds={all:"전체 활동",area:"분류",topic:"주제",title:"활동명"};
const goalPeriods={today:"매일",week:"매주",month:"매월"};
function validGoal(g){
  return g&&id(g.id)&&Object.hasOwn(goalPeriods,g.period)&&Object.hasOwn(goalKinds,g.kind)&&
    short(g.value,300)&&(g.kind==="all"?g.value==="":!!g.value.trim()&&(g.kind==="title"||tag(g.value)))&&
    Number.isInteger(g.minutes)&&g.minutes>0&&g.minutes<=({today:1440,week:10080,month:44640})[g.period];
}
function goalPatch(prefs,old,next){
  const goals=prefs.goals||[],prev=goals.find(g=>g.id===(old||next).id);
  if(JSON.stringify(prev)!==JSON.stringify(old??undefined))throw Error("목표가 변경됐습니다. 다시 열어 주세요.");
  if(!next)return {goals:goals.filter(g=>g!==prev)};
  if(!validGoal(next)||prev&&prev.id!==next.id)throw Error("목표 항목과 시간을 확인하세요.");
  if(!prev&&goals.length>=100)throw Error("목표는 최대 100개까지 저장할 수 있습니다.");
  if(goals.some(g=>g!==prev&&g.kind===next.kind&&g.period===next.period&&norm(g.value)===norm(next.value)))
    throw Error("같은 항목의 목표가 이미 있습니다.");
  return {goals:prev?goals.map(g=>g===prev?next:g):[next,...goals]};
}
function match(e,g){
  return g.kind==="all"||norm(e[g.kind])===norm(g.value);
}
function progress(entries,goal,from,to){
  const selected=entries.filter(e=>e.day>=from&&e.day<=to&&match(e,goal));
  const actual=union(selected),target=goal.minutes*60;
  return {actual,target,remaining:Math.max(0,target-actual),percent:Math.floor(actual*100/target)};
}
module.exports={now,norm,elapsed,validTimer,transition,seconds,focusRemaining,timerTypes,timerFields,trimEnd,manual,session,alreadyLogged,collect,union,goalKinds,goalPeriods,validGoal,goalPatch,match,progress};
