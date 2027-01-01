"use strict";
const {Notice}=require("obsidian");
const {action}=require("./ui");
const {choices,statistics,sources,periods,matrix}=require("./stats");
const {fmt}=require("./lab-tools");
const {clock}=require("./planner-model");
const {active}=require("./planner");
const units={day:"일별",week:"주별",month:"월별"};
const label=s=>s||"미분류";
const focusId=Symbol("statistics focus");
function focusWithin(root){
  const current=root.ownerDocument.activeElement;
  return root.contains(current)?current[focusId]:null;
}
function format(q,n){
  if(n==null)return "–";
  if(q.source==="time"){
    const s=Math.round(Math.abs(n)*60);
    return (n<0&&s?"−":"")+[s>=3600?fmt(Math.floor(s/3600))+"시간 ":"",
      Math.floor(s/60)%60||!s?Math.floor(s/60)%60+"분":"",s%60?s%60+"초":""].filter(Boolean).map(s=>s.trim()).join(" ");
  }
  return fmt(n)+(q.metric==="filled"?"%":"");
}
function description(q,c){
  return [sources[q.source],q.focus?.value,q.measure&&c.measures[q.measure],c.metrics[q.metric],c.groups[q.group],
    q.period==="custom"?q.from+" ~ "+q.to:periods[q.period]].filter(Boolean).join(" · ");
}
async function copyText(el,s){
  try{await el.ownerDocument.defaultView.navigator.clipboard.writeText(s);new Notice("복사했습니다.");}
  catch{new Notice("클립보드 권한을 확인하세요.");}
}
function snapshot(q,c,report){
  const escape=s=>String(s).replace(/[\r\n]+/g," ").replace(/([\\|[\]<>*_#~!^])/g,"\\$1");
  const row=vals=>"| "+vals.map(escape).join(" | ")+" |";
  if(q.table){
    const rows=[escape(description(q,c)),"",row([units[q.granularity],c.groups[q.group],c.metrics[q.metric]]),"| --- | --- | ---: |"];
    for(const {period,cells} of matrix(report)){
      for(const [k,n] of cells)rows.push(row([label(period.key),label(k),format(q,n)]));
    }
    rows.push(row(["전체","",format(q,report.value)]));
    return rows.join("\n");
  }
  return [escape(description(q,c)), "", row([c.groups[q.group],c.metrics[q.metric],"건수"]),"| --- | ---: | ---: |",
    ...report.groups.map(g=>row([label(g.key),format(q,g.value),g.items.length])),
    row(["전체",format(q,report.value),report.items.length])].join("\n");
}
function crossTable(host,q,report,data,state,redraw){
  const total=report.groups.length,limit=state.rows||14;
  const nav=host.createDiv("rs-stat-caption");
  const offset=Math.min(state.offset||0,Math.floor((total-1)/6)*6);
  const columns=report.groups.slice(offset,offset+6);
  const range=total<=6?"그룹"+" "+fmt(total):(offset+1)+"–"+(offset+columns.length)+" / "+total;
  nav.createEl("strong",{text:units[q.granularity]+" · "+range});
  if(total>6){
    action(nav,"chevron-left","이전 그룹",()=>{state.offset=offset-6;redraw();}).disabled=!offset;
    action(nav,"chevron-right","다음 그룹",()=>{state.offset=offset+6;redraw();}).disabled=offset+6>=total;
  }
  const frame=host.createDiv("rs-stat-matrix");
  const table=frame.createEl("table");
  const header=table.createEl("thead").createEl("tr");
  header.createEl("th",{text:units[q.granularity],attr:{scope:"col"}});
  for(const col of columns)header.createEl("th",{text:label(col.key),attr:{scope:"col"}});
  header.createEl("th",{text:"전체",attr:{scope:"col"}});
  const tbody=table.createEl("tbody");
  function cell(tr,group,period,n){
    const td=tr.createEl("td");
    if(n===undefined){td.setText("–");return;}
    const btn=td.createEl("button",{text:format(q,n),attr:{type:"button",
      "aria-label":[period===null?"전체":label(period),group===null?"전체":label(group),format(q,n)].join(" · ")}});
    const pressed=state.group===group&&(group===null?state.series:state.period)===period;
    btn[focusId]=JSON.stringify(["cell",group,period]);
    btn.ariaPressed=String(pressed);
    btn.onclick=()=>{
      state.group=pressed?null:group;
      state.series=group===null&&!pressed?period:null;
      state.period=group!==null&&!pressed?period:null;
      state.limit=20;
      const x=frame.scrollLeft;
      redraw();
      host.querySelector(".rs-stat-matrix").scrollLeft=x;
    };
  }
  for(const {period,cells} of data.slice(0,limit)){
    const tr=tbody.createEl("tr");
    tr.createEl("th",{text:label(period.key),attr:{scope:"row"}});
    for(const col of columns)cell(tr,col.key,period.key,cells.get(col.key));
    cell(tr,null,period.key,period.value);
  }
  const foot=table.createEl("tfoot").createEl("tr");
  foot.createEl("th",{text:"전체",attr:{scope:"row"}});
  for(const col of columns)cell(foot,col.key,null,col.value);
  foot.createEl("td",{text:format(q,report.value)});
  if(data.length>limit)action(host,"chevron-down","더 보기",()=>{state.rows=limit+30;redraw();},"더 보기");
}
function section(host,title){
  const part=host.createDiv("rs-stat-part");
  part.createEl("h4",{text:title});
  return part;
}
function chart(host,list,q,key,selected,change,state,limit){
  const max=list.reduce((a,g)=>Math.max(a,Math.abs(g.value??0)),0);
  const count=state[key+"Limit"]||limit;
  for(const g of list.slice(0,count)){
    const b=host.createEl("button",{cls:"rs-stat-line",attr:{type:"button","aria-pressed":String(g.key===selected)}});
    b[focusId]=JSON.stringify([key,g.key]);
    b.createSpan({text:label(g.key),attr:{title:label(g.key)}});
    const track=b.createSpan({cls:"rs-stat-track"});
    track.createSpan().style.width=(max?100*Math.abs(g.value??0)/max:0)+"%";
    if(g.value<0)b.addClass("is-negative");
    b.createEl("strong",{text:format(q,g.value)});
    b.onclick=()=>change(key,g.key===selected?null:g.key);
  }
  if(list.length>count)action(host,"chevron-down","더 보기",()=>change(key+"Limit",count+30),"더 보기");
}
function render(out,p,q,state,edit,embed=false){
  const previousFocus=focusWithin(out);
  const previousScroll=out.querySelector(".rs-stat-matrix")?.scrollLeft;
  out.empty();
  let report;
  try{report=statistics(q,p,q.source==="time"?active(p):null);}
  catch(e){out.createDiv({cls:"rs-stat-message",text:e.message,attr:{role:"status"}});return;}
  const c=choices(q,p),time=q.source==="time";
  const {items,groups,series,value,total,profile}=report;
  const selected=state.paths??=new Set();
  if(selected.size){
    const paths=new Set(items.map(t=>t.path));
    for(const path of selected)if(!paths.has(path))selected.delete(path);
  }
  if(report.missing)out.createDiv({cls:"rs-stat-message",text:"고정 파일을 찾지 못했습니다. 경로를 다시 선택하세요."+" · "+report.missing,attr:{role:"status"}});
  if(report.invalid)out.createDiv({cls:"rs-stat-message",text:"중복되거나 읽을 수 없는 활동 제외"+" · "+report.invalid,attr:{role:"status"}});
  if(report.incomplete&&!report.missing&&!report.invalid)out.createDiv({cls:"rs-stat-message",text:"일부 파일 색인 대기 또는 읽기 실패 · 부분 결과"});
  const summary=out.createDiv("rs-stat-summary");
  const stat=(text,value)=>{
    const item=summary.createDiv();
    item.createSpan({text});
    item.createEl("strong",{text:String(value)});
  };
  stat((c.measures[q.measure]?c.measures[q.measure]+" · ":"")+c.metrics[q.metric],format(q,value));
  if(time){
    if(q.metric==="actual"||q.metric==="done"){
      if(q.metric==="actual")stat("활동 수",fmt(new Set(items.map(e=>e.path)).size));
      else stat("시간 블록",fmt(items.length));
      stat("날짜 수",fmt(new Set(items.map(e=>e.day)).size));
    }else{
      for(const key of q.metric==="variance"?["planned","actual","done"]:["planned","busy","done"])
        if(key!==q.metric)stat(c.metrics[key],format(q,total[key]));
      if(q.metric!=="variance")stat("시간 블록",fmt(items.length));
    }
  }else{
    if(q.metric!=="count")stat("대상",fmt(items.length));
    if(profile.median!=null){
      stat("중앙값",fmt(profile.median));
      stat("최소 / 최대",fmt(profile.low)+" / "+fmt(profile.high));
    }else{
      stat("그룹",fmt(groups.length));
      stat("날짜 수",fmt(new Set(items.map(e=>e.day).filter(Boolean)).size));
    }
    if(q.measure)stat("유효값",fmt(total.used));
  }
  const note=out.createDiv("rs-stat-caption");
  if(time)note.createSpan({text:total.actual!=null?"저장한 활동 · 휴식 및 겹침 제외":"시간이 지정된 노트 작업 · 자정 기준 분할"});
  if(q.metric==="busy")note.createSpan({text:"전체 겹침은 그룹 간에도 제외"});
  if(!embed){
    if(!["day","week","month"].includes(q.group)){
      const label=q.table?"그래프":"교차표";
      action(note,q.table?"chart-bar":"table-2",label,()=>edit({table:!q.table}),label).dataset.matrix="toggle";
    }
    action(note,"copy","현재 통계 표 복사",()=>copyText(out,snapshot(q,c,report)),"표 복사").disabled=!items.length||report.incomplete;
  }
  if(!items.length && state.group==null && state.series==null){
    out.createDiv({cls:"rs-stat-message",text:"이 조건에 맞는 항목이 없습니다."});
    return;
  }
  const body=out.createDiv(q.table?"rs-stat-cross":"rs-stat-charts");
  const grid=q.table?matrix(report):null;
  const details=out.createDiv("rs-stat-details");
  const byGroup=new Map(groups.map(g=>[g.key,g]));
  const bySeries=new Map(series.map(g=>[g.key,g]));
  const detail=(focusKey=focusWithin(body))=>{
    body.empty();details.empty();
    // Keep a chosen key through temporary removals, including the empty-string group.
    const selectedPart=(map,key)=>key==null?null:map.get(key)||{key,items:[]};
    const group=selectedPart(byGroup,state.group),period=selectedPart(bySeries,state.series);
    const focus=group||period;
    const subset=focus?.items||items;
    const change=(key,v)=>{
      state[key]=v;
      if(key==="series"||key==="group"){
        state[key==="series"?"group":"series"]=null;
        state.period=null;
        state.limit=20;
      }
      detail();
    };
    const n=embed?5:8;
    if(grid&&groups.length)crossTable(body,q,report,grid,state,detail);
    else chart(section(body,c.groups[q.group]),groups,q,"group",state.group,change,state,n);
    if(!grid&&(!["day","week","month"].includes(q.group)||q.granularity!==q.group)){
      const trend=section(body,units[q.granularity]+(group?" · "+label(group.key):""));
      if(!group)chart(trend,series,q,"series",state.series,change,state,n);
      else{
        const filtered=series.flatMap(g=>{
          const rows=g.items.filter(t=>t.key===group.key);
          return rows.length?[{...g,value:report.valueOf(report.summary(rows))}]:[];
        });
        chart(trend,filtered,q,"period",state.period,(key,v)=>{
          if(key==="period"){state.period=v;state.limit=20;detail();}
          else change(key,v);
        },state,n);
      }
    }
    if(focusKey){
      const target=[...body.querySelectorAll("button")].find(b=>b[focusId]===focusKey);
      target?.focus({preventScroll:true});
    }
    if(embed&&!focus)return;
    let shown=subset;
    if(group&&state.period!=null){
      const part=bySeries.get(state.period)?.items.filter(t=>t.key===group.key);
      shown=part||[];
    }
    const head=details.createDiv("rs-stat-caption");
    head.createEl("strong",{text:[focus?label(focus.key):"전체",group&&state.period,fmt(shown.length)+"건",
      focus?format(q,report.valueOf(report.summary(shown))):""].filter(Boolean).join(" · ")});
    if(focus){
      const clear=action(head,"x","선택 해제",()=>{
        state.period=null;change(group?"group":"series",null);
        body.querySelector("button")?.focus();
      });
      if(!shown.length){
        details.createDiv({cls:"rs-stat-message",text:"이 조건에 맞는 항목이 없습니다.",attr:{role:"status"}});
        if(focusKey && !body.contains(body.ownerDocument.activeElement)){
          clear[focusId]=focusKey;
          clear.focus({preventScroll:true});
        }
        return;
      }
    }
    const pin=!embed&&action(head,"pin","선택 파일만 집계",()=>edit({paths:[...selected]}));
    const sync=()=>{
      if(!pin)return;
      pin.hidden=!selected.size;
      pin.replaceChildren(pin.firstElementChild);
      pin.createSpan({text:"파일 고정"+" · "+selected.size});
    };
    sync();
    const limit=state.limit||20;
    for(const e of shown.slice(0,limit)){
      const line=details.createDiv("rs-stat-entry");
      if(!embed){
        const box=line.createEl("input",{attr:{type:"checkbox","aria-label":e.path}});
        box.checked=selected.has(e.path);
        box.onchange=()=>{
          if(box.checked)selected.add(e.path);else selected.delete(e.path);
          for(const b of details.querySelectorAll("input"))if(b.getAttribute("aria-label")===e.path)b.checked=box.checked;
          sync();
        };
      }
      const title=line.createEl("button",{attr:{type:"button",title:e.path}});
      title.createSpan({text:e.title||e.path});
      const tick=n=>e.actual?new Date(n*1000).toTimeString().slice(0,8):clock(n);
      title.createEl("small",{text:[e.day,time?tick(e.start)+" – "+tick(e.end):"",e.path].filter(Boolean).join(" · ")});
      title.onclick=()=>p.openNote(e.path);
      const extra=time?format(q,(e.end-e.start)/(e.actual?60:1)):q.measure?e.values.value:e.key;
      line.createSpan({text:extra||"–"});
    }
    if(shown.length>limit)action(details,"chevron-down","더 보기",()=>change("limit",limit+50),"더 보기");
  };
  detail(previousFocus);
  const frame=out.querySelector(".rs-stat-matrix");
  if(frame&&previousScroll)frame.scrollLeft=previousScroll;
}
module.exports={render,description,units,copyText,snapshot,format};

