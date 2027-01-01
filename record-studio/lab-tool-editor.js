"use strict";
const {Modal,Notice}=require("obsidian");
const {action,choice,strip,footer,savedNotice}=require("./ui");
const {blank,fields,ops,operators,noValue,dateOps,metrics,buckets,numeric,runFlow,toolPatch,fmt,lineage}=require("./lab-tools");
const {totals}=require("./lab-tool-view");

const labels=list=>Object.fromEntries(list.map(f=>[f.key,f.label]));
const subset=(names,source)=>Object.fromEntries(names.map(k=>[k,source[k]]));
function caption(parent,label){
  const box=parent.createEl("label",{cls:"rs-field"});
  box.createSpan({text:label});
  return box;
}
function select(parent,label,options,value,change,show=true){
  const el=choice(show?caption(parent,label):parent,label,options,value);
  if(!Object.hasOwn(options,value)){
    el.createEl("option",{text:"다시 선택",value});
    el.value=value;
  }
  el.onchange=()=>change(el.value);
  return el;
}
function ruleValue(r,field){
  if(dateOps.includes(r.op))return "7";
  if(field.type==="select"&&r.op==="same")return field.options[0];
  return "";
}
class ToolEditor extends Modal{
  constructor(host,tool,copy,type){
    super(host.app);
    this.host=host;
    this.p=host.p;
    this.original=copy?null:tool;
    this.draft=tool?structuredClone(tool):blank(type);
    if(!this.original){
      this.draft.id="tool-"+crypto.randomUUID();
      if(copy)this.draft.name=(tool.name.slice(0,54)+" · "+"사본").slice(0,64);
    }
    this.byType=new Map();
  }
  onOpen(){
    this.p.desks.add(this);
    this.modalEl.addClass("rs-dialog","rs-kit","rs-kit-edit");
    this.setTitle(this.original?"도구 편집":"새 도구 만들기");
    const {p,contentEl:root}=this;
    const head=root.createDiv("rs-kit-pair");
    const name=this.name=caption(head,"도구 이름").createEl("input",{attr:{type:"text",maxlength:"64",placeholder:"예: 이번 달 연습량"}});
    name.value=this.draft.name;
    name.oninput=()=>{this.draft.name=name.value;this.updateSave();};
    const types=Object.fromEntries(p.types.map(t=>[t.id,t.name]));
    select(head,"대상 양식",types,this.draft.type,type=>{
      const before=this.draft;
      this.byType.set(before.type,before);
      this.draft={...(this.byType.get(type)||blank(type)),id:before.id,name:before.name};
      this.layout();
    });
    this.body=root.createDiv("rs-kit-builder");
    this.preview=root.createDiv({cls:"rs-kit-preview",attr:{role:"status","aria-live":"polite"}});
    const foot=footer(root);
    action(foot,"x","취소",()=>this.close(),"취소");
    this.brief=foot.createEl("small",{cls:"rs-kit-brief"});
    this.save=action(foot,"check","도구 저장",()=>this.commit(),"저장 후 실행");
    this.save.addClass("mod-cta");
    this.layout();
    name.focus();
    name.select();
  }
  onClose(){
    clearTimeout(this.timer);
    this.p.desks.delete(this);
    this.contentEl.empty();
  }
  refresh(){this.evaluate();}
  updateSave(){this.save.disabled=!!this.busy||!this.valid||!this.draft.name.trim();}
  delay(){
    clearTimeout(this.timer);
    this.valid=false;this.updateSave();
    this.timer=setTimeout(()=>this.evaluate(),110);
  }
  evaluate(){
    clearTimeout(this.timer);
    const root=this.preview,t=this.draft;
    root.empty();
    try{
      const result=runFlow(t,this.p.byId.get(t.type),this.host.rows(),this.p.prefs.tools);
      totals(root,t,result);
      this.brief.setText(metrics[t.metric]+" "+fmt(result.value)+(t.metric==="filled"?"%":"")+" · "+result.matches.length+"/"+result.total);
      const list=result.matches.slice(0,3).map(m=>t.metric==="cards"?m.values[t.prompt].slice(0,80):m.row.title);
      root.createEl("small",{text:list.join(" · ")||(result.total?"조건과 일치하는 기록이 없습니다.":"기록이 없어도 저장할 수 있습니다.")});
      this.valid=true;
    }catch(e){
      this.valid=false;
      this.brief.setText(e.message);
      root.createEl("small",{text:e.message,cls:"rs-issue"});
    }
    this.updateSave();
  }
  layout(focus){
    const t=this.draft,root=this.body;
    root.empty();
    const type=this.p.byId.get(t.type);
    if(!type)return this.evaluate();
    const list=fields(type),all=labels(list);
    const nums=list.filter(f=>f.type==="number");
    const field=k=>list.find(f=>f.key===k);
    const tools=this.p.prefs.tools||[];
    const inputs=tools.filter(other=>{
      if(other.type!==t.type)return false;
      try{return !lineage(other,tools).some(step=>step.id===t.id);}
      catch{return false;}
    });
    if(inputs.length||t.input)select(root,"입력 기록",{"":"대상 양식 전체",...Object.fromEntries(inputs.map(x=>[x.id,x.name]))},t.input||"",id=>{
      if(id)t.input=id;else delete t.input;
      this.evaluate();
    });
    const toolbar=strip(root,"rs-kit-bar");
    toolbar.createEl("b",{text:"조건"});
    if(t.rules.length>1)select(toolbar,"조건 결합",{all:"모두 충족",any:"하나 이상"},t.match,v=>{t.match=v;this.evaluate();},false);
    const add=action(toolbar,"plus","조건 추가",()=>{
      const f=list.find(f=>!f.key.startsWith("@")&&!t.rules.some(r=>r.key===f.key))||list[0];
      t.rules.push({key:f.key,op:"filled",value:""});
      this.layout("rule-"+(t.rules.length-1));
    },"조건 추가");
    add.disabled=t.rules.length>=6;
    add.dataset.focus="add";
    t.rules.forEach((r,i)=>{
      const row=root.createDiv("rs-kit-rule");
      const f=field(r.key);
      const key=select(row,"조건 항목",all,r.key,v=>{
        r.key=v;r.op="filled";r.value="";this.layout("op-"+i);
      },false);
      key.dataset.focus="rule-"+i;
      if(f){
        const cmp=select(row,"비교 방식",subset(ops(f,list),operators),r.op,op=>{
          r.op=op;
          r.value=op==="below"?nums.find(n=>n.key!==r.key).key:ruleValue(r,f);
          this.layout(noValue.includes(op)?"op-"+i:"value-"+i);
        },false);
        cmp.dataset.focus="op-"+i;
        if(!noValue.includes(r.op)){
          const options=r.op==="below"?labels(nums.filter(n=>n.key!==r.key)):
            f.type==="select"&&r.op==="same"?Object.fromEntries(f.options.map(s=>[s,s])):null;
          let input;
          if(options)input=select(row,"조건값",options,r.value,v=>{r.value=v;this.evaluate();},false);
          else{
            const days=dateOps.includes(r.op);
            const kind=days||f.type==="number"?"number":f.type==="date"?"date":"text";
            input=row.createEl("input",{attr:{type:kind,"aria-label":"조건값",placeholder:days?"일수":"조건값",maxlength:"200"}});
            if(days){input.min="1";input.max="3650";}
            else if(kind==="number")input.step="any";
            input.value=r.value;
            input.oninput=()=>{r.value=input.value;this.delay();};
          }
          input.dataset.focus="value-"+i;
          input.addClass("rs-kit-value");
        }
      }
      action(row,"x","조건 삭제",()=>{t.rules.splice(i,1);this.layout("add");});
    });
    const summary=root.createDiv("rs-kit-pair");
    const available=Object.keys(metrics).filter(k=>!numeric.includes(k)||nums.length);
    select(summary,"결과 방식",subset(available,metrics),t.metric,v=>{
      t.metric=v;
      if(v==="cards"){
        t.prompt="@title";
        t.measure=list.find(f=>!f.key.startsWith("@"))?.key||"@tags";
      }else delete t.prompt;
      if(v==="count")t.measure="@title";
      else if(numeric.includes(v)&&field(t.measure)?.type!=="number")t.measure=nums[0].key;
      else if(t.measure==="@title")t.measure=list[1].key;
      this.layout("metric");
    }).dataset.focus="metric";
    if(t.metric==="cards"){
      select(summary,"질문",all,t.prompt,v=>{t.prompt=v;this.evaluate();});
      select(summary,"정답",all,t.measure,v=>{t.measure=v;this.evaluate();});
    }else if(t.metric!=="count")select(summary,"계산 항목",numeric.includes(t.metric)?labels(nums):all,t.measure,v=>{t.measure=v;this.evaluate();});
    select(summary,"묶음 기준",{"":"묶지 않음",...all},t.group,v=>{
      t.group=v;t.bucket=field(v)?.type==="date"?"month":"value";this.layout("group");
    }).dataset.focus="group";
    if(field(t.group)?.type==="date")select(summary,"기간 단위",subset(["day","week","month"],buckets),t.bucket,v=>{t.bucket=v;this.evaluate();});
    const columns=root.createEl("details",{cls:"rs-kit-options"});
    columns.createEl("summary",{text:"표시 항목과 정렬"+" · "+t.show.length});
    const options=columns.createDiv("rs-kit-pair");
    const redraw=()=>{
      options.empty();
      const selected=t.show.length<4?[...t.show,""]:t.show;
      for(const [i,k] of selected.entries()){
        const allowed=list.filter(f=>f.key!=="@title"&&(k===f.key||!t.show.includes(f.key)));
        if(!k&&!allowed.length)break;
        select(options,"표시 항목"+" "+(i+1),{"":k?"제거":"추가",...labels(allowed)},k,v=>{
          if(v)t.show[i]=v;else t.show.splice(i,1);
          redraw();this.evaluate();
          const choices=options.querySelectorAll("select");
          choices[Math.min(i,choices.length-1)]?.focus();
        });
      }
      const orderKey=t.show[0]||t.measure;
      select(options,"정렬"+" · "+(all[orderKey]||"다시 선택"),{source:"원래 순서",asc:"오름차순",desc:"내림차순"},t.order,v=>{t.order=v;this.evaluate();});
    };
    redraw();
    this.evaluate();
    if(focus)root.querySelector('[data-focus="'+focus+'"]')?.focus();
  }
  async commit(){
    if(this.busy)return;
    this.evaluate();
    if(this.save.disabled)return;
    const t=structuredClone(this.draft);
    t.name=t.name.trim();
    this.busy=true;
    this.updateSave();
    try{
      await this.p.update(prefs=>{
        const type=this.p.byId.get(t.type);
        if(!type)throw Error("양식이 변경됐습니다. 도구를 다시 여세요.");
        runFlow(t,type,[],prefs.tools);
        return toolPatch(prefs,this.original,t);
      });
      this.close();
      if(this.host.contentEl.isConnected&&!this.p.stopped){
        this.host.results(t);
        savedNotice("도구를 저장했습니다.",this.host.contentEl);
      }
    }catch(e){new Notice(e.message);}
    finally{this.busy=false;this.updateSave();}
  }
}
module.exports={ToolEditor};
