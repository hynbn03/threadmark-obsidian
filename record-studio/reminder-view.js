"use strict";
const {Modal,Notice}=require("obsidian");
const {action,strip,field,footer,choice}=require("./ui");
const {forms,isDose}=require("./wellness");
const {read,write,parseTimes,agenda,update,mark,applies}=require("./reminders");
const {localDay}=require("./model");
const {clockMinutes}=require("../src/clock.mjs");
const {face}=require("../src/clock-field.mjs");
const displayTime=value=>{
  const minutes=clockMinutes(value);
  return minutes===null?value:face(minutes);
};
const displayTimes=values=>values.map(displayTime).join(", ");
const days=["일","월","화","수","목","금","토"];
const status={seen:"확인함",later:"미룸",due:"확인 대기",upcoming:"예정"};
const title="생활과 알림";
function chime(){
  try{
    const ctx=new AudioContext(),tone=ctx.createOscillator(),gain=ctx.createGain();
    tone.frequency.value=660;
    gain.gain.setValueAtTime(.04,ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.4);
    tone.connect(gain).connect(ctx.destination);
    tone.start();tone.stop(ctx.currentTime+.42);
    window.setTimeout(()=>ctx.close().catch(()=>{}),800);
  }catch{/* The in-app reminder still works without audio. */}
}
class Center extends Modal{
  constructor(p,page,seed){super(p.app);this.p=p;this.page=page;this.seed=seed;}
  onOpen(){
    this.modalEl.addClass("rs-dialog","rs-activity","rs-reminders");
    this.setTitle(title);
    this.draw();
    if(this.seed)this.editor(null,this.seed);
  }
  onClose(){this.p.reminderDialog=null;this.contentEl.empty();}
  go(run){this.close();run();}
  commit(get){
    try{
      const next=get(this.state);
      write(this.app,this.state,next);
      this.editing=false;
      this.draw();
      this.p.checkReminders();
      return true;
    }catch(e){new Notice(e.message);return false;}
  }
  draw(){
    this.editing=false;
    const root=this.contentEl;
    root.empty();
    const tabs=strip(root,"rs-rem-nav");
    for(const [key,label] of [["today","오늘"],["new","기록"],["manage","알림"]]){
      const b=action(tabs,key==="new"?"plus":key==="today"?"sun":"bell",label,()=>{
        this.page=key;this.draw();
        root.querySelector('[aria-pressed="true"]')?.focus();
      },label);
      b.ariaPressed=String(this.page===key);
    }
    const body=root.createDiv("rs-rem-body"),p=this.p;
    action(tabs,"chart-no-axes-combined","분석실",()=>this.go(()=>p.openInsights()),"분석실");
    if(this.page==="new"){
      const grid=body.createDiv("rs-rem-grid");
      for(const id of forms){
        const t=p.kind(id);
        action(grid,t.icon,t.name,()=>this.go(()=>p.edit(p.capture("",id))),t.name);
      }
      const tools=strip(body);
      action(tools,"blocks","분야 도구 모음",()=>this.go(()=>require("./lab-tool-view").openTools(p)),"도구");
      action(tools,"target","활동 목표",()=>this.go(()=>p.openGoals()),"활동 목표");
      body.createEl("small",{text:"건강 기록은 일반 Markdown 파일입니다. 볼트의 공유·동기화 범위를 확인하세요."});
      return;
    }
    try{this.state=read(this.app);}catch(e){body.createEl("p",{text:e.message});return;}
    const s=this.state,now=Date.now(),events=agenda(s,now);
    this.signature=signature(events);
    if(this.page==="today"){
      const bar=strip(body);
      bar.createEl("strong",{text:localDay()});
      action(bar,"timer","활동 타이머",()=>this.go(()=>p.openTimer()),"타이머");
      action(bar,"target","활동 목표",()=>this.go(()=>p.openGoals()),"목표");
      if(!events.length)body.createEl("p",{text:"오늘 예정된 알림이 없습니다."});
      for(const e of events){
        const {rule:r,status:key}=e;
        const item=body.createDiv("rs-rem-item");
        item.dataset.state=key;
        const line=strip(item);
        line.createEl("strong",{text:displayTime(e.time)});
        line.createEl("b",{text:r.name});
        line.createEl("small",{text:status[key]});
        const later=s.marks[e.key];
        item.createEl("small",{text:[p.kind(r.type).name,e.date!==localDay()?e.date:"",
          later?new Date(later).toLocaleString():""].filter(Boolean).join(" · ")});
        const buttons=strip(item);
        if(key==="due"){
          action(buttons,"check","알림만 확인",()=>this.commit(s=>mark(s,e.key)),"확인").addClass("mod-cta");
          action(buttons,"alarm-clock","10분 미루기",()=>this.commit(s=>mark(s,e.key,10)),"10분");
        }
        action(buttons,"pen-line","새 기록",()=>this.go(()=>{
          const draft=p.capture("",r.type);
          if(isDose(r.type)){
            if(e.date===localDay())draft.fields.scheduled=e.time;
          }else draft.title=r.name;
          p.edit(draft);
        }),"기록");
        if(["routine","skill-session","workout","running"].includes(r.type))
          action(buttons,"timer","활동 타이머",()=>this.go(()=>p.openTimer({title:r.name,type:r.type,tags:["area/"+p.kind(r.type).group]})));
      }
      if(events.some(e=>isDose(e.rule.type)))body.createEl("small",{text:"확인은 알림만 닫습니다. 복약·주사 여부는 별도로 기록하세요."});
    }else{
      const bar=strip(body);
      const sound=s.chime?"알림음 켜짐":"알림음 꺼짐";
      const btn=action(bar,s.chime?"volume-2":"volume-x",sound,()=>{
        if(this.commit(s=>update(s,{chime:!s.chime}))&&!s.chime)chime();
      },sound);
      btn.ariaPressed=String(s.chime);
      for(const r of s.rules){
        const item=body.createDiv("rs-rem-item");
        const line=strip(item);
        line.createEl("b",{text:r.name});
        action(line,r.enabled?"pause":"play",r.enabled?"알림 일시 정지":"알림 재개",
          ()=>this.commit(s=>update(s,{rules:s.rules.map(t=>t===r?{...r,enabled:!r.enabled}:t)})));
        action(line,"pencil","알림 수정",()=>this.editor(r));
        action(line,"trash-2","삭제",()=>{
          line.empty();
          line.createSpan({text:r.name});
          action(line,"x","취소",()=>this.draw(),"취소");
          action(line,"trash-2","삭제",()=>this.commit(s=>update(s,{rules:s.rules.filter(t=>t!==r)})),"삭제").addClass("mod-warning");
        });
        item.createEl("small",{text:[r.enabled?"":"일시 정지",p.kind(r.type).name,displayTimes(r.times),
          r.weekdays.map(i=>days[i]).join(" "),r.start+(r.end?" ~ "+r.end:"")].filter(Boolean).join(" · ")});
      }
    }
    const foot=strip(root,"rs-foot");
    action(foot,"bell-plus","알림 추가",()=>this.editor(),"알림 추가");
    body.createEl("small",{text:"이 기기에서 Obsidian 실행 중에만 표시됩니다. 절전·종료 중 놓칠 수 있으며 의료용 알람이 아닙니다."});
  }
  editor(prev,seed={}){
    if(!this.state)return;
    this.editing=true;
    const root=this.contentEl,p=this.p;
    root.empty();
    const type=choice(root,"대상 양식",Object.fromEntries(forms.map(id=>[id,p.kind(id).name])),prev?.type||seed.type||"routine");
    const name=field(root,{type:"text",label:"알림 이름",placeholder:"예: 아침 루틴"},prev?.name||"");
    name.maxLength=80;
    const suggested=new Date(Date.now()+10*60000);
    const times=field(root,{type:"text",label:"알림 시각",placeholder:displayTimes(["08:00","20:00"])},
      prev?displayTimes(prev.times):displayTime(seed.time||suggested.toTimeString().slice(0,5)));
    const cycle=choice(root,"반복",{"once":"한 번","daily":"매일","weekly":"요일 선택"},prev?.weekdays.length===7?"daily":prev?.weekdays.length?"weekly":"once");
    const week=strip(root,"rs-rem-week");
    const selected=new Set(prev?.weekdays||[]);
    for(const day of [1,2,3,4,5,6,0]){
      const btn=action(week,"calendar",days[day],()=>{
        if(selected.has(day))selected.delete(day);else selected.add(day);
        btn.ariaPressed=String(selected.has(day));
      },days[day]);
      btn.ariaPressed=String(selected.has(day));
    }
    const dates=root.createDiv("rs-kit-pair");
    const start=field(dates,{type:"date",label:"시작일"},prev?.start||seed.start||(seed.time?localDay():localDay(0,suggested)));
    const end=field(dates,{type:"date",label:"종료일(선택)"},prev?.end||"");
    cycle.onchange=()=>{week.hidden=cycle.value!=="weekly";end.parentElement.hidden=cycle.value==="once";};
    cycle.onchange();
    root.createEl("small",{text:"기기 현지 시각 · 여러 시각은 쉼표로 구분합니다. 알림 이름은 이 기기에 평문으로 저장됩니다."});
    const foot=footer(root);
    action(foot,"x","취소",()=>this.draw(),"취소");
    action(foot,"check","저장",()=>this.commit(s=>{
      const weekdays=cycle.value==="daily"?[1,2,3,4,5,6,0]:cycle.value==="weekly"?[...selected]:[];
      if(!prev&&s.rules.length>=100)throw Error("알림은 최대 100개입니다.");
      if(!name.value.trim()||!start.value||cycle.value==="weekly"&&!weekdays.length||
         cycle.value!=="once"&&end.value&&end.value<start.value)throw Error("이름, 날짜와 반복 요일을 확인하세요.");
      const rule={id:prev?.id||crypto.randomUUID(),type:type.value,name:name.value.trim(),times:parseTimes(times.value),
        start:start.value,end:cycle.value==="once"?"":end.value,weekdays,enabled:prev?.enabled??true};
      if(!Array.from({length:7},(_,i)=>localDay(i,rule.start+"T12:00:00")).some(day=>applies(rule,day)))
        throw Error("기간 안에 선택한 요일이 없습니다.");
      return update(s,{rules:prev?s.rules.map(t=>t===prev?rule:t):[rule,...s.rules]});
    }),"저장").addClass("mod-cta");
    name.focus();
  }
}
const signature=events=>JSON.stringify(events);
function registerReminders(p){
  let state,readFailed=false,seen=new Set();
  const bar=p.addStatusBarItem();
  bar.hidden=true;
  const badge=action(bar,"bell",title,()=>p.openReminders());
  const count=badge.createSpan();
  p.openReminders=(page="today",seed)=>{
    if(!p.stopped&&!p.reminderDialog)(p.reminderDialog=new Center(p,page,seed)).open();
  };
  p.signal=(text,open=()=>p.openReminders())=>{
    if(state?.chime)chime();
    const fragment=document.createDocumentFragment();
    action(fragment.appendChild(document.createElement("div")),"bell",text,open,text);
    new Notice(fragment,15000);
  };
  p.checkReminders=()=>{
    try{state=read(p.app);readFailed=false;}
    catch(e){
      // A transient read failure is not an empty agenda. Keep the last badge and dedupe keys.
      if(!readFailed)new Notice(e.message);
      readFailed=true;
      return;
    }
    const events=agenda(state);
    const due=events.filter(e=>e.status==="due");
    bar.hidden=!due.length;
    count.setText(String(due.length));
    if(due.some(e=>!seen.has(e.key)))p.signal("확인할 알림 "+due.length);
    seen=new Set(due.map(e=>e.key));
    const dialog=p.reminderDialog;
    if(dialog?.page==="today"&&!dialog.editing&&dialog.signature!==signature(events))dialog.draw();
  };
  p.addCommand({id:"reminders",name:title,callback:()=>p.openReminders()});
  p.addCommand({id:"wellness",name:"운동·건강·성장 기록",callback:()=>p.openReminders("new")});
  p.register(()=>p.reminderDialog?.close());
  p.checkReminders();
  p.registerInterval(window.setInterval(p.checkReminders,15000));
}
module.exports={registerReminders};
