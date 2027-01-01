const {parse,validPath,validate,recordFile,METADATA}=require("./store");
const {current}=require("./links");

const DRAFTS="record-studio:drafts:v1", HISTORY="record-studio:recent:v1";
const lifetime=7*86400000;
const id=()=>crypto.randomUUID();
const equal=(a,b)=>a===b || (Array.isArray(a) && Array.isArray(b) && a.length===b.length && a.every((v,i)=>v===b[i]));
const object=x=>x && typeof x==="object" && !Array.isArray(x);
const map=x=>object(x) && Object.values(x).every(v=>typeof v==="string");
const slug=x=>typeof x==="string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(x);
const storedCopy=value=>JSON.parse(JSON.stringify(value));

const draftKeys=[...METADATA,"body","fields","path","raw","initialType","defaults","drafts"];
function snapshot(row) {
  // Explicit allowlist: never serialize the plugin or a live TFile.
  const data={};
  for(const key of draftKeys) data[key]=row[key];
  data.depths=[...row.depths||[]];
  data.ctime=row[recordFile]?.stat?.ctime;
  data.refs=Array.from(row.refs||[],([link,r])=>[link,r.path,r.file?.stat?.ctime]);
  return data;
}

function checkDraft({id,at,data:row}) {
  if(!id || typeof id!=="string" || !Number.isFinite(at)) throw Error("id");
  const {depths,refs}=row;
  const date=new Date(0).toISOString();
  if(typeof row.title!=="string" || !Array.isArray(depths) || !Array.isArray(refs) ||
    depths.some(d=>!Array.isArray(d) || !slug(d[0]) || typeof d[1]!=="string") ||
    (row.initialType!==undefined && !slug(row.initialType))) throw Error("draft");
  for(const groups of [row.drafts,row.defaults]) if(groups!==undefined &&
    (!object(groups) || Object.entries(groups).some(([k,v])=>!slug(k)||!map(v)))) throw Error("fields");
  validate({created:date,updated:date,...row,title:row.title||" "});
  if(row.path!==undefined || row.raw!==undefined) {
    if(!validPath(row.path) || typeof row.raw!=="string" || !parse(row.raw,row.path)) throw Error("base");
  }
  for(const entry of refs)
    if(!Array.isArray(entry) || typeof entry[0]!=="string" || typeof entry[1]!=="string") throw Error("link");
}

function restore({id,at,data},{vault,workspace}) {
  const {depths,refs,ctime,...row}=storedCopy(data);
  const bind=(target,key,path,created)=>{
    if(!Number.isFinite(created))return;
    const resolve=()=>{
      const file=current(vault,path);
      if(file?.stat?.ctime===created)target[key]=file;
      return !!file;
    };
    // Plugin loading can precede vault indexing. Retry a missing file once,
    // never a mismatched file or an arbitrary new file after startup.
    if(!resolve() && !workspace?.layoutReady)workspace?.onLayoutReady?.(resolve);
  };
  if(row.path) {
    row[recordFile]=null;
    bind(row,recordFile,row.path,ctime);
  }
  row.depths=new Map(depths);
  row.refs=new Map(refs.map(([link,path,created])=>{
    const ref={path};
    bind(ref,"file",path,created);
    return [link,ref];
  }));
  return Object.assign(row,{draftId:id,draftAt:at});
}

function copyOf(row) {
  const {path,raw,updated,created,[recordFile]:file,fields,...copy}=row;
  const {$task,$eventRef,$eventDay,$activity,...rest}=fields;
  return {...copy,fields:rest};
}

// A field deletion is distinct from an empty string. Treat connected values
// as one unit: combining a source from one version with another body is unsafe.
function reconcile(mine,disk) {
  const base=mine.raw && parse(mine.raw,mine.path);
  const conflicts=[], changed=[];
  if(!base || !disk || disk.created!==base.created || disk.path!==mine.path ||
    (recordFile in mine && mine[recordFile]!==disk[recordFile]) ||
    disk.type!==base.type || mine.type!==base.type)
    return {conflicts:["파일 또는 양식"],changed};
  const merged={...mine,raw:disk.raw,updated:disk.updated};
  const values=Object.assign(Object.create(null),mine.fields);
  const field=(row,k)=>Object.hasOwn(row.fields,k)?row.fields[k]:null;
  const grouped=[
    ["본문·출처",["body","source"],["$origin","$task"]],
    ["일정·장소",[],["$when","$time","$where","$geo","$eventRef","$eventDay","map","address","area","venue","destination"]],
    ["제목",["title"],[]],["태그",["tags"],[]],["즐겨찾기",["starred"],[]],["복습일",["review"],[]]
  ];
  // Moving the schedule anchor also moves its dependent itinerary. Do not
  // silently combine a departure edit on one device with new stops on another.
  if(["trip-plan","destination"].includes(mine.type)&&[base,mine,disk].some(r=>r.fields.$steps))
    grouped[1][2].push("departure","$steps");
  const reserved=new Set(grouped.flatMap(g=>g[2]));
  for(const field of new Set([...Object.keys(base.fields),...Object.keys(disk.fields)]))
    if(!reserved.has(field)) grouped.push([field,[],[field]]);
  for(const [label,keys,fields] of grouped) {
    const same=(a,b)=>keys.every(k=>equal(a[k],b[k])) && fields.every(k=>field(a,k)===field(b,k));
    if(same(base,disk)) continue;
    changed.push(label);
    if(same(mine,disk)) continue;
    if(!same(base,mine)) {conflicts.push(label);continue;}
    for(const k of keys) merged[k]=disk[k];
    for(const k of fields) {
      if(Object.hasOwn(disk.fields,k)) values[k]=disk.fields[k];
      else delete values[k];
    }
  }
  if(conflicts.length) return {conflicts,changed};
  merged.fields={...values};
  return {merged,conflicts,changed};
}

