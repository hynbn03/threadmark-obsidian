"use strict";
const {ItemView,MarkdownRenderChild,Notice}=require("obsidian");
const {action,choice,strip}=require("./ui");
const {copyText}=require("./stats-render");
const {reportFor,modes,body,food,move,windowFor,scoped,selectionPaths}=require("./insights");
const {localDay}=require("./model");
const VIEW="threadmark-insights",KEY=VIEW+".local.v1";
const load=p=>{
  const data=p.app.loadLocalStorage(KEY);
  return Array.isArray(data)?data.filter(item=>item?.q&&Object.hasOwn(modes,item.q.mode)):[];
};
const {drawChart}=require("./block-data");
const fmt=require("./metrics").digits(2,"");
function render(host,p,q,embed=false){
  const out=reportFor(p.rows,q);
  if(!embed&&q.mode==="compare")host.syncSources(out.candidates||[]);
  if(host.rendered===out&&host.output.firstChild)return;
  host.rendered=out;
  const el=host.output;
  host.dispose?.();
  host.dispose=null;
  el.empty();
  if(out.error){el.createDiv({text:out.error,attr:{role:"status"}});return;}
  const stats=el.createDiv("rs-i-numbers");
  for(const [name,n,change] of out.cards){
    const item=stats.createDiv();
    item.createEl("small",{text:name});
    item.createEl("strong",{text:typeof n==="number"?fmt(n):n??"—"});
    if(change&&change!=="—")item.createEl("small",{text:"직전 기간 대비"+" "+change});
  }
  if(out.plot?.points.length)host.dispose=drawChart(el,out.plot);
  if(out.hint)el.createDiv({cls:"rs-i-hint",text:out.hint});
  if(out.invalid)el.createEl("small",{text:"날짜 또는 값 확인 필요"+" · "+out.invalid});
  if(out.notes.length){
    const items=el.createDiv("rs-i-notes");
    items.createEl("strong",{text:q.mode==="growth"?"목표와 연습":"건강 기록"});
    for(const {row,text} of out.notes){
      if(row)action(items,"file-text",row.title,()=>p.openNote(row.path),text);
      else items.createDiv({text});
    }
  }
  if(!out.lines.length){
    el.createDiv({cls:"rs-i-hint",text:"선택한 조건에 맞는 기록이 없습니다.",attr:{role:"status"}});
    return;
  }
  const head=strip(el,"rs-i-actions");
  head.createEl("strong",{text:"상세 내역"+" · "+out.lines.length,attr:{role:"status"}});
  if(!embed){
    const grid=()=>[out.header,...out.lines.map(r=>r.cells)];
    action(head,"chart-column","상세 내역의 원본 노트 통계",()=>{
      const sources=new Map();
      for(const line of out.lines)for(const row of line.rows)sources.set(row.path,row.type);
      if(!sources.size)return;
      const types=new Set(sources.values());
      p.openStats({...require("./stats").initial(),paths:[...sources.keys()],types:types.size===1?[...types]:[]});
    }).addClass("rs-i-stats");
    action(head,"copy","표 복사",()=>copyText(el,require("papaparse").unparse(grid(),{delimiter:"\t",escapeFormulae:true})));
    action(head,"download","CSV 내보내기",()=>require("./block-data").csv(el,grid()));
  }
  const scroll=el.createDiv({cls:"rs-i-scroll",attr:{tabindex:"0",role:"region","aria-label":"상세 내역"}});
  const table=scroll.createEl("table",{attr:{"aria-label":modes[q.mode]}});
  const header=table.createEl("thead").createEl("tr");
  out.header.forEach(text=>header.createEl("th",{text,attr:{scope:"col"}}));
  const tbody=table.createEl("tbody");
  let i=0;
  function more(event){
    const before=i;
    const stop=Math.min(i+60,out.lines.length);
    for(;i<stop;i++){
      const {rows,cells}=out.lines[i];
      const tr=tbody.createEl("tr");
      cells.forEach((v,j)=>{
        const td=tr.createEl("td");
        if(out.header[j]!=="원본 노트"){td.setText(v==null||v===""?"—":String(v));return;}
        for(const r of rows)action(td,"file-text",r.title+" · "+r.path,()=>p.openNote(r.path),r.title);
      });
    }
    next.hidden=i>=out.lines.length;
    if(event)tbody.rows[before]?.querySelector("button")?.focus();
  }
  const next=action(el,"chevron-down","더 보기",more,"더 보기");
  more();
}
class Insights extends ItemView{
  constructor(leaf,p){super(leaf);this.p=p;this.query={mode:"health",period:"30"};}
  getViewType(){return VIEW;}
  getDisplayText(){return "분석실";}
  getIcon(){return "chart-no-axes-combined";}
  async onOpen(){
    const root=this.contentEl;
    root.empty();root.addClass("rs-view","rs-insights");
    const main=root.createDiv("rs-i-main");
    this.panel=main.createDiv();
    this.output=main.createDiv();
    this.p.views.add(this);
    await this.p.reload();
    this.set({});
  }
  async onClose(){clearTimeout(this.timer);this.dispose?.();this.p.views.delete(this);}
  draw(){
    if(!this.output)return;
    if(this.rows!==this.p.rows||this.types!==this.p.types){
      if(this.panel.contains(this.panel.ownerDocument.activeElement)){
        this.panel.onfocusout=()=>{
          this.panel.onfocusout=null;
          setTimeout(()=>{if(this.panel.isConnected)this.draw();},0);
        };
      }else this.controls();
    }
    render(this,this.p,this.query);
  }
  set(patch){
    clearTimeout(this.timer);
    this.query={...this.query,...patch};
    this.controls();
    this.draw();
  }
  controls(){
    const {p,panel,query:q}=this;
    const focusKey=panel.contains(panel.ownerDocument.activeElement)?panel.ownerDocument.activeElement.dataset.key:null;
    const rows=scoped(p.rows,q);
    this.rows=p.rows;this.types=p.types;
    const available=new Set();
    if(q.mode==="compare"){
      for(const r of rows)if(r.fields?.$steps)available.add(r.type);
      q.type||=p.types.find(t=>available.has(t.id))?.id||"memo";
    }
    panel.empty();
    const head=strip(panel,"rs-i-actions");
    head.createEl("h2",{text:"분석실"});
    action(head,"library","기록실 열기",()=>p.open());
    const ids={body:"body-composition",health:"workout",cross:"meal",growth:"skill-session",compare:q.type};
    const id=ids[q.mode];
    if(id)action(head,"plus",p.kind(id).name,()=>p.edit(p.capture("",id)),p.kind(id).name);
    action(head,"code-xml","노트 삽입 코드 복사",()=>{
      const q=this.query;
      if(!windowFor(q,localDay()))return new Notice("기간을 확인하세요.");
      const list=load(p);
      let item=list.find(x=>JSON.stringify(x.q)===JSON.stringify(q));
      if(!item){
        item={id:crypto.randomUUID(),q};
        p.app.saveLocalStorage(KEY,[...list,item]);
      }
      copyText(head,"~~~threadmark-insights\n"+item.id+"\n~~~");
    },"실시간 그래프");
    const tabs=strip(panel,"rs-i-tabs");
    for(const [key,label] of Object.entries(modes)){
      const btn=tabs.createEl("button",{text:label,attr:{"data-mode":key,"aria-pressed":String(q.mode===key)}});
      btn.onclick=()=>{this.set({mode:key});this.panel.querySelector('[aria-pressed="true"][data-mode]')?.focus({preventScroll:true});};
    }
    const filters=strip(panel,"rs-i-filters");
    if(q.scope)action(filters,"x","검색 범위 해제",()=>{
      this.set({scope:undefined,paths:undefined});
      this.panel.querySelector("[data-key]")?.focus();
    },"검색 결과"+" · "+rows.length).addClass("rs-i-scope");
    const select=(key,label,dict,def)=>{
      const el=choice(filters,label,dict,q[key]??def);
      el.dataset.key=key;
      el.onchange=()=>this.set({[key]:el.value,...key==="type"?{paths:undefined}:{}});
    };
    const input=(key,title,type="search")=>{
      const el=filters.createEl("input",{type,placeholder:title,attr:{"aria-label":title,title}});
      el.dataset.key=key;
      el.value=q[key]||"";
      el.oninput=()=>{
        this.query={...this.query,[key]:el.value};
        clearTimeout(this.timer);
        this.timer=setTimeout(()=>this.draw(),110);
      };
    };
    if(q.mode==="compare"){
      const list=Object.fromEntries(p.types.filter(t=>available.has(t.id)||t.id===q.type).map(t=>[t.id,t.name]));
      select("type","양식",Object.keys(list).length?list:{memo:p.kind("memo").name},q.type);
    }
    select("period","기간",{7:"7일",30:"30일",90:"90일",all:"전체 기간",custom:"직접 지정"},"30");
    if(q.period==="custom"){
      q.from||=localDay(-29);q.to||=localDay();
      input("from","시작일","date");input("to","종료일","date");
    }
    if(q.mode==="cross"){
      select("food","식단",food,"kcal");select("move","운동",move,"minutes");
    }
    if(["body","growth"].includes(q.mode)){
      const isBody=q.mode==="body";
      if(isBody)select("metric","신체 지표",body,"weight");
      const names=rows.map(r=>isBody?r.type==="body-composition"&&r.fields.device:
        ["skill-session","skill-goal","routine"].includes(r.type)&&(r.fields.skill||r.fields.habit)).filter(Boolean);
      const label=isBody?"전체 기기":"전체 역량·루틴";
      const key=isBody?"device":"skill";
      if(q[key])names.push(q[key]);
      select(key,label,{"":label,...Object.fromEntries(names.map(s=>[s,s]))},"");
    }
    if(q.mode==="compare")input("text","세부 항목 검색");
    input("tag","태그");
    this.candidates=null;
    const open=this.box?.open;
    this.box=q.mode==="compare"?panel.createEl("details",{cls:"rs-i-select"}):null;
    if(open&&this.box)this.box.open=true;
    if(focusKey)panel.querySelector('[data-key="'+focusKey+'"]')?.focus({preventScroll:true});
  }
  syncSources(list){
    const {query:q,box,candidates}=this;
    if(!box||candidates?.length===list.length&&list.every((row,i)=>candidates[i]===row))return;
    this.candidates=list;
    box.empty();box.hidden=!list.length;
    const summary=box.createEl("summary");
    const selected=q.paths&&new Set(q.paths);
    const checked=new Set(list.filter(r=>!selected||selected.has(r.path)).map(r=>r.path));
    const sync=()=>summary.setText("원본 노트"+" · "+checked.size+" / "+list.length);
    sync();
    box.ontoggle=()=>{
      if(!box.open||box.childElementCount>1)return;
      const search=list.length>6?box.createEl("input",{type:"search",placeholder:"원본 노트",attr:{"aria-label":"원본 노트"}}):null;
      const tools=strip(box,"rs-i-pick");
      const all=action(tools,"list-checks","전체 선택",()=>bulk(true),"전체 선택");
      const none=action(tools,"list-x","선택 해제",()=>bulk(false),"선택 해제");
      const status=tools.createEl("small",{attr:{role:"status"}});
      const choices=box.createDiv();
      let shown=list,index=0;
      const more=action(box,"chevron-down","더 보기",append,"더 보기");
      const commit=()=>{
        this.query={...this.query,paths:selectionPaths(this.p.rows,this.query,list,checked)};
        sync();this.draw();
      };
      function bulk(value){
        for(const r of shown)if(value)checked.add(r.path);else checked.delete(r.path);
        for(const input of choices.querySelectorAll("input"))input.checked=value;
        commit();
      }
      function append(event){
        const start=index;
        const stop=Math.min(shown.length,index+60);
        for(;index<stop;index++)add(shown[index]);
        more.hidden=index>=shown.length;
        status.setText(index+" / "+shown.length);
        if(event)choices.children[start]?.querySelector("input")?.focus();
      }
      if(search)search.oninput=()=>{
        const term=search.value.trim().normalize().toLowerCase();
        shown=term?list.filter(r=>(r.title+" "+r.path).normalize().toLowerCase().includes(term)):list;
        all.disabled=none.disabled=!shown.length;
        for(const [b,label] of [[all,term?"검색 결과 선택":"전체 선택"],[none,term?"검색 결과 해제":"선택 해제"]]){
          b.ariaLabel=b.title=label;b.lastChild.setText(label);
        }
        choices.empty();index=0;append();
      };
      const add=r=>{
        const label=choices.createEl("label",{attr:{title:r.path}});
        const c=label.createEl("input",{type:"checkbox",attr:{"aria-label":r.title+" · "+r.path}});
        c.checked=checked.has(r.path);
        label.createSpan({text:r.title});
        c.onchange=()=>{
          if(c.checked)checked.add(r.path);else checked.delete(r.path);
          commit();
        };
      };
      append();
    };
    if(box.open)box.ontoggle();
  }
}
class Live extends MarkdownRenderChild{
  constructor(el,p,id){super(el);this.p=p;this.id=id;}
  onload(){this.p.views.add(this);this.draw();if(!this.p.ready)void this.p.reload();}
  onunload(){this.dispose?.();this.p.views.delete(this);}
  draw(){
    const el=this.containerEl,p=this.p;
    const item=load(p).find(x=>x.id===this.id);
    const today=localDay(),key=item&&JSON.stringify([today,item.q]);
    if(key&&key===this.key&&this.output?.parentNode===el)return render(this,p,item.q,true);
    this.key=key;
    el.empty();el.addClass("rs-view","rs-i-embed");
    if(!item){this.dispose?.();this.dispose=this.rendered=this.output=null;el.createSpan({text:"이 기기에 저장된 분석 조건이 없습니다."});return;}
    const head=strip(el,"rs-i-actions");
    const range=windowFor(item.q,today);
    const period=range?.from?range.from+" ~ "+range.to:"전체 기간";
    action(head,"arrow-up-right","분석실",()=>p.openInsights(item.q),modes[item.q.mode]);
    head.createEl("small",{text:period});
    action(head,"unlink","이 기기에서 연결 해제",()=>{
      p.app.saveLocalStorage(KEY,load(p).filter(x=>x.id!==item.id));
      p.redraw();
    });
    this.output=el.createDiv();
    render(this,p,item.q,true);
  }
}
function registerInsights(p){
  p.registerView(VIEW,leaf=>new Insights(leaf,p));
  p.openInsights=async query=>{
    const view=await p.show(VIEW);
    if(query){view.query={period:"30"};view.set(query);}
    return view;
  };
  p.addCommand({id:"insights",name:"분석실 열기",callback:()=>p.openInsights()});
  p.addCommand({id:"compare-steps",name:"여러 노트의 세부 기록 비교",callback:()=>p.openInsights({mode:"compare",period:"all"})});
  p.registerMarkdownCodeBlockProcessor(VIEW,(source,el,ctx)=>{
    const id=source.trim();
    if(/^[a-f0-9-]{36}$/.test(id))ctx.addChild(new Live(el,p,id));
  });
  let day=localDay();
  p.registerInterval(window.setInterval(()=>{
    if(day===localDay())return;
    day=localDay();
    for(const v of p.views)if(v instanceof Live||v instanceof Insights)p.refreshView(v);
  },60000));
}
module.exports={registerInsights};
