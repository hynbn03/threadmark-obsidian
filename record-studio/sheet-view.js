"use strict";
const {Notice,setIcon}=require("obsidian");
const {profile}=require("./sheet-profiles");
const {kinds,importRoute}=require("./sheet-travel");
const {limit,columns,issue,decode,encode,calculate,markdown,adopted}=require("./sheets");
const {strip,field,choice,action}=require("./ui");
const {localDay}=require("./model");
const {clockField}=require("./clock");

function sheet(edit,root){
  const {row,p}=edit,type=row.type,spec=profile(type),{mode}=spec;
  const route=mode==="route",quiz=mode==="quiz",original=row.fields.$steps;
  const rows=decode(original,type);
  const box=root.createEl("details",{cls:"rs-sheet"}),heading=box.createEl("summary");
  setIcon(heading.createSpan(),route?"route":quiz?"brain":"list-checks");
  heading.createEl("strong",{text:spec.label});
  const meter=heading.createEl("small");
  setIcon(heading.createSpan({cls:"rs-chevron"}),"chevron-right");
  if(!rows){
    box.createDiv({cls:"rs-issue",text:"알 수 없는 세부 기록입니다. 원본을 그대로 보존합니다."});
    return {collect:()=>{},validate:()=>true};
  }
  const content=box.createDiv();
  let active=null,pending=false,changed=false,paint=null,removed=null,study=null;
  const today=localDay();
  function collect(fields){
    if(!changed)return;
    if(rows.length)fields.$steps=encode(type,rows);
    else delete fields.$steps;
  }
  function validate(){
    if(!changed&&!row.draftId)return true;
    const invalid=rows.find(r=>issue(mode,r));
    if(!invalid)return true;
    pending=false;study=null;box.open=true;
    show(invalid);
    new Notice(issue(mode,invalid));
    return false;
  }
  function refresh(){
    const included=rows.filter(r=>!r.skip);
    meter.setText(rows.length?included.filter(r=>r.done).length+"/"+included.length:"");
    if(box.open)paint?.();
  }
  function mutate(){
    changed=true;
    edit.dirty=true;
  }
  function show(row,focus=true){
    active=row;
    draw();
    if(!focus)return;
    const el=content.querySelector(".rs-sheet-edit input[data-key=title]")||
      content.querySelector(".rs-sheet-add");
    if(el){
      el.focus({preventScroll:true});
      el.scrollIntoView({block:"nearest"});
    }
  }
  function add(items,index=rows.length){
    if(items.length+rows.length>limit)return new Notice("세부 기록은 최대 180개까지 추가할 수 있습니다.");
    rows.splice(index,0,...items);
    mutate();pending=false;
    show(items.length===1?items[0]:null,items.length===1);
  }
  function editor(root,r){
    const index=rows.indexOf(r);
    const grid=root.createDiv("rs-sheet-edit");
    function bind(el,key,wide=false){
      if(wide)el.parentElement.addClass("rs-full");
      el.dataset.key=key;
      el.addEventListener("input",()=>{
        r[key]=el.value;
        mutate();refresh();
      });
      return el;
    }
    const input=(key,label,type="text",wide=false)=>bind(field(grid,{type,label},r[key]),key,wide);
    input("title",spec.title,"text",true);
    if(route){
      const label=grid.createEl("label",{cls:"rs-field"});
      label.createSpan({text:"일정 종류"});
      bind(choice(label,"일정 종류",kinds,r.kind||"visit"),"kind");
      bind(clockField(grid,"고정 시각",r.time,edit),"time");
    }
    if(mode==="action")input("date","확인 기한","date",true);
    columns(mode).forEach((name,i)=>{
      const el=input(i?"b":"a",name,"text",columns(mode).length===1);
      if(mode==="pace"&&i)el.placeholder="05:28";
      else if(mode!=="delta")el.inputMode="decimal";
    });
    const long=["revision","quiz","evidence"].includes(mode);
    input("note",spec.note,long?"long":"text");
    input("ref",spec.ref,long?"long":"text");
    const controls=strip(grid,"rs-full rs-sheet-actions");
    function move(step){
      rows.splice(index,1);rows.splice(index+step,0,r);
      mutate();show(r);
    }
    action(controls,"arrow-up","앞으로 이동",()=>move(-1)).disabled=index===0;
    action(controls,"arrow-down","뒤로 이동",()=>move(1)).disabled=index===rows.length-1;
    action(controls,"copy-plus","아래에 복제",()=>add([{...r,done:false}],index+1));
    action(controls,"list-plus","바로 아래에 추가",()=>add([{}],index+1));
    action(controls,"trash-2","항목 삭제",()=>{
      removed={index,r};
      rows.splice(index,1);mutate();show(null,false);
      content.querySelector(".rs-sheet-undo").focus();
    });
    if(route){
      const skip=action(controls,"eye-off","시간·비용 계산에서 잠시 제외",()=>{
        if(r.skip)delete r.skip;
        else r.skip=true;
        mutate();show(r);
      },r.skip?"다시 포함":"잠시 제외");
      skip.ariaPressed=String(!!r.skip);
      const kind=grid.querySelector("select");
      skip.hidden=kind.value==="day";
      kind.addEventListener("input",()=>{
        if(kind.value==="day"){delete r.skip;skip.ariaPressed="false";skip.lastChild.setText("잠시 제외");}
        skip.hidden=kind.value==="day";
        refresh();
      });
    }
    action(controls,"check","항목 접기",()=>{
      if(issue(mode,r))return new Notice(issue(mode,r));
      show(null,false);
      content.querySelector('[data-index="'+index+'"]')?.focus();
    },"접기");
  }
  function practice(){
    const {queue}=study,r=queue[0];
    const card=content.createDiv("rs-sheet-study");
    card.createEl("small",{text:"남은 카드 "+queue.length});
    card.createEl("strong",{text:r.title});
    const bar=strip(card);
    action(bar,"eye","답 보기",()=>{
      bar.empty();
      bar.before(createText(card,r.note));
      if(r.ref)bar.before(createText(card,r.ref));
      function mark(done){
        r.done=done;mutate();
        queue.shift();
        if(!queue.length)study=null;
        draw();
      }
      action(bar,"rotate-ccw","다시 연습",()=>mark(false),"다시 연습");
      action(bar,"check","기억함",()=>mark(true),"기억함");
    },"답 보기");
    function createText(parent,text){return parent.createEl("p",{text});}
  }
  function draw(){
    content.empty();paint=null;
    const tools=strip(content,"rs-sheet-tools");
    if(study){
      action(tools,"arrow-left","목록으로",()=>{study=null;draw();},"목록으로");
      practice();refresh();return;
    }
    const plus=action(tools,"plus","항목 추가",()=>add([{}]),"추가");
    plus.addClass("rs-sheet-add");
    if(route){
      const quick=(kind,title,a)=>add([{kind,title,a}]);
      action(tools,"arrow-right-left","이동 추가",()=>quick("move","",""),"이동");
      action(tools,"calendar-plus","다음 날 시작",()=>quick("day","다음 날","0"),"다음 날");
      if(!rows.length&&type==="trip-plan")action(tools,"map","지도 구간 불러오기",()=>{
        try{add(importRoute(p,edit.collect()));}catch(e){new Notice(e.message);}
      },"지도 구간");
    }
    if(removed){
      const undo=action(tools,"undo-2","삭제 취소",()=>{
        if(rows.length===limit)return new Notice("세부 기록은 최대 180개까지 추가할 수 있습니다.");
        const {index,r}=removed;removed=null;add([r],index);
      },"삭제 취소");
      undo.addClass("rs-sheet-undo");
    }
    const bulk=action(tools,"list-plus","여러 줄 추가",()=>{
      area.hidden=!area.hidden;
      bulk.ariaExpanded=String(!area.hidden);
      if(!area.hidden)batch.focus();
    });
    const area=content.createDiv("rs-sheet-batch");
    area.hidden=true;
    const batch=field(area,{label:quiz?"한 줄에 질문과 답을 탭으로 구분":"한 줄에 한 항목",type:"long"});
    action(area,"list-plus","목록에 추가",()=>{
      const items=batch.value.split(/\r?\n/).filter(line=>line.trim()).map(line=>{
        const [title,...note]=line.split("\t");
        return {title:title.trim(),note:note.join(" ").trim()};
      });
      if(items.length)add(items);
    },"목록에 추가");
    if(!rows.length){refresh();return;}
    const filter=action(tools,"list-filter","미완료만",()=>{pending=!pending;show(null,false);});
    filter.ariaPressed=String(pending);
    if(quiz)action(tools,"brain","회상 연습",()=>{
      const queue=rows.filter(r=>(!pending||!r.done)&&r.note?.trim()&&r.title?.trim());
      if(!queue.length)return new Notice("질문과 답이 있는 카드가 없습니다.");
      study={queue};active=null;draw();
    },"회상 연습");
    let transfer;
    if(["running","workout","meal","routine","recipe","skill-session"].includes(type)){
      transfer=action(tools,"arrow-down-to-line","합계를 비어 있는 기본 항목에 입력",()=>{
        const {fill}=calculate(type,rows);
        const fields=Object.fromEntries(edit.inputs);
        const keys=Object.keys(fill);
        if(!keys.length||keys.some(k=>!fields[k]||fill[k]>1e9||fields[k].value!==""&&+fields[k].value!==fill[k]))
          return new Notice("이미 입력한 값과 다릅니다. 기본 항목을 확인하세요.");
        for(const key of keys)if(fields[key].value===""){
          fields[key].value=String(fill[key]);
          fields[key].dispatchEvent(new Event("input",{bubbles:true}));
        }
        new Notice("기본 항목에 합계를 반영했습니다.");
      },"합계 반영");
    }
    if(mode==="revision")action(tools,"text-select","체크한 행은 수정안, 나머지는 원문으로 복사",async()=>{
      try{
        const text=adopted(type,rows);
        if(!text)return new Notice("원문이나 수정안을 입력하세요.");
        await navigator.clipboard.writeText(text);
        new Notice("조합한 원고를 복사했습니다.");
      }catch{new Notice("클립보드에 접근하지 못했습니다.");}
    },"원고 복사");
    action(tools,"copy","Markdown 복사",async()=>{
      try{
        const list=pending&&!route?rows.filter(r=>!r.done):rows;
        await navigator.clipboard.writeText(markdown(type,list,edit.collect().fields,today,pending));
        new Notice("세부 기록을 복사했습니다.");
      }catch{new Notice("클립보드에 접근하지 못했습니다.");}
    });
    const summary=content.createDiv({cls:"rs-sheet-summary",attr:{role:"status"}});
    const list=content.createDiv("rs-sheet-list");
    const nodes=[];
    rows.forEach((r,i)=>{
      if(pending&&(r.done||r.skip))return;
      const line=list.createDiv("rs-sheet-row");
      const group=route?line.createEl("strong",{cls:"rs-sheet-day"}):null;
      const head=line.createDiv("rs-sheet-head");
      const toggleLabel=mode==="revision"?(r.done?"원문 사용":"수정안 채택"):(r.done?"완료 취소":"완료 표시");
      const toggle=action(head,r.done?"check-circle-2":"circle",toggleLabel,()=>{
        r.done=!r.done;mutate();draw();
        (content.querySelector('[data-index="'+i+'"]')?.previousElementSibling||content.querySelector(".rs-sheet-add"))?.focus();
      });
      toggle.ariaPressed=String(!!r.done);
      const open=head.createEl("button",{cls:"rs-sheet-open",attr:{type:"button","data-index":String(i),"aria-expanded":String(active===r)}});
      const time=route&&open.createEl("small");
      const label=open.createSpan();
      const title=label.createEl("strong"),detail=label.createEl("small");
      setIcon(open.createSpan({cls:"rs-chevron"}),"chevron-right");
      open.onclick=()=>{
        if(active!==r)return show(r);
        show(null,false);
        content.querySelector('[data-index="'+i+'"]')?.focus();
      };
      if(active===r)editor(line,r);
      nodes.push({r,i,group,line,time,title,detail});
    });
    if(!nodes.length)list.createDiv({cls:"rs-sheet-empty",text:"미완료 항목이 없습니다."});
    paint=()=>{
      const fields=route?edit.details.collect(Object.fromEntries(edit.inputs.map(([k,el])=>[k,el.value]))):{};
      const stats=calculate(type,rows,fields,today);
      if(transfer)transfer.hidden=!Object.keys(stats.fill).length;
      summary.setText(stats.info);summary.hidden=!stats.info;
      let day=-1;
      for(const {r,i,group,line,time,title,detail} of nodes){
        const m=stats.items[i];
        if(title.textContent!==(r.title||spec.title))title.setText(r.title||spec.title);
        if(route){
          group.hidden=m.day===day;day=m.day;
          const dayLabel="D"+(day+1)+(m.date?"   "+m.date:"");
          if(group.textContent!==dayLabel)group.setText(dayLabel);
          const timeLabel=(m.time||"--:--")+(m.until?"\n"+m.until:"");
          if(time.textContent!==timeLabel)time.setText(timeLabel);
        }
        const error=issue(mode,r);
        const note=mode==="revision"&&r.done&&r.ref?.trim()?r.ref:r.note;
        const meta=[r.date,route&&r.time,m.info,!route&&!error&&m.warning,error,!quiz&&note,mode==="nutrition"&&r.a&&r.a+" kcal"].filter(Boolean).join(" · ");
        if(detail.textContent!==meta)detail.setText(meta);
        detail.hidden=!meta;
        line.classList.toggle("is-late",!!m.warning||!!error);
        line.classList.toggle("is-skipped",!!r.skip);
      }
    };
    refresh();
  }
  box.ontoggle=()=>{if(box.open)draw();else{paint=null;content.empty();}};
  refresh();
  return {collect,validate,refresh,open(index){
    box.open=true;active=rows[index]||null;
    requestAnimationFrame(()=>content.querySelector('[data-index="'+index+'"]')?.scrollIntoView({block:"center"}));
  }};
}
module.exports={sheet};
