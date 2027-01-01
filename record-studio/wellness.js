"use strict";
const {isDate,isTime}=require("./facets");
const {localDay}=require("./model");
const forms=["workout","running","meal","medical-history","medication","injection","routine","skill-goal","skill-session","body-composition"];
const isDose=id=>id==="medication"||id==="injection";
const taken=f=>/^(?:실시|Taken)$/i.test(f.state);
const nonnegative={
  "body-composition":["weight","fatpct","muscle","waist","detail-fat","detail-water"],
  workout:["minutes","sets","reps","kg","detail-rest"],
  running:["ascent","detail-pulse","detail-cadence"],
  meal:["kcal","carbs","protein","fat","detail-fiber","detail-sodium","detail-water"],
  routine:["minutes"],"skill-session":["minutes"]
};
const value=s=>/^(?:\d+\.?\d*|\.\d+)$/.test(String(s??"").trim()) && +s<=1e9?+s:null;
const show=require("./metrics").digits(2);
const part=(n,d)=>show(n*100/d)+"%";
function volume(f){
  const [sets,reps,kg]=[f.sets,f.reps,f.kg].map(value);
  return sets&&reps&&Number.isInteger(sets)&&Number.isInteger(reps)&&kg>0&&!f["detail-split"]?.trim()&&
    sets*reps*kg<=Number.MAX_SAFE_INTEGER?sets*reps*kg:null;
}
function pace(km,seconds){
  const n=Math.round(seconds/km);
  return Number.isSafeInteger(n)&&n>0?Math.floor(n/60)+":"+String(n%60).padStart(2,"0")+" /km":"";
}
function runSeconds(f){
  const m=value(f.minutes),s=value(f.seconds||0);
  return Number.isInteger(m)&&Number.isInteger(s)&&s<60?60*m+s:null;
}
function issue(type,f,at=new Date()){
  if(type==="body-composition"&&(f.fatpct>100||f.weight&&+f.weight===0||f.waist&&+f.waist===0))
    return "체중·허리둘레는 양수, 체지방률은 0~100으로 입력하세요.";
  if(Object.hasOwn(nonnegative,type)&&nonnegative[type].some(key=>f[key]&&value(f[key])===null))
    return "시간·수량은 0 이상 숫자로 입력하세요.";
  if(type==="workout"&&[f.sets,f.reps].some(n=>n&&!Number.isInteger(value(n))))
    return "세트와 반복 수는 정수로 입력하세요.";
  if(isDose(type)){
    if([f.actual,f.scheduled].some(t=>t&&!isTime(t)))return require("./clock").clockError;
    if(taken(f)){
      if(!isTime(f.actual)||!isDate(f.day)||!f.medicine?.trim())return "실시 기록에는 제품명, 기록일, 실제 시각이 필요합니다.";
      if(f.day+"T"+f.actual>localDay(0,at)+"T"+at.toTimeString().slice(0,5))return "미래 시각은 실시로 저장할 수 없습니다.";
    }else if(f.actual||f.dose||f.site)return "실제 시각·사용량·부위는 실시를 선택한 경우에만 기록하세요.";
  }
  if(type==="running"&&((f.seconds&&!(Number.isInteger(value(f.seconds))&&+f.seconds<60))||
     (f.minutes&&!Number.isInteger(value(f.minutes)))||(f.km&&!(value(f.km)>0))))
    return "거리는 양수, 분은 0 이상 정수, 초는 0~59로 입력하세요.";
  if(type==="skill-session"&&([f.tries,f.hits].some(s=>s&&!Number.isInteger(value(s)))||
    f.hits&&f.tries&&+f.hits>+f.tries))return "시도 수와 성공 수를 확인하세요.";
  return "";
}
function insight(id,f){
  if(id==="running"&&value(f.km)&&runSeconds(f))return "평균 페이스 "+pace(+f.km,runSeconds(f));
  if(id==="workout"&&volume(f))return "동일 세트 총 중량 "+show(volume(f))+" kg";
  if(id==="skill-goal"){
    const numbers=[f.baseline,f.target,f.current].map(value);
    const [start,end,position]=numbers;
    if(!numbers.includes(null)&&end!==start)return "시작 대비 진척 "+part(position-start,end-start);
  }
  if(id==="skill-session"&&value(f.tries)&&value(f.hits)!==null&&!issue(id,f))
    return "성공률 "+part(+f.hits,+f.tries);
  if(isDose(id))return issue(id,f)||[f.state,f.scheduled&&"예정 "+f.scheduled,taken(f)&&"실제 "+f.actual].filter(Boolean).join(" · ");
  if(id==="meal")return nutrients([f]);
  return "";
}
function nutrients(entries){
  return [["kcal","kcal"],["carbs","탄수화물 g"],["protein","단백질 g"],["fat","지방 g"],
    ["detail-fiber","식이섬유 g"],["detail-sodium","나트륨 mg"],["detail-water","수분 ml"]]
    .flatMap(([k,label])=>{
      const amounts=entries.map(f=>value(f[k])).filter(v=>v!==null);
      return amounts.length?[show(amounts.reduce((a,b)=>a+b))+" "+label+
        (amounts.length===entries.length?"":" ("+amounts.length+"/"+entries.length+")")]:[];
    }).join(" · ");
}
function groups(entries,field){
  const grouped=new Map();
  for(const f of entries){
    const k=f[field]?.trim();
    if(!k)continue;
    if(!grouped.has(k))grouped.set(k,[]);
    grouped.get(k).push(f);
  }
  return grouped;
}
function overview(mode,rows,today=localDay()){
  const out=[];
  const all=id=>rows.filter(r=>r.type===id).map(r=>r.fields);
  const past=id=>all(id).filter(f=>isDate(f.day)&&f.day<=today);
  const sum=(list,get)=>list.reduce((s,f)=>s+(get(f)??0),0);
  if(mode==="fitness"){
    const runs=past("running").filter(f=>value(f.km));
    const timed=runs.filter(f=>runSeconds(f));
    if(runs.length)out.push("총 거리 "+show(sum(runs,f=>+f.km))+" km");
    if(timed.length)out.push("거리 가중 페이스 "+pace(sum(timed,f=>+f.km),sum(timed,runSeconds))+" ("+timed.length+"/"+runs.length+")");
    for(const [name,list] of groups(past("workout"),"exercise")){
      const sets=list.filter(volume);
      const timed=list.filter(f=>value(f.minutes)!==null);
      if(timed.length||sets.length)out.push([name,timed.length&&show(sum(timed,f=>+f.minutes))+" min",
        sets.length&&show(sum(sets,volume))+" kg ("+sets.length+"/"+list.length+")"].filter(Boolean).join(" · "));
    }
  }
  if(mode==="nutrition"){
    for(const [day,list] of [...groups(past("meal"),"day")].sort(([a],[b])=>b.localeCompare(a)))
      out.push(day+" · "+(nutrients(list)||"영양값 미입력"));
  }
  if(mode==="care"){
    const seen=new Set();
    for(const id of ["medication","injection"]){
      const entries=past(id).filter(f=>taken(f)&&!issue(id,f));
      for(const [name,list] of groups(entries,"medicine")){
        for(const f of list){
          const key=[name.toLowerCase(),f.day,f.actual].join(" · ");
          if(seen.has(key))out.push("같은 시각 기록 확인: "+key);
          seen.add(key);
        }
        const last=list.slice().sort((a,b)=>(b.day+b.actual).localeCompare(a.day+a.actual))[0];
        out.push(name+" · "+(id==="injection"?"주사":"복약")+" · "+list.length+
          " · "+"마지막 기록 "+last.day+" "+last.actual+(last.site?" · "+last.site:""));
      }
    }
    for(const f of all("medical-history"))if(isDate(f.next)&&f.next>=today)
      out.push(f.next+" · "+(f.event||"다음 진료일"));
  }
  if(mode==="growth"){
    for(const [name,list] of groups(past("routine").filter(f=>/^(실행 완료|Done)$/i.test(f.state)),"habit")){
      const days=[...new Set(list.map(f=>f.day))].sort();
      let streak=0,prev;
      for(const day of days){
        streak=prev&&localDay(1,prev+"T12:00:00")===day?streak+1:1;
        prev=day;
      }
      out.push(name+" · "+prev+" · "+"마지막 연속 실행일 수 "+streak);
    }
    for(const f of all("skill-goal")){
      const progress=insight("skill-goal",f);
      if(progress)out.push((f.skill||"성장 목표")+" · "+progress);
    }
    for(const [name,list] of groups(past("skill-session"),"skill")){
      const measured=list.filter(f=>value(f.tries)&&value(f.hits)!==null&&!issue("skill-session",f));
      const timed=list.filter(f=>value(f.minutes)!==null);
      if(timed.length||measured.length)out.push([name,timed.length&&show(sum(timed,f=>+f.minutes))+" min",
        measured.length&&part(sum(measured,f=>+f.hits),sum(measured,f=>+f.tries))].filter(Boolean).join(" · "));
    }
  }
  return out;
}
module.exports={forms,isDose,taken,issue,insight,overview,value,runSeconds,volume};
