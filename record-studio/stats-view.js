"use strict";
const {ItemView,MarkdownRenderChild,getAllTags,Modal,Notice,SuggestModal}=require("obsidian");
const {action}=require("./ui");
const {localDay,matches}=require("./model");
const {snapshot,insertionLine}=require("./links");
const {active}=require("./planner");
const {initial,reportPatch,statsId,sources,periods,choices,validate,bounds}=require("./stats");
const {render,units,copyText,description}=require("./stats-render");
const VIEW="record-studio-stats";
const lookup=(p,id)=>p.prefs.reports?.find(r=>r.id===id);
const options=rows=>Object.fromEntries(rows.map(t=>[t.id,t.name]));
const changed=(a,b)=>JSON.stringify(a)!==JSON.stringify(b);
const embedCode=id=>["\x60\x60\x60threadmark-stats",id,"\x60\x60\x60"].join("\n");

class ReportPicker extends SuggestModal{
  constructor(p,editor,file){
    super(p.app);
    this.p=p;
    this.editor=editor;
    this.file=file;
    this.before=snapshot(editor,file);
    this.setPlaceholder("저장한 통계 검색");
  }
  getSuggestions(query){
    return this.p.prefs.reports.filter(t=>matches(t.name+" "+sources[t.source],query.trim()));
  }
  renderSuggestion(t,el){
    el.createDiv({cls:"rs-stat-suggestion",text:t.name});
    el.createEl("small",{text:description(t,choices(t,this.p))});
  }
  onChooseSuggestion(t){
    try{
      const {p,file,before,editor}=this;
      if(p.stopped||changed(lookup(p,t.id),t))throw Error("통계가 변경됐습니다. 다시 열어 주세요.");
      const line=insertionLine(p.app,editor,file,before);
      const start={line:before.pos.line,ch:line.length};
      editor.replaceRange((line?"\n\n":"")+embedCode(t.id)+"\n",start);
    }catch(e){new Notice(e.message);}
  }
}

