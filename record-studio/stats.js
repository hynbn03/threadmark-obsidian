"use strict";
const {localDay}=require("./model");
const {isDate,contextOf}=require("./facets");
const {fields,runFlow,groupKey,aggregate,number}=require("./lab-tools");
const {taskTitle,taskMetadata}=require("./planner-model");
const {collect,union,match,goalKinds}=require("./activity");

const periods={all:"전체 기간",today:"오늘",week:"이번 주",month:"이번 달",seven:"최근 7일",thirty:"최근 30일",year:"올해",custom:"기간 지정"};
const sources={records:"기록",files:"파일",time:"시간"};
const timeMetrics={planned:"예정 시간",done:"완료 일정 시간",busy:"겹침 제외 시간",actual:"실제 활동",variance:"실제 − 예정"};
const timeGroups={area:"분류",topic:"주제",title:"작업명",status:"상태"};
const statsId=/^stat-[a-f0-9-]{1,64}$/;
const text=(s,n=200)=>typeof s==="string"&&s.length<=n;
const list=(a,n,max)=>Array.isArray(a)&&a.length<=n&&new Set(a).size===a.length&&a.every(x=>text(x,max)&&!!x);
function initial(source="records"){
  return {source,types:[],paths:[],filter:"",tag:"",folder:"",tool:"",property:"",table:false,
    period:source==="time"?"seven":"all",from:"",to:"",date:source==="time"?"scheduled":"created",
    group:source==="time"?"area":source==="files"?"folder":"type",
    metric:source==="time"?"planned":"count",measure:"",status:"all",granularity:"day"};
}
function validReport(t){
  return t&&typeof t==="object"&&text(t.id)&&statsId.test(t.id)&&text(t.name,64)&&!!t.name.trim()&&
    Object.hasOwn(sources,t.source)&&Object.hasOwn(periods,t.period)&&typeof t.table==="boolean"&&list(t.types,200,128)&&list(t.paths,2000,1024)&&
    ["filter","tag","property","tool","measure","date","metric","group","from","to"].every(k=>text(t[k]))&&text(t.folder,1024)&&
    ["day","week","month"].includes(t.granularity)&&["all","done","open"].includes(t.status)&&
    (!t.focus||Object.hasOwn(goalKinds,t.focus.kind)&&text(t.focus.value,300))&&
    (t.period!=="custom"||isDate(t.from)&&isDate(t.to)&&t.from<=t.to);
}
function reportPatch(prefs,previous,next){
  const reports=prefs.reports||[],prior=reports.find(r=>r.id===(previous||next).id);
  if(JSON.stringify(prior)!==JSON.stringify(previous??undefined))throw Error("통계가 변경됐습니다. 다시 열어 주세요.");
  if(!next)return {reports:reports.filter(r=>r!==prior)};
  if(!validReport(next)||prior&&prior.id!==next.id)throw Error("통계 이름과 범위를 확인하세요.");
  if(!linked(next,prefs.tools))throw Error("저장한 도구의 조건을 확인하세요.");
  if(!prior&&reports.length>=100)throw Error("통계는 최대 100개까지 저장할 수 있습니다.");
  if(reports.some(t=>t!==prior&&normal(t.name)===normal(next.name)))throw Error("같은 이름의 통계가 있습니다.");
  return {reports:prior?reports.map(t=>t===prior?next:t):[...reports,next]};
}
function linked(report,tools=[]){
  return !report.tool||report.source==="records"&&report.types.length===1&&
    tools.some(t=>t.id===report.tool&&t.type===report.types[0]);
}
const normal=s=>s.normalize("NFC").trim().toLowerCase();
function bounds(q,today=localDay()){
  if(q.period==="all")return ["",""];
  if(q.period==="custom"){
    if(!isDate(q.from)||!isDate(q.to)||q.from>q.to)throw Error("시작일과 종료일을 확인하세요.");
    return [q.from,q.to];
  }
  const shift=(d,n)=>localDay(n,d+"T12:00:00");
  if(q.period==="week"){
    const start=groupKey(today,"week");
    return [start,shift(start,6)];
  }
  if(q.period==="year")return [today.slice(0,4)+"-01-01",today.slice(0,4)+"-12-31"];
  if(q.period==="month"){
    const start=today.slice(0,7)+"-01";
    const date=new Date(start+"T12:00:00");
    date.setMonth(date.getMonth()+1,0);
    return [start,localDay(0,date)];
  }
  return [shift(today,q.period==="seven"?-6:q.period==="thirty"?-29:0),today];
}
function choices(q,p){
  const time=q.source==="time",files=q.source==="files";
  const type=q.source==="records"&&q.types.length===1?p.byId.get(q.types[0]):null;
  const defs=type?fields(type).filter(f=>!f.key.startsWith("@")):[];
  const groups={...time?timeGroups:files?{}:{type:"양식",where:"장소"},folder:"폴더",tag:"태그 조합",day:"일별",week:"주별",month:"월별"};
  const dates=time?{scheduled:"일정일"}:{created:"생성일",updated:"수정일",...files?{}:{context:"기록 날짜",review:"복습 날짜"}};
  const measures=files?{size:"파일 크기 (B)",links:"링크 수",headings:"제목 수",tasks:"체크박스 수",completed:"완료 수"}:{};
  if(files&&q.property.trim())groups.property=measures.property=q.property.trim();
  for(const f of defs){
    const k="field:"+f.key;
    groups[k]=measures[k]=f.label;
    if(f.type==="date")dates[k]=f.label;
  }
  const metrics=time?timeMetrics:{count:files?"파일 수":"기록 수"};
  if(!time&&q.measure){
    const numeric=files||defs.some(f=>"field:"+f.key===q.measure&&f.type==="number");
    if(numeric)Object.assign(metrics,{sum:"합계",mean:"평균",min:"최솟값",max:"최댓값"});
    Object.assign(metrics,{filled:"입력률",distinct:"고유값 수"});
    if(!files)metrics.length="글자 수";
  }
  return {groups,dates,measures,metrics,type};
}
function validate(q,p){
  const {groups,metrics,measures,dates}=choices(q,p);
  if(!Object.hasOwn(groups,q.group)||!Object.hasOwn(dates,q.date)||!Object.hasOwn(metrics,q.metric)||
    q.measure&&!Object.hasOwn(measures,q.measure)||q.types.some(t=>!p.byId.has(t)))
    throw Error("현재 양식에서 항목을 찾을 수 없습니다. 조건을 확인하세요.");
}
function toolQuery(tool,p,paths=null){
  const q={...initial(),types:[tool.type],tool:paths?"":tool.id,paths:paths||[]};
  const {groups,measures}=choices(q,p);
  const group="field:"+tool.group,measure="field:"+tool.measure;
  if(Object.hasOwn(groups,group)){
    if(tool.bucket==="value")q.group=group;
    else {q.group=tool.bucket;q.date=group;q.granularity=tool.bucket;}
  }
  if(tool.metric!=="count"&&Object.hasOwn(measures,measure)&&
     Object.hasOwn(choices({...q,measure},p).metrics,tool.metric)){
    q.metric=tool.metric;q.measure=measure;
  }
  return q;
}
const scalar=v=>typeof v==="string"||typeof v==="number"?String(v).trim():"";
const field=(r,k)=>Object.hasOwn(r.fields,k.slice(6))?scalar(r.fields[k.slice(6)]):"";
const tagsFor=s=>Array.from(s.matchAll(/(?:^|\s)#([\p{L}\p{M}\p{N}_/-]+)/gu),m=>m[1]);
function* entries(q,p,from,to,today,planner,info){
  if(q.source==="time"){
    if(q.metric==="actual"||q.metric==="variance"){
      if(!p.ready||p.failed)throw Error("활동 기록을 확인할 수 없습니다.");
      const {entries,invalid}=collect(p.rows);
      info.invalid=invalid;
      info.incomplete||=!!invalid;
      for(const e of entries)if((!from||e.day>=from&&e.day<=to)&&(!q.focus||match(e,q.focus)))
        yield {...e,status:"실제 활동"};
      if(q.metric==="actual")return;
    }
    if(!planner?.index?.byDay)throw Error("시간 통계에는 일정 플러그인이 필요합니다.");
    if(!planner.indexReady)throw Error("일정 색인 중");
    if(!planner.index.completedByDay)throw Error("시간 통계에는 새 버전의 일정 플러그인이 필요합니다.");
    info.incomplete||=!!(planner.index.failed.size||planner.index.pending.size);
    const completed=planner.index.completedByDay;
    const indexes=q.metric==="done"?[completed]:[planner.index.byDay,completed];
    const status=q.metric==="done"?"done":q.status;
    for(const index of indexes)for(const [day,items] of index){
      if(from&&(day<from||day>to))continue;
      for(const item of items){
        if(item.start==null||item.end==null||item.start>=item.end)continue;
        const done=item.done&&!/^\s*[-*+]\s+\[-\]/.test(item.raw);
        if(status==="done"&&!done||status==="open"&&done)continue;
        const tags=tagsFor(taskMetadata(planner,item));
        const part=prefix=>tags.find(t=>t.startsWith(prefix))?.slice(prefix.length)||"";
        yield {title:taskTitle(item),path:item.path,day,tags,area:part("area/"),topic:part("topic/"),
          status:done?"완료":"미완료",done,start:item.start,end:item.end,item};
      }
    }
  }else if(q.source==="files"){
    const {vault,metadataCache}=p.app;
    const prop=q.property.trim();
    for(const file of vault.getMarkdownFiles()){
      const day=localDay(0,q.date==="created"?file.stat.ctime:file.stat.mtime);
      if(from&&(day<from||day>to))continue;
      const meta=metadataCache.getFileCache(file);
      if(!meta)info.incomplete=true;
      const fm=meta?.frontmatter;
      const tags=p.fileTags(meta);
      const tasks=meta?.listItems?.filter(x=>x.task!=null)||[];
      yield {path:file.path,title:file.basename,tags,day,size:file.stat.size,
        headings:meta?meta.headings?.length||0:"",links:meta?meta.links?.length||0:"",
        tasks:meta?tasks.length:"",completed:meta?tasks.filter(x=>/^[xX]$/.test(x.task)).length:"",
        property:prop&&fm&&Object.hasOwn(fm,prop)?scalar(fm[prop]):""};
    }
  }else{
    if(p.failed)throw Error("기록을 읽을 수 없습니다.");
    if(!p.ready)throw Error("기록 불러오는 중");
    let rows=p.rows;
    if(q.tool){
      const t=p.prefs.tools?.find(t=>t.id===q.tool);
      if(!t||q.types.length!==1||t.type!==q.types[0])throw Error("저장한 도구의 조건을 확인하세요.");
      rows=runFlow(t,p.byId.get(t.type),rows,p.prefs.tools,today).matches.map(i=>i.row);
    }
    for(const row of rows){
      if(q.types.length&&!q.types.includes(row.type))continue;
      const type=p.byId.get(row.type);
      const context=q.date==="context"||q.group==="where"?contextOf(row,type):null;
      const date=q.date==="context"?context.when:q.date==="review"?row.review:
        q.date.startsWith("field:")?field(row,q.date):row[q.date]?localDay(0,row[q.date]):"";
      const day=isDate(date)?date:"";
      if(from&&(!day||day<from||day>to))continue;
      yield {path:row.path,title:row.title,tags:row.tags,day,type:type?.name||row.type,where:context?.where,row};
    }
  }
}
function duration(items){
  let planned=0,done=0,busy=0;
  const days=new Map();
  for(const item of items){
    const length=item.end-item.start;
    planned+=length;
    if(item.done)done+=length;
    if(!days.has(item.day))days.set(item.day,[]);
    days.get(item.day).push(item);
  }
  for(const day of days.values()){
    let end=0;
    for(const t of day.sort((a,b)=>a.start-b.start)){
      busy+=Math.max(0,t.end-Math.max(t.start,end));
      end=Math.max(end,t.end);
    }
  }
  return {planned,done,busy};
}
const {group:split,summary:describeNumbers}=require("./metrics");
// Keep the matrix sparse. A combination with no entries is different from an
// observed zero; totals must be recomputed for means, distincts and overlaps.
const matrices=new WeakMap();
function matrix(report){
  if(matrices.has(report))return matrices.get(report);
  const grid=report.series.map(period=>{
    const cells=new Map();
    for(const [key,rows] of split(period.items,x=>x.key))
      cells.set(key,report.valueOf(report.summary(rows)));
    return {period,cells};
  });
  matrices.set(report,grid);
  return grid;
}
const cached=require("./metrics").reports();
function statistics(q,p,planner,today=localDay()){
  if(q.source!=="records"||q.tool||p.failed||!p.ready)return compute(q,p,planner,today);
  // Snapshot query fields captured by the aggregate and value closures.
  const spec={...q,table:false};
  return cached(p.rows,JSON.stringify([today,spec]),()=>compute(spec,p,null,today),p.byId);
}
function compute(q,p,planner,today=localDay()){
  validate(q,p);
  const [from,to]=bounds(q,today);
  const filter=normal(q.filter),folder=normal(q.folder).replace(/^\/+|\/+$/g,"");
  const tags=q.tag.split(/[,\s]+/).map(t=>normal(t).replace(/^#/,"")).filter(Boolean);
  const paths=new Set(q.paths),info={incomplete:false},items=[];
  // Check the source set, not the filtered result: a legitimate zero is not a missing file.
  if(paths.size){
    const records=q.source==="records"?new Set(p.rows.map(r=>r.path)):null;
    const vault=p.app?.vault;
    info.missing=[...paths].filter(path=>records?!records.has(path):
      vault?.getAbstractFileByPath&&vault.getAbstractFileByPath(path)?.extension?.toLowerCase()!=="md").length;
    info.incomplete=info.missing>0;
  }
  const prop=(e,k)=>k.startsWith("field:")?field(e.row,k):scalar(e[k]);
  for(const e of entries(q,p,from,to,today,planner,info)){
    if(paths.size&&!paths.has(e.path))continue;
    e.folder=e.path.slice(0,Math.max(0,e.path.lastIndexOf("/")))||"/";
    if(folder&&normal(e.folder)!==folder&&!normal(e.folder).startsWith(folder+"/"))continue;
    if(tags.length&&!e.tags.some(tag=>tags.includes(normal(tag))))continue;
    const tag=[...new Set(e.tags)].sort().map(t=>"#"+t).join(" ");
    e.tag=tag;
    e.key=["day","month","week"].includes(q.group)?groupKey(e.day,q.group):prop(e,q.group);
    if(filter&&!normal([e.title,e.path,tag,e.key].join("\n")).includes(filter))continue;
    e.values={value:q.measure?prop(e,q.measure):""};
    items.push(e);
  }
  const time=q.source==="time";
  const summary=rows=>{
    if(!time)return aggregate(rows,{metric:q.metric,measure:"value"});
    if(!["actual","variance"].includes(q.metric))return {...duration(rows),used:rows.length};
    const recorded=rows.filter(e=>e.actual);
    const totals=duration(rows.filter(e=>!e.actual));
    const actual=union(recorded)/60;
    return {...totals,actual,variance:actual-totals.planned,used:rows.length};
  };
  const value=stats=>time?stats[q.metric]:stats.value;
  const total=summary(items);
  const group=(key,rows)=>({key,items:rows,value:value(summary(rows))});
  const groups=Array.from(split(items,e=>e.key),([k,r])=>group(k,r)).sort((a,b)=>
    ["day","week","month"].includes(q.group)?b.key.localeCompare(a.key):(b.value??-Infinity)-(a.value??-Infinity)||b.items.length-a.items.length);
  const series=Array.from(split(items,e=>groupKey(e.day,q.granularity)),([k,r])=>group(k,r)).sort((a,b)=>b.key.localeCompare(a.key));
  const profile={};
  if(q.measure){
    const {n,median,min,max}=describeNumbers(items.map(e=>number(e.values.value)));
    if(n)Object.assign(profile,{median,low:min,high:max});
  }
  return {...info,items,groups,series,profile,total,value:value(total),from,to,summary,valueOf:value};
}
module.exports={initial,choices,validReport,statsId,reportPatch,linked,periods,sources,compute,statistics,validate,bounds,duration,matrix,toolQuery};

