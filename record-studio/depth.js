const {frequentDetails}=require("./specialties");
const {common,extras}=require("./context");
const {headings}=require("./form-definitions");

const modes={auto:"자동",brief:"간단",standard:"표준",full:"심화",expert:"전문"};
const sections={core:"첫 화면",more:"추가 정보",deep:"상세 기록",expert:"검토 메모"};
const levels={brief:0,standard:1,full:2,expert:3};

function sectionNames(type,groups) {
  const names={...sections,...headings[type.id]};
  for(const [key,fields] of Object.entries(groups)) {
    if(key==="core" || headings[type.id]?.[key]) continue;
    const first=fields[0]?.label.trim();
    if(first && first.length<=10 && !Object.values(names).includes(first)) names[key]=first;
  }
  return names;
}

function layout(type,overrides={}) {
  const groups={core:[],more:[],deep:[],expert:[]};
  let basic=0;
  for(const f of type.fields) {
    if(f.hidden) continue;
    const base=Object.hasOwn(groups,f.tier) ? f.tier : (basic++<3?"core":"more");
    const section=Object.hasOwn(groups,overrides[f.key]) ? overrides[f.key] : base;
    groups[section].push(f);
  }
  return groups;
}
function preference(prefs,id) {
  const mode=prefs.depths?.[id];
  return Object.hasOwn(modes,mode) ? mode : "inherit";
}
function expanded(section,mode,fields,prefs,rows,row) {
  if(section==="core") return true;
  if(!Object.hasOwn(modes,mode)) mode=Object.hasOwn(modes,prefs.defaultDepth)?prefs.defaultDepth:"auto";
  if(mode!=="auto") return levels[mode]>=Object.keys(sections).indexOf(section);
  if(section==="more") return Boolean(row.path || prefs.advanced);
  const need=[2,3,4].includes(prefs.depthThreshold)?prefs.depthThreshold:3;
  return frequentDetails(rows,row.type,fields,need);
}

// Preserve values from other forms once, at commit. Switching back still restores
// the original controls, and the common fields follow the active draft.
function carryValues(drafts,active,defaults,kind) {
  const pending=[];
  for(const [id,fields] of Object.entries(drafts)) {
    if(id===active) continue;
    const type=kind(id),shared=common(fields);
    for(const [key,value] of Object.entries(fields)) {
      if(Object.hasOwn(shared,key) || !value.trim() || defaults[id]?.[key]===value) continue;
      if(key==="$steps"){
        const sheet=require("./sheets").describe(value,fields);
        if(!sheet)throw Error("세부 기록을 읽지 못해 양식을 변경할 수 없습니다.");
        pending.push([type.name+" · "+sheet[0],sheet[1]]);
        continue;
      }
      const def=type.fields.find(f=>f.key===key);
      const base=type.name+" · "+(def?.label||key);
      pending.push([base,value]);
    }
  }
  return pending;
}
function carryFields(row,drafts,defaults,kind) {
  if(!drafts) return row;
  const entries=extras(row.fields);
  const names=new Set(entries?.map(([name])=>name.trim().normalize().toLowerCase()));
  const pending=carryValues(drafts,row.type,defaults,kind).map(([base,value])=>{
    let label=base;
    for(let i=2;names.has(label.normalize().toLowerCase());i++) label=base+" ("+i+")";
    names.add(label.normalize().toLowerCase());
    return [label,value];
  });
  if(!pending.length) return row;
  if(!entries) throw Error("추가 항목을 읽을 수 없어 양식 변경을 저장하지 않았습니다.");
  return {...row,fields:{...row.fields,$extra:JSON.stringify([...entries,...pending])}};
}
module.exports={modes,sectionNames,layout,preference,expanded,carryValues,carryFields};