class Recovery {
  constructor(app,warn) {
    this.app=app;
    this.warn=warn;
    this.warned=new Set();
    this.lastRead=new Map();
    this.unconfirmed=new Map();
    this.invalidDrafts=new Set();
    this.items=[];
    this.history=[];
    this.enabled=true;
    this.load(DRAFTS,items=>{
      items.forEach(checkDraft);
      if(new Set(items.map(x=>x.id)).size!==items.length) throw Error("duplicates");
      this.items=items;
    });
    this.load(HISTORY,(items,enabled)=>{
      if(items.some(x=>!Number.isFinite(x.at) || !validPath(x.path) ||
        typeof x.raw!=="string" || !parse(x.raw,x.path))) throw Error("history");
      this.enabled=enabled!==false;
      const cutoff=Date.now()-lifetime;
      this.history=items.filter(x=>x.at>cutoff);
      if(items.length!==this.history.length) this.save(HISTORY,{enabled:this.enabled,items:this.history});
    });
  }
  load(key,apply) {
    try {
      const data=this.app.loadLocalStorage(key);
      this.lastRead.set(key,JSON.stringify(data??null));
      if(data==null) return;
      if(!Array.isArray(data.items)) throw Error("format");
      apply(data.items,data.enabled);
    } catch {
      this.warned.add(key);
      this.warn((key===DRAFTS?"초안":"기기 저장본")+" 보관소를 읽을 수 없어 덮어쓰기를 중단했습니다.");
    }
  }
  save(key,data) {
    if(this.warned.has(key)) return false;
    try {
      const read=()=>JSON.stringify(this.app.loadLocalStorage(key)??null);
      const current=read();
      // A checkpoint from an older window must not replace a newer snapshot.
      if(current!==this.lastRead.get(key) && current!==this.unconfirmed.get(key)) {
        this.warned.add(key);
        this.warn("다른 창에서 복구 자료가 변경되어 덮어쓰기를 중단했습니다. 현재 편집본을 먼저 별도 저장하세요.");
        return false;
      }
      const expected=JSON.stringify(data);
      this.app.saveLocalStorage(key,data);
      this.unconfirmed.set(key,expected);
      if(read()!==expected) throw Error("checkpoint");
      this.lastRead.set(key,expected);
      this.unconfirmed.delete(key);
      this.lastError=false;
      return true;
    } catch {
      if(!this.lastError) this.warn("기기 저장 공간을 확인하세요. 최신 변경은 앱 종료 후 복구되지 않을 수 있습니다.");
      this.lastError=true;
      return false;
    }
  }
  drafts() {
    return this.items.map(item=>restore(item,this.app));
  }
  put(key,row) { return this.changeDraft(key,snapshot(row)); }
  drop(key) { return this.changeDraft(key); }
  changeDraft(id,data) {
    const items=this.items.filter(x=>x.id!==id);
    if(data) {
      try {
        // Validate the representation we will actually restore, not live form objects.
        const entry={id,at:Date.now(),data:storedCopy(data)};
        checkDraft(entry);
        items.push(entry);
      } catch {
        if(!this.invalidDrafts.has(id))this.warn("초안 형식을 확인할 수 없어 이전 저장본을 유지했습니다. 현재 편집본을 별도 저장하세요.");
        this.invalidDrafts.add(id);
        return false;
      }
    }
    else if(items.length===this.items.length) return true;
    this.invalidDrafts.delete(id);
    if(!this.save(DRAFTS,{items})) return false;
    this.items=items;
    return true;
  }
  remember({path,raw}) {
    if(!this.enabled || this.warned.has(HISTORY)) return;
    const at=Date.now();
    const items=[{path,raw,at},...this.history.filter(x=>x.path!==path && at-x.at<lifetime)].slice(0,20);
    let size=0;
    const limit=items.findIndex(x=>(size+=x.raw.length+x.path.length)>500000);
    if(limit>=0) items.length=limit;
    if(!items.length) {this.warn("기록이 커서 최근 기기 저장본에는 보관하지 못했습니다.");return;}
    if(this.save(HISTORY,{enabled:true,items})) this.history=items;
  }
  configure(enabled) {
    if(!this.save(HISTORY,{enabled,items:[]})) return false;
    this.enabled=enabled;
    this.history=[];
    return true;
  }
}
module.exports={Recovery,reconcile,copyOf,id,DRAFTS,HISTORY};
