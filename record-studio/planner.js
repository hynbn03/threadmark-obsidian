const {Modal,Notice,setIcon}=require("obsidian");
const { strip, action,badge,revealList}=require("./ui");
const {initialFilter,localDay}=require("./model");
const {contextOf,validContext}=require("./facets");
const {agenda,showExternal,stop}=require("./calendar");
const {taskTitle,taskMetadata,clock,range,dayPath,dateFor,timeLabel,tasksOn,original,linkedTasks,grouped,ambiguous}=require("./planner-model");
const ID="daily-planner-custom";
const modes=["daily-planner-custom-timeline","daily-planner-custom-week"];
function dayOf(p,filter) {
  if(filter.when?.length===10) return filter.when.replaceAll("/","-");
  const visible=[...active(p)?.plannerViews||[]].find(v=>v.contentEl?.getClientRects().length);
  return visible?.date||localDay();
}
function active(p) {
  const registry=p.app.plugins;
  const plugin=registry?.getPlugin?.(ID) ?? registry?.plugins?.[ID];
  return typeof plugin?.openTimeline==="function" && typeof plugin.index?.day==="function" ? plugin : null;
}
function selected(view) {
  const target=view?.tools?.target;
  return target?.item && !view.tools.actions.hidden && target.shell?.isConnected ? target.item : null;
}
function shift(date,n) {return localDay(n,date+"T12:00:00");}
function requirePlanner(p) {
  const planner=active(p);
  if (!planner) throw Error("Daily Planner Custom이 켜져 있는지 확인하세요.");
  return planner;
}
async function guard(fn) {
  try { return await fn(); }
  catch(e) { new Notice(e.message || "플래너를 열지 못했습니다."); }
}
async function reveal(p,date,week=false) {
  const planner=requirePlanner(p);
  if(week && typeof planner.openWeek!=="function") throw Error("이 버전에서는 주간 보기를 열 수 없습니다.");
  return week ? planner.openWeek(date) : planner.openTimeline(date);
}