function select(parent,key,name,list,value,change){
  const label=parent.createEl("label");
  label.createSpan({text:name});
  const el=label.createEl("select",{cls:"dropdown",attr:{"aria-label":name,"data-setting":key}});
  for(const [k,text] of Object.entries(list))el.createEl("option",{value:k,text});
  el.value=value;
  el.title=el.selectedOptions[0]?.textContent||name;
  el.onchange=()=>change(el.value);
  return el;
}
class SaveReport extends Modal{
  constructor(view,remove=false){
    super(view.app);
    this.view=view;
    this.remove=remove;
    this.base=view.base;
    this.query=view.q;
  }
  onOpen(){
    const {view,base,query:q,remove}=this,p=view.p;
    this.modalEl.addClass("rs-dialog");
    this.setTitle(remove?"저장한 통계를 삭제할까요?":"통계 저장");
    this.contentEl.createEl("p",{text:remove?base.name:description(q,choices(q,p))});
    const name=remove?null:this.contentEl.createEl("input",{cls:"rs-stat-name",value:q.name||"",attr:{
      maxlength:64,placeholder:"통계 이름","aria-label":"통계 이름"}});
    const foot=this.contentEl.createDiv("rs-stat-toolbar");
    const commit=async duplicate=>{
      if(this.pending)return;
      const previous=duplicate?undefined:base;
      const next=remove?null:{...q,id:previous?.id||"stat-"+crypto.randomUUID(),name:name.value.trim()};
      this.pending=true;
      const ok=await p.updateFromControl(prefs=>reportPatch(prefs,previous,next));
      this.pending=false;
      if(ok){
        const current=view.q===q&&view.panel?.isConnected;
        const restore=current&&this.contentEl.isConnected;
        if(current)view.loadReport(next||initial(q.source));
        this.close();
        if(restore)view.panel.querySelector(remove?'[data-setting="report"]':".rs-stat-toolbar .mod-cta")?.focus();
      }
    };
    action(foot,"x","취소",()=>this.close(),"취소");
    if(!remove&&base)action(foot,"copy-plus","새 이름으로 저장",()=>commit(true),"새 이름으로 저장");
    action(foot,remove?"trash-2":"check",remove?"삭제":"저장",()=>commit(false),remove?"삭제":"저장").addClass(remove?"mod-warning":"mod-cta");
    if(name){
      name.onkeydown=e=>{
        if(e.key!=="Enter"||e.isComposing||e.keyCode===229)return;
        e.preventDefault();
        if(!e.repeat)commit(false);
      };
      name.focus();name.select();
    }
  }
}
class Stats extends ItemView{
  constructor(leaf,p){
    super(leaf);
    this.p=p;
    this.q=initial();
    this.state={};
  }
  getViewType(){return VIEW;}
  getDisplayText(){return this.q?.name||"통계";}
  getIcon(){return "chart-column";}
  getState(){return {report:this.base?.id};}
  async setState(state,result){
    const found=lookup(this.p,state?.report);
    if(found)this.loadReport(found);
    await super.setState(state,result);
  }
  async onOpen(){
    const root=this.contentEl;
    root.empty();
    root.addClass("rs-view","rs-stats");
    const main=root.createDiv("rs-stat-main");
    this.panel=main.createDiv("rs-stat-controls");
    this.out=main.createDiv("rs-stat-output");
    this.p.views.add(this);
    this.controls();
    this.draw();
    await this.p.reload();
  }
  async onClose(){
    clearTimeout(this.timer);
    this.p.views.delete(this);
    this.contentEl.empty();
    this.panel=null;
  }
  loadReport(query){
    this.q=query;
    this.base=query.id?query:null;
    this.state={};
    this.advanced=!!(query.folder||query.tag||query.filter||query.tool||query.status!=="all");
    if(!this.panel)return;
    this.controls();
    this.draw();
    this.contentEl.scrollTop=0;
    this.app.workspace.requestSaveLayout();
  }
  set(patch,rebuild=true){
    this.q={...this.q,...patch};
    this.state={};
    if(rebuild)this.controls();
    else this.syncCopy();
    clearTimeout(this.timer);
    if(rebuild)this.draw();
    else this.timer=setTimeout(()=>this.draw(),140);
  }
  syncCopy(){
    this.copy.disabled=!this.base||changed(this.base,this.q)||changed(this.base,lookup(this.p,this.base.id));
  }
  draw(){
    if(!this.panel)return;
    if(this.prefs!==this.p.prefs)this.controls();
    render(this.out,this.p,this.q,this.state,next=>this.set(next));
  }
  controls(){
    const {q,p,panel}=this;
    this.prefs=p.prefs;
    const focused=panel.ownerDocument.activeElement;
    const key=panel.contains(focused)?focused.dataset.setting||focused.dataset.source:null;
    const range=key&&focused.selectionStart!=null?[focused.selectionStart,focused.selectionEnd,focused.selectionDirection]:null;
    panel.empty();
    const head=panel.createDiv("rs-stat-toolbar");
    head.createEl("h2",{text:"통계"});
    select(head,"report","저장한 통계",{"":"새 통계",...options(p.prefs.reports||[])},q.id||"",
      id=>this.loadReport(lookup(p,id)||initial(q.source)));
    action(head,"plus","새 통계",()=>this.loadReport(initial(q.source)));
    this.copy=action(head,"code-xml","노트 삽입 코드 복사",()=>copyText(head,embedCode(q.id)));
    this.syncCopy();
    if(this.base)action(head,"trash-2","저장한 통계 삭제",()=>new SaveReport(this,true).open());
    action(head,"save","통계 저장",()=>{
      if(this.q.paths.length>2000)return new Notice("통계를 저장하려면 고정 파일을 2,000개 이하로 줄이세요.");
      try{bounds(this.q);validate(this.q,p);new SaveReport(this).open();}
      catch(e){new Notice(e.message);}
    },"저장").addClass("mod-cta");
    const modes=panel.createDiv("rs-stat-toolbar");
    action(modes,"chart-no-axes-combined","분석실",()=>p.openInsights(),"분석실");
    for(const [k,caption] of Object.entries(sources)){
      const btn=action(modes,({records:"library",files:"files",time:"clock"})[k],caption,()=>{
        if(q.source!==k)this.loadReport(initial(k));
      },caption);
      btn.dataset.source=k;
      btn.ariaPressed=String(q.source===k);
    }
    const more=action(modes,"list-filter","세부 조건",()=>{this.advanced=!this.advanced;this.controls();},"조건");
    more.dataset.setting="advanced";
    more.ariaExpanded=String(this.advanced);
    more.ariaPressed=String(!!(q.filter||q.tag||q.folder||q.tool||q.status!=="all"));
    if(q.source==="time"){
      action(modes,"timer","활동 타이머",()=>p.openTimer());
      action(modes,"target","활동 목표",()=>p.openGoals());
    }
    const c=choices(q,p);
    const grid=panel.createDiv("rs-stat-grid");
    const pick=(k,name,list,change=v=>this.set({[k]:v}))=>select(grid,k,name,list,q[k]||"",change);
    const input=(k,name,date=false)=>{
      const label=grid.createEl("label");
      label.createSpan({text:name});
      const el=label.createEl("input",{value:q[k],attr:{type:date?"date":"text",maxlength:k==="folder"?1024:200,
        "aria-label":name,"data-setting":k}});
      if(k==="property")el.onchange=()=>this.set({property:el.value,group:q.group==="property"?"folder":q.group,measure:"",metric:"count"});
      else el.oninput=()=>this.set({[k]:el.value},false);
    };
    if(q.source==="records"){
      pick("type","양식",{"":q.types.length?"양식 추가":"전체 양식",...options(p.types.filter(t=>!q.types.includes(t.id)))},
        v=>v&&this.types([...q.types,v]));
    }
    if(q.source==="files")input("property","노트 속성명");
    pick("period","기간",periods,v=>this.set({period:v,from:q.from||localDay(-6),to:q.to||localDay()}));
    if(q.period==="custom"){input("from","시작일",true);input("to","종료일",true);}
    if(q.source!=="time")pick("date","날짜 기준",c.dates);
    pick("group","묶음 기준",c.groups,group=>this.set({group,table:q.table&&!["day","week","month"].includes(group)}));
    if(Object.keys(c.measures).length)pick("measure","계산 항목",{"":"건수",...c.measures},measure=>{
      const metrics=choices({...q,measure},p).metrics;
      this.set({measure,metric:!measure?"count":Object.hasOwn(metrics,"sum")?"sum":"filled"});
    });
    if(Object.keys(c.metrics).length>1)pick("metric","집계",c.metrics,metric=>this.set({metric,
      ...(q.source==="time"?{focus:null,status:"all"}:{})}));
    if(!["day","week","month"].includes(q.group))pick("granularity","추이",units);
    if(this.advanced){
      input("filter","제목·경로·그룹 검색");
      input("tag","태그 중 하나");
      input("folder","폴더 경로");
      if(q.source==="time"&&!["actual","variance","done"].includes(q.metric))pick("status","상태",{all:"전체",done:"완료",open:"미완료"});
      if(q.source==="records"&&p.prefs.tools?.length)pick("tool","내 도구 조건",{"":"사용 안 함",...options(p.prefs.tools)},id=>{
        const t=p.prefs.tools.find(t=>t.id===id);
        if(t)this.types([t.type],id);else this.set({tool:""});
      });
    }
    const chips=panel.createDiv("rs-stat-chips");
    if(q.focus)action(chips,"x","목표 범위 해제",()=>this.set({focus:null}),q.focus.value||"전체 활동");
    for(const t of q.types){
      const name=p.kind(t).name;
      action(chips,"x",name+" 제외",()=>this.types(q.types.filter(k=>k!==t)),name);
    }
    if(q.paths.length)action(chips,"x","파일 고정 해제",()=>this.set({paths:[]}),"파일 고정"+" · "+q.paths.length);
    if(!this.advanced)for(const k of ["filter","folder","tag","tool","status"]){
      if(!q[k]||k==="status"&&q[k]==="all")continue;
      const name=k==="tool"?p.prefs.tools?.find(t=>t.id===q.tool)?.name||"내 도구 조건":k==="status"?q.status==="done"?"완료":"미완료":q[k];
      action(chips,"x",name+" 제외",()=>this.set({[k]:k==="status"?"all":""}),name);
    }
    if(key){
      const target=panel.querySelector('[data-setting="'+key+'"],[data-source="'+key+'"]');
      target?.focus({preventScroll:true});
      if(range)target?.setSelectionRange?.(...range);
    }
  }
  types(types,tool=""){
    const q=this.q;
    this.set({types,tool,measure:"",metric:"count",group:q.group.startsWith("field:")?"type":q.group,
      date:q.date.startsWith("field:")?"created":q.date});
  }
}

