const {initialFilter}=require("./model");

const scopes={all:"전체",today:"오늘",star:"즐겨찾기",review:"복습"};
const sorts={updated:"최근 수정",created:"최근 작성",title:"이름순",review:"복습일"};
const icons={library:"서재",sun:"햇빛",star:"별","calendar-clock":"복습",bookmark:"책갈피",
  "book-open":"독서","map-pin":"장소",plane:"여행",briefcase:"업무",pen:"글쓰기",heart:"관심",folder:"폴더",tag:"태그",layers:"모음"};
const colors=["","#418bd4","#20967d","#b78325","#da6e55","#a478d8","#cb648e"];
const object=x=>x && typeof x==="object" && !Array.isArray(x);
const defaults={start:"all",items:Object.keys(scopes).map((id,i)=>({id,name:scopes[id],icon:Object.keys(icons)[i],color:""}))};
const builtin=t=>Object.hasOwn(scopes,t.id);
const shape=initialFilter();

function validView(v) {
  return object(v) && typeof v.name==="string" && object(v.filter) &&
    Object.entries(v.filter).every(([k,x])=>Object.hasOwn(shape,k) && typeof x===typeof shape[k]) &&
    Object.hasOwn(scopes,v.filter.scope??"all") && Object.hasOwn(sorts,v.filter.sort??"updated") &&
    (v.rules===undefined || (Array.isArray(v.rules) && v.rules.every(r=>object(r) &&
      typeof r.key==="string" && r.key && typeof r.value==="string" && r.value && typeof r.exclude==="boolean")));
}
function validShelfItem(t) {
  return object(t) && typeof t.id==="string" && typeof t.name==="string" &&
    !!t.name.trim() && t.name.length<=48 && typeof t.icon==="string" && Object.hasOwn(icons,t.icon) &&
    colors.includes(t.color) && [t.hidden,t.pinned].every(x=>x===undefined || typeof x==="boolean") &&
    (builtin(t) || (/^tab-[a-z0-9-]+$/.test(t.id) && validView(t) &&
      typeof t.table==="boolean" && typeof t.create==="string"));
}
function validShelf(s) {
  if(!object(s) || !Array.isArray(s.items))return false;
  const ids=new Set(), visible=new Set();
  for(const t of s.items) {
    if(!validShelfItem(t) || ids.has(t.id))return false;
    ids.add(t.id);
    if(!t.hidden)visible.add(t.id);
  }
  return Object.keys(scopes).every(k=>ids.has(k)) && visible.size>0 && (s.start==="last" || visible.has(s.start));
}
function visible(s) {return s.items.filter(t=>!t.hidden);}
function startup(s,last) {
  const tabs=visible(s);
  return tabs.find(t=>t.id===(s.start==="last"?last:s.start)) || tabs[0];
}
// Compute moves on the latest list, never on stale array offsets from a drag.
function editShelf(s,id,patch,before) {
  const prev=s.items.find(t=>t.id===id);
  if(!prev && !patch?.name)throw Error("이미 삭제된 탭입니다.");
  const items=s.items.filter(t=>t!==prev);
  if(patch || builtin(prev)) {
    const item={...prev,...patch,id};
    const target=items.findIndex(t=>t.id===before);
    const at=before===undefined && prev?s.items.indexOf(prev):target<0?items.length:target;
    items.splice(at,0,item);
  }
  items.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned));
  const next={...s,items};
  if(next.start!=="last")next.start=startup(next)?.id;
  if(!validShelf(next))throw Error("보이는 탭을 하나 이상 남기고 탭 설정을 확인하세요.");
  return next;
}
function eligible(type) {
  return type?.fields.filter(f=>!f.hidden && f.type!=="long") || [];
}
function refine(rows,rules,type) {
  if(!rules?.length)return rows;
  const keys=new Set(eligible(type).map(f=>f.key));
  if(rules.some(r=>!keys.has(r.key)))return [];
  return rows.filter(row=>row.type===type.id && rules.every(r=>(row.fields[r.key]===r.value)!==r.exclude));
}
module.exports={scopes,sorts,icons,colors,defaults,builtin,validView,validShelfItem,validShelf,visible,startup,editShelf,eligible,refine};
