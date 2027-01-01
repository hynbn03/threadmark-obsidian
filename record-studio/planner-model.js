const {contextOf}=require("./facets");
const {localDay}=require("./model");
const {inspect,sourceAnchor}=require("./links");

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
function taskMetadata(planner,item) {
  return planner?.index?.metadataText?.(item.raw) ?? item.raw;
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

// The planner's view ID contains a date and an occurrence number. Only an
// explicit, unique block anchor can outlive a reschedule in the same file.
function reference(path,id,legacyAnchor) {
  if(typeof id!=="string" || !id) return null;
  if(id.startsWith("[") && id.endsWith("]:0") && (legacyAnchor || id.includes("^"))) {
    try {
      const parts=JSON.parse(id.slice(0,-2));
      if(Array.isArray(parts) && parts.length===3 && parts[0]===path &&
         /^\d{4}-\d\d-\d\d$/.test(parts[1])) {
        const block=Array.isArray(parts[2]) ? legacyAnchor : parts[2];
        if(typeof block==="string" && /^\^[\w-]+$/.test(block)) return JSON.stringify([path,block]);
      }
    } catch { return null; }
  }
  return JSON.stringify([path,id]);
}
function binding(app,row) {
  if(!row.source || !row.fields.$task || row.sourceIssue) return null;
  if((row.fields.$origin || "sourceIssue" in row) && inspect(app.vault,row)) return null;
  const id=row.fields.$task;
  // Older indexes missed anchors before trailing Markdown hard breaks.
  return reference(row.source,id,typeof id==="string" && id.endsWith("]]:0") && sourceAnchor(row));
}
function ambiguous(planner,item) {
  const id=item.sourceId||item.id;
  const note=planner?.index?.byPath?.get(item.path);
  if(/:\d+$/.test(id) && (!id.endsWith(":0") || note?.tasks.has(id.slice(0,-1)+"1"))) return true;
  const block=item.raw.match(/\s(\^[\w-]+)\s*$/)?.[1];
  if(!block || !note) return false;
  if("ambiguousBlocks" in note) return !!note.ambiguousBlocks?.has(block);
  // Older planner versions expose only live tasks.
  for(const other of note.tasks.values())
    if(other.id!==id && other.raw.match(/\s(\^[\w-]+)\s*$/)?.[1]===block) return true;
  return false;
}
function taskReference(planner,item) {
  const index=planner?.index;
  if(index?.failed?.has(item.path) || index?.pending?.has(item.path) || ambiguous(planner,item)) return null;
  const id=item.sourceId||item.id;
  return reference(item.path,id,id?.endsWith("]]:0") && item.raw.match(/\s(\^[A-Za-z0-9-]+)\s*$/)?.[1]);
}
function linkedTasks(app,planner,row) {
  const source=binding(app,row);
  const paths=new Set(source?[row.source]:[]);
  for(const [from,links] of Object.entries(app.metadataCache.resolvedLinks||{})) {
    if(links[row.path]) paths.add(from);
  }
  const result=[];
  for(const path of paths) {
    const tasks=planner?.index?.byPath?.get(path)?.tasks;
    for(const t of tasks?.values()||[]) {
      if((source && row.source===path && source===taskReference(planner,t)) || targets(app,t).has(row.path)) result.push(t);
    }
  }
  return result;
}
function grouped(rows,byId,date,tasks,app,planner) {
  const direct=new Set();
  const ids=new Set(),paths=new Set();
  for(const item of tasks) {
    const key=taskReference(planner,item);
    if(key) { ids.add(key); paths.add(item.path); }
    for(const path of targets(app,item)) direct.add(path);
  }
  const linked=[],dated=[];
  for(const r of rows) {
    if(direct.has(r.path)||(paths.has(r.source) && ids.has(binding(app,r)))) linked.push(r);
    else if(contextOf(r,byId.get(r.type)).when===date || r.review===date) dated.push(r);
  }
  return {linked,dated};
}
module.exports={taskTitle,taskMetadata,clock,range,dayPath,dateFor,timeLabel,tasksOn,original,targets,linkedTasks,grouped,ambiguous};
