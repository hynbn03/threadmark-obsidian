const {Notice,setIcon}=require("obsidian");
const {textMatcher}=require("./model");
const {action,strip,revealList}=require("./ui");
const {openPlace,placeFor,drawMap}=require("./places");
const {Directions}=require("./directions");
const {contextOf}=require("./facets");
const {restore,schedule,overview}=require("./transit");
const {nearby,formatPoint,distance,itinerary,tripDraft}=require("./journey");

function placeBrowser(body,p,places,state,where) {
  const build=places=>places.map(({row,where})=>({
    ...placeFor(row,where),appointment:contextOf(row,p.kind(row.type)),
    search:where+" "+row.title,
    file:p.app.vault.getAbstractFileByPath(row.path),open:()=>p.edit(row,false,true)
  }));
  const locate=entries=>new Map(entries.filter(e=>e.file && e.geo).map(e=>[e.file,e]));
  let entries=build(places),located=locate(entries);
  const tabs=strip(body,"rs-journey-tabs");
  const buttons=new Map();
  for(const [id,icon,label] of [["all","map","전체"],["near","locate","주변"],["route","route","동선"]]) {
    const btn=action(tabs,icon,label,()=>{
      if(id===state.mode)return;
      state.mode=id;
      state.page=0;
      refresh();
      revealList(list,0,true);
    },label);
    buttons.set(id,btn);
  }
  const query=body.createEl("input",{cls:"rs-place-query",attr:{type:"search",placeholder:"장소 또는 기록 검색","aria-label":"장소 검색"}});
  query.value=state.search??where??"";
  const tools=strip(body,"rs-journey-tools");
  const region=body.createDiv("rs-place-region");
  const map=drawMap(region,[],select,geo=>{
    if(state.mode==="route")return;
    state.center={geo,title:"지도에서 지정"};
    state.page=0;
    refresh(true);
  },state);
  const list=region.createDiv("rs-place-list");
  const rows=new Map();
  let pending=false,items=[],renderedPage;
  const size=50;
  function routeCount(){
    const tab=buttons.get("route"),count=state.files.length;
    tab.lastChild.setText("동선"+(count?" "+count:""));
    tab.title=count?"동선 · "+count+"곳":"동선";
  }
  const activeFile=()=>state.mode==="route"?state.stop:state.center?.file;
  function markRows(){
    for(const [file,btn] of rows){
      const active=!!file && file===activeFile();
      const row=btn.parentElement;
      row.toggleClass("is-current",active);
      const pin=row.querySelector(".rs-pin");
      if(pin)pin.ariaPressed=String(active);
    }
  }
  function sync(next){
    if(next.length===places.length && next.every((v,i)=>v.row===places[i].row && v.where===places[i].where))return;
    const active=body.ownerDocument.activeElement;
    const row=active?.closest(".rs-place-row,.rs-stop");
    const file=row && [...rows].find(([,btn])=>btn.parentElement===row)?.[0];
    const index=file?[...row.querySelectorAll("button")].indexOf(active):-1;
    const label=(tools.contains(active)||list.contains(active)) && active.ariaLabel;
    const positioned=located.size>0;
    places=next;
    entries=build(next);
    located=locate(entries);
    refresh(positioned);
    const nextRow=rows.get(file);
    const control=nextRow?.parentElement.querySelectorAll("button")[index];
    const target=file?(control && !control.disabled?control:nextRow)||buttons.get(state.mode):
      label && [...body.querySelectorAll("button,select")].find(el=>el.ariaLabel===label);
    if(target)target.focus({preventScroll:true});
  }
  function create() {
    const row=p.capture("","destination");
    if(state.mode!=="route" && state.center)row.fields.$geo=formatPoint(state.center.geo);
    if(where)row.fields.$where=where;
    p.edit(row,false,true);
  }
  function select(item) {
    if(state.mode==="route")state.stop=item.file;
    else state.center={geo:item.geo,title:item.title,file:item.file};
    if(state.mode==="near") {
      state.page=0;
      refresh();
    } else {
      if(state.mode==="all")toolbar();
      map.highlight(item);
      if(state.mode==="all" && !rows.has(item.file)){
        state.page=Math.floor(items.indexOf(item)/size);
        showPage();
      }
    }
    markRows();
    const el=rows.get(item.file);
    el?.focus({preventScroll:true});
    el?.scrollIntoView({block:"nearest"});
  }
  function toolbar() {
    tools.empty();
    const {center,mode}=state;
    if(mode==="route")return;
    if(center) {
      const label=tools.createDiv({cls:"rs-center",attr:{role:"status"}});
      label.createSpan({text:center.title,attr:{title:center.title}});
      label.createEl("small",{text:formatPoint(center.geo)});
      action(tools,"x","기준점 지우기",()=>{state.center=null;state.page=0;refresh();query.focus();});
      if(!state.subset)action(tools,"map-pin-plus","이 위치에 새 장소 기록",create);
    } else if(mode==="near")tools.createSpan({text:"기준 위치 선택"});
    if(mode==="near") {
      const radius=tools.createEl("select",{cls:"dropdown",attr:{"aria-label":"주변 반경"}});
      for(const n of [250,500,1000,2000,5000,10000,50000])
        radius.createEl("option",{text:n<1000?n+" m":n/1000+" km",value:String(n)});
      radius.value=String(state.radius);
      radius.onchange=()=>{state.radius=Number(radius.value);state.page=0;refresh();tools.querySelector("select").focus();};
    }
  }
  function renderPlace(parent,item) {
    const el=parent.createDiv("rs-place-row");
    if(item.geo) {
      const pin=el.createEl("button",{cls:"rs-pin",text:String(item.number),attr:{"aria-label":"지도에서 보기: "+item.title}});
      pin.onclick=()=>select(item);
    } else setIcon(el.createSpan({cls:"rs-no-pin",attr:{title:"좌표 없음"}}),"map-pin-off");
    const name=el.createEl("button",{cls:"rs-place-title",attr:{type:"button"}});
    name.createEl("strong",{text:item.title});
    const summary=item.where||item.geo?.join(", ")||"저장한 지도 링크";
    name.createEl("small",{text:item.meters==null?summary:distance(item.meters)+" · "+summary});
    name.onclick=item.open;
    rows.set(item.file,name);
    action(el,"external-link","지도에서 검색: "+item.title,()=>openPlace(p,item));
    if(!item.geo || !item.file)return;
    el.addClass("rs-located");
    const toggle=action(el,"plus","동선",()=>{
      const added=state.files.includes(item.file);
      if(added)state.files.splice(state.files.indexOf(item.file),1);
      else state.files.push(item.file);
      mark(!added);
      routeCount();
      toggle.focus({preventScroll:true});
    });
    function mark(added){
      if(added || toggle.ariaPressed==="true")setIcon(toggle.firstChild,added?"check":"plus");
      toggle.ariaPressed=String(added);
      toggle.title=toggle.ariaLabel=(added?"동선에서 제외: ":"동선에 담기: ")+item.title;
    }
    mark(state.files.includes(item.file));
  }
  function showPage(){
    const page=list.ownerDocument.createElement("div");
    rows.clear();
    const count=Math.ceil(items.length/size);
    state.page=Math.max(0,Math.min(state.page||0,count-1));
    renderedPage=state.page;
    const start=state.page*size;
    const nearby=state.mode==="near" && state.center;
    if(count>1){
      const bar=strip(page,"rs-place-pages");
      action(bar,"chevron-left","이전 장소 목록",()=>turn(-1)).disabled=!start;
      bar.createSpan({text:(start+1)+"~"+Math.min(start+size,items.length)+" / "+items.length,attr:{role:"status"}});
      action(bar,"chevron-right","다음 장소 목록",()=>turn(1)).disabled=start+size>=items.length;
    }else if(items.length)page.createDiv({cls:"rs-place-total",attr:{role:"status"},
      text:(nearby?"직선거리순":"장소")+" · "+items.length+"건"});
    if(!items.length)page.createDiv({cls:"rs-hint",text:nearby?"반경 안에 기록이 없습니다." : "표시할 장소가 없습니다."});
    for(const item of items.slice(start,start+size))renderPlace(page,item);
    if(start+size<items.length)action(page,"arrow-right","다음 장소 이어 보기",()=>turn(1),"다음 장소");
    markRows();
    list.replaceChildren(...page.childNodes);
  }
  function turn(delta){
    state.page+=delta;
    showPage();
    list.scrollTop=0;
    list.querySelector(".rs-place-title")?.focus();
    revealList(list,0,true);
  }
  function routePanel(stops) {
    const {files}=state;
    const valid=stops.length===files.length;
    if(state.timetable && valid){
      const saved=restore(stops,state.timetable);
      state.timetable=null;
      if(saved.stale)new Notice("동선이나 구간표가 바뀌어 이전 시간은 불러오지 않았습니다.");
      else Object.assign(state,saved);
    }
    const times=state.times??=new Map();
    if(valid && state.anchor?.clock){
      const point=state.anchor.arrive?files.at(-1):files[0];
      if(state.anchorPin && state.anchorPin!==point) {
        state.anchor={};
        new Notice("기준 장소가 바뀌어 시각을 해제했습니다.");
      }
      state.anchorPin=point;
    }
    const anchor=state.anchor??={};
    const plan=schedule(stops,times,anchor);
    const {total,legs,labels,summary}=itinerary(stops,times);
    const header=strip(list,"rs-route-summary");
    const heading=header.createEl("strong",{text:valid?"직선 "+distance(total):"확인할 장소가 있습니다"});
    if(valid && summary)heading.createEl("small",{text:summary});
    const showLeg=index=>new Directions(p,stops,times,index,()=>{
      if(!body.isConnected)return;
      state.anchorPin=anchor.arrive?files.at(-1):files[0];
      refresh(true);
      list.querySelectorAll(".rs-stop-leg")[index]?.focus({preventScroll:true});
    },anchor).open();
    const directions=action(header,"navigation","구간 길찾기",()=>showLeg(0),"길찾기");
    const save=action(header,"notebook-pen","여행 계획 작성",()=>{
      try {p.edit(tripDraft(p,stops,times,anchor),true);}
      catch(e){new Notice(e.message);}
    },"계획 작성");
    directions.disabled=save.disabled=!valid || stops.length<2;
    save.addClass("mod-cta");
    if(valid && stops.length>1 && (anchor.clock || plan.stay || plan.buffer || plan.quoted))
      list.createDiv({cls:"rs-trip-summary",text:overview(plan)});
    if(!files.length)list.createDiv({cls:"rs-hint",text:"동선에 담은 장소가 없습니다."});
    const change=(index,to)=>{
      const [file]=files.splice(index,1);
      if(to!==null)files.splice(to,0,file);
      else if(state.stop===file)state.stop=null;
      refresh();
      const focus=rows.get(file)||rows.get(files[Math.min(index,files.length-1)]);
      (focus && !focus.disabled?focus:buttons.get("route")).focus();
    };
    files.forEach((file,i)=>{
      const item=located.get(file);
      const el=list.createDiv("rs-stop");
      const title=item?.title||file.basename;
      const pin=el.createEl("button",{cls:"rs-pin",text:String(i+1),attr:{"aria-label":"방문지 보기: "+title}});
      pin.disabled=!item;
      pin.onclick=()=>select(stops.find(stop=>stop.file===file));
      rows.set(file,pin);
      const info=el.createDiv();
      info.createEl("strong",{text:title});
      if(valid && i){
        const details=["직선 "+distance(legs[i]),labels[i]].filter(Boolean).join(" · ");
        const label=stops[i-1].title+" → "+title+" 길찾기";
        const leg=action(info,"navigation",label,()=>showLeg(i-1),details);
        leg.addClass("rs-stop-leg");
        leg.ariaLabel=label+" · "+details;
        const entry=plan.legs[i-1];
        const extra=[entry?.end?.text,entry?.line,entry?.stay && "체류 "+entry.stay+"분"].filter(Boolean);
        if(extra.length)info.createEl("small",{text:extra.join(" · ")});
      } else info.createEl("small",{text:!item?"좌표 또는 기록 없음":!i?"출발":""});
      const edit=strip(el,"rs-stop-actions");
      action(edit,"arrow-up","앞으로: "+title,()=>change(i,i-1)).disabled=i===0;
      action(edit,"arrow-down","뒤로: "+title,()=>change(i,i+1)).disabled=i===files.length-1;
      action(edit,"x","동선에서 제외: "+title,()=>change(i,null));
    });
    action(list,"plus","방문지 추가",()=>{
      query.value=state.search="";
      buttons.get("all").click();
      query.focus();
    },"방문지 추가");
  }
  function refresh(keepView=false,fromQuery=false) {
    pending=false;
    if(state.center?.file){
      const updated=located.get(state.center.file);
      state.center=updated?{file:updated.file,title:updated.title,geo:updated.geo}:null;
    }
    const {mode,center,files}=state;
    const route=mode==="route",near=mode==="near";
    const keyword=query.value.trim();
    const match=keyword && !route && textMatcher(keyword);
    const filtered=match?entries.filter(e=>match(e.search)):entries;
    // A longer query often gives exactly the same hits. Preserve zoom, focus
    // and node identities, but never reuse a different page or list mode.
    if(fromQuery && mode==="all" && renderedPage===0 &&
      filtered.length===items.length && filtered.every((e,i)=>items[i]===e))return;
    const scroll=list.scrollTop;
    for(const [key,btn] of buttons)btn.ariaPressed=String(key===mode);
    routeCount();
    query.hidden=route;
    toolbar();
    items=route?files.map((file,i)=>{
      const item=located.get(file);
      return item && {...item,order:i+1};
    }).filter(Boolean):near && center?nearby(filtered,center.geo,state.radius):filtered;
    const selected=activeFile() && items.find(item=>item.file===activeFile());
    map.update(items,{route,connect:route && files.length===items.length,origin:!route && center?.geo,keepView,selected});
    if(route){rows.clear();list.empty();routePanel(items);markRows();}
    else showPage();
    if(scroll)list.scrollTop=keepView?scroll:0;
  }
  const runSearch=()=>{if(pending)refresh(false,true);};
  query.oninput=()=>{
    state.search=query.value;
    state.page=0;
    if(pending)return;
    pending=true;
    queueMicrotask(runSearch);
  };
  query.onkeydown=list.onkeydown=e=>{
    if(e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || state.mode==="route")return;
    const fromQuery=e.target===query;
    if(fromQuery?e.key!=="ArrowDown":!e.target.matches(".rs-place-title"))return;
    if(!["ArrowDown","ArrowUp"].includes(e.key))return;
    e.preventDefault();
    e.stopPropagation();
    if(fromQuery)runSearch();
    const buttons=[...list.querySelectorAll(".rs-place-title")];
    const i=buttons.indexOf(e.target)+(e.key==="ArrowDown"?1:-1);
    if(i<0 && state.page){turn(-1);list.querySelectorAll(".rs-place-title")[size-1]?.focus();}
    else if(i<0)query.focus();
    else if(i===size && items.length>(state.page+1)*size)turn(1);
    else buttons[i]?.focus();
  };
  refresh(!!state.camera);
  return {create,sync,destroy(){pending=false;map.destroy();}};
}
module.exports={placeBrowser};
