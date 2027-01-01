"use strict";
const {Modal,Notice,setIcon}=require("obsidian");
const {action,strip,choice,footer,revealList}=require("./ui");
const {matches,localDay}=require("./model");
const {recordFile}=require("./store");
const {verifyRows,makeDraft}=require("./lab");
const {recommendations}=require("./lab-kits");
const {runFlow,metrics,operators,fmt,toolPatch,annotations,buckets,practiceCards,blank}=require("./lab-tools");

const clip=s=>s.length>140?s.slice(0,140)+"…":s;
const amount=(tool,n)=>fmt(n)+(tool.metric==="filled"&&n!=null?"%":"");
const fieldLabel=(result,key)=>result.defs.get(key).label;
function metricLabel(tool,result){
  if(tool.metric==="cards")return fieldLabel(result,tool.prompt)+" → "+fieldLabel(result,tool.measure);
  return (tool.metric==="count"?"":fieldLabel(result,tool.measure)+" · ")+metrics[tool.metric];
}
function details(tool,result,item){
  const keys=new Set([...tool.show,...item.hits.map(r=>r.key)]);
  for(const r of item.hits)if(r.op==="below")keys.add(r.value);
  if(tool.metric!=="count")keys.add(tool.measure);
  if(tool.group)keys.add(tool.group);
  const values=[...keys].filter(k=>k!=="@title").map(k=>fieldLabel(result,k)+": "+clip(item.values[k]||"미입력"));
  return [...annotations(item,result.today),...values];
}
function totals(root,tool,result){
  const meter=root.createDiv("rs-kit-total");
  const lead=meter.createDiv();
  lead.createEl("small",{text:metricLabel(tool,result)});
  lead.createEl("strong",{text:amount(tool,result.value)});
  const meta=meter.createDiv();
  meta.createEl("small",{text:"조건 일치 / 전체"});
  meta.createEl("b",{text:result.matches.length+" / "+result.total});
  if(result.used<result.matches.length)
    meter.createEl("small",{text:tool.metric==="cards"?"빈 항목과 같은 답은 제외됩니다.":"계산에 사용한 값: "+result.used});
}
async function openTools(p,scope=null,type="",create=false,toolId="",parent=null){
  await p.reload();
  if(p.stopped||p.failed||parent&&!parent.contentEl.isConnected)return;
  const dialog=new Tools(p,scope,type);
  dialog.originDialog=parent;
  dialog.open();
  if(create)dialog.edit();
  if(toolId)dialog.results({id:toolId});
  return dialog;
}
class Tools extends Modal{
  constructor(p,scope,type){
    super(p.app);
    this.p=p;
    this.files=scope&&new Set(scope.map(r=>r[recordFile]).filter(Boolean));
    this.type=type||(scope?.length&&scope.every(r=>r.type===scope[0].type)?scope[0].type:"");
    this.query="";
  }
  rows(){
    return this.files?this.p.rows.filter(r=>this.files.has(r[recordFile])):this.p.rows;
  }
  onOpen(){
    this.modalEl.addClass("rs-dialog","rs-kit");
    this.p.desks.add(this);
    this.shelf();
  }
  onClose(){this.p.desks.delete(this);this.contentEl.empty();}
  refresh(){
    if(!this.contentEl.isConnected)return;
    if(this.tool)this.results(this.tool,true);
    else this.renderList();
  }
  edit(tool,copy=false){
    const type=this.type||this.rows()[0]?.type||this.p.types[0].id;
    const {ToolEditor}=require("./lab-tool-editor");
    const modal=new ToolEditor(this,tool,copy,type);
    modal.open();
    return modal;
  }
  shelf(){
    this.tool=null;
    const root=this.contentEl,p=this.p;
    root.empty();
    this.setTitle("분야 도구 모음");
    const header=strip(root,"rs-kit-search");
    const input=header.createEl("input",{attr:{type:"search",placeholder:"도구 또는 양식 검색","aria-label":"도구 또는 양식 검색"}});
    input.value=this.query;
    const types=choice(header,"대상 양식",{"":"모든 양식",...Object.fromEntries(p.types.map(t=>[t.id,t.name]))},this.type);
    const list=root.createDiv("rs-kit-list");
    const foot=footer(root);
    const scope=foot.createEl("small");
    action(foot,"plus","새 도구 만들기",()=>this.edit(),"새 도구").addClass("mod-cta");
    this.renderList=()=>{
      list.empty();
      const counts=new Map(),rows=this.rows();
      for(const row of rows)counts.set(row.type,(counts.get(row.type)||0)+1);
      scope.setText((this.files?"현재 범위":"전체 기록")+" · "+rows.length);
      let shown=0;
      const section=(title,tools)=>{
        let first=true;
        for(const t of tools){
          const type=p.byId.get(t.type),name=type?.name||"삭제된 양식";
          if(this.type&&this.type!==t.type||!matches(t.name+" "+name+" "+(type?.group||""),this.query))continue;
          if(first)list.createEl("h3",{text:title});
          first=false;
          shown++;
          const row=list.createEl("button",{cls:"rs-kit-item",attr:{type:"button"}});
          setIcon(row.createSpan(),t.id?"bookmark":type?.icon||"blocks");
          const body=row.createSpan();
          body.createEl("b",{text:t.name});
          body.createEl("small",{text:name+" · "+metrics[t.metric]});
          row.createSpan({cls:"rs-kit-n",text:String(counts.get(t.type)||0)});
          setIcon(row.createSpan(),"chevron-right");
          row.onclick=()=>this.results(t);
        }
      };
      section("내 도구",p.prefs.tools||[]);
      const kits=recommendations(p.types);
      section("기록이 있는 양식",kits.filter(t=>counts.has(t.type)));
      section("다른 양식",kits.filter(t=>!counts.has(t.type)));
      if(!shown)list.createEl("p",{text:"일치하는 도구가 없습니다."});
    };
    input.oninput=()=>{this.query=input.value;this.renderList();};
    types.onchange=()=>{this.type=types.value;this.renderList();};
    this.renderList();
    input.focus();
    revealList(list.parentElement,0,true);
  }
  async editRow(item){
    const {p,tool}=this;
    try{
      await verifyRows(p,[item.row]);
      if(this.tool!==tool||p.stopped||!this.contentEl.isConnected)return;
      const editor=p.edit(item.row);
      const key=item.hits.find(r=>r.op==="empty")?.key;
      const field=editor.inputs.find(([k])=>k===key)?.[1];
      if(!field)return;
      const box=field.closest("details");
      if(box)box.open=true;
      requestAnimationFrame(()=>{if(field.isConnected){field.focus();field.scrollIntoView({block:"center"});}});
    }catch(e){new Notice(e.message);}
  }
  results(tool,refresh=false){
    const root=this.contentEl,p=this.p;
    const top=refresh?root.querySelector(".rs-scroll")?.scrollTop:0;
    const keepGroupFocus=refresh&&root.contains(root.ownerDocument.activeElement)&&
      root.ownerDocument.activeElement.matches(".rs-kit-segment");
    if(!refresh)this.group=null;
    if(tool.id){
      tool=p.prefs.tools?.find(t=>t.id===tool.id);
      if(!tool)return this.shelf();
    }
    this.tool=tool;
    root.empty();
    this.setTitle(tool.name);
    const bar=strip(root,"rs-kit-bar");
    const back=action(bar,"arrow-left","도구 모음으로 돌아가기",()=>this.shelf());
    const type=p.byId.get(tool.type);
    bar.createEl("b",{text:type?.name||"삭제된 양식"});
    if(tool.id)action(bar,"pencil","도구 편집",()=>this.edit(tool));
    if(type)action(bar,"copy-plus","복제하여 편집",()=>this.edit(tool,true),tool.id?"":"내 도구로 복제");
    if(tool.id)action(bar,"trash-2","도구 삭제",()=>this.confirm(tool));
    let result;
    try{result=runFlow(tool,type,this.rows(),p.prefs.tools);}
    catch(e){root.createEl("p",{text:e.message,attr:{role:"alert"}});return;}
    if(p.failed){root.createEl("p",{text:"기록을 다시 불러오세요."});return;}
    const series=result.series;
    if(result.chain.length>1)root.createEl("small",{cls:"rs-kit-context",text:result.chain.map(t=>t.name).join(" → ")});
    // A temporary gap in the index must not expand a draft to all groups.
    const active=this.group==null?null:series.find(s=>s.name===this.group)||
      {name:this.group,items:[],value:null,used:0};
    totals(root,tool,active?{...result,matches:active.items,value:active.value,used:active.used}:result);
    const ruleLine=tool.rules.map(r=>fieldLabel(result,r.key)+" "+operators[r.op]+
      (r.value?" "+(r.op==="below"?fieldLabel(result,r.value):r.value):"")).join(tool.match==="any"?" / ":" · ");
    if(ruleLine)root.createEl("small",{cls:"rs-kit-context",text:(tool.match==="any"?"하나 이상":"모두 충족")+" · "+ruleLine});
    if(series.length||active){
      const section=root.createDiv("rs-kit-breakdown");
      const heading=strip(section);
      heading.createEl("b",{text:fieldLabel(result,tool.group)+(tool.bucket==="value"?"":" · "+buckets[tool.bucket])+" · "+series.length});
      if(active)action(heading,"x","그룹 필터 해제",()=>{
        this.group=null;this.results(tool,true);
        (root.querySelector(".rs-kit-segment")||root.querySelector(".rs-kit-bar button"))?.focus();
      },"전체");
      const scale=series.reduce((n,g)=>Math.max(n,Math.abs(g.value||0)),0);
      const add=(g)=>{
        const button=section.createEl("button",{cls:"rs-kit-segment",attr:{type:"button","aria-pressed":String(g===active)}});
        button.createSpan({text:clip(g.name)||"미입력"});
        const track=button.createSpan("rs-kit-track");
        track.createSpan().style.width=(scale?100*Math.abs(g.value||0)/scale:0)+"%";
        button.createEl("b",{text:amount(tool,g.value)});
        button.onclick=()=>{
          this.group=active?null:g.name;
          this.results(tool,true);
          root.querySelector(".rs-kit-segment")?.focus({preventScroll:true});
        };
      };
      if(active)add(active);
      else{
        const more=start=>{
          series.slice(start,start+8).forEach(add);
          if(series.length>start+8)action(section,"chevron-down","그룹 더 보기",e=>{e.currentTarget.remove();more(start+8);},"더 보기");
        };
        more(0);
      }
    }
    const items=active?.items||result.matches;
    const next=strip(root,"rs-kit-bar rs-kit-forward");
    if(items.length){
      const rows=items.map(item=>item.row);
      action(next,"blocks","이 결과로 다른 도구 실행",()=>openTools(p,rows,tool.type,false,"",this),"다른 도구");
      action(next,"panels-top-left","분야 작업대에서 열기",()=>require("./lab-view").openLab(p,rows,null,this));
      action(next,"chart-column","통계로 보내기",()=>{
        const live=tool.id&&!active&&!this.files;
        const query=require("./stats").toolQuery(tool,p,live?null:rows.map(r=>r.path));
        // Pop only this navigation chain. Never dismiss an editor behind it.
        for(let current=this;current;current=current.originDialog)current.close();
        p.openStats(query);
      });
    }
    if(tool.id)action(next,"workflow","전체 결과를 입력으로 새 도구 만들기",()=>{
      const editor=this.edit({...blank(tool.type),input:tool.id},true);
      editor.draft.name=editor.name.value="";
      editor.updateSave();
    },"연결 도구");
    const deck=tool.metric==="cards"?practiceCards(items,tool):null;
    const list=root.createDiv("rs-kit-list");
    list.createEl("h3",{text:"근거 기록"+" · "+items.length});
    const append=start=>{
      for(let i=start;i<Math.min(start+24,items.length);i++){
        const item=items[i],card=deck?.[i];
        const button=list.createEl("button",{cls:"rs-kit-record",attr:{type:"button"}});
        button.createEl("b",{text:card?clip(card.question)||"미입력":item.row.title});
        if(card&&!card.ready)button.createEl("small",{text:"질문과 정답 확인"});
        if(!card){
          const info=button.createEl("small");
          for(const text of details(tool,result,item))info.createSpan({text});
        }
        button.onclick=()=>this.editRow(item);
      }
      if(items.length>start+24)action(list,"chevron-down","기록 더 보기",e=>{e.currentTarget.remove();append(start+24);},"더 보기");
    };
    append(0);
    if(!items.length)list.createEl("p",{text:result.total?"조건과 일치하는 기록이 없습니다.":"이 범위에 해당 양식의 기록이 없습니다."});
    const foot=footer(root);
    if(deck)this.practiceControls(foot,deck,items);
    else this.draftControls(foot,tool,result,active,items,ruleLine);
    const scroll=root.querySelector(".rs-scroll");
    if(refresh){
      scroll.scrollTop=top||0;
      if(keepGroupFocus)root.querySelector(".rs-kit-segment")?.focus({preventScroll:true});
    }
    else{back.focus({preventScroll:true});revealList(scroll,1);}
  }
  practiceControls(foot,deck,items){
    const cards=deck.filter(c=>c.ready).map(c=>({...c,row:items[c.index].row}));
    const ranges={};
    for(let i=0;i<cards.length;i+=24)ranges[i]=(i+1)+" – "+Math.min(cards.length,i+24);
    const range=cards.length>24?choice(foot,"연습 범위",ranges,"0"):null;
    const begin=action(foot,"play","연습 시작",async()=>{
      const from=Number(range?.value||0),set=cards.slice(from,from+24);
      begin.disabled=true;
      try{
        await verifyRows(this.p,set.map(item=>item.row));
        if(begin.isConnected&&!this.p.stopped)require("./lab-view").practice(this.p,this.tool.name,set);
      }catch(e){new Notice(e.message);}
      finally{begin.disabled=false;}
    },"연습 시작");
    begin.addClass("mod-cta");
    begin.disabled=!cards.length;
  }
  draftControls(foot,tool,result,active,items,ruleLine){
    const p=this.p;
    foot.createEl("small",{text:items.length>24?"초안은 24개 이하로 좁혀 주세요.":this.files?"현재 범위":"전체 기록"});
    const draft=action(foot,"file-plus-2","결과 초안",async()=>{
      draft.disabled=true;
      try{
        const summary=[metricLabel(tool,result)+": "+amount(tool,active?active.value:result.value),
          active?(active.name||"미입력"):"",ruleLine,result.today].filter(Boolean).join(" · ");
        const sections=[summary,...items.map((item,i)=>(i+1)+". "+item.row.title+"\n"+details(tool,result,item).join(" · "))];
        const row=await makeDraft(p,"compare",items.map(i=>i.row),sections);
        if(!draft.isConnected||p.stopped)return;
        row.title=tool.name+" · "+localDay();
        p.edit(row,true);
      }catch(e){new Notice(e.message);}
      finally{draft.disabled=false;}
    },"결과 초안");
    draft.addClass("mod-cta");
    draft.disabled=!items.length||items.length>24;
  }
  confirm(tool){
    const modal=new Modal(this.app);
    modal.setTitle("도구를 삭제할까요?");
    modal.contentEl.createEl("p",{text:tool.name+" · "+"원본 기록은 유지됩니다."});
    const bar=strip(modal.contentEl);
    action(bar,"x","취소",()=>modal.close(),"취소").focus();
    const remove=action(bar,"trash-2","삭제",async()=>{
      remove.disabled=true;
      try{
        await this.p.update(prefs=>toolPatch(prefs,tool,null));
        modal.close();
      }catch(e){new Notice(e.message);remove.disabled=false;}
    },"삭제");
    remove.addClass("mod-warning");
    modal.open();
  }
}
module.exports={openTools,totals};
