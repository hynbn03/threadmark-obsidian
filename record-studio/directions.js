const {Modal,Notice,Menu}=require("obsidian");
const {providers,transport,coordinates,searchUrl,directionsUrl}=require("./map-providers");
const {action,strip,choice}=require("./ui");
const {distance,meters,legKey}=require("./journey");
const {schedule,overview}=require("./transit");
const {clockField,readClock,clockError}=require("./clock");
const {isTime}=require("./facets");

function openExternal(url) {
  if(!url)return new Notice("검색어 또는 좌표를 확인하세요.");
  window.open(url,"_blank","noopener,noreferrer");
}

// The optional Web viewer is a core view, not a public routing API.
function canView(app) {
  return !!(app.workspace.openPopoutLeaf && app.viewRegistry?.getViewCreatorByType?.("webviewer"));
}

async function showRoute(app,url) {
  let leaf;
  try {
    if(!url || !canView(app))throw Error();
    leaf=app.workspace.openPopoutLeaf({size:{width:1160,height:790}});
    await leaf.setViewState({type:"webviewer",state:{url,navigate:true},active:true});
    if(leaf.getViewState().type!=="webviewer")throw Error();
  } catch {
    if(leaf?.getViewState().type==="empty")leaf.detach();
    new Notice("웹 뷰어를 열지 못했습니다. 외부 길찾기 열기를 이용하세요.");
  }
}

function providerPicker(host,p,change) {
  const options=Object.fromEntries(Object.entries(providers).map(([id,v])=>[id,v.label]));
  const select=choice(host,"외부 지도",options,p.prefs.mapProvider);
  select.onchange=async()=>{
    select.disabled=true;
    change();
    if(!await p.updateFromControl({mapProvider:select.value})) {
      select.value=p.prefs.mapProvider;
      change();
    }
    select.disabled=false;
  };
  return select;
}

function placeActions(root,p,getTarget) {
  const bar=root.createDiv("rs-external-map");
  const provider=providerPicker(bar,p,refresh);
  const locate=action(bar,"external-link","외부 지도 열기",()=>openExternal(searchUrl(provider.value,getTarget())),"열기");
  const go=action(bar,"navigation","목적지로 길찾기",()=>openExternal(route()),"길찾기");
  function route(){return directionsUrl(provider.value,null,coordinates(getTarget()));}
  function refresh(){
    locate.disabled=!searchUrl(provider.value,getTarget());
    go.disabled=!route();
    go.title=go.disabled?"좌표를 지정하면 길찾기를 열 수 있습니다":"목적지로 길찾기";
  }
  refresh();
  return refresh;
}

