"use strict";
const {profile}=require("./sheet-profiles");
const {itinerary,kinds}=require("./sheet-travel");
const {isDate,isTime}=require("./facets");
const {readClock}=require("./clock");
const limit=180;
const metric={
  route:["소요(분)","비용(원)"],duration:["소요(분)"],elapsed:["경과(분)"],
  score:["정답·성공","전체 시도"],rank:["점수(0~10)","가중치"],
  cost:["수량","단가(원)"],delta:["이전 값","이후 값"],
  volume:["중량(kg)","반복 횟수"],pace:["거리(km)","기록(분:초)"],
  nutrition:["열량(kcal)","단백질(g)"]
};
const columns=mode=>metric[mode]||[];
const present=v=>v!=null&&v!=="";
const fmt=require("./metrics").digits(3);
function seconds(value){
  const m=/^(\d{1,4}):([0-5]\d)$/.exec(value);
  return m?+m[1]*60+Number(m[2]):null;
}
function pace(sec){
  const n=Math.round(sec);
  return Math.floor(n/60)+":"+String(n%60).padStart(2,"0");
}
function validNumber(value,mode,key){
  if(!present(value))return true;
  if(mode==="pace"&&key==="b")return seconds(value)>0;
  if(!/^-?\d+(?:\.\d{1,4})?$/.test(value)||Math.abs(+value)>1e9)return false;
  if(mode==="delta")return true;
  if(+value<0)return false;
  if(mode==="rank")return key==="a"?+value<=10:+value>0&&+value<=1000;
  if(mode==="pace")return +value>0&&+value<=100000;
  if(["route","duration","elapsed","score"].includes(mode)||key==="b"&&["volume","cost"].includes(mode)){
    if(!/^\d+$/.test(value))return false;
    if((mode==="route"||mode==="duration")&&key==="a")return +value<=1440;
    if(key==="b"&&["score","volume"].includes(mode))return +value>0;
  }
  return true;
}
function issue(mode,r){
  if(!r.title?.trim())return "항목 이름을 입력하세요.";
  if(r.time&&!isTime(readClock(r.time)))return require("./clock").clockError;
  if(r.date&&!isDate(r.date))return "날짜를 확인하세요.";
  for(const [i,key] of ["a","b"].entries()){
    if(!validNumber(r[key],mode,key))return columns(mode)[i]+" · 입력값을 확인하세요.";
  }
  if(mode==="score"&&present(r.a)&&present(r.b)&&+r.a>+r.b)return "성공 횟수가 전체보다 큽니다.";
  if(mode==="cost"&&present(r.a)&&present(r.b)&&+r.a*+r.b>1e13)return "금액이 너무 큽니다.";
  return "";
}
function decode(text,type){
  if(text==null)return [];
  // Reject unfamiliar versions and data we cannot round trip; keep raw bytes on the record.
  try{
    const s=JSON.parse(text);
    if(s?.v!==1||typeof s.type!=="string"||type&&s.type!==type||Object.keys(s).length!==3||
      !Array.isArray(s.rows)||s.rows.length>limit)return null;
    const {mode}=profile(s.type);
    const keys=["title","note","ref",...["a","b"].slice(0,columns(mode).length)];
    if(mode==="action")keys.push("date");
    if(mode==="route")keys.push("time","kind");
    for(const r of s.rows){
      if(!r||typeof r!=="object"||Array.isArray(r))return null;
      for(const [k,v] of Object.entries(r)){
        if((k==="done"||k==="skip"&&mode==="route"&&r.kind!=="day")&&typeof v==="boolean")continue;
        if(!keys.includes(k)||typeof v!=="string"||k==="kind"&&!Object.hasOwn(kinds,v))return null;
      }
    }
    return s.rows;
  }catch{return null;}
}
function encode(type,rows){
  return JSON.stringify({v:1,type,rows:rows.map(r=>r.time?{...r,time:readClock(r.time)}:r)});
}
function calculate(type,rows,fields={},today=""){
  const {mode}=profile(type);
  const done=rows.filter(r=>r.done).length;
  const count=done+"/"+rows.length;
  if(mode==="route")return {...itinerary(rows.map(r=>r.time?{...r,time:readClock(r.time)}:r),fields),count};
  const totals=[],names=columns(mode);
  const cited=new Map();
  const compareSource=["paper","paper-writing","research","reading","bookmark"].includes(type);
  let pairs=0,sum=0,x=0,y=0,na=0,nb=0,late=0,earliest="",best=null,last=null;
  const items=rows.map((r,i)=>{
    let info="",warning="";
    const problem=issue(mode,r);
    if(problem)return {info,warning:problem};
    if(compareSource&&r.note?.trim()){
      const key=r.note.normalize().trim().replace(/\s+/g," ").toLowerCase();
      if(cited.has(key))warning="같은 출처 표기 · #"+cited.get(key);
      else cited.set(key,i+1);
    }
    const a=present(r.a)?+r.a:null;
    let b=present(r.b)?mode==="pace"?seconds(r.b):+r.b:null;
    if(mode==="rank"&&b==null)b=1;
    if(mode==="action"&&r.date&&!r.done){
      if(!earliest||r.date<earliest)earliest=r.date;
      if(r.date<today){late++;warning="기한 지남";}
    }
    if(mode==="revision"&&r.ref&&r.note){
      const d=Array.from(r.ref.normalize()).length-Array.from(r.note.normalize()).length;
      info=(d>0?"+":"")+d+"자";
    }
    if(mode==="elapsed"&&a!=null){
      if(last!=null) {
        if(a<last)warning="시간 역전";
        else info="+"+(a-last)+"분";
      }
      last=a;
    }
    if(mode==="duration"&&a!=null)info=fmt(x)+"–"+fmt(x+a)+"분";
    if(names.length===2&&mode!=="nutrition"&&(a==null||b==null))return {info,warning};
    if(a!=null){x+=a;na++;}
    if(b!=null){y+=b;nb++;}
    if(a==null||b==null)return {info,warning};
    pairs++;
    switch(mode){
      case "pace":info=pace(b/a)+" /km";break;
      case "volume":sum+=a*b;info=fmt(a*b)+" kg";break;
      case "cost":sum+=a*b;info=fmt(a*b)+"원";break;
      case "score":info=fmt(100*a/b)+"%";break;
      case "delta":info=fmt(b-a)+(a>0?" ("+fmt((b-a)*100/a)+"%)":"");break;
      case "rank":
        info=fmt(a*b);
        if(best===null||best.value<a*b)best={value:a*b,index:i};
        break;
    }
    return {info,warning};
  });
  if(late)totals.push("기한 지남 "+late);
  if(cited.size)totals.push("출처 표기 "+cited.size);
  if(earliest)totals.push(earliest);
  if(mode==="duration"&&na)totals.push(fmt(x)+"분");
  if(mode==="nutrition"){
    if(na)totals.push(fmt(x)+" kcal ("+na+"/"+rows.length+")");
    if(nb)totals.push(fmt(y)+" g ("+nb+"/"+rows.length+")");
  }
  if(pairs){
    if(mode==="pace")totals.push(fmt(x)+" km",pace(y),pace(y/x)+" /km");
    if(mode==="volume")totals.push(fmt(sum)+" kg");
    if(mode==="cost")totals.push(fmt(sum)+"원");
    if(mode==="score")totals.push(fmt(x)+" / "+fmt(y),fmt(100*x/y)+"%");
    if(best)totals.push("최고점 · "+rows[best.index].title);
  }
  if(names.length&&mode!=="nutrition"&&mode!=="elapsed"){
    const missing=rows.length-(names.length===1?na:pairs);
    if(missing)totals.push("미집계 "+missing);
  }
  // A transfer is a snapshot of complete measurements, never a partial total.
  const fill={};
  if(rows.length){
    if(type==="running"&&pairs===rows.length)Object.assign(fill,{km:+x.toFixed(4),minutes:Math.floor(y/60),seconds:y%60});
    if(type==="skill-session"&&pairs===rows.length)Object.assign(fill,{hits:x,tries:y});
    if(["routine","recipe"].includes(type)&&na===rows.length)fill.minutes=x;
    if(type==="meal"){
      if(na===rows.length)fill.kcal=+x.toFixed(4);
      if(nb===rows.length)fill.protein=+y.toFixed(4);
    }
    if(type==="workout"&&pairs===rows.length&&rows.every(r=>r.a===rows[0].a&&r.b===rows[0].b))
      Object.assign(fill,{kg:+rows[0].a,reps:+rows[0].b,sets:rows.length});
  }
  return {count,info:totals.join(" · "),items,fill};
}
function markdown(type,rows,fields={},today="",pending=false){
  const spec=profile(type),report=calculate(type,rows,fields,today);
  const names=columns(spec.mode);
  const lines=[pending&&spec.mode==="route"?"":report.info];
  let day=-1;
  for(const [i,r] of rows.entries()){
    if(pending&&(r.done||r.skip))continue;
    const m=report.items[i];
    if(m.day!=null&&day!==m.day){
      day=m.day;
      lines.push("### "+(m.date||"D"+(m.day+1)));
    }
    const labels=[m.time,m.until&&"→ "+m.until,r.title, r.date, m.info,!m.first&&m.day==null&&m.warning];
    lines.push("- ["+(r.done?"x":" ")+"] "+labels.filter(Boolean).join(" · "));
    for(const [label,value] of [[spec.note,r.note],[spec.ref,r.ref],[names[0],r.a],[names[1],r.b],["고정 시각",r.time]])
      if(label&&present(value))lines.push("  - "+label+": "+value.replace(/\r?\n/g,"\n    "));
  }
  return lines.filter(Boolean).join("\n");
}
function describe(text,fields){
  const rows=decode(text);
  if(!rows)return null;
  const {type}=JSON.parse(text);
  return [profile(type).label,markdown(type,rows,fields)];
}
function adopted(type,rows){
  return rows.map(r=>r.done&&r.ref?.trim()?r.ref:r.note).filter(Boolean).join(type==="poetry"?"\n":"\n\n");
}
module.exports={limit,columns,issue,decode,encode,calculate,markdown,describe,adopted};
