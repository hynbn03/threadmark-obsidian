"use strict";
const {strip,choice,action,field}=require("./ui");
const B=require("./blocks");
const {Notice}=require("obsidian");
const palettes={
  lagoon:["#239f98","#8285e3","#e68d51","#ba6192","#77a14c","#4d9dd3","#cca841","#9d7acd"],
  orchard:["#ce7160","#b49332","#77a14c","#bc669c","#4997b6","#df924d","#937ac2","#408974"],
  ink:["#6988bb","#4e9eaa","#82818c","#b47d72","#a197d8","#83a169","#7487a6","#cdac74"]
};
function dataTable(root,grid,align=[]){
  const box=root.createDiv("rs-b-overflow");
  const table=box.createEl("table");
  grid.forEach((r,i)=>{
    const row=table.createEl("tr");
    r.forEach((text,j)=>{
      const a=align[j]||"";
      const cell=row.createEl(i?"td":"th",{text});
      cell.style.textAlign=a.endsWith(":")?a.startsWith(":")?"center":"right":"left";
    });
  });
  return table;
}
function download(el,name,blob){
  if(!blob)return;
  const url=URL.createObjectURL(blob);
  const a=el.ownerDocument.createElement("a");
  a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function csv(el,grid){
  const text=require("papaparse").unparse(grid,{escapeFormulae:true});
  download(el,"threadmark.csv",new Blob(["\ufeff",text],{type:"text/csv;charset=utf-8"}));
}
const {summary,digits}=require("./metrics");
const fmt=digits(4,"");
const trends={linear:"선형 추세",mean3:"3행 이동평균",mean5:"5행 이동평균"};
const inkAt=(palette,i)=>palettes[palette][i]||"hsl("+((i*137)%360)+",54%,56%)";
function paint(root,c,headers,labels,values,graph,{dual=false,fits=[],select}={}){
  const {Chart,registerables}=require("chart.js");
  if(!Chart.registry.controllers.get("bar"))Chart.register(...registerables);
  const {kind,unit,palette,trend}=c;
  const style=root.ownerDocument.defaultView.getComputedStyle(root);
  const color=style.getPropertyValue("--text-muted").trim()||"#858585";
  const hue=i=>inkAt(palette,i);
  const round=kind==="doughnut",radar=kind==="radar",xy=kind==="scatter",horizontal=kind==="horizontal";
  const axis={grid:{color:"rgba(128,128,128,.15)"},ticks:{color,maxTicksLimit:8,maxRotation:0,sampleSize:64},stacked:kind==="stacked"};
  const numeric={...axis,beginAtZero:c.zero};
  const category={...axis,grid:{display:false}};
  const xs=labels.map((x,i)=>xy?+x:i+1);
  const datasets=values.map((ys,i)=>{
    const ink=hue(dual&&i?2:i);
    const label=(dual?(i?"오른쪽":"왼쪽")+" · ":"")+headers[i+1];
    const data=xy?ys.map((y,k)=>({x:xs[k],y,row:k+1})).filter(p=>p.y!=null):ys;
    return {label,data,backgroundColor:round?labels.map((_,j)=>hue(j)):radar?(ink[0]==="#"?ink+"2a":"transparent"):ink,
      borderColor:round?"transparent":ink,borderWidth:round?0:2,borderRadius:4,maxBarThickness:40,
      pointRadius:labels.length>50?1:3,pointHoverRadius:5,
      ...(dual&&i?{yAxisID:"right",borderDash:[6,3],pointStyle:"rectRot"}:{}),
      curve:fits[i]?.points};
  });
  if(trend)datasets.slice().forEach(({label,curve,borderColor})=>{
    const data=xy?xs.map((x,j)=>({x,y:curve[j]})).sort((a,b)=>a.x-b.x):curve;
    datasets.push({data,label:label+" · "+trends[trend],pointRadius:0,borderWidth:2,
      borderDash:[5,4],pointStyle:"line",showLine:true,borderColor,backgroundColor:borderColor});
  });
  const scales=round?{}:radar?{r:{...numeric,pointLabels:{color},ticks:{color,showLabelBackdrop:false}}}:
    horizontal?{x:numeric,y:category}:{x:xy?{...axis,title:{display:true,text:headers[0],color}}:category,y:numeric,
      ...(dual?{right:{...numeric,position:"right",grid:{display:false}}}:{})};
  const type=horizontal||kind==="stacked"?"bar":kind;
  const config={type,data:{labels:xy?undefined:labels,datasets},options:{
    animation:false,responsive:true,maintainAspectRatio:false,color,scales,indexAxis:horizontal?"y":"x",
    interaction:{mode:xy||round||radar?"nearest":"index",intersect:round},
    plugins:{title:{display:!!(c.title||unit),text:[c.title,unit].filter(Boolean).join(" · "),color:style.color,font:{size:14}},
      legend:{display:c.legend&&(!round||labels.length<=16),position:"bottom",labels:{color,usePointStyle:true,boxHeight:7}},
      tooltip:{callbacks:{afterLabel:()=>unit}}}
  }};
  if(select){
    // Resolve against the drawn snapshot, not the currently visible page.
    const cols=B.visibleColumns(c).slice(1);
    const hit=(event,chart)=>chart.getElementsAtEventForMode(event,"nearest",{intersect:true},false)
      .find(point=>point.datasetIndex<cols.length);
    config.options.onHover=(event,_,chart)=>{
      chart.canvas.style.cursor=hit(event,chart)?"pointer":"";
    };
    config.options.onClick=(event,_,chart)=>{
      const point=hit(event,chart);
      if(!point)return;
      const {datasetIndex:i,index:j}=point;
      select(xy?datasets[i].data[j].row:j+1,cols[i]);
    };
  }
  if(!graph){
    const canvas=root.createDiv(c.insight?"rs-i-chart":"rs-b-plot").createEl("canvas",{attr:{role:"img"}});
    graph={canvas,dispose:()=>graph.chart?.destroy(),png:()=>canvas.toBlob(blob=>download(canvas,"threadmark.png",blob))};
  }
  graph.canvas.setAttribute("aria-label",c.title||headers.join(" · "));
  if(graph.kind===kind){
    graph.chart.data=config.data;
    graph.chart.options=config.options;
    graph.chart.update("none");
  }else{
    graph.dispose();
    graph.chart=new Chart(graph.canvas,config);
    graph.kind=kind;
  }
  return graph;
}
function plot(root,c,existing,select){
  const grid=B.plotted(c),fits=[],values=B.series(c,grid,fits),[headers,...rows]=grid;
  const graph=paint(root,c,headers,rows.map(r=>r[0]),values,existing,{fits,select});
  if(!graph.summary){
    graph.summary=root.createEl("details",{cls:"rs-b-summary"});
    graph.summary.createEl("summary",{text:"계열별 요약"});
  }
  graph.summary.querySelector(".rs-b-overflow")?.remove();
  const linear=c.trend==="linear";
  dataTable(graph.summary,[["계열","개수","최소","평균","중앙값","최대","합계",...(linear?["기울기","R²"]:[])],...values.map((v,i)=>{
    const {n,min,mean,median,max,total}=summary(v),fit=fits[i];
    return [headers[i+1],String(n),...[min,mean,median,max,total,...(linear?[fit.slope,fit.r2]:[])].map(x=>Number.isFinite(x)?fmt(x):"—")];
  })]);
  return graph;
}
function drawChart(root,{names,points,bar}){
  const labels=points.map(([x])=>String(x).length>20?String(x).slice(0,18)+"…":x);
  const dual=names.length===2;
  const spec={kind:bar?"bar":"line",palette:"lagoon",legend:true,zero:bar||dual,insight:true};
  const graph=paint(root,spec,["",...names],labels,names.map((_,i)=>points.map(r=>r[i+1]??null)),null,{dual});
  if(points.length===1)graph.canvas.parentElement.addClass("is-single");
  return graph.dispose;
}
function reader(p){
  if(!p.registerMarkdownCodeBlockProcessor)return;
  p.registerMarkdownCodeBlockProcessor("threadmark-chart",(src,el,ctx)=>{
    const c=B.chart(src);
    el.addClass("rs-b-reader");
    if(!c){el.createEl("pre",{text:src});return;}
    const {MarkdownRenderChild}=require("obsidian");
    const child=new MarkdownRenderChild(el);
    child.onload=()=>{
      try{
        const graph=plot(el,c);
        child.register(graph.dispose);
        action(el,"image-down","PNG",graph.png,"PNG");
      }catch(e){el.createDiv({text:e.message});}
      action(el,"download","CSV",()=>csv(el,c.grid),"CSV");
      const details=el.createEl("details");
      details.createEl("summary",{text:"원본 데이터"});
      details.ontoggle=()=>{if(details.open&&!details.querySelector("table"))dataTable(details,c.grid);};
    };
    ctx.addChild(child);
  });
}
function dataEditor(ctx){
  const {block,tools,editor,preview}=ctx;
  const refresh=()=>{png.disabled=true;ctx.refresh();};
  const c=block.kind==="chart"?B.chart(block.source):B.fresh();
  if(!c||block.invalid)throw Error("지원하지 않는 표나 그래프입니다. 원문을 유지합니다.");
  if(block.grid)c.grid=block.grid;
  else if(!block.kind&&block.source)c.grid=B.importGrid(block.source);
  let align=block.align||[],col=0,row=1,graph;
  const mode=choice(tools,"형식",{table:"표",bar:"막대",horizontal:"가로 막대",stacked:"누적",line:"꺾은선",scatter:"산점도",doughnut:"도넛",radar:"레이더"},ctx.kind==="table"?"table":c.kind);
  const tableMode=()=>mode.value==="table";
  const caption=strip(editor,"rs-b-data-head");
  caption.createEl("strong",{text:"데이터"});
  const size=caption.createSpan();
  const opts=strip(editor,"rs-b-options");
  const title=field(opts,{label:"제목"},c.title);
  const unit=field(opts,{label:"단위"},c.unit);
  const previewHead=strip(preview,"rs-b-data-head");
  previewHead.createEl("strong",{text:"미리보기"});
  const meta=previewHead.createSpan();
  const look=strip(preview,"rs-b-look");
  const palette=choice(look,"팔레트",{lagoon:"바다",orchard:"정원",ink:"잉크"},c.palette);
  const trend=choice(look,"추세선",{"":"추세선 없음",...trends},c.trend||"");
  const output=preview.createDiv("rs-b-output");
  const toggles=["legend","zero"].map((key,i)=>{
    const btn=action(look,i?"baseline":"list",i?"0 기준선":"범례",()=>{
      c[key]=!c[key];btn.ariaPressed=String(c[key]);refresh();
    });
    btn.ariaPressed=String(c[key]);return btn;
  });
  const history=[],future=[];
  const snapshot=()=>({grid:c.grid.map(r=>r.slice()),align:align.slice(),hidden:c.hidden?.slice(),row,col});
  const reading="파일을 읽는 중입니다. 잠시 후 적용하세요.";
  let pending;
  function endRead(){
    if(!pending)return;
    pending=null;
    box.removeAttribute("aria-busy");
    const hint=ctx.root.querySelector(".rs-b-hint");
    if(hint?.textContent===reading)hint.empty();
  }
  function remember(before=snapshot()){
    endRead();
    history.push(before);if(history.length>20)history.shift();future.length=0;
  }
  function load(s){
    c.grid=s.grid;c.hidden=s.hidden;align=s.align;col=s.col;row=s.row;draw(true);
  }
  function restore(src,dst){
    if(!src.length)return;
    endRead();
    dst.push(snapshot());
    load(src.pop());
  }
  function change(fn){
    const before=snapshot();
    fn();
    if(!B.validGrid(c.grid)){load(before);new Notice("표의 크기 또는 셀 내용을 확인하세요.");return;}
    remember(before);
    draw(true);
  }
  const bar=strip(editor,"rs-b-bar");
  const group=()=>strip(bar,"rs-b-group");
  const edits=group(),rowTools=group(),colTools=group(),order=group();
  const undo=action(edits,"undo-2","표 변경 취소",()=>restore(history,future));
  const redo=action(edits,"redo-2","표 변경 다시 실행",()=>restore(future,history));
  function addRow(){change(()=>{c.grid.splice(++row,0,c.grid[0].map(()=>""));});}
  const more=action(rowTools,"rows-3","아래에 행 추가",addRow,"행 +");
  const less=action(rowTools,"list-minus","선택한 행 삭제",()=>change(()=>c.grid.splice(row,1)));
  const wider=action(colTools,"columns-3","오른쪽에 열 추가",()=>change(()=>{
    col++;align.splice(col,0,"---");c.grid.forEach(r=>r.splice(col,0,""));
    c.hidden=c.hidden?.map(i=>i>=col?i+1:i);
  }),"열 +");
  const slimmer=action(colTools,"panel-right-close","선택한 열 삭제",()=>change(()=>{
    align.splice(col,1);c.grid.forEach(r=>r.splice(col,1));
    c.hidden=c.hidden?.filter(i=>i!==col&&!(i===1&&col===0)).map(i=>i>col?i-1:i);
  }));
  function moveColumn(by){
    change(()=>{
      const next=col+by;
      for(const r of [...c.grid,align])[r[next],r[col]]=[r[col],r[next]];
      c.hidden=c.hidden?.map(i=>i===col?next:i===next?col:i).filter(Boolean);
      col=next;
    });
  }
  const left=action(colTools,"arrow-left","열 왼쪽으로",()=>moveColumn(-1));
  const right=action(colTools,"arrow-right","열 오른쪽으로",()=>moveColumn(1));
  function shift(dir){
    change(()=>{const item=c.grid.splice(row,1)[0];row+=dir;c.grid.splice(row,0,item);});
  }
  const up=action(rowTools,"arrow-up","행 위로",()=>shift(-1));
  const down=action(rowTools,"arrow-down","행 아래로",()=>shift(1));
  let direction=1;
  action(order,"arrow-up-down","선택한 열로 정렬",()=>change(()=>{
    const cmp=new Intl.Collator(undefined,{numeric:true});
    const key=c.grid[row];
    c.grid=[c.grid[0],...c.grid.slice(1).sort((a,b)=>direction*(
      a[col]&&b[col]&&Number.isFinite(+a[col])&&Number.isFinite(+b[col])?+a[col]-b[col]:cmp.compare(a[col],b[col])))];
    row=c.grid.indexOf(key);direction*=-1;
  }));
  const transpose=action(order,"rotate-cw","행과 열 바꾸기",()=>change(()=>{
    c.grid=c.grid[0].map((_,i)=>c.grid.map(r=>r[i]));align=[];delete c.hidden;[row,col]=[col,row];
  }));
  const alignment=choice(order,"열 정렬",{"---":"왼쪽",":---:":"가운데","---:":"오른쪽"},"---");
  alignment.onchange=()=>change(()=>align[col]=alignment.value);
  const box=editor.createDiv("rs-b-overflow rs-b-grid");
  const file=editor.createEl("input",{attr:{type:"file",accept:".csv,.tsv,.txt"}});
  file.hidden=true;
  file.onchange=async()=>{
    const selected=file.files[0];file.value="";
    if(!selected)return;
    // Another file or any later grid edit supersedes even a re-read of the same file.
    const token=pending={};
    const current=()=>pending===token&&box.isConnected;
    box.setAttribute("aria-busy","true");
    try{
      if(selected.size>B.maxSize*4)throw Error("파일이 너무 큽니다.");
      const raw=await selected.text();
      if(!current())return;
      const g=B.importGrid(raw);
      change(()=>{c.grid=g;align=[];delete c.hidden;row=1;col=0;});
    }catch(e){if(current())new Notice(e.message);}
    finally{if(pending===token)endRead();}
  };
  action(tools,"file-up","CSV / TSV",()=>file.click(),"CSV");
  if(ctx.sheet)action(tools,"list-checks","세부 목록 가져오기",()=>change(()=>{
    c.grid=ctx.sheet.map(r=>r.slice());align=[];delete c.hidden;row=1;col=0;
  }),"세부 목록");
  action(tools,"download","CSV 내보내기",()=>csv(tools,c.grid));
  const png=action(tools,"image-down","PNG 내보내기",()=>graph?.png(),"PNG");
  function controls(){
    undo.disabled=!history.length;redo.disabled=!future.length;
    more.disabled=c.grid.length>B.maxRows;less.disabled=!row||c.grid.length<3;
    wider.disabled=c.grid[0].length>=B.maxCols;slimmer.disabled=c.grid[0].length<2;
    up.disabled=row<2;down.disabled=!row||row===c.grid.length-1;
    left.disabled=col===0;right.disabled=col===c.grid[0].length-1;
    transpose.disabled=c.grid.length>B.maxCols||c.grid[0].length<2;
    const a=align[col]||"---";
    alignment.value=a.endsWith(":")?a.startsWith(":")?":---:":"---:":"---";
  }
  const pageSize=20;
  let start=1,stop=0,active,tabStop,editing,previewTable,rendered,dirty=true;
  const grid=box.createEl("table");
  grid.ariaLabel="데이터";
  const pages=strip(editor,"rs-b-pages");
  const jump=delta=>{
    const target=Math.min(c.grid.length-1,Math.max(1,start+delta));
    row=1+Math.floor((target-1)/pageSize)*pageSize;
    draw(true);box.scrollTop=0;
  };
  const first=action(pages,"chevrons-left","처음",()=>jump(-B.maxRows));
  const prev=action(pages,"chevron-left","이전",()=>jump(-pageSize));
  const range=pages.createSpan({attr:{"aria-live":"polite"}});
  const next=action(pages,"chevron-right","다음",()=>jump(pageSize));
  const last=action(pages,"chevrons-right","마지막",()=>jump(B.maxRows));
  last.addClass("rs-b-last");
  const advanced=editor.createEl("details",{cls:"rs-b-analysis"});
  advanced.createEl("summary",{text:"열 분석과 계산"});
  const stats=advanced.createDiv("rs-b-metrics");
  const calc=strip(advanced,"rs-b-calc");
  const column=choice(calc,"계산할 열",{},"");
  let headerKey;
  column.onchange=()=>{
    col=Number(column.value);
    mark(grid.rows[index(row)].cells[col+1].lastChild);
    controls();metrics();
  };
  const formulas={delta:"전행 대비 증감",percent:"변화율(%)",total:"누계",mean3:trends.mean3,mean5:trends.mean5};
  const method=choice(calc,"계산",formulas,"delta");
  const result=advanced.createEl("small",{cls:"rs-b-result",attr:{role:"status"}});
  method.onchange=metrics;
  const numbers=()=>c.grid.slice(1).map(r=>B.numeric(r[col]));
  const append=action(calc,"columns-3","결과 열 추가",()=>{
    const values=B.derive(numbers(),method.value);
    if(!values.some(Number.isFinite)||values.some(v=>v!=null&&!Number.isFinite(v)))return new Notice("계산 가능한 값을 확인하세요.");
    change(()=>{
      c.grid[0].push([c.grid[0][col],formulas[method.value]].filter(Boolean).join(" · "));
      values.forEach((v,i)=>c.grid[i+1].push(v==null?"":String(+v.toPrecision(12))));
      col=c.grid[0].length-1;
    });
  },"결과 열 추가");
  function metrics(){
    if(!advanced.open)return;
    const header=c.grid[0],key=JSON.stringify(header);
    if(headerKey!==key){
      column.empty();
      header.forEach((name,i)=>column.createEl("option",{text:(i+1)+" · "+name,value:String(i)}));
      headerKey=key;
    }
    column.value=String(col);
    const values=numbers();
    const {n,total,mean,median,min,max}=summary(values);
    const derived=B.derive(values,method.value);
    const count=derived.filter(Number.isFinite).length;
    const problem=wider.disabled?"최대 16열":values.some(Number.isNaN)?"숫자가 아닌 값 포함":
      !count||derived.some(x=>x!=null&&!Number.isFinite(x))?"계산 가능한 값을 확인하세요.":"";
    append.disabled=!!problem;
    result.setText(problem||"계산 결과"+" · "+count+" / "+values.length);
    stats.empty();
    stats.createEl("strong",{text:(c.grid[0][col]||String(col+1))+" · "+n+"/"+values.length});
    for(const [key,x] of [["합계",total],["평균",mean],["중앙값",median],["최소",min],["최대",max]]){
      const label=stats.createDiv({text:key});
      label.createEl("b",{text:Number.isFinite(x)?fmt(x):"—"});
    }
  }
  advanced.ontoggle=metrics;
  const pos=input=>input.dataset.pos.split("-").map(Number);
  const index=i=>i?i-start+1:0;
  function focus(i,j){
    if(i<0||i>=c.grid.length||j<0||j>=c.grid[0].length)return;
    if(i&& (i<start||i>=stop)){row=i;col=j;draw(true);return;}
    const cell=grid.rows[index(i)].cells[j+1].lastChild;
    cell.focus();cell.select();
  }
  function locate(i,j){
    const expand=tools.querySelector(".rs-b-expand");
    if(expand?.ariaPressed==="true")expand.click();
    focus(i,j);
  }
  function selectPoint(i,j){
    if(png.disabled||!editor.isConnected)return;
    locate(i,j);
  }
  // Headers and series toggles retain their native tab order; the body has one tab stop.
  function mark(cell){
    active?.removeAttribute("data-active");
    active=cell;active.dataset.active="";
    if(tabStop)tabStop.tabIndex=-1;
    tabStop=row?cell:grid.rows[1].cells[col+1].lastChild;
    tabStop.tabIndex=0;
  }
  // Events stay on the table. Reuse cells when changing pages or moving rows.
  grid.addEventListener("focusin",e=>{
    if(!e.target.dataset.pos)return;
    [row,col]=pos(e.target);
    mark(e.target);
    editing=null;controls();metrics();
  });
  grid.onchange=e=>{
    if(e.target.type!=="checkbox")return;
    const j=e.target.parentElement.cellIndex-1;
    remember();
    c.hidden=e.target.checked?(c.hidden||[]).filter(v=>v!==j):[...(c.hidden||[]),j];
    controls();refresh();
  };
  grid.oninput=e=>{
    const cell=e.target;
    if(!cell.dataset.pos)return;
    const [i,j]=pos(cell);
    if(editing!==cell)remember();
    else endRead();
    editing=cell;
    c.grid[i][j]=cell.value;
    controls();metrics();
    if(!i)labelColumn(j);
    if(tableMode()&&previewTable&&!dirty){
      previewTable.rows[index(i)].cells[j].textContent=cell.value.trim();
      ctx.root.querySelector(".rs-b-hint")?.empty();
    }else refresh();
  };
  grid.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229||e.ctrlKey||e.metaKey||e.altKey||!e.target.dataset.pos)return;
    const [i,j]=pos(e.target);
    if(e.key==="Enter"){
      e.preventDefault();
      if(e.repeat)return;
      if(i===c.grid.length-1&&!e.shiftKey&&!more.disabled)addRow();
      else focus(!i&&!e.shiftKey?start:i+(e.shiftKey?-1:1),j);
    }else if(e.key==="ArrowDown"||e.key==="ArrowUp"){
      e.preventDefault();focus(!i&&e.key==="ArrowDown"?start:i+(e.key==="ArrowDown"?1:-1),j);
    }else if(e.key==="PageDown"||e.key==="PageUp"){
      e.preventDefault();
      focus(Math.min(c.grid.length-1,Math.max(1,(i||start)+(e.key==="PageUp"?-pageSize:pageSize))),j);
    }else if(e.key==="Tab"&&i){
      const next=j+(e.shiftKey?-1:1);
      if(next>=0&&next<c.grid[0].length){e.preventDefault();focus(i,next);}
    }
  };
  grid.onpaste=e=>{
    if(!e.target.dataset.pos)return;
    const raw=e.clipboardData.getData("text/plain").replace(/\r?\n$/,"");
    if(!/[\n\t]/.test(raw))return;
    e.preventDefault();
    const [i,j]=pos(e.target);
    try{
      const data=raw.includes("\t")||raw.includes(",")?B.importGrid(raw,true):raw.split(/\r?\n/).map(x=>[x]);
      const width=Math.max(c.grid[0].length,j+data[0].length);
      if(width>B.maxCols||data.length+i>B.maxRows+1)throw Error("표의 크기 또는 셀 내용을 확인하세요.");
      change(()=>{
        while(c.grid.length<i+data.length)c.grid.push([]);
        for(const line of c.grid)while(line.length<width)line.push("");
        data.forEach((line,k)=>c.grid[i+k].splice(j,line.length,...line));
      });
    }catch(err){new Notice(err.message);}
  };
  function labelColumn(j){
    const name=(j+1)+" · "+c.grid[0][j];
    if(j)grid.rows[0].cells[j+1].firstChild.ariaLabel="그래프에 표시"+" · "+name;
    for(let k=1;k<grid.rows.length;k++)grid.rows[k].cells[j+1].lastChild.ariaLabel="행"+" "+(start+k-1)+" · "+"열"+" "+name;
  }
  function draw(refocus=false){
    row=Math.min(row,c.grid.length-1);col=Math.min(col,c.grid[0].length-1);
    const width=c.grid[0].length;
    while(align.length<width)align.push("---");
    const origin=row||Math.min(start,c.grid.length-1);
    start=1+Math.floor((origin-1)/pageSize)*pageSize;
    stop=Math.min(c.grid.length,start+pageSize);
    pages.hidden=c.grid.length<=pageSize+1;
    first.disabled=prev.disabled=start===1;
    next.disabled=last.disabled=stop===c.grid.length;
    range.setText(start+"–"+(stop-1)+" / "+(c.grid.length-1));
    size.setText((c.grid.length-1)+" × "+width);
    editing=null;
    const shape=[start,stop,width].join(":");
    if(rendered!==shape){
      grid.empty();rendered=shape;
      for(let k=0;k<=stop-start;k++){
        const i=k?start+k-1:0;
        const tr=grid.createEl("tr");
        tr.createEl("th",{text:i?String(i):"#"});
        for(let j=0;j<width;j++){
          const cell=tr.createEl(i?"td":"th");
          if(!i&&j)cell.createEl("input",{attr:{type:"checkbox",title:"그래프에 표시"}});
          const input=cell.createEl("input",{attr:{type:"text","data-pos":i+"-"+j,autocomplete:"off"}});
          if(!i)input.ariaLabel="머리글"+" · "+(j+1);
          else input.tabIndex=-1;
        }
      }
    }
    for(let j=0;j<width;j++){
      if(j)grid.rows[0].cells[j+1].firstChild.checked=!c.hidden?.includes(j);
      if(shape!==grid.dataset.shape||grid.rows[0].cells[j+1].lastChild.value!==c.grid[0][j])labelColumn(j);
    }
    grid.dataset.shape=shape;
    for(const tr of grid.rows){
      const line=c.grid[tr.rowIndex?start+tr.rowIndex-1:0];
      for(let j=0;j<width;j++){
        const input=tr.cells[j+1].lastChild;
        if(input.value!==line[j])input.value=line[j];
      }
    }
    mark(grid.rows[index(row)].cells[col+1].lastChild);
    controls();metrics();dirty=true;
    if(refocus)focus(row,col);
    refresh();
  }
  function sync(){
    Object.assign(c,{kind:mode.value,title:title.value,unit:unit.value,palette:palette.value});
    const scatter=c.kind==="scatter";
    trend.hidden=c.kind!=="line"&&!scatter;
    for(const opt of trend.options)opt.hidden=scatter&&opt.value.startsWith("mean");
    if(scatter&&trend.value.startsWith("mean"))trend.value="";
    if(!trend.hidden&&trend.value)c.trend=trend.value;
    else delete c.trend;
    box.classList.toggle("rs-b-series",!tableMode());
    look.hidden=opts.hidden=png.hidden=tableMode();alignment.hidden=!tableMode();
    toggles[1].hidden=mode.value==="doughnut";
    let visible=0;
    for(let j=1;j<c.grid[0].length;j++){
      const cell=grid.rows[0]?.cells[j+1];
      if(!cell)continue;
      cell.style.setProperty("--series",inkAt(c.palette,visible));
      if(!c.hidden?.includes(j))visible++;
    }
    meta.setText(tableMode()?range.textContent:visible+" "+ "계열");
  }
  title.oninput=unit.oninput=palette.onchange=mode.onchange=trend.onchange=()=>{dirty=true;sync();refresh();};
  sync();draw();
  function source(){
    if(pending)throw Error(reading);
    if(!B.validGrid(c.grid))throw Error("표의 크기 또는 셀 내용을 확인하세요.");
    if(tableMode())return B.table(c.grid,align);
    sync();B.series(c);
    const json=JSON.stringify(c);
    if(json.length>B.maxSize)throw Error("파일이 너무 큽니다.");
    return B.fence("threadmark-chart",json);
  }
  const reset=()=>{graph?.dispose();graph=previewTable=null;output.empty();};
  return {source,locate,focus:()=>tabStop?.focus(),dispose(){endRead();reset();},render(){
    sync();png.disabled=true;
    if(tableMode()){
      reset();
      const slice=[c.grid[0],...c.grid.slice(start,stop)];
      previewTable=dataTable(output,slice.map(r=>r.map(x=>x.trim())),align);
      dirty=false;
      return;
    }
    if(previewTable)reset();
    if(!block.kind&&c.grid.slice(1).every(r=>r.slice(1).every(v=>v===""))){reset();return;}
    try{
      graph=plot(output,c,graph,selectPoint);png.disabled=false;
    }catch(error){reset();throw error;}
  }};
}
module.exports={reader,dataEditor,plot,dataTable,csv,drawChart};
