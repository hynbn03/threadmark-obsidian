"use strict";
const {isDate}=require("./facets");
const {localDay}=require("./model");

// Recipes hold field keys and plain values only. Resolve them against the
// current schema on every run, including after a form has been hidden/edited.
const reserved=new Set(["quotes","speaker","detail-identity","expert-redaction"]);
const metrics={count:"기록 수",filled:"입력률",distinct:"고유값 수",length:"글자 수",sum:"합계",mean:"평균",min:"최솟값",max:"최댓값",cards:"인출 연습"};
const numeric=["sum","mean","min","max"];
const buckets={value:"항목값",day:"일별",week:"주별",month:"월별"};
const operators={
  empty:"비어 있음",filled:"입력됨",same:"일치",has:"포함",duplicate:"중복",
  gte:"이상",lte:"이하",below:"다른 값 미만",before:"이전",after:"이후",
  today:"오늘",late:"오늘 이전",soon:"오늘부터 N일 이내",recent:"최근 N일"
};
const noValue=["empty","filled","duplicate","late","today"];
const norm=s=>s.normalize("NFC").trim().replace(/\s+/g," ").toLowerCase();
const number=s=>/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)&&Number.isFinite(+s)&&Math.abs(+s)<=Number.MAX_SAFE_INTEGER?+s:null;
const decimal=require("./metrics").digits(6);
const fmt=n=>n==null?"–":decimal(n);
const plain=x=>x&&typeof x==="object"&&!Array.isArray(x);
const string=(s,max)=>typeof s==="string"&&s.length<=max;
const key=s=>string(s,64)&&/^(?:[a-zA-Z0-9_-]+|@title|@tags|@review)$/.test(s);
const id=s=>string(s,70)&&/^tool-[a-f0-9-]+$/.test(s);
const dateOps=["soon","recent"];
function fields(type){
  return [
    {key:"@title",label:"제목",type:"text"},
    ...type.fields.filter(f=>!f.hidden && !(type.id==="interview"&&reserved.has(f.key))),
    {key:"@tags",label:"태그",type:"text"},{key:"@review",label:"복습 날짜",type:"date"}
  ];
}
function ops(field,list){
  const extra=field.type==="date"?["today","late","soon","recent","before","after"]:
    field.type==="number"?["gte","lte",...(list.some(f=>f.type==="number"&&f.key!==field.key)?["below"]:[])]:["has"];
  return ["empty","filled","same","duplicate",...extra];
}
function validTool(t){
  return plain(t)&&id(t.id)&&key(t.type)&&string(t.name,64)&&!!t.name.trim()&&
    (t.input===undefined||id(t.input))&&
    ["all","any"].includes(t.match)&&Array.isArray(t.rules)&&t.rules.length<=6&&
    t.rules.every(r=>plain(r)&&key(r.key)&&Object.hasOwn(operators,r.op)&&string(r.value,200))&&
    Object.hasOwn(metrics,t.metric)&&key(t.measure)&&(t.metric!=="cards"||key(t.prompt))&&(!t.group?t.group==="":key(t.group))&&
    Object.hasOwn(buckets,t.bucket)&&Array.isArray(t.show)&&t.show.length<=4&&
    new Set(t.show).size===t.show.length&&t.show.every(key)&&["source","asc","desc"].includes(t.order);
}
function lineage(tool,tools=[]){
  const chain=[tool],seen=new Set([tool.id]);
  while(tool.input){
    if(seen.has(tool.input))throw Error("도구가 서로를 입력으로 사용할 수 없습니다.");
    const parent=tools.find(t=>t.id===tool.input);
    if(!parent||parent.type!==tool.type)throw Error("연결된 도구와 대상 양식을 확인하세요.");
    seen.add(parent.id);
    chain.unshift(parent);
    tool=parent;
  }
  return chain;
}
function runFlow(tool,type,rows,tools,today=localDay()){
  const chain=lineage(tool,tools);
  let result;
  for(const step of chain){
    result=run(step,type,rows,today);
    if(step!==tool)rows=result.matches.map(item=>item.row);
  }
  return {...result,chain};
}
function toolPatch(prefs,previous,next){
  const tools=prefs.tools||[];
  const current=tools.find(t=>t.id===(previous||next).id);
  if(JSON.stringify(current)!==JSON.stringify(previous??undefined))throw Error("도구가 변경됐습니다. 다시 열어 주세요.");
  if(previous&&(!next||previous.type!==next.type)){
    const linked=tools.find(t=>t.input===previous.id)||prefs.reports?.find(r=>r.tool===previous.id);
    if(linked)throw Error("먼저 연결을 해제하세요: "+linked.name);
  }
  if(!next)return {tools:tools.filter(t=>t.id!==previous.id)};
  lineage(next,tools);
  if(!validTool(next)||previous&&previous.id!==next.id)throw Error("도구 이름과 설정을 확인하세요.");
  if(!previous&&tools.length>=100)throw Error("도구는 최대 100개까지 저장할 수 있습니다.");
  if(tools.some(t=>t.id!==next.id&&norm(t.name)===norm(next.name)))throw Error("같은 이름의 도구가 있습니다.");
  return {tools:previous?tools.map(t=>t.id===previous.id?next:t):[next,...tools]};
}
function blank(type,name=""){
  return {type,name,match:"all",rules:[],metric:"count",measure:"@title",group:"",bucket:"value",show:[],order:"source"};
}
function check(tool,type){
  if(!type||tool.type!==type.id)throw Error("대상 양식을 찾을 수 없습니다.");
  const list=fields(type),map=new Map(list.map(f=>[f.key,f]));
  if(!validTool({...tool,id:"tool-a",name:"-"}))throw Error("도구 설정을 확인하세요.");
  const find=key=>{
    if(!map.has(key))throw Error("숨겼거나 삭제된 항목입니다. 도구를 수정하세요.");
    return map.get(key);
  };
  tool.show.forEach(find);
  if(tool.metric==="cards"){
    find(tool.prompt);
    if(tool.prompt===tool.measure)throw Error("질문과 정답을 서로 다른 항목으로 선택하세요.");
  }
  if(tool.group && (find(tool.group).type==="date")!==(tool.bucket!=="value"))
    throw Error("묶음 기준을 확인하세요.");
  if(tool.metric!=="count"&&find(tool.measure).type!=="number"&&numeric.includes(tool.metric))
    throw Error("계산할 숫자 항목을 선택하세요.");
  for(const r of tool.rules){
    const f=find(r.key),v=r.value.trim();
    if(!ops(f,list).includes(r.op))throw Error("항목과 조건을 확인하세요.");
    if(noValue.includes(r.op))continue;
    if(!v)throw Error("조건값을 입력하세요.");
    if(r.op==="below"){
      if(find(v).type!=="number"||v===r.key)throw Error("비교할 다른 숫자 항목을 선택하세요.");
    }else if(dateOps.includes(r.op)){
      if(!/^\d+$/.test(v)||+v>3650||+v<1)throw Error("1~3650일 사이로 입력하세요.");
    }else if(f.type==="number"&&number(v)==null)throw Error("유효한 숫자를 입력하세요.");
    else if(f.type==="date"&&!isDate(v))throw Error("날짜를 확인하세요.");
  }
  return map;
}
function groupKey(s,unit){
  if(unit==="value")return s;
  if(!isDate(s))return "";
  if(unit==="month")return s.slice(0,7);
  if(unit==="day")return s;
  const d=new Date(s+"T00:00:00Z");
  d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
  return d.toISOString().slice(0,10);
}
function read(row,key){
  if(key==="@title")return row.title;
  if(key==="@tags")return row.tags.map(t=>"#"+t).join(" ");
  if(key==="@review")return row.review;
  return Object.hasOwn(row.fields,key)?row.fields[key]:"";
}
function predicate(rule,field,pool,today){
  const {key,op}=rule,v=rule.value.trim();
  const normalize=field.type==="number"?number:norm;
  const counts=new Map();
  if(op==="duplicate")for(const row of pool){
    const k=normalize(row.values[key]);
    if(k!==null&&k!=="")counts.set(k,(counts.get(k)||0)+1);
  }
  return ({values})=>{
    const x=values[key];
    if(op==="empty")return !x;
    if(!x)return false;
    if(op==="filled")return true;
    if(field.type==="date"&&!isDate(x))return false;
    if(field.type==="number"&&number(x)===null)return false;
    switch(op){
      case "same":return normalize(x)===normalize(v);
      case "has":return norm(x).includes(norm(v));
      case "duplicate":return counts.get(normalize(x))>1;
      case "gte":return +x>=+v;
      case "lte":return +x<=+v;
      case "below":return number(values[v])!==null&&+x<+values[v];
      case "before":return x<v;
      case "after":return x>v;
      case "today":return x===today;
      case "late":return x<today;
      case "soon":return x>=today&&(Date.parse(x)-Date.parse(today))/86400000<=+v;
      case "recent":return x<=today&&(Date.parse(today)-Date.parse(x))/86400000<+v;
    }
  };
}
function annotations(item,today){
  const notes=[];
  for(const {key,op,value} of item.hits){
    if(op==="below"){
      const gap=Number(item.values[value])-Number(item.values[key]);
      notes.push("차이: "+fmt(gap));
    }
    if(["today","late","soon","recent"].includes(op)){
      const delta=(Date.parse(item.values[key])-Date.parse(today))/86400000;
      notes.push(delta===0?"오늘":delta>0?"D-"+delta:"D+"+Math.abs(delta));
    }
  }
  return [...new Set(notes)];
}
function practiceCards(rows,tool){
  return rows.map(({values},index)=>{
    const question=values[tool.prompt],solution=values[tool.measure];
    return {index,question,solution,ready:!!(question&&solution&&norm(question)!==norm(solution))};
  });
}
function aggregate(rows,tool){
  const {metric,measure}=tool;
  const count=rows.length;
  if(metric==="count")return {value:count,used:count};
  if(metric==="cards"){
    const used=practiceCards(rows,tool).filter(x=>x.ready).length;
    return {value:used,used};
  }
  const vals=rows.map(row=>row.values[measure]).filter(Boolean);
  if(metric==="filled")return {value:count?100*vals.length/count:null,used:vals.length};
  if(metric==="distinct")return {value:new Set(vals.map(norm)).size,used:vals.length};
  if(metric==="length")return {value:vals.length?vals.reduce((n,s)=>n+Array.from(s.normalize().replace(/\r?\n/g,"")).length,0):null,used:vals.length};
  let used=0,sum=0,correction=0,lo=Infinity,hi=-Infinity;
  for(const s of vals){
    const n=number(s);
    if(n==null)continue;
    const next=sum+n;
    correction+=Math.abs(sum)>=Math.abs(n)?sum-next+n:n-next+sum;
    used++;sum=next;lo=Math.min(lo,n);hi=Math.max(hi,n);
  }
  sum+=correction;
  if(["mean","sum"].includes(metric)&&Math.abs(sum)>Number.MAX_SAFE_INTEGER)throw Error("계산 범위를 초과했습니다.");
  return {value:used?({sum,mean:sum/used,min:lo,max:hi})[metric]:null,used};
}
function run(tool,type,rows,today=localDay()){
  const defs=check(tool,type);
  const keys=new Set([...tool.show,...tool.rules.map(r=>r.key),...tool.rules.filter(r=>r.op==="below").map(r=>r.value)]);
  if(tool.group)keys.add(tool.group);
  if(tool.metric==="cards")keys.add(tool.prompt);
  keys.add(tool.metric==="count"?"@title":tool.measure);
  const pool=rows.filter(r=>r.type===tool.type).map(row=>{
    const values=Object.create(null);
    for(const key of keys)values[key]=(read(row,key)||"").trim();
    return {row,values};
  });
  const tests=tool.rules.map(r=>predicate(r,defs.get(r.key),pool,today));
  const matches=pool.filter(item=>{
    item.hits=tool.rules.filter((r,i)=>tests[i](item));
    return !tests.length||(tool.match==="all"?item.hits.length===tests.length:item.hits.length>0);
  });
  const orderKey=tool.show[0]||(tool.metric==="count"?"@title":tool.measure);
  if(tool.order!=="source"){
    const field=defs.get(orderKey);
    const convert=s=>!s?null:field.type==="number"?number(s):field.type==="date"&&!isDate(s)?null:s;
    const collator=new Intl.Collator(undefined,{numeric:true});
    matches.sort((a,b)=>{
      const x=convert(a.values[orderKey]),y=convert(b.values[orderKey]);
      return x==null||y==null?Number(x==null)-Number(y==null):(tool.order==="asc"?1:-1)*
        (field.type==="number"?x-y:collator.compare(x,y));
    });
  }
  const groups=new Map();
  if(tool.group)for(const item of matches){
    const k=groupKey(item.values[tool.group],tool.bucket);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(item);
  }
  const series=Array.from(groups,([name,items])=>({name,items,...aggregate(items,tool)}));
  series.sort((a,b)=>Number(!a.name)-Number(!b.name)||(tool.bucket==="value"?b.items.length-a.items.length:a.name.localeCompare(b.name)));
  return {defs,today,total:pool.length,matches,series,...aggregate(matches,tool)};
}
module.exports={metrics,numeric,buckets,operators,noValue,dateOps,fields,ops,validTool,toolPatch,blank,check,run,fmt,annotations,practiceCards,groupKey,aggregate,number,lineage,runFlow};
