const {Modal,Notice,SuggestModal,Scope}=require("obsidian");
const {action,strip,revealList,choice}=require("./ui");
const {localDay}=require("./model");
const {isDate}=require("./facets");
const {tasksOn,timeLabel,taskTitle,clock}=require("./planner-model");
const {coordinates,monthDays,recordIndex,dayEntries}=require("./atlas-model");
const {openPlace}=require("./places");
const {placeBrowser}=require("./journey-view");

const statuses={loading:"불러오는 중",partial:"일부 일정 누락",stale:"이전 수신본",unavailable:"연결 실패"};
const labels={plan:"일정",record:"기록",review:"복습",task:"작업",repeat:"반복",external:"외부"};
const shift=(date,n)=>localDay(n,date+"T12:00:00");

function watch(view,reader) {
  if(view.reader===reader) return;
  view.unsubscribe?.();
  view.reader=reader;
  view.unsubscribe=reader?.subscribe(clear=>{
    view.request?.abort();
    // Do not leave old calendar rows clickable during the delayed refresh.
    if(clear===true)view.clearSchedule?.();
    view.refresh();
  });
}
function stop(view) {
  view.unsubscribe?.();
  view.request?.abort();
  clearTimeout(view.timer);
}

async function loadSchedule(view,reader,first,last,render) {
  watch(view,reader);
  view.request?.abort();
  if(!reader) return render([],[]);
  const {signal}=view.request=new AbortController();
  try {
    const {sources,occurrences}=await reader.listOccurrences({startDay:first,endDayExclusive:shift(last,1),signal});
    if(!signal.aborted) render(occurrences,sources);
  } catch {
    if(!signal.aborted) render([],[{label:"캘린더",status:"unavailable"}]);
  }
}
function statusLine(root,sources) {
  for(const {label,status,updated} of sources) if(statuses[status]) {
    const stamp=updated && status==="stale"?" · "+new Date(updated).toLocaleString():"";
    root.createDiv({cls:"rs-feed-state",attr:{role:"status"},text:label+" · "+statuses[status]+stamp});
  }
}
class ChooseRecord extends SuggestModal {
  constructor(p,choose) {
    super(p.app);this.p=p;this.choose=choose;
    this.setPlaceholder("연결할 기록 검색");
  }
  getSuggestions(input) {
    return this.p.rows.filter(r=>r.title.toLowerCase().includes(input.toLowerCase())).slice(0,50);
  }
  renderSuggestion(row,el) {el.createDiv({text:row.title});el.createEl("small",{text:row.path});}
  onChooseSuggestion(row) {this.choose(row);}
}

const matchesEvent=(item,ref)=>!!ref&&!!item.ref&&(item.ref===ref||item.legacyRef===ref);
function eventPlace(item) {
  return {title:item.title,geo:coordinates(item.geo),where:item.location||""};
}
class EventDetails extends Modal {
  constructor(p,item) {super(p.app);this.p=p;this.item=item;}
  onOpen() {
    const {p,item,contentEl:root}=this;
    this.modalEl.addClass("rs-dialog","rs-event-info");
    this.setTitle(item.title);
    root.createEl("strong",{text:item.date+" · "+timeLabel(item)});
    root.createDiv({cls:"rs-feed-state",text:item.label+" · 읽기 전용"});
    const place=eventPlace(item);
    if(place.where || place.geo) action(root,"map-pin","지도에서 확인",()=>openPlace(p,place),place.where||place.geo.join(", "));
    if(place.geo && !item.sourceDate && Number.isInteger(item.start) && item.start>=0 && item.start<1440){
      const times=new Map();
      const appointment={when:item.date,time:clock(item.start)};
      action(root,"route","일정에 맞춰 출발 시각 계산",()=>{
        require("./origin-picker").chooseOrigin(p,place,appointment,(stops,anchor)=>{
          if(!root.isConnected)return;
          const {Directions}=require("./directions");
          const {schedule,overview}=require("./transit");
          new Directions(p,stops,times,0,()=>{
            const plan=schedule(stops,times,anchor);
            result.hidden=!plan.start;
            if(plan.start)result.setText(stops[0].title+" · "+overview(plan));
          },anchor).open();
        });
      },"출발 시각 계산");
      const result=root.createDiv({cls:"rs-trip-summary",attr:{role:"status"}});
      result.hidden=true;
    }
    const linked=item.ref?p.rows.filter(r=>matchesEvent(item,r.fields.$eventRef)):[];
    for(const row of linked) action(root,"notebook-pen","연결된 기록 열기: "+row.title,()=>p.edit(row),row.title);
    if(!item.ref) {
      root.createDiv({cls:"rs-hint",text:"고유 회차를 확인할 수 없어 연결할 수 없습니다."});
      return;
    }
    const attach=row=>{
      if(row.fields.$eventRef && !matchesEvent(item,row.fields.$eventRef)) {
        new Notice("이미 연결된 일정이 있습니다. 기록에서 먼저 연결을 해제하세요.");
        return;
      }
      this.close();
      p.edit({...row,fields:{...row.fields,$eventRef:item.ref,$eventDay:item.date}},true,true);
    };
    const bar=strip(root,"rs-map-links");
    action(bar,"link","기존 기록 연결",()=>new ChooseRecord(p,attach).open(),"기록 연결");
    action(bar,"plus","연결된 새 기록",()=>attach(p.capture("")),"새 기록").addClass("mod-cta");
  }
}

