const {SuggestModal,Notice}=require("obsidian");
const {pathMatcher,localDay}=require("./model");
const {related}=require("./related");
const {strip,action,field,fillText,controlText}=require("./ui");
const {extras}=require("./context");
const {normalizePlace,contextOf}=require("./facets");
const {clockField,readClock}=require("./clock");
const {placeFor,openPlace}=require("./places");

const {linkFor}=require("./links");
class NotePicker extends SuggestModal {
  constructor(edit,choose) {
    super(edit.app);
    this.edit=edit;
    this.choose=choose;
    const vault=this.app.vault;
    this.files=(choose?vault.getFiles():vault.getMarkdownFiles()).filter(f=>f.extension && f.path!==edit.row.path).sort((a,b)=>b.stat.mtime-a.stat.mtime);
    this.setPlaceholder(choose?"출처 선택 · 파일명 또는 경로":"연결할 노트 · 이름 또는 경로");
  }
  getSuggestions(value) {
    const match=pathMatcher(value);
    const found=[];
    for(const file of this.files) {
      if (match(file)) found.push(file);
      if (found.length>=60) break;
    }
    return found;
  }
  renderSuggestion(file,el) {
    el.createDiv({cls:"rs-target",text:file.basename});
    el.createEl("small",{cls:"rs-target",text:file.parent?.path || "/"});
  }
  onChooseSuggestion(file) {
    const {edit}=this;
    if (this.app.vault.getAbstractFileByPath(file.path)!==file) return new Notice("노트를 다시 선택하세요.");
    if(this.choose) return this.choose(file);
    insertLink(edit,file);
  }
}
function insertLink(edit,file) {
    let link;
    try { link=linkFor(edit.app,file,edit.row.path); }
    catch(e) { return new Notice(e.message); }
    if (edit.body.value.includes(link)) return new Notice("이미 연결된 노트입니다.");
    edit.refs.set(link,{file,path:file.path});
    const el=edit.body;
    const at=el.selectionEnd;
    el.setRangeText((at && !/\s/.test(el.value[at-1])?" ":"")+link+" ",at,at,"end");
    el.dispatchEvent(new Event("input",{bubbles:true}));
    el.focus();
}

