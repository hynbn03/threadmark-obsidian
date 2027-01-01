"use strict";
const {Modal,Notice,MarkdownRenderChild}=require("obsidian");
const {action,choice,strip,footer}=require("./ui");
const {localDay}=require("./model");
const {bounds,initial}=require("./stats");
const {attach}=require("./links");
const {taskTitle,taskMetadata}=require("./planner-model");
const {active}=require("./planner");
const {format,copyText}=require("./stats-render");
const {timerTypes,timerFields,focusRemaining}=require("./activity");
const {now,elapsed,validTimer,transition,seconds,trimEnd,manual,alreadyLogged,collect,goalKinds,goalPeriods,goalPatch,progress}=require("./activity");
const key="record-studio.timer.v1";
const clock=s=>new Date(s*1000).toTimeString().slice(0,5);
const amount=s=>format({source:"time"},s/60);
function control(root,title){
  const label=root.createEl("label",{cls:"rs-field"});
  label.createSpan({text:title});
  return label;
}
function input(root,label,value="",type="text"){
  return control(root,label).createEl("input",{value,attr:{type,"aria-label":label,autocomplete:"off",maxlength:300}});
}
function tagsOf(seed,planner){
  const tags=seed.tags||taskMetadata(planner,seed)?.match(/#(?:area|topic)\/[^\s#\uFFFC]+/gu)?.map(t=>t.slice(1))||[];
  const find=k=>tags.find(t=>t.startsWith(k))?.slice(k.length)||"";
  return {area:find("area/"),topic:find("topic/")};
}
function suggest(el,p,kind){
  const names=new Set();
  for(const goal of p.prefs.goals||[])if(goal.kind===kind)names.add(goal.value);
  for(const r of p.rows){
    const v=tagsOf(r)[kind];
    if(v)names.add(v);
    if(names.size>=100)break;
  }
  const list=el.parentElement.createEl("datalist");
  list.id="rs-"+crypto.randomUUID();el.setAttribute("list",list.id);
  for(const value of names)list.createEl("option",{value});
}
function confirm(parent,label,run){
  const m=new Modal(parent.app);
  m.setTitle(label);
  const foot=strip(m.contentEl);
  action(foot,"x","취소",()=>m.close(),"취소");
  action(foot,"trash-2","삭제",()=>{m.close();if(parent.contentEl.isConnected)run();},"삭제").addClass("mod-warning");
  m.open();
}
function assertCurrent(p){
  const current=p.app.loadLocalStorage(key);
  if(JSON.stringify(current??null)!==JSON.stringify(p.timerState))throw Error("다른 창에서 타이머를 변경했습니다. 기록실을 다시 열어 주세요.");
}
function saveState(p,next){
  assertCurrent(p);
  if(next&&!validTimer(next))throw Error("활동명과 분류를 확인하세요. 분류와 주제는 공백 없이 입력하세요.");
  p.app.saveLocalStorage(key,next);
  // Retry the read only: the write may have succeeded even if verification was interrupted.
  let stored;
  try{stored=p.app.loadLocalStorage(key);}catch{stored=p.app.loadLocalStorage(key);}
  if(JSON.stringify(stored??null)!==JSON.stringify(next))throw Error("타이머 상태 저장 실패");
  p.timerState=next;
  p.syncClock(false);
}
async function log(p,t){
  await p.reload();
  p.ensureWritable();
  assertCurrent(p);
  if(!p.ready||p.failed||!validTimer(t)||!t.spans.length||t.started!==null)throw Error("저장할 활동 시간을 확인하세요.");
  if(alreadyLogged(p.rows,t))return;
  const start=t.spans[0][0],day=localDay(0,start*1000);
  let row=p.capture("",t.logType||"daily-log");
  row.title=t.title;
  row.tags=["activity",...["area","topic"].filter(k=>t[k]).map(k=>k+"/"+t[k])];
  row.fields={day,$when:day,$time:clock(start),...timerFields(t,amount(seconds(t))),
    $activity:JSON.stringify({v:1,id:t.id,spans:t.spans})};
  row.body=t.spans.map(([a,b])=>localDay(0,a*1000)+" "+elapsedLocal(a)+" – "+
    localDay(0,b*1000)+" "+elapsedLocal(b)+" · "+amount(b-a)).join("\n");
  const file=t.path&&p.app.vault.getAbstractFileByPath(t.path);
  if(file?.extension&&file.stat.ctime===t.ctime)row=attach(row,file);
  await p.write(row,false,()=>assertCurrent(p));
}
function elapsedLocal(ts){return new Date(ts*1000).toTimeString().slice(0,8);}
class Timer extends Modal{
  constructor(p,seed={}){
    super(p.app);this.p=p;this.seed=seed;
  }
  onOpen(){
    this.modalEl.addClass("rs-dialog","rs-activity");
    this.setTitle("활동 타이머");
    this.draw();
  }
  onClose(){
    this.p.timerModal=null;
    this.contentEl.empty();
  }
  draw(){
    const {p,contentEl:root}=this,t=p.timerState;
    root.empty();
    this.readout=root.createDiv("rs-time-readout");
    this.readout.setText(elapsed(t?seconds(t):0));
    this.readout.hidden=!!this.manual;
    let adjust;
    if(t){
      root.createDiv({cls:"rs-time-state",text:t.started===null?"일시 정지":"측정 중"});
      if(t.focus){
        this.remaining=root.createDiv("rs-time-state");
        p.syncClock(false);
      }
      root.createEl("h3",{text:t.title});
      const start=t.spans[0]?.[0]??t.started;
      root.createEl("small",{text:[t.area,t.topic,t.logType&&p.kind(t.logType).name,start&&localDay(0,start*1000)+" "+clock(start)].filter(Boolean).join(" · ")});
      if(t.started&&now()-t.started>12*3600)root.createEl("p",{cls:"rs-issue",text:"12시간 이상 경과했습니다. 저장 전 시간을 확인하세요."});
      if(t.started===null&&seconds(t)>60){
        const box=root.createEl("details");
        box.createEl("summary",{text:"시간 보정"});
        adjust=input(box,"저장 시 끝에서 제외할 시간(분)",String(t.pendingTrim||0),"number");
        adjust.min="0";adjust.max=String(Math.floor((seconds(t)-1)/60));
        const preview=box.createEl("small");
        adjust.oninput=()=>{
          try{preview.setText(amount(seconds(trimEnd(t,adjust.valueAsNumber))));}
          catch(e){preview.setText(e.message);}
        };
        if(t.pendingTrim){box.open=true;adjust.oninput();}
      }
    }else{
      const seed=this.seed;
      const name=input(root,"활동명",seed.summary?taskTitle(seed):seed.title||"");
      const pair=root.createDiv("rs-kit-pair");
      const tags=tagsOf(seed,active(this.p));
      const skill=seed.fields?.skill;
      if(!tags.topic&&skill&&["skill-goal","skill-session"].includes(seed.type)&&!/[,#\s]/.test(skill))tags.topic=skill;
      const area=input(pair,"분류",tags.area),topic=input(pair,"주제",tags.topic);
      suggest(area,p,"area");suggest(topic,p,"topic");
      const target=choice(control(root,"저장 양식"),"저장 양식",
        Object.fromEntries(timerTypes.map(id=>[id,p.kind(id).name])),
        this.logType||(seed.type==="skill-goal"?"skill-session":seed.type));
      target.onchange=()=>{this.logType=target.value;};
      this.values=()=>({title:name.value.trim(),area:area.value.trim().replace(/^#?(area\/)?/,""),
        topic:topic.value.trim().replace(/^#?(topic\/)?/,""),logType:target.value});
      if(!this.manual){
        const focus=input(root,"목표 알림(분, 선택)",this.focusDraft||"","number");
        focus.min="1";focus.max="1440";
        const presets=strip(root,"rs-activity-presets");
        const refresh=()=>{
          this.focusDraft=focus.value;
          for(const b of presets.children)b.ariaPressed=String(b.dataset.focus===focus.value);
        };
        focus.oninput=refresh;
        for(const minutes of ["","5","25","50"]){
          const label=minutes?minutes+" min":"끄기";
          action(presets,"timer",label,()=>{focus.value=minutes;refresh();},label).dataset.focus=minutes;
        }
        refresh();
        this.focusMinutes=()=>{
          if(!focus.validity.valid)throw Error("목표는 1~1440분으로 입력하세요.");
          return focus.valueAsNumber;
        };
      }else{
        const from=now()-1800;
        const prior=this.manualDraft;
        const day=input(root,"날짜",prior?.day??localDay(0,from*1000),"date");
        const a=root.createDiv("rs-kit-pair");
        const planner=active(p);
        const {clockField,readClock}=require("./clock");
        const time=clockField(a,"시작 시각",prior?.time??clock(from),this,{optional:false});
        time.dataset.clock="start";
        const length=input(a,"소요 시간(분)",prior?.minutes??"30","number");
        length.min="1";length.max="1440";
        const choices=strip(root,"rs-activity-presets");
        const presets=planner?.settings?.durationPresets??[15,30,60];
        for(const minutes of presets){
          const caption=amount(minutes*60);
          const b=action(choices,"clock-3",caption,()=>{length.value=String(minutes);length.oninput();},caption);
          b.dataset.minutes=String(minutes);
        }
        length.oninput=()=>{
          for(const b of choices.children)b.ariaPressed=String(length.value===b.dataset.minutes);
        };
        length.oninput();
        this.range=()=>manual(day.value,readClock(time.value),Number(length.value));
        this.readDraft=()=>({day:day.value,time:time.value,minutes:length.value});
      }
      name.focus();
    }
    const foot=footer(root);
    const handle=async fn=>{
      try{await fn();}catch(e){new Notice(e.message);}
    };
    const save=async state=>{
      if(p.savingTimer)return;
      p.savingTimer=true;
      for(const b of foot.querySelectorAll("button"))b.disabled=true;
      try{
        await log(p,state);
        if(t)saveState(p,null);
        this.close();
        new Notice("활동 저장"+" · "+amount(seconds(state)));
      }catch(error){
        if(p.timerState&&root.isConnected)this.draw();
        throw error;
      }finally{
        p.savingTimer=false;
        for(const b of foot.querySelectorAll("button"))b.disabled=false;
      }
    };
    if(t){
      action(foot,"trash-2","활동 폐기",()=>confirm(this,"측정한 시간을 버릴까요?",()=>handle(()=>{
        saveState(p,null);this.close();
      })));
      const paused=t.started===null;
      const label=paused?"계속":"일시 정지";
      const toggle=action(foot,paused?"play":"pause",label,()=>handle(()=>{
        saveState(p,transition(p.timerState,paused?"resume":"pause"));this.draw();
      }),label);
      // A file may already exist if the device failed to clear the last checkpoint.
      let committed=false;
      if(paused&&t.spans.length&&p.ready&&!p.failed){
        try{committed=alreadyLogged(p.rows,trimEnd(t,t.pendingTrim||0));}
        catch{/* The save path rechecks conflicting copies against freshly loaded records. */}
      }
      if(committed){
        toggle.disabled=true;
        if(adjust)adjust.disabled=true;
        root.createEl("p",{cls:"rs-issue",text:"기록은 저장되었습니다. 다시 저장하면 타이머만 종료합니다."});
      }else if(paused&&t.spans.length>=1000){
        toggle.disabled=true;
        root.createEl("p",{cls:"rs-issue",text:"구간 한도입니다. 저장한 뒤 새 활동을 시작하세요."});
      }
      action(foot,"square","종료하고 저장",()=>handle(async()=>{
        const current=p.timerState,minutes=adjust?adjust.valueAsNumber:0;
        const stopped=paused?trimEnd(current,minutes):transition(current,"pause");
        if(!seconds(stopped))throw Error("1초 이상 측정하세요.");
        if(!paused)saveState(p,stopped);
        else if(minutes!==(current.pendingTrim||0)){
          // Save the correction separately, never destructively trim measured spans.
          const {pendingTrim,...measured}=current;
          saveState(p,minutes?{...measured,pendingTrim:minutes}:measured);
        }
        await save(stopped);
      }),"종료하고 저장").addClass("mod-cta");
    }else{
      const mode=this.manual?"타이머":"직접 입력";
      action(foot,this.manual?"timer":"pencil",mode,()=>{
        const v=this.values();
        if(this.manual)this.manualDraft=this.readDraft();
        this.seed={...this.seed,...v,summary:null,tags:["area/"+v.area,"topic/"+v.topic]};
        this.manual=!this.manual;this.draw();
      },mode);
      const label=this.manual?"활동 저장":"시작";
      action(foot,this.manual?"check":"play",label,()=>handle(async()=>{
        const path=this.seed.path||"";
        const f=path&&p.app.vault.getAbstractFileByPath(path);
        const state={id:crypto.randomUUID(),...this.values(),path,ctime:f?.stat?.ctime||0,
          started:this.manual?null:now(),spans:this.manual?this.range():[]};
        if(!this.manual&&this.focusDraft)state.focus=this.focusMinutes();
        if(!validTimer(state))throw Error("활동명과 분류를 확인하세요. 분류와 주제는 공백 없이 입력하세요.");
        if(this.manual)return save(state);
        p.ensureWritable();
        saveState(p,state);this.close();
      }),label).addClass("mod-cta");
    }
  }
}

function goalQuery(g){
  return {...initial("time"),metric:"actual",period:g.period,group:g.kind==="all"?"area":"title",
    focus:{kind:g.kind,value:g.value}};
}
const goalCode=id=>["\x60\x60\x60threadmark-goals",id,"\x60\x60\x60"].join("\n");
function goalReview(p){
  const goals=p.prefs.goals||[];
  if(!goals.length||!p.ready||p.failed)throw Error("먼저 목표와 기록을 확인하세요.");
  const {entries,invalid}=collect(p.rows);
  if(invalid)throw Error("중복되거나 읽을 수 없는 활동 제외");
  const today=localDay();
  const row=p.capture("","daily-log");
  row.title="목표 회고"+" · "+today;
  row.fields.day=today;
  row.tags=["activity/review"];
  const cell=s=>s.replace(/([\\|[\]<>*_#~!^])/g,"\\$1");
  const line=values=>"| "+values.map(cell).join(" | ")+" |";
  const lines=[line(["활동 목표","기간","실제 활동","남은 시간","달성률","지난 기간"]),"| --- | --- | ---: | ---: | ---: | ---: |"];
  for(const goal of goals){
    const q=goalQuery(goal);
    const [from,to]=bounds(q,today);
    const current=progress(entries,goal,from,to);
    const last=progress(entries,goal,...bounds(q,localDay(-1,from+"T12:00:00")));
    lines.push(line([goalKinds[goal.kind]+" "+goal.value+" · "+amount(current.target),from+" ~ "+to,
      amount(current.actual),amount(current.remaining),current.percent+"%",amount(last.actual)]));
  }
  row.body=lines.join("\n")+"\n\n## "+"계속할 점"+"\n\n\n## "+"다음에 바꿀 점"+"\n";
  return row;
}
function dashboard(root,p,id,host){
  root.empty();
  if(p.failed||!p.ready){root.createEl("p",{text:"기록 불러오는 중"});return;}
  const {entries,invalid}=collect(p.rows);
  if(invalid)root.createEl("p",{cls:"rs-issue",text:"중복되거나 읽을 수 없는 활동 제외"+" · "+invalid});
  const goals=(p.prefs.goals||[]).filter(g=>id==="all"||g.id===id);
  if(!goals.length)root.createEl("p",{text:"등록한 목표가 없습니다."});
  for(const g of goals){
    const line=root.createDiv("rs-goal-row");
    const bar=strip(line,"rs-goal-bar");
    const title=g.value||goalKinds.all;
    bar.createEl("strong",{text:title});
    bar.createEl("small",{text:goalPeriods[g.period]+" · "+goalKinds[g.kind]});
    const q=goalQuery(g);
    const [from,to]=bounds(q);
    const last=localDay(-1,from+"T12:00:00");
    const previous=progress(entries,g,...bounds(q,last));
    const {actual,target,remaining,percent}=progress(entries,g,from,to);
    const value=strip(line,"rs-goal-bar");
    value.createEl("span",{text:amount(actual)+" / "+amount(target)});
    value.createEl("strong",{text:percent+"%"});
    const meter=line.createEl("progress",{attr:{max:"100","aria-label":title}});
    meter.value=Math.min(100,percent);
    const bottom=strip(line,"rs-goal-bar");
    bottom.createEl("small",{text:(remaining?"남은 시간"+" "+amount(remaining):"목표 달성")+" · "+"지난 기간"+" "+amount(previous.actual)});
    action(bottom,"timer","활동 타이머",()=>{
      host?.close();
      p.openTimer({title:g.kind==="title"?g.value:"",tags:["area","topic"].includes(g.kind)?[g.kind+"/"+g.value]:[]});
    });
    action(bottom,"chart-column","실제 활동 보기",()=>{host?.close();p.openStats(q);});
    if(host){
      action(bottom,"code-xml","목표 삽입 코드 복사",()=>copyText(root,goalCode(g.id)));
      action(bottom,"pencil","목표 수정",()=>host.edit(g));
    }
  }
}
class Goals extends Modal{
  constructor(p){super(p.app);this.p=p;}
  onOpen(){
    this.modalEl.addClass("rs-dialog","rs-activity");
    this.p.desks.add(this);
    this.list();
    void this.p.reload();
  }
  onClose(){this.p.desks.delete(this);this.contentEl.empty();}
  refresh(){if(this.host?.isConnected)dashboard(this.host,this.p,"all",this);}
  list(){
    this.setTitle("활동 목표");
    const root=this.contentEl;
    root.empty();
    this.host=root.createDiv("rs-goal-list");
    this.refresh();
    const foot=footer(root);
    action(foot,"code-xml","모든 목표 삽입 코드 복사",()=>copyText(root,goalCode("all")));
    action(foot,"file-pen-line","목표 회고",()=>{
      try{const row=goalReview(this.p);this.close();this.p.edit(row,true);}
      catch(e){new Notice(e.message);}
    },"목표 회고").disabled=!this.p.prefs.goals?.length;
    action(foot,"plus","목표 추가",()=>this.edit(),"목표 추가").addClass("mod-cta");
  }
  edit(g){
    this.setTitle(g?"목표 수정":"목표 추가");
    const root=this.contentEl;
    root.empty();
    const row=root.createDiv("rs-kit-pair");
    const period=choice(control(row,"반복"),"반복",goalPeriods,g?.period||"week");
    const kind=choice(control(row,"기준"),"기준",goalKinds,g?.kind||"area");
    const box=root.createDiv();
    let value;
    const keys={};
    kind.onchange=()=>{
      box.empty();
      const k=kind.value;
      value=input(box,goalKinds[k],keys[k]??(g?.kind===k?g.value:""));
      box.hidden=k==="all";
      value.oninput=()=>{keys[k]=value.value;};
      if(k==="area"||k==="topic")suggest(value,this.p,k);
    };
    kind.onchange();
    const minutes=input(root,"목표 시간(분)",String(g?.minutes||300),"number");
    minutes.min="1";
    const hint=root.createEl("small");
    minutes.oninput=()=>{hint.setText(minutes.valueAsNumber>0?amount(minutes.valueAsNumber*60):"");};
    minutes.oninput();
    const foot=footer(root);
    const commit=async next=>{
      if(this.pending)return;
      this.pending=true;
      const ok=await this.p.updateFromControl(prefs=>goalPatch(prefs,g,next));
      this.pending=false;
      if(ok&&root.isConnected)this.list();
    };
    action(foot,"arrow-left","목록",()=>this.list());
    if(g)action(foot,"trash-2","목표 삭제",()=>confirm(this,"목표를 삭제할까요?",()=>commit(null)));
    action(foot,"check","목표 저장",()=>commit({id:g?.id||crypto.randomUUID(),period:period.value,kind:kind.value,
      value:kind.value==="all"?"":value.value.trim().replace(kind.value==="title"?/^(?!)/:new RegExp("^#?(?:"+kind.value+"/)?"),""),
      minutes:Number(minutes.value)}),"목표 저장").addClass("mod-cta");
  }
}
class GoalWidget extends MarkdownRenderChild{
  constructor(el,p,id){super(el);this.p=p;this.id=id;}
  onload(){
    this.containerEl.addClass("rs-view","rs-goal-list");this.q={source:"time"};
    this.p.views.add(this);this.draw();void this.p.reload();
  }
  draw(){dashboard(this.containerEl,this.p,this.id);}
  onunload(){this.p.views.delete(this);this.containerEl.empty();}
}
function registerActivity(p){
  try{p.timerState=p.app.loadLocalStorage(key)??null;}
  catch{p.timerState=null;p.timerError=true;}
  const status=p.addStatusBarItem();
  const btn=action(status,"timer","활동 타이머",()=>p.openTimer());
  const text=btn.createSpan();
  let alertFailure;
  p.syncClock=(notify=true)=>{
    const t=p.timerState;
    status.hidden=!t;
    if(t){
      const duration=elapsed(seconds(t));
      const left=focusRemaining(t);
      if(left!==null){
        p.timerModal?.remaining?.setText(left?"남은 시간 "+elapsed(left):"목표 도달");
        if(notify&&!left&&!t.alerted&&!p.savingTimer){
          try{saveState(p,{...t,alerted:true});}
          catch(e){
            if(alertFailure!==t.id)new Notice(e.message);
            alertFailure=t.id;
          }
          if(p.timerState?.alerted)p.signal("집중 목표에 도달했습니다.",()=>p.openTimer());
        }
      }
      text.setText((t.started===null?"일시 정지"+" · ":"")+duration);
      btn.title=t.title+" · "+duration+(left!==null?" / "+elapsed(t.focus*60):"");
      p.timerModal?.readout?.setText(duration);
    }
  };
  p.openTimer=seed=>{
    if(p.savingTimer||p.timerModal)return;
    if(p.timerError){
      if(p.invalidTimer===undefined)return new Notice("이 기기의 타이머 정보를 확인하세요.");
      const m=p.timerModal=new Modal(p.app);
      m.onClose=()=>{p.timerModal=null;};
      m.setTitle("타이머 상태 복구");
      m.contentEl.createEl("p",{text:"읽을 수 없는 타이머를 이 기기에 백업하고 초기화합니다. 저장한 활동은 유지됩니다."});
      const bar=strip(m.contentEl);
      action(bar,"x","취소",()=>m.close(),"취소");
      action(bar,"archive","백업 후 초기화",()=>{
        try{
          p.ensureWritable();
          const before=JSON.stringify(p.invalidTimer);
          const check=()=>{
            if(JSON.stringify(p.app.loadLocalStorage(key))!==before)
              throw Error("다른 창에서 타이머를 변경했습니다. 기록실을 다시 열어 주세요.");
          };
          check();
          const backup=key+".backup."+crypto.randomUUID();
          p.app.saveLocalStorage(backup,p.invalidTimer);
          if(JSON.stringify(p.app.loadLocalStorage(backup))!==before)throw Error("타이머 상태 저장 실패");
          check();
          p.app.saveLocalStorage(key,null);
          if(p.app.loadLocalStorage(key)!=null)throw Error("타이머 상태 저장 실패");
          p.timerError=false;
          delete p.invalidTimer;
          m.close();
          p.openTimer(seed);
        }catch(error){new Notice(error.message);}
      },"백업 후 초기화");
      m.open();
      return m;
    }
    const modal=p.timerModal=new Timer(p,seed);
    modal.open();
    return modal;
  };
  p.openGoals=()=>new Goals(p).open();
  if(p.timerState!==null&&!validTimer(p.timerState)){
    p.invalidTimer=p.timerState;
    p.timerError=true;p.timerState=null;
    new Notice("이 기기의 타이머 정보를 확인하세요.");
  }
  p.syncClock();
  p.registerInterval(window.setInterval(()=>{if(p.timerState)p.syncClock();},1000));
  p.register(()=>p.timerModal?.close());
  p.addCommand({id:"timer",name:"활동 타이머",callback:()=>p.openTimer()});
  p.addCommand({id:"goals",name:"활동 목표",callback:()=>p.openGoals()});
  p.addCommand({id:"activities",name:"실제 활동 보기",callback:()=>p.openStats({...initial("time"),metric:"actual"})});
  p.registerMarkdownCodeBlockProcessor("threadmark-goals",(source,el,ctx)=>ctx.addChild(new GoalWidget(el,p,source.trim())));
}
module.exports={registerActivity};
