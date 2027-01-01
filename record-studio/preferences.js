const {exportPack}=require("./schema");
const {validPresetOverride}=require("./preset-overrides");
const {validView,validShelfItem,validShelf}=require("./tabs");
const {providers}=require("./map-providers");
const {validTool}=require("./lab-tools");
const {validReport,linked}=require("./stats");
const {validGoal}=require("./activity");

const object=x=>x && typeof x==="object" && !Array.isArray(x);
const collections={goals:validGoal,reports:validReport,tools:validTool};
const lists=["recent","pins","filePins"];

function preferences(stored,builtins) {
  const invalid=()=>{throw Error("기록실 설정 형식이 잘못됐습니다.");};
  if(stored!=null && !object(stored)) invalid();
  const p={saved:[],recent:[],custom:[],pins:[],filePins:[],advanced:false,legacyCommands:!!stored,...stored};
  if(typeof p.mapProvider!=="string" || !Object.hasOwn(providers,p.mapProvider))p.mapProvider="kakao";
  for(const key of lists) {
    if(!Array.isArray(p[key]) || p[key].some(v=>typeof v!=="string")) invalid();
  }
  if(!Array.isArray(p.custom) || !Array.isArray(p.saved)) invalid();
  for(const [key,valid] of Object.entries(collections)){
    const rows=p[key];
    if(rows!==undefined && (!Array.isArray(rows) || rows.length>100 || !rows.every(valid) ||
       new Set(rows.map(t=>t.id)).size!==rows.length))invalid();
  }
  const ids=new Set(builtins.map(t=>t.id));
  for(const t of p.custom) {
    exportPack([t]);
    if(ids.has(t.id)) invalid();
    ids.add(t.id);
  }
  if(p.overrides!==undefined){
    if(!object(p.overrides) || ![Object.prototype,null].includes(Object.getPrototypeOf(p.overrides))) invalid();
    const builtinMap=new Map((builtins||[]).map(t=>[t.id,t]));
    for(const key of Reflect.ownKeys(p.overrides)){
      if(typeof key!=="string" || !builtinMap.has(key) || !validPresetOverride(p.overrides[key],builtinMap.get(key))) invalid();
    }
  }
  if(!p.saved.every(validView) || (p.shelf!==undefined && !validShelf(p.shelf))) invalid();
  if(p.layouts!==undefined && (!object(p.layouts) || Object.values(p.layouts).some(v=>!object(v)))) invalid();
  if(p.depths!==undefined && !object(p.depths)) invalid();
  if(p.folderForms!==undefined && (!object(p.folderForms) || Object.values(p.folderForms).some(v=>typeof v!=="string"))) invalid();
  if(p.autoReflect!==undefined && typeof p.autoReflect!=="boolean") invalid();
  return p;
}
// Read-only projection, never a save base. Do not guess which duplicate a link meant.
function recoverPreferences(stored,builtins) {
  if(!object(stored))return preferences(null,builtins);
  const rows=(list,valid,unique=true)=>{
    if(!Array.isArray(list))return [];
    const ids=new Set(),ambiguous=new Set();
    if(unique)for(const row of list){
      if(ids.has(row?.id))ambiguous.add(row?.id);
      ids.add(row?.id);
    }
    return list.filter(row=>{
      try{return !ambiguous.has(row?.id) && valid(row);}
      catch{return false;}
    });
  };
  const reserved=new Set(builtins.map(t=>t.id));
  const p={custom:rows(stored.custom,t=>!reserved.has(t.id) && exportPack([t])),
    saved:rows(stored.saved,validView,false),mapProvider:stored.mapProvider};
  for(const key of lists)p[key]=rows(stored[key],v=>typeof v==="string",false);
  for(const [key,valid] of Object.entries(collections))p[key]=rows(stored[key],valid).slice(0,100);
  for(const key of ["advanced","legacyCommands","autoReflect"])if(typeof stored[key]==="boolean")p[key]=stored[key];
  if(object(stored.folderForms))p.folderForms=Object.fromEntries(Object.entries(stored.folderForms).filter(([,v])=>typeof v==="string"));
  if(object(stored.overrides)){
    const builtinMap=new Map((builtins||[]).map(t=>[t.id,t]));
    const clean={};
    for(const [id,ov] of Object.entries(stored.overrides)){
      const builtin=builtinMap.get(id);
      if(builtin && validPresetOverride(ov,builtin)) clean[id]=ov;
    }
    if(Object.keys(clean).length) p.overrides=clean;
  }
  if(typeof stored.motion==="string")p.motion=stored.motion;
  const items=rows(stored.shelf?.items,validShelfItem);
  const shelf={items,start:stored.shelf?.start};
  if(!validShelf(shelf))shelf.start=items.find(t=>!t.hidden)?.id;
  if(validShelf(shelf))p.shelf=shelf;
  return preferences(p,builtins);
}
function settingsPatch(base,disk,patch) {
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const merged={...disk};
  for(const [key,value] of Object.entries(patch)) {
    if(!same(base[key],disk[key]) && !same(value,disk[key])) {
      if(key==="recent") {
        merged.recent=[...new Set([value[0],...disk.recent,...value].filter(Boolean))].slice(0,5);
        continue;
      }
      throw Error("다른 기기에서 같은 설정을 변경했습니다. 기록실을 다시 켠 뒤 확인하세요.");
    }
    merged[key]=value;
  }
  // Tools and reports live under different keys but share a reference.
  // Allow unrelated edits and repairs of a previously broken configuration.
  if(patch.tools||patch.reports)for(const report of merged.reports||[]){
    if(linked(report,merged.tools))continue;
    const prior=disk.reports?.find(r=>r.id===report.id);
    if(!same(prior,report)||linked(prior,disk.tools))
      throw Error("다른 기기에서 같은 설정을 변경했습니다. 기록실을 다시 켠 뒤 확인하세요.");
  }
  return merged;
}
// Resolve against the latest preferences when this save reaches the queue.
function afterSave({recent,depths},type,depth) {
  const patch={};
  if(recent[0]!==type) patch.recent=[type,...recent.filter(t=>t!==type)].slice(0,5);
  if(depth && depth!==(depths?.[type]??"inherit")) {
    patch.depths={...depths};
    if(depth==="inherit") delete patch.depths[type];
    else patch.depths[type]=depth;
  }
  return patch.depths || patch.recent ? patch : null;
}
module.exports={preferences,recoverPreferences,settingsPatch,afterSave};