function details(edit,root) {
  const {row,p}=edit;
  const type=p.kind(row.type);
  const bar=strip(root,"rs-tools");
  action(bar,"clipboard-check","양식별 활용 도구",()=>new (require("./workbench-view").Workbench)(edit,type).open(),"활용 도구");
  if(row.type==="trip-plan")action(bar,"route","방문 순서로 동선 보기",()=>{
    try {
      const current=edit.collect();
      const files=require("./journey").readStops(p.app,current);
      if(!files.length)return new Notice("본문에 번호가 있는 장소 링크가 두 곳 이상 필요합니다.");
      require("./calendar").agenda(p,null,"map","",null,{files,timetable:current.fields["detail-transit"]});
    } catch(e){new Notice(e.message);}
  },"동선 보기");
  const peers=root.createDiv("rs-peers");
  peers.hidden=true;
  const zone=root.createDiv("rs-zone");
  const attrs=root.createDiv("rs-attributes");
  const entries=extras(row.fields);
  const fields={};
  const context=contextOf(row,type);
  const custom=new Set();
  const add=(label="",value="")=>{
    const box=attrs.createDiv("rs-attr");
    const input=(name,v)=>box.createEl("input",{attr:{"aria-label":name,placeholder:name,type:"text",value:v}});
    const key=input("항목 이름",label);
    if(/[\r\n]/.test(value)) fillText(box.createEl("textarea",{attr:{"aria-label":"값",rows:3}}),value);
    else input("값",value);
    action(box,"minus","항목 제거",()=>{box.remove();edit.dirty=true;more.focus();});
    return key;
  };
  const button=action(bar,"calendar-days","시간과 장소",()=>show(zone.hidden),"시간·장소");
  const more=action(bar,"list-plus","자유 항목 추가",()=>add().focus(),"항목");
  more.disabled=!entries;
  action(bar,"link","노트 연결",()=>new NotePicker(edit).open(),"노트 연결");
  const discover=action(bar,"network","관련 기록",async()=>{
    if(!peers.hidden) {
      peers.hidden=true;
      discover.ariaExpanded = "false";
      return;
    }
    if (!p.ready || !p.views.size) await p.reload();
    if(!root.contains(peers)) return;
    const matches=related(edit.collect(),p.rows,p.byId);
    peers.empty();
    peers.hidden=false;
    discover.ariaExpanded = "true";
    if(!matches.length) peers.createEl("small",{text:"같은 장소·일정·태그·출처의 기록이 없습니다."});
    for (const {row:other,why} of matches) {
      const line=strip(peers);
      const info=line.createDiv();
      info.createEl("strong",{text:other.title,attr:{title:other.path}});
      info.createEl("small",{text:why.join(" · ")});
      action(line,"link","본문에 연결: "+other.title,()=>{
        const file=p.app.vault.getAbstractFileByPath(other.path);
        if(!file) return new Notice("파일을 다시 확인하세요.");
        insertLink(edit,file);
      });
    }
  },"관련 기록");
  discover.ariaExpanded = "false";
  function show(open) {
    zone.hidden=!open;
    button.ariaExpanded = String(open);
    if (open) fields.where.focus();
  }
  fields.when=field(zone,{label:"일정 날짜",type:"date"},context.when);
  fields.when.ariaLabel="일정 날짜";
  fields.time=clockField(zone,"시각",context.time,edit);
  fields.where=field(zone,{label:"장소",type:"text",placeholder:"한국/강원/강릉"},context.where);
  fields.where.ariaLabel="장소";
  for(const [key,el] of Object.entries(fields)){
    if (Object.hasOwn(row.fields,"$"+key)) custom.add(key);
    el.oninput=()=>custom.add(key);
  }
  const choices=strip(zone);
  for (const [days,label] of [[0,"오늘"],[1,"내일"]]) action(choices,"calendar-plus",label,()=>{
    fields.when.value=localDay(days);
    custom.add("when");
    edit.dirty=true;
  },label);
  function sync() {
    const from=contextOf({fields:Object.fromEntries(edit.inputs.map(([key,el])=>[key,el.value]))},type);
    for(const key of Object.keys(fields)) if (!custom.has(key)) {
      if(key==="time")fields.time.setClock(from.time||"");
      else fields[key].value=from[key]||"";
    }
  }
  action(choices,"rotate-ccw","양식의 날짜와 장소로 복원",()=>{
    custom.clear();sync();fields.time.removeAttribute("aria-invalid");edit.dirty=true;
  });
  let geo=row.fields.$geo,linked=!!row.fields.$eventRef;
  const pin=action(choices,"map-pin","지도 검색과 핀 지정",()=>{
    const current=edit.collect();
    openPlace(p,placeFor(current,fields.where.value),value=>{
      geo=value;
      pin.ariaPressed=String(!!geo);
      travel.hidden=!geo || !row.path;
      edit.dirty=true;
    });
  },"지도");
  pin.ariaPressed=String(!!geo);
  const travel=action(choices,"route","이곳까지 이동 계획",async()=>{
    if(!p.ready)await p.reload();
    if(!travel.isConnected)return;
    const current=edit.collect();
    const saved=p.rows.find(r=>r.path===row.path);
    if(!saved || saved.raw!==row.raw || current.fields.$geo!==saved.fields.$geo)
      return new Notice("위치가 변경됐습니다. 저장한 기록에서 다시 시도하세요.");
    require("./origin-picker").chooseOrigin(p,saved,contextOf(current,type));
  },"이동 계획");
  travel.hidden=!geo || !row.path;
  if(linked) {
    const link=strip(zone,"rs-event-link");
    action(link,"calendar-days","연결 일정 찾기",()=>require("./calendar").agenda(p,row.fields.$eventDay,"month","",row.fields.$eventRef),row.fields.$eventDay||"연결 일정");
    action(link,"unlink","일정 연결 해제",()=>{linked=false;link.remove();edit.dirty=true;});
  }
  const places=new Set();
  for (const r of p.rows) {
    const name=contextOf(r,p.kind(r.type)).where;
    if (name) places.add(name);
    if (places.size>=60) break;
  }
  if (places.size) {
    const list=zone.createEl("datalist");
    list.id="rs-places-"+(++seq);
    for (const v of places) list.createEl("option",{value:v});
    fields.where.setAttribute("list",list.id);
  }
  for (const [label,value] of entries||[]) add(label,value);
  show(row.type==="destination" || !!context.where || custom.size>0 || !!edit.openContext || !!geo || linked);
  return {bar,zone,sync,show,collect(base) {
    const out={...base};
    if(geo) out.$geo=geo;
    else if(geo==="") delete out.$geo;
    if(!linked){delete out.$eventRef;delete out.$eventDay;}
    for(const key of Object.keys(fields)) {
      if (!custom.has(key)) delete out["$"+key];
      else out["$"+key]=key==="where"?normalizePlace(fields.where.value):key==="time"?readClock(fields.time.value):fields.when.value;
    }
    if (entries) {
      const pairs=Array.from(attrs.children,b=>[b.children[0].value.trim(),controlText(b.children[1])]).filter(([k,v])=>k||v);
      if (pairs.length!==entries.length || pairs.some(([k,v],i)=>k!==entries[i][0] || v!==entries[i][1])) {
        if (pairs.length) out.$extra=JSON.stringify(pairs);
        else delete out.$extra;
      }
    }
    return out;
  }};
}
let seq=0;
module.exports={details,NotePicker};
