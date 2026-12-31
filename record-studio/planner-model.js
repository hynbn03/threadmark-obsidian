const {contextOf}=require("./facets");
const {localDay}=require("./model");

const pad=n=>String(n).padStart(2,"0");
const clock=m=>pad(Math.floor(m/60))+":"+pad(m%60);
function range(time,minutes) {
  if(!time) return "";
  const [h,m]=time.split(":").map(Number);
  const duration=Number.isInteger(minutes)&&minutes>0&&minutes<1440 ? minutes : 30;
  const end=h*60+m+duration;
  return time+" - "+clock(end>1440?end-1440:end);
}
function dayPath(date) { return date.replaceAll("-","/"); }
function dateFor(row,type) {
  return contextOf(row,type).when || row.review || localDay();
}
function taskTitle(item) {
  return (item.summary?.title || item.title || "").replace(/(?:^|\s)\^[\w-]+$/, "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,(_,path,alias)=>alias||path.split("/").pop())
    .replace(/\[([^\]]+)\]\([^)]+\)/g,"$1").trim() || "제목 없음";
}
function timeLabel(item) {
  if(item.start===null) return "종일";
  if(item.sourceDate) return "전날부터 · "+clock(item.end)+"까지";
  return clock(item.start)+" – "+(item.nextEnd ? "다음 날 "+clock(item.nextEnd) : clock(item.end));
}
function tasksOn(planner,date) {
  const index=planner?.index;
  if(typeof index?.day!=="function") return [];
  return [...index.day(date)].sort((a,b)=>(a.start??-1)-(b.start??-1) || a.line-b.line);
}
function original(planner,item) {
  const day=item.sourceDate||item.date;
  const found=tasksOn(planner,day).find(x=>x.id===(item.sourceId||item.id) && x.path===item.path);
  return found && found.raw===item.raw && found.line===item.line ? found : null;
}
function targets(app,item) {
  const cache=app.metadataCache, file=app.vault.getAbstractFileByPath(item.path);
  const paths=new Set();
  if(!file) return paths;
  const data=cache.getFileCache(file);
  for(const ref of data?.links || []) {
    if(ref.position.start.line!==item.line || !item.raw.includes(ref.original)) continue;
    const dest=cache.getFirstLinkpathDest(ref.link.split("#")[0],item.path);
    if(dest) paths.add(dest.path);
  }
  return paths;
}
function linkedTasks(app,planner,row) {
  const paths=new Set(row.source && !row.sourceIssue?[row.source]:[]);
  for(const [from,links] of Object.entries(app.metadataCache.resolvedLinks||{})) {
    if(links[row.path]) paths.add(from);
  }
  const result=[];
  for(const path of paths) {
    const tasks=planner?.index?.byPath?.get(path)?.tasks;
    for(const t of tasks?.values()||[]) {
      if((!row.sourceIssue && row.source===t.path && row.fields.$task===t.id) || targets(app,t).has(row.path)) result.push(t);
    }
  }
  return result;
}
function grouped(rows,byId,date,tasks,app) {
  const direct=new Set();
  const ids=new Set();
  for(const item of tasks) {
    ids.add(JSON.stringify([item.path,item.sourceId||item.id]));
    for(const path of targets(app,item)) direct.add(path);
  }
  const linked=[],dated=[];
  for(const r of rows) {
    if(direct.has(r.path)||(!r.sourceIssue && r.source && r.fields.$task && ids.has(JSON.stringify([r.source,r.fields.$task])))) linked.push(r);
    else if(contextOf(r,byId.get(r.type)).when===date || r.review===date) dated.push(r);
  }
  return {linked,dated};
}
module.exports={taskTitle,clock,range,dayPath,dateFor,timeLabel,tasksOn,original,targets,linkedTasks,grouped};
