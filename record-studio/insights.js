"use strict";
const {isDate,isTime}=require("./facets");
const {localDay}=require("./model");
const {decode,calculate,columns,issue}=require("./sheets");
const {profile}=require("./sheet-profiles");
const W=require("./wellness");
const modes={health:"건강·운동",body:"체성분",cross:"식단·운동",growth:"성장",compare:"세부 비교"};
const body={weight:"체중(kg)",fatpct:"체지방률(%)",muscle:"골격근량(kg)",waist:"허리둘레(cm)","detail-fat":"체지방량(kg)","detail-water":"체수분량(L)"};
const food={kcal:"열량(kcal)",protein:"단백질(g)",carbs:"탄수화물(g)",fat:"지방(g)"};
const move={minutes:"운동 시간(분)",km:"러닝(km)",volume:"총 중량(kg)"};
const {group,digits}=require("./metrics");
const decimal=digits(2,"");
const fmt=n=>Number.isFinite(n)?decimal(n):"—";
const sum=xs=>xs.length?xs.reduce((s,n)=>s+n,0):null;
const mean=xs=>xs.length?sum(xs)/xs.length:null;
const norm=x=>String(x??"").normalize().trim().toLowerCase();
const offset=(day,n)=>localDay(n,day+"T12:00:00");
const elapsed=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000)+1;
const delta=(a,b)=>[a,b].every(Number.isFinite)?(a>b?"+":"")+fmt(a-b):"—";
function windowFor(q,today){
  if(q.period==="all")return {from:"",to:q.mode==="compare"?"9999-12-31":today};
  if(q.period==="custom"){
    if(!isDate(q.from)||!isDate(q.to)||q.from>q.to)return null;
    return {from:q.from,to:q.to};
  }
  return {from:offset(today,1-([7,30,90].includes(+q.period)?+q.period:30)),to:today};
}
function enrich(row){
  const {fields:f,type}=row;
  const steps=decode(f.$steps,type);
  const fill=steps?.length&&type!=="workout"?calculate(type,steps,f).fill||{}:{};
  const v=k=>W.value(f[k]||fill[k]);
  const out={row,f,type,day:f.day,created:+new Date(row.created)};
  if(type==="meal")for(const k in food)out[k]=v(k);
  if(type==="running"){
    const secs=W.runSeconds(f.minutes||f.seconds?f:fill);
    out.minutes=secs==null?null:secs/60;
    out.km=v("km")||null;
  }
  if(type==="workout"){
    out.minutes=v("minutes");
    out.volume=W.volume(f);
    if(!f.sets&&!f.kg&&!f.reps&&steps?.length&&steps.every(r=>r.a&&r.b&&!issue("volume",r))){
      const n=sum(steps.map(r=>r.a*r.b));
      if(n<=Number.MAX_SAFE_INTEGER)out.volume=n;
    }
  }
  if(type==="skill-session"){
    out.focus=v("minutes");
    const pair=f.hits||f.tries?f:fill;
    const [h,t]=[W.value(pair.hits),W.value(pair.tries)];
    if(Number.isInteger(h)&&Number.isInteger(t)&&h<=t&&t>0){out.hits=h;out.tries=t;}
  }
  if(type==="routine"&&/^(실행 완료|Done)$/i.test(f.state))out.routine=v("minutes");
  return out;
}
// A missing measurement differs from a measured zero, including within one day.
function daily(entries){
  return [...group(entries,x=>x.day)].map(([day,xs])=>{
    const d={day,xs};
    for(const key of [...Object.keys(food),...Object.keys(move),"focus","hits","tries","routine"]){
      const ns=xs.filter(x=>Object.hasOwn(x,key)).map(x=>x[key]);
      d[key]=ns.every(Number.isFinite)?sum(ns):null;
    }
    d.rate=d.tries?100*d.hits/d.tries:null;
    return d;
  });
}
function compare(rows,q,from,to,today,out){
  const {mode,title,note,ref}=profile(q.type);
  const labels=columns(mode),search=norm(q.text);
  const entries=[];
  const selected=q.paths&&new Set(q.paths);
  out.candidates=[];
  // These modes have positional results, so filtering before calculation
  // would change the original itinerary, elapsed or cumulative times.
  const positional=["route","elapsed","duration"].includes(mode);
  for(const row of rows){
    if(row.type!==q.type||!row.fields.$steps)continue;
    const included=!selected||selected.has(row.path);
    const f=row.fields,steps=decode(f.$steps,q.type);
    if(!steps){if(included)out.invalid++;continue;}
    const calc=positional?calculate(q.type,steps,f,today):null;
    const fallback=[f.day,f.$when,f.start,row.created&&localDay(0,row.created)].find(d=>d&&isDate(d));
    steps.forEach((s,i)=>{
      if(s.skip||s.kind==="day"||search&&![s.title,s.ref,s.note,row.title].some(v=>norm(v).includes(search)))return;
      const item=calc?.items[i];
      const day=s.date||item?.date||fallback;
      if(issue(mode,s)){if(included)out.invalid++;return;}
      if(!day?from:day<from||day>to)return;
      // Keep unchecked sources available for re-selection under the same filters.
      if(out.candidates.at(-1)!==row)out.candidates.push(row);
      if(!included)return;
      entries.push({row,day:day||"",s,info:item?.info});
    });
  }
  entries.sort((a,b)=>a.day.localeCompare(b.day));
  const all=entries.map(x=>x.s);
  const source=group(entries,e=>e.row);
  out.cards=[["원본 노트",source.size],["세부 항목",all.length],["완료",all.filter(r=>r.done).length]];
  if(!["route","elapsed"].includes(mode)){
    const calc=calculate(q.type,all,{},today);
    if(!positional)entries.forEach((entry,i)=>entry.info=calc.items[i].info);
    if(mode!=="delta")out.hint=calc.info;
  }
  if(mode==="route")out.hint=labels.map((l,i)=>l+" "+fmt(sum(all.map(s=>s[i?"b":"a"]).filter(Boolean).map(Number)))).join(" · ");
  const plotKeys={score:"성공률(%)",nutrition:labels[0],duration:labels[0],route:labels[0],volume:move.volume,cost:"금액(원)",pace:"페이스(초/km)"};
  if(plotKeys[mode]){
    const points=[];
    for(const [row,grouped] of source){
      const rs=grouped.map(x=>x.s).filter(s=>s.a&&(!["score","volume","cost","pace"].includes(mode)||s.b));
      if(!rs.length)continue;
      const a=sum(rs.map(s=>+s.a));
      const y=mode==="score"?100*a/sum(rs.map(s=>+s.b)):mode==="pace"?sum(rs.map(s=>{
        const [m,t]=s.b.split(":");return +m*60+(+t);
      }))/a:["volume","cost"].includes(mode)?sum(rs.map(s=>s.a*s.b)):a;
      points.push([row.title,y]);
    }
    out.plot={names:[plotKeys[mode]],points,bar:true};
  }
  out.header=["날짜","원본 노트",title,...labels,"결과",note,ref];
  out.lines=entries.reverse().map(({row,day,s,info})=>({rows:[row],cells:[day,row.title,s.title,...[s.a,s.b].slice(0,labels.length),[s.done?"✓":"",info].filter(Boolean).join(" "),s.note,s.ref]}));
}
function scoped(rows,q){
  if(q.scope==null)return rows;
  const paths=new Set(Array.isArray(q.scope)?q.scope:[]);
  return rows.filter(r=>paths.has(r?.path));
}
// A filtered bulk action must not change the inclusion of hidden sources.
function selectionPaths(rows,q,candidates,checked){
  const visible=new Set(candidates.map(r=>r.path));
  const previous=q.paths&&new Set(q.paths);
  const all=new Set(scoped(rows,q).filter(r=>r?.type===q.type&&r.fields?.$steps).map(r=>r.path));
  const next=[...all].filter(path=>visible.has(path)?checked.has(path):!previous||previous.has(path));
  return next.length===all.size?undefined:next;
}
function report(rows,q={},today=localDay()){
  const mode=q.mode||"health",win=windowFor(q,today);
  const out={cards:[],header:[],lines:[],notes:[],invalid:0,hint:""};
  if(!win)return {...out,error:"기간을 확인하세요."};
  const {from,to}=win;
  const before=from?offset(from,-elapsed(from,to)):"";
  const seen=new Set(),tag=norm(q.tag).replace(/^#/,"");
  const selected=scoped(rows,q).filter(r=>{
    if(!r?.fields||seen.has(r.path||r)||tag&&!r.tags?.some(t=>norm(t)===tag))return false;
    seen.add(r.path||r);
    return true;
  });
  if(mode==="compare"){
    compare(selected,q,from,to,today,out);
    return out;
  }
  const types={health:W.forms.filter(t=>!t.startsWith("skill-")),body:["body-composition"],cross:["meal","running","workout"],growth:["skill-goal","skill-session","routine"]}[mode];
  const goals=[],entries=[];
  for(const r of selected){
    if(!types.includes(r.type))continue;
    const f=r.fields;
    if(mode==="growth"&&q.skill&&norm(f.skill||f.habit)!==norm(q.skill)||mode==="body"&&q.device&&norm(f.device)!==norm(q.device))continue;
    if(r.type==="skill-goal"){goals.push(r);continue;}
    if(!isDate(f.day)){out.invalid++;continue;}
    if(f.day>today||f.day>to||f.day<before)continue;
    entries.push(enrich(r));
  }
  entries.sort((a,b)=>a.day.localeCompare(b.day)||String(a.f.$time||"").localeCompare(String(b.f.$time||""))||a.created-b.created);
  const now=entries.filter(e=>e.day>=from),past=entries.filter(e=>e.day<from);
  const days=daily(now),previous=daily(past);
  const values=(ds,k)=>ds.map(d=>d[k]).filter(Number.isFinite);
  function card(name,calc){
    const n=calc(days);
    out.cards.push([name,n,from&&previous.length?delta(n,calc(previous)):""]);
  }
  const total=k=>list=>sum(values(list,k));
  const series=(list,keys,names,bar=false)=>{
    out.plot={names,points:list.filter(d=>keys.some(k=>Number.isFinite(d[k]))).map(d=>[d.day,...keys.map(k=>d[k])]),bar};
  };
  const table=(ds,keys,names)=>{
    out.header=["날짜",...names,"원본 노트"];
    out.lines=ds.slice().reverse().map(d=>({rows:d.xs.map(x=>x.row),cells:[d.day,...keys.map(k=>fmt(d[k])),d.xs.map(x=>x.row.title).join(", ")]}));
  };
  if(mode==="body"){
    const metric=Object.hasOwn(body,q.metric)?q.metric:"weight";
    const measurements=[];
    for(const d of days){
      const readings=d.xs.filter(x=>W.value(x.f[metric])!==null&&!W.issue(x.type,{[metric]:x.f[metric]}));
      const last=readings.at(-1);
      if(last)measurements.push({...d,y:+last.f[metric],last});
    }
    const ys=values(measurements,"y"),latest=ys.at(-1);
    out.cards=[["최근 측정",latest],["첫 측정 대비",ys.length>1?delta(latest,ys[0]):"—"],["평균",mean(ys)],["측정일 수",ys.length]];
    series(measurements,["y"],[body[metric]]);
    out.header=["측정일",body[metric],"측정 기기","측정 조건","원본 노트"];
    out.lines=now.slice().reverse().map(x=>({rows:[x.row],cells:[x.day,x.f[metric],x.f.device,x.f["detail-conditions"],x.row.title]}));
    out.hint="같은 날에는 선택한 지표의 마지막 유효값을 사용합니다.";
  }else if(mode==="cross"){
    const x=Object.hasOwn(food,q.food)?q.food:"kcal",y=Object.hasOwn(move,q.move)?q.move:"minutes";
    const paired=days.filter(d=>d[x]!=null&&d[y]!=null);
    out.cards=[["비교 가능한 날",paired.length],["평균 · "+food[x],mean(values(paired,x))],["평균 · "+move[y],mean(values(paired,y))],["비교 제외",days.length-paired.length]];
    series(paired,[x,y],[food[x],move[y]]);
    table(days,[x,y],[food[x],move[y]]);
    out.hint="두 항목이 모두 기록된 날짜만 비교합니다. 일부 값이 비면 해당 합계는 제외합니다.";
  }else if(mode==="growth"){
    card("집중 시간(분)",total("focus"));
    card("연습일",ds=>ds.filter(d=>d.xs.some(x=>x.type==="skill-session")).length);
    card("성공률(%)",ds=>total("tries")(ds)?100*total("hits")(ds)/total("tries")(ds):null);
    card("루틴 완료일",ds=>ds.filter(d=>d.xs.some(x=>"routine" in x)).length);
    series(days,["focus","rate"],["집중 시간(분)","성공률(%)"]);
    table(days,["focus","rate","routine"],["집중 시간(분)","성공률(%)","루틴(분)"]);
    for(const row of goals){
      const f=row.fields;
      out.notes.push({row,text:[f.skill||row.title,W.insight(row.type,f),[f.current,f.target].filter(Boolean).join(" / ")+" "+(f.unit||""),f["detail-next"],f.due].filter(Boolean).join(" · ")});
    }
    for(const [name,rs] of group(now.filter(x=>x.type==="skill-session"),x=>x.f.skill||x.row.title)){
      const scored=rs.filter(x=>x.tries);
      out.notes.push({row:rs.at(-1).row,text:[name,fmt(sum(values(rs,"focus")))+" min",scored.length?sum(values(scored,"hits"))+" / "+sum(values(scored,"tries")):"",rs.at(-1).f["detail-feedback"]].filter(Boolean).join(" · ")});
    }
    for(const line of W.overview("growth",now.filter(x=>x.type==="routine").map(x=>x.row),today))out.notes.push({text:line});
    for(const x of now)if(isDate(x.f["detail-retry"]))out.notes.push({row:x.row,text:"재시도"+" · "+x.f["detail-retry"]+" · "+x.row.title});
  }else{
    card(move.minutes,total("minutes"));
    card(move.km,total("km"));
    card(move.volume,total("volume"));
    card("식단 기록일",ds=>ds.filter(d=>d.xs.some(x=>x.type==="meal")).length);
    series(days,["minutes"],[move.minutes],true);
    table(days,["minutes","km","volume","kcal","protein"],[...Object.values(move),food.kcal,food.protein]);
    const last=now.filter(x=>x.type==="body-composition").at(-1);
    if(last)out.notes.push({row:last.row,text:[last.day,...Object.keys(body).filter(k=>last.f[k]).map(k=>body[k]+" "+last.f[k])].join(" · ")});
    for(const text of W.overview("care",now.map(x=>x.row),today))out.notes.push({text});
  }
  return out;
}
const cached=require("./metrics").reports();
function reportFor(rows,q,today=localDay()){
  const key=JSON.stringify([today,q.mode==="health"?Math.floor(Date.now()/60000):0,q]);
  return cached(rows,key,()=>report(rows,q,today));
}
module.exports={report,reportFor,modes,body,food,move,windowFor,scoped,selectionPaths};