class Embed extends MarkdownRenderChild{
  constructor(el,p,id){
    super(el);
    this.p=p;
    this.id=id;
    this.state={};
  }
  onload(){
    this.containerEl.addClass("rs-view","rs-stats","rs-stat-embed");
    this.p.views.add(this);
    this.draw();
    if(!this.p.ready)void this.p.reload();
  }
  onunload(){
    this.p.views.delete(this);
    this.containerEl.empty();
  }
  draw(){
    const el=this.containerEl,p=this.p,q=lookup(p,this.id);
    el.empty();
    if(!q){el.createSpan({text:"저장한 통계를 찾지 못했습니다."});return;}
    if(this.q!==q)this.state={};
    this.q=q;
    const head=el.createDiv("rs-stat-caption");
    head.createEl("strong",{text:q.name});
    action(head,"arrow-up-right","통계 열기",()=>p.openStats(q));
    el.createEl("small",{text:description(q,choices(q,p))});
    render(el.createDiv("rs-stat-output"),p,q,this.state,null,true);
  }
}
function registerStats(p){
  p.fileTags=meta=>meta?(getAllTags(meta)||[]).map(t=>t.replace(/^#/,"")):[];
  p.registerView(VIEW,leaf=>new Stats(leaf,p));
  p.openStats=async q=>{
    const view=await p.show(VIEW);
    if(q)view.loadReport(q);
    return view;
  };
  p.addCommand({id:"stats",name:"통계 열기",callback:()=>p.openStats()});
  p.addCommand({id:"time-stats",name:"항목별 시간 통계",callback:()=>p.openStats(initial("time"))});
  p.addCommand({id:"insert-stats",name:"저장한 통계 삽입",editorCallback:(editor,view)=>{
    if(!view.file)return;
    if(!p.prefs.reports?.length)return new Notice("통계 탭에서 먼저 통계를 저장하세요.");
    new ReportPicker(p,editor,view.file).open();
  }});
  p.registerMarkdownCodeBlockProcessor("threadmark-stats",(source,el,ctx)=>{
    const id=source.trim();
    if(!statsId.test(id)){el.createSpan({text:"통계 ID를 확인하세요."});return;}
    ctx.addChild(new Embed(el,p,id));
  });
  // Coalesce vault and planner updates. No polling of note contents.
  const timers=new Map();
  const refresh=source=>{
    if(p.stopped||timers.has(source))return;
    for(const view of p.views)if(view.q?.source===source){
      timers.set(source,setTimeout(()=>{
        timers.delete(source);
        for(const v of p.views)if(v.q?.source===source)p.refreshView(v);
      },120));
      break;
    }
  };
  const files=()=>refresh("files");
  for(const key of ["create","rename","delete","modify"])p.registerEvent(p.app.vault.on(key,files));
  p.registerEvent(p.app.metadataCache.on("changed",files));
  let planner,off,today=localDay();
  const sync=()=>{
    const next=active(p);
    if(next!==planner){
      off?.();
      planner=next;
      off=planner?.subscribeTaskStats?.(()=>refresh("time"));
      refresh("time");
    }
    if(today!==localDay()){
      today=localDay();
      for(const k of Object.keys(sources))refresh(k);
    }
  };
  sync();
  p.registerEvent(p.app.workspace.on("layout-change",sync));
  p.registerInterval(window.setInterval(sync,30000));
  p.register(()=>{off?.();for(const t of timers.values())clearTimeout(t);});
}
module.exports={registerStats};