class Directions extends Modal {
  constructor(p,stops,times,index,updated,anchor={}){
    super(p.app);
    this.p=p;
    this.stops=stops;
    this.times=times;
    this.index=index;
    this.updated=updated;
    this.anchor=anchor;
  }
  onClose(){
    if(this.changed)this.updated();
  }
  onOpen(){
    const {p,contentEl:root,stops,times,anchor}=this;
    this.modalEl.addClass("rs-dialog","rs-directions");
    this.setTitle("구간 길찾기");
    let index=0,reversed=false,mode="walk",opening=false;
    const nav=strip(root,"rs-leg-nav");
    nav.hidden=stops.length===2;
    const prev=action(nav,"chevron-left","이전 구간",()=>move(index-1));
    const picker=action(nav,"chevron-down","구간 선택",()=>{
      const menu=new Menu();
      stops.slice(1).forEach((stop,i)=>menu.addItem(item=>item
        .setTitle((i+1)+". "+stops[i].title+" → "+stop.title)
        .setChecked(index===i).onClick(()=>move(i))));
      const rect=picker.getBoundingClientRect();
      menu.showAtPosition({x:rect.left,y:rect.bottom});
    },"구간");
    picker.setAttribute("aria-haspopup","menu");
    const next=action(nav,"chevron-right","다음 구간",()=>move(index+1));
    const endpoints=root.createDiv("rs-leg-points");
    const start=endpoints.createDiv();
    const end=endpoints.createDiv();
    const flip=action(endpoints,"arrow-down-up","출발지와 도착지 바꾸기",()=>{reversed=!reversed;draw();});
    const prefs=root.createDiv("rs-leg-prefs");
    const provider=providerPicker(prefs,p,draw);
    const length=prefs.createEl("span");
    const modes=root.createDiv({cls:"rs-leg-modes",attr:{role:"group","aria-label":"이동 수단"}});
    const icons={walk:"footprints",transit:"bus",car:"car-front",bike:"bike"};
    const buttons=Object.entries(icons).map(([key,icon])=>[key,
      action(modes,icon,transport[key],()=>{mode=key;draw();},transport[key])]);
    const note=root.createDiv({cls:"rs-leg-note",attr:{role:"status"}});
    const foot=strip(root,"rs-leg-actions");
    const copy=action(foot,"copy","길찾기 링크 복사",async()=>{
      try {await navigator.clipboard.writeText(url());new Notice("길찾기 링크를 복사했습니다.");}
      catch {new Notice("클립보드에 접근하지 못했습니다.");}
    });
    const viewer=canView(p.app);
    const launch=action(foot,"external-link","외부 길찾기 열기",()=>openExternal(url()),viewer?"":"길찾기 열기");
    const inside=viewer && action(foot,"map","Obsidian에서 경로 보기",async()=>{
      opening=true;
      inside.disabled=true;
      try {await showRoute(p.app,url());}
      finally {opening=false;draw();}
    },"경로 보기");
    (inside||launch).addClass("mod-cta");

    const time=strip(root,"rs-leg-time");
    const label=time.createEl("label");
    const desc=label.createSpan();
    const input=label.createEl("input",{attr:{type:"number",min:"1",max:"1440",step:"1",
      inputmode:"numeric","aria-label":"예상 시간 직접 입력 (분)",placeholder:"입력"}});
    label.createSpan({text:"분"});
    const clear=action(time,"x","시간 기록 삭제",()=>{input.value="";fill();record();});
    const panel=root.createEl("details",{cls:"rs-transfer"});
    panel.createEl("summary",{text:"운행 정보 · 출발과 도착"});
    const grid=panel.createDiv("rs-transfer-grid");
    const control=(name,type,extra={})=>{
      const label=grid.createEl("label");
      label.createSpan({text:name});
      return label.createEl("input",{attr:{type,"aria-label":name,...extra}});
    };
    const number=(label,max="1440")=>control(label,"number",{min:"0",max,inputmode:"numeric",placeholder:"미정"});
    const line=control("노선·편명","text",{maxlength:"80",placeholder:"예: 2호선"});
    const fare=number("구간 요금(원)","99999999");
    const buffer=number("추가 여유(분)");
    const stay=number("도착지 체류(분)");
    const extras=[line,fare,buffer,stay];
    const controls=strip(panel,"rs-trip-controls");
    const basis=choice(controls,"시각 기준",{start:"첫 출발",end:"최종 도착"},anchor.arrive?"end":"start");
    const appointment=stops.at(-1).appointment;
    if(appointment?.time)action(controls,"calendar-clock","마지막 장소의 약속 시각 사용",()=>{
      basis.value="end";
      day.value=appointment.when;
      clock.setClock(appointment.time);
      clock.removeAttribute("aria-invalid");
      changeClock();
    },"약속 시각");
    const day=controls.createEl("input",{attr:{type:"date","aria-label":"기준 날짜"}});
    const clock=clockField(controls,"기준 시각",anchor.clock,this,{label:false});
    day.value=anchor.day||"";
    const summary=panel.createDiv({cls:"rs-trip-summary",attr:{role:"status"}});
    const changeClock=()=>{
      const value=readClock(clock.value);
      if(value&&!isTime(value)){
        summary.setText(clockError);
        return;
      }
      Object.assign(anchor,{arrive:basis.value==="end",clock:value,day:day.value});
      this.changed=true;
      describe();
    };
    basis.onchange=day.oninput=clock.oninput=changeClock;
    if(anchor.clock)panel.open=true;
    const key=()=>legKey(stops[index],stops[index+1]);
    function fill(saved){
      for(const [el,v] of [[line,saved?.line],[fare,saved?.fare],[buffer,saved?.buffer],[stay,saved?.stay]])
        el.value=v??"";
    }
    function describe(){
      const saved=times.get(key());
      desc.setText(saved && saved.mode!==mode?"기록: "+transport[saved.mode]+" "+saved.minutes+"분":"예상 시간");
      clear.disabled=!saved;
      stay.parentElement.hidden=index===stops.length-2;
      for(const el of extras)el.disabled=!saved || saved.mode!==mode;
      const plan=schedule(stops,times,anchor);
      summary.setText(overview(plan)+(anchor.day && !anchor.clock?" · 기준 시각 미입력":""));
    }
    const record=()=>{
      if(reversed || !input.validity.valid || extras.some(el=>!el.validity.valid))return;
      if(input.value==="")times.delete(key());
      else times.set(key(),{minutes:input.valueAsNumber,mode,line:line.value.trim(),
        fare:fare.value===""?null:fare.valueAsNumber,buffer:+buffer.value,stay:+stay.value});
      this.changed=true;
      describe();
    };
    input.oninput=record;
    for(const el of extras){
      el.oninput=record;
      el.onblur=()=>{
        if(!el.validity.valid){new Notice("0~"+el.max+" 사이의 정수로 입력하세요.");draw();}
      };
    }
    input.onblur=()=>{
      if(!input.validity.valid){new Notice("1~1440 사이의 정수로 입력하세요.");draw();}
    };
    function pair(){
      const leg=[stops[index],stops[index+1]];
      return reversed?leg.reverse():leg;
    }
    function url(){
      const [a,b]=pair();
      return directionsUrl(provider.value,a.geo,b.geo,mode);
    }
    function move(to){
      index=to;
      reversed=false;
      mode=times.get(key())?.mode||mode;
      draw();
    }
    function draw(){
      const [a,b]=pair();
      const straight=meters(a.geo,b.geo);
      picker.lastChild.setText((index+1)+" / "+(stops.length-1)+" 구간");
      prev.disabled=index===0;
      next.disabled=index===stops.length-2;
      flip.ariaPressed=String(reversed);
      for(const [line,point,label] of [[start,a,"출발"],[end,b,"도착"]]) {
        line.empty();
        line.createEl("small",{text:label});
        line.createEl("strong",{text:point.title});
      }
      for(const [key,btn] of buttons)btn.ariaPressed=String(key===mode);
      copy.disabled=launch.disabled=!url();
      if(inside)inside.disabled=opening || launch.disabled;
      length.setText("직선 "+distance(straight));
      note.setText(launch.disabled?(straight<0.02?"두 지점의 위치가 같습니다.":"이 지도에서 지원하지 않는 좌표입니다."):
        "경로를 열면 두 지점의 좌표를 보냅니다.");
      time.hidden=panel.hidden=reversed;
      const saved=times.get(key());
      input.value=saved?.mode===mode?String(saved.minutes):"";
      fill(saved?.mode===mode?saved:null);
      describe();
    }
    move(this.index);
  }
}
module.exports={Directions,placeActions,openExternal};
