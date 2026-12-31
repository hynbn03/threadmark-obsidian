const {exportPack}=require("./schema");
const {validView,validShelf}=require("./tabs");
const {providers}=require("./map-providers");

function preferences(stored,builtins) {
  const object=x=>x && typeof x==="object" && !Array.isArray(x);
  const invalid=()=>{throw Error("기록실 설정 형식이 잘못됐습니다.");};
  if(stored!=null && !object(stored)) invalid();
  const p={saved:[],recent:[],custom:[],pins:[],filePins:[],advanced:false,legacyCommands:!!stored,...stored};
  if(!Object.hasOwn(providers,p.mapProvider))p.mapProvider="kakao";
  for(const key of ["recent","pins","filePins"]) {
    if(!Array.isArray(p[key]) || p[key].some(v=>typeof v!=="string")) invalid();
  }
  if(!Array.isArray(p.custom) || !Array.isArray(p.saved)) invalid();
  const ids=new Set(builtins.map(t=>t.id));
  for(const t of p.custom) {
    exportPack([t]);
    if(ids.has(t.id)) invalid();
    ids.add(t.id);
  }
  if(!p.saved.every(validView) || (p.shelf!==undefined && !validShelf(p.shelf))) invalid();
  if(p.layouts!==undefined && (!object(p.layouts) || Object.values(p.layouts).some(v=>!object(v)))) invalid();
  if(p.depths!==undefined && !object(p.depths)) invalid();
  return p;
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
module.exports={preferences,settingsPatch,afterSave};