function checkTask(p,task,file) {
  const planner=requirePlanner(p);
  const item=original(planner,task);
  if(!item || !file || p.app.vault.getAbstractFileByPath(item.path)!==file ||
     planner.index.failed?.has(item.path) || planner.index.pending?.has(item.path))
    throw Error("작업이 변경되었습니다. 플래너에서 다시 선택하세요.");
  if(ambiguous(planner,item))
    throw Error("같은 작업이나 블록 ID가 여러 개입니다. 원문에서 고유한 블록 ID를 지정하세요.");
  return item;
}
function createFromTask(p,task,date,file) {
  let row=p.capture("");
  row.fields.$when=date;
  if (task) {
    const item=checkTask(p,task,file);
    row.fields.$task=item.id;
    row.fields.$when=item.date;
    if(item.start!==null) row.fields.$time=clock(item.start);
    row.title=taskTitle(item);
    row.tags=[...new Set(taskMetadata(active(p),item).match(/(?:^|\s)#(?:area|topic)\/[^\s#\uFFFC]+/gu)?.map(t=>t.trim().slice(1)) || [])];
    const block=item.raw.match(/\s(\^[\w-]+)\s*$/)?.[1];
    const {attach,linkFor}=require("./links");
    row=attach(row,file,linkFor(p.app,file,undefined,block?"#"+block:""));
  }
  const edit=p.edit(row,false,true);
  if(task) edit.checkTaskSource=next=>{
    if(next.fields.$task===row.fields.$task && next.source===row.source) checkTask(p,task,file);
  };
}

async function focusTask(p,item) {
  const planner=requirePlanner(p);
  const {view}=await reveal(p,item.date);
  for(let attempt=0;attempt<12;attempt++) {
    if(view.closed || view.date!==item.date || active(p)!==planner) return;
    const entry=view.cards?.get(item.id);
    if(entry?.shell.isConnected && entry.item.raw===item.raw && entry.item.path===item.path && entry.item.line===item.line) {
      view.tools?.reveal?.(entry,"center");
      view.tools?.select?.(entry,true);
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  new Notice("날짜를 열었습니다. 작업의 위치 또는 내용이 바뀌었는지 확인하세요.");
}

const {recordFile}=require("./store");
async function plan(p,row,date) {
  const planner=requirePlanner(p);
  const {view}=await reveal(p,date);
  if (!view || view.date!==date || typeof view.createTask!=="function" || typeof view.dailyPath!=="function")
    throw Error("플래너에서 날짜와 작업 추가 기능을 확인하세요.");
  const dest=view.dailyPath(date);
  if(!dest) return;
  const file=p.app.vault.getAbstractFileByPath(row.path);
  if(!file || file.path===dest) throw Error("기록 원문과 데일리 노트 경로를 확인하세요.");
  const now=await p.store.read(row.path);
  p.ensureWritable();
  if(!now || now.raw!==row.raw || (row[recordFile] && now[recordFile]!==row[recordFile]) || view.date!==date || active(p)!==planner || view.closed)
    throw Error("기록 또는 날짜가 바뀌었습니다. 다시 열어 주세요.");
  const link=p.app.fileManager.generateMarkdownLink(file,dest,"",row.title===file.basename?undefined:row.title.replace(/[\r\n|\[\]]/g," "));
  const area=row.tags.find(t=>/^area\/\S+/.test(t))?.slice(5);
  const topic=row.tags.find(t=>/^topic\/\S+/.test(t))?.slice(6);
  const {time}=contextOf(row,p.kind(row.type));
  view.createTask(null,{title:link,area,topic,timeRange:range(time,planner.settings?.defaultTaskMinutes)});
}

class DayDesk extends Modal {
  constructor(p,date,task,row) {
    super(p.app);
    this.p=p;
    this.date=date;
    this.task=task;
    this.row=row;
  }
  onOpen() {
    this.modalEl.addClass("rs-dialog","rs-desk");
    this.p.desks.add(this);
    this.offTasks=active(this.p)?.subscribeTaskStats?.(()=>this.refresh());
    this.setTitle(this.row?"플래너에 연결":"일정과 기록");
    const nav=strip(this.contentEl,"rs-date-nav");
    const move=next=>{
      if(!next || !validContext({when:next})) {this.input.value=this.date;return;}
      const previous=this.date;
      this.date=next;
      this.task=null;
      this.input.value=next;
      this.draw();
      this.list.scrollTop=0;
      if(previous!==next) revealList(this.list,next>previous?1:-1);
    };
    action(nav,"chevron-left","전날",()=>move(shift(this.date,-1)));
    this.input=nav.createEl("input",{attr:{type:"date","aria-label":"연결 날짜"}});
    this.input.value=this.date;
    this.input.onchange=()=>move(this.input.value);
    action(nav,"chevron-right","다음 날",()=>move(shift(this.date,1)));
    const shortcuts=nav.createDiv("rs-date-actions");
    action(shortcuts,"chart-column","하루 시간 통계",()=>{this.close();this.p.openStats({...require("./stats").initial("time"),
      period:"custom",from:this.date,to:this.date});});
    action(shortcuts,"calendar-check","오늘",()=>move(localDay()),"오늘");
    this.run=(parent,icon,label,fn,caption="")=>action(parent,icon,label,()=>{
      this.close();
      guard(fn);
    },caption);
    this.run(shortcuts,"calendar-clock","일간 타임라인",()=>reveal(this.p,this.date),"일간");
    this.run(shortcuts,"columns-3","주간 타임라인",()=>reveal(this.p,this.date,true),"주간");
    this.top=this.contentEl.createDiv("rs-desk-top");
    this.list=this.contentEl.createDiv("rs-slide-frame").createDiv("rs-desk-list");
    this.draw();
  }
  onClose() {
    this.p.desks.delete(this);
    this.offTasks?.();
    stop(this);
  }
  refresh() {
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>this.draw(),130);
  }
  draw() {
    const {p,date,top,list,run}=this;
    const planner=active(p);
    if(!planner) {this.close();return;}
    if(this.row && p.ready) {
      const current=p.rows.find(r=>r.path===this.row.path);
      if(!current || (this.row[recordFile] && this.row[recordFile]!==current[recordFile])) {
        this.close();
        return new Notice("기록 또는 날짜가 바뀌었습니다. 다시 열어 주세요.");
      }
      this.row=current;
    }
    const {row}=this;
    const pos=list.scrollTop;
    const focus=list.ownerDocument.activeElement;
    const key=this.contentEl.contains(focus) && focus.getAttribute("aria-label");
    top.empty();
    list.empty();
    const tasks=tasksOn(planner,date);
    const selectedItem=this.task && tasks.find(t=>t.path===this.task.path && t.id===this.task.id && t.raw===this.task.raw && t.line===this.task.line);
    const others=row ? p.rows.filter(r=>r.path!==row.path) : p.rows;
    const {linked,dated}=grouped(others,p.byId,date,selectedItem?[selectedItem]:tasks,p.app,planner);
    const line=(parent,title,meta,item)=>{
      const el=strip(parent,"rs-desk-row");
      const info=item ? el.createEl("button",{cls:"rs-task-jump",attr:{type:"button"}}) : el.createDiv();
      if(item) {
        const time=timeLabel(item);
        info.ariaLabel=["작업으로 이동: "+title,time,meta].filter(Boolean).join(" · ");
        info.createSpan({cls:"rs-task-time",text:time});
        info.onclick=()=>{this.close();guard(()=>focusTask(p,item));};
      }
      info.createEl("strong",{text:title});
      if(meta) info.createEl("small",{text:meta});
      return el;
    };
    const group=(title,count)=>list.createEl("h3",{text:title+" · "+count});
    if(row) {
      const existing=linkedTasks(p.app,planner,row);
      const c=contextOf(row,p.kind(row.type));
      const card=line(top,row.title,[c.time,c.where].filter(Boolean).join(" · "));
      const add=run(card,"calendar-plus","연결된 작업 추가",()=>plan(p,row,date),existing.length?"추가로 배정":"작업 추가");
      add.addClass("mod-cta");
      if(existing.length) {
        group("이미 연결된 작업",existing.length);
        for(const item of existing) {
          const el=line(list,item.date+" · "+timeLabel(item),item.path);
          run(el,"calendar-clock","타임라인 열기: "+item.date,()=>{
            if(!linkedTasks(p.app,planner,row).includes(item))
              throw Error("작업이 변경되었습니다. 플래너에서 다시 선택하세요.");
            return focusTask(p,item);
          });
        }
      }
    } else {
      const commands=strip(top,"rs-desk-actions");
      action(commands,"calendar-days","월간 달력과 장소",()=>agenda(p,date));
      run(commands,"library","날짜별 기록 보기",async()=>{
        const view=await p.open();
        view.change({...initialFilter(),when:dayPath(date),chronological:true});
      },"날짜별 기록");
      run(commands,"plus","이 날짜에 기록",()=>createFromTask(p,null,date),"새 기록").addClass("mod-cta");
    }
    const displayTask=(host,item)=>{
      const meta=[item.summary?.area,item.path===date+".md"?null:item.path];
      const el=line(host,taskTitle(item),meta.filter(Boolean).join(" · "),item);
      const file=p.app.vault.getAbstractFileByPath(item.path);
      run(el,"file-pen-line","연결 기록 작성: "+taskTitle(item),()=>createFromTask(p,item,date,file));
    };
    if(selectedItem) {
      top.createEl("h3",{text:"선택한 작업"});
      displayTask(top,selectedItem);
    }
    const show=(label,records)=>{
      if(!records.length) return;
      group(label,records.length);
      for(const r of records) {
        const el=list.createEl("button",{cls:"rs-desk-note",attr:{type:"button"}});
        badge(el,p.kind(r.type));
        el.createSpan({text:r.title});
        if(r.review===date) el.createEl("small",{text:"복습"});
        el.onclick=()=>{this.close();p.edit(r);};
      }
    };
    show(selectedItem?"선택 작업과 연결된 기록":"작업과 연결된 기록",linked);
    showExternal(this,list,planner.scheduleReaderV1);
    const rest=tasks.filter(t=>t!==selectedItem);
    if(rest.length){
      group("이날의 작업",rest.length);
      for(const t of rest) displayTask(list,t);
    }
    show("일정·복습 기록",dated);
    if(!planner.indexReady || !p.ready) {
      list.createDiv({cls:"rs-hint",text:"불러오는 중…"});
      if (!planner.indexReady) {
        clearTimeout(this.timer);
        this.timer=setTimeout(()=>this.draw(),750);
      }
    }
    else if(!list.childElementCount || list.querySelector(".rs-external"))
      list.createDiv({cls:"rs-hint rs-desk-empty",text:"이 날짜에 표시할 작업과 기록이 없습니다."});
    list.scrollTop=pos;
    if(key && !focus.isConnected) [...this.contentEl.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")===key)?.focus({preventScroll:true});
  }
}

function desk(p,date,task=null,row=null) {
  if(!active(p)) return new Notice("Daily Planner Custom이 꺼져 있습니다.");
  const modal=new DayDesk(p,date,task,row);
  modal.open();
  p.reload();
  return modal;
}
function fromView(p,view,item=selected(view)) {
  return desk(p,item?.date || view?.date || localDay(),item);
}
function connectRow(p,row) {return desk(p,dateFor(row,p.kind(row.type)),null,row);}

function registerPlanner(p) {
  const ws=p.app.workspace;
  p.desks=new Set();
  const installed=new Map();
  let current,stopped=false;
  function attach() {
    const planner=active(p);
    if (stopped) return;
    const views=new Set(planner?[...planner.plannerViews||[]]:[]);
    for(const [view,btn] of installed) {
      if(!views.has(view)||view.closed||!btn.isConnected){btn.remove();installed.delete(view);}
    }
    for(const view of views) {
      if(installed.has(view)||view.closed||!modes.includes(view.getViewType())) continue;
      const slot=view.contentEl.querySelector(".dpc-nav .dpc-add");
      if(!slot) continue;
      const btn=slot.ownerDocument.createElement("button");
      btn.type="button";
      btn.className="clickable-icon rs-in-planner";
      btn.ariaLabel = "일정과 기록";
      btn.title="일정과 기록";
      setIcon(btn,"notebook-pen");
      let pointed;
      btn.onpointerdown=()=>{pointed=selected(view);};
      btn.onclick=e=>{fromView(p,view,e.detail && pointed || selected(view));pointed=null;};
      slot.before(btn);
      installed.set(view,btn);
    }
    if(current!==planner) {
      if(!planner) for(const desk of p.desks) if(desk instanceof DayDesk) desk.close();
      current=planner;
      p.redraw();
    }
  }
  let timer;
  const sync=()=>{if (!stopped) {clearTimeout(timer);timer=setTimeout(attach,60);}};
  p.registerEvent(ws.on("layout-change",sync));
  p.registerEvent(ws.on("active-leaf-change",sync));
  ws.onLayoutReady(sync);
  p.registerEvent(p.app.metadataCache.on("resolved",()=>{for(const d of p.desks)d.refresh();}));
  p.register(()=>{
    stopped=true;
    clearTimeout(timer);
    for(const btn of installed.values()) btn.remove();
    for(const d of p.desks) d.close();
  });
  p.addCommand({id:"planner",name:"플래너 일정과 기록",checkCallback:checking=>{
    const planner=active(p);
    if(!planner) return false;
    const views=[...planner.plannerViews||[]];
    const view=views.find(v=>v===ws.activeLeaf?.view)||views.find(v=>v.contentEl.getClientRects().length);
    if(!checking) fromView(p,view);
    return true;
  }});
  p.addCommand({id:"calendar",name:"월간 달력 열기",callback:()=>agenda(p,localDay())});
  p.addCommand({id:"places",name:"장소 지도 열기",callback:()=>agenda(p,localDay(),"map")});
}
module.exports={active,registerPlanner,desk,dayOf,connectRow};