function eventButton(list,p,item) {
  const el=list.createEl("button",{cls:"rs-agenda-row",attr:{type:"button"}});
  el.createEl("small",{text:timeLabel(item)+" · "+item.label+" · 읽기 전용"});
  el.createEl("strong",{text:item.title});
  if(item.location) el.createSpan({text:item.location});
  el.onclick=()=>new EventDetails(p,item).open();
}
function showExternal(view,host,reader) {
  if(!reader) {watch(view,null);view.request?.abort();return;}
  const block=host.createDiv("rs-external");
  view.clearSchedule=()=>block.remove();
  loadSchedule(view,reader,view.date,view.date,(items,sources)=>{
    statusLine(block,sources);
    if(items.length) block.createEl("h3",{text:"캘린더 · "+items.length});
    for(const item of items.sort((a,b)=>a.start-b.start)) eventButton(block,view.p,item);
    if(!block.childElementCount) block.remove();
  });
}

class Agenda extends Modal {
  constructor(p,date,mode,where,target) {
    super(p.app);this.p=p;this.date=isDate(date)?date:localDay();this.mode=mode;this.where=where;
    // Escape is dispatched through the modal scope before DOM keydown.
    this.scope=new Scope(this.scope);
    this.scope.register([],"Escape",event=>{
      if(event.isComposing || event.keyCode===229)return;
      if(this.mode==="map" && this.body?.contains(event.target) && event.target.matches(".rs-place-title")){
        this.body.querySelector(".rs-place-query").focus();
      }else if(this.mode==="map" && event.target.matches?.(".rs-place-query") && event.target.value){
        event.target.value="";
        event.target.dispatchEvent(new Event("input",{bubbles:true}));
      }else this.close();
      return false;
    });
    this.filter="all";
    this.target=target;
  }
  onOpen() {
    this.p.desks.add(this);
    this.modalEl.addClass("rs-dialog","rs-agenda");
    this.setTitle("달력과 장소");
    const bar=strip(this.contentEl,"rs-atlas-tabs");
    this.buttons=["month","map"].map((id,i)=>{
      const title=i?"장소 지도":"월간";
      return action(bar,i?"map":"calendar-days",title,()=>{
        if(this.mode===id)return;
        this.mode=id;
        this.draw();
        revealList(this.body,0,true);
      },title);
    });
    this.create=action(bar,"plus","선택한 날짜에 새 기록",()=>{
      const row=this.p.capture("");
      if(this.mode==="month") row.fields.$when=this.date;
      else return this.map.create();
      if(this.where) row.fields.$where=this.where;
      this.p.edit(row,false,true);
    });
    this.body=this.contentEl.createDiv("rs-slide-frame").createDiv("rs-agenda-body");
    this.draw();
    void this.p.reload();
  }
  onClose(){this.p.desks.delete(this);stop(this);clearTimeout(this.searchTimer);this.map?.destroy();}
  refresh() {
    if(this.mode==="map" && this.indexRows===this.p.rows && this.types===this.p.byId) return;
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>this.draw(true),90);
  }
  draw(refresh=false) {
    const {p,body,mode}=this;
    clearTimeout(this.timer);
    if(this.indexRows!==p.rows || this.types!==p.byId) {
      this.index=recordIndex(p.rows,p.byId);
      this.indexRows=p.rows;this.types=p.byId;
    }
    const subset=mode==="map" && this.journey?.subset;
    const places=subset?this.index.places.filter(({row})=>subset.has(p.app.vault.getAbstractFileByPath(row.path))):this.index.places;
    this.setTitle(subset?"선택한 장소 · "+places.length+"건":"달력과 장소");
    this.create.hidden=!!subset;
    if(mode==="map" && this.map)return this.map.sync(places);
    const {active}=require("./planner");
    const planner=active(p);
    if(refresh && mode==="month" && this.month?.planner===planner && this.month?.today===localDay()
        && (!planner || planner.indexReady))return this.month.reload();
    this.month=null;
    this.clearSchedule=null;
    this.map?.destroy();
    this.map=null;
    this.request?.abort();
    body.empty();
    this.buttons.forEach((btn,i)=>btn.ariaPressed=String(i===Number(mode==="map")));
    this.create.title=this.create.ariaLabel=mode==="map"?"장소 기록 추가":"선택한 날짜에 새 기록";
    if(mode==="map") {
      watch(this,null);
      this.journey||={mode:"all",files:[],radius:1000};
      this.map=placeBrowser(body,p,places,this.journey,this.where);
      return;
    }
    if(planner && !planner.indexReady) {
      clearTimeout(this.timer);
      this.timer=setTimeout(()=>this.draw(),800);
    }
    const days=monthDays(this.date);
    const nav=strip(body,"rs-month-nav");
    const move=n=>{
      const first=this.date.slice(0,7)+"-01";
      this.date=shift(first,n<0?-1:32).slice(0,7)+"-01";
      this.draw();
      this.body.querySelector(n<0?".rs-month-nav button":".rs-month-nav button:last-child").focus();
      revealList(this.body,n);
    };
    action(nav,"chevron-left","이전 달",()=>move(-1));
    const en=typeof THREADMARK_EN!=="undefined" && THREADMARK_EN;
    nav.createEl("strong",{text:en?this.date.slice(0,7):this.date.slice(0,4)+"년 "+Number(this.date.slice(5,7))+"월"});
    action(nav,"calendar-check","오늘",()=>{
      this.date=localDay();
      this.draw();
      this.body.querySelector(".rs-month-grid [aria-pressed=true]").focus();
    });
    action(nav,"chevron-right","다음 달",()=>move(1));
    const select=choice(body,"달력 분류",{all:"모든 항목",...labels},this.filter);
    select.addClass("rs-calendar-kind");
    const grid=body.createDiv("rs-month-grid");
    for(const text of en?["Mo","Tu","We","Th","Fr","Sa","Su"]:"월화수목금토일") grid.createSpan({text});
    const status=body.createDiv();
    const list=body.createDiv("rs-agenda-list");
    let schedule=[],feeds=[];
    const pick=(date,focus)=>{
      if(!days.includes(date) || date.slice(0,7)!==this.date.slice(0,7)) {
        this.date=date;
        this.draw();
        this.body.querySelector('[aria-pressed="true"]')?.focus();
        return;
      }
      this.date=date;
      paint();
      if(focus) grid.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
    };
    const today=localDay();
    const dayButtons=days.map(date=>{
      const el=grid.createEl("button",{attr:{type:"button"}});
      el.createSpan({text:String(Number(date.slice(8)))});
      el.createSpan({cls:"rs-day-dots"});
      el.classList.toggle("is-out",!date.startsWith(this.date.slice(0,7)));
      if(date===today) el.setAttribute("aria-current","date");
      el.onclick=()=>pick(date,true);
      el.onkeydown=e=>{
        const delta={ArrowRight:1,ArrowLeft:-1,ArrowUp:-7,ArrowDown:7}[e.key];
        if(delta){e.preventDefault();pick(shift(date,delta),true);}
      };
      return el;
    });
    const paint=()=>{
      const groups=new Map(days.map(d=>[d,[]]));
      const add=(day,entry)=>{
        if(this.filter==="all" || this.filter===entry.kind) groups.get(day)?.push(entry);
      };
      for(const day of days) {
        for(const item of dayEntries(this.index.dates.get(day)||[],this.filter)) add(day,item);
        for(const task of tasksOn(planner,day)) add(day,{kind:"task",task});
      }
      for(const item of schedule) add(item.date,item);
      for(const [i,day] of days.entries()) {
        const el=dayButtons[i], items=groups.get(day);
        el.ariaPressed=String(day===this.date);
        el.tabIndex=day===this.date?0:-1;
        el.ariaLabel=day+" · "+items.length+"건";
        const dots=el.lastChild;
        dots.empty();
        const kinds=new Set(items.map(({kind})=>["plan","record","review"].includes(kind)?"record":kind==="task"?"task":"calendar"));
        for(const k of kinds) dots.createSpan({cls:"rs-dot-"+k});
      }
      const focused=list.ownerDocument.activeElement;
      const key=list.contains(focused) && (focused.dataset.entry || focused.ariaLabel);
      const scroll=list.scrollTop;
      list.empty();
      const head=strip(list,"rs-agenda-head");
      head.createEl("strong",{text:this.date});
      if(planner) action(head,"calendar-clock","이날의 일정과 기록",()=>require("./planner").desk(p,this.date));
      const minutes=v=>v.task?.start??v.start??(v.time?Number(v.time.slice(0,2))*60+Number(v.time.slice(3)):-1);
      const rows=groups.get(this.date).sort((a,b)=>minutes(a)-minutes(b));
      for(const v of rows) {
        if(v.readOnly){
          eventButton(list,p,v);
          if(v.ref)list.lastChild.dataset.entry="event:"+v.ref;
          const count=(this.index.linked.get(v.ref)?.length||0)+(this.index.linked.get(v.legacyRef)?.length||0);
          if(count)list.lastChild.createSpan({text:"연결 기록 "+count+"건"});
          continue;
        }
        const el=list.createEl("button",{cls:"rs-agenda-row",attr:{type:"button"}});
        el.dataset.entry=v.task?"task:"+v.task.path+":"+v.task.id:"record:"+v.row.path;
        const review=v.kind!=="review" && v.row?.review===this.date?" · 복습":"";
        const info=v.follow?(v.row.type==="medical-history"?"다음 진료일":"재시도 날짜"):
          v.task?timeLabel(v.task):v.time||(v.kind==="plan"?"시간 미정":"");
        el.createEl("small",{text:[info,labels[v.kind]+review,v.where].filter(Boolean).join(" · ")});
        const step=v.step?.title?" · "+v.step.title+(v.step.count>1?" +"+(v.step.count-1):""):"";
        el.createEl("strong",{text:v.task?taskTitle(v.task):v.row.title+step});
        el.onclick=()=>{
          if(v.task)return require("./planner").desk(p,this.date,v.task);
          const edit=p.edit(v.row);
          if(v.step)edit.sheet.open(v.step.index);
        };
      }
      if(!rows.length && !feeds.some(s=>s.status!=="ready") && p.ready && (!planner||planner.indexReady))
        list.createDiv({cls:"rs-hint",text:"표시할 항목이 없습니다."});
      if(key){
        const next=[...list.querySelectorAll("button")].find(btn=>(btn.dataset.entry||btn.ariaLabel)===key);
        (next||dayButtons[days.indexOf(this.date)]).focus({preventScroll:true});
      }
      list.scrollTop=scroll;
    };
    select.onchange=()=>{this.filter=select.value;paint();};
    if(planner?.scheduleReaderV1) {feeds=[{status:"loading"}];status.setText("일정 불러오는 중…");}
    const update=(items,sources)=>{
      schedule=items;feeds=sources;status.empty();
      statusLine(status,sources);
      if(this.target) {
        const found=items.find(i=>matchesEvent(i,this.target) && i.date===this.date) ||
          items.find(i=>matchesEvent(i,this.target) && i.date.startsWith(this.date.slice(0,7)));
        if(found) {
          this.date=found.date;
          this.target=null;
          this.filter=select.value="all";
          new EventDetails(p,found).open();
        } else status.createDiv({cls:"rs-feed-state",text:"이 달에서 연결 일정을 찾지 못했습니다. 날짜나 캘린더 연결을 확인하세요."});
      }
      paint();
    };
    const reload=()=>{
      if(planner?.scheduleReaderV1)paint();
      loadSchedule(this,planner?.scheduleReaderV1,days[0],days[41],update);
    };
    this.month={planner,today,reload};
    this.clearSchedule=()=>{
      schedule=schedule.filter(item=>item.kind!=="external");
      feeds=[{status:"loading"}];
      status.setText("일정 불러오는 중…");
      paint();
    };
    reload();
  }
}
function agenda(p,date,mode="month",where="",target,journey) {
  const modal=new Agenda(p,date,mode,where,target);
  if(journey)modal.journey={mode:"route",radius:1000,...journey};
  modal.open();
  return modal;
}
module.exports={agenda,showExternal,stop};
