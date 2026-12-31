const {Modal,Notice}=require("obsidian");
const {action,strip}=require("./ui");
const {current}=require("./links");
const {briefing,reportText,insights,parameters}=require("./workbench");

class Workbench extends Modal {
  constructor(edit,type){
    super(edit.app);
    this.edit=edit;
    this.type=type;
  }
  onOpen(){
    const {edit,type,contentEl:root}=this;
    const {p}=edit;
    const row=edit.collect(),brief=briefing(type,row,p.byId);
    this.setTitle(brief.name);
    this.modalEl.addClass("rs-dialog","rs-workbench");
    const bar=strip(root,"rs-check-heading");
    bar.createEl("strong",{text:row.title||type.name});
    if(row.path)action(bar,"panels-top-left","저장본으로 분야 작업대 열기",async()=>{
      await p.reload();
      if(!root.isConnected || p.stopped)return;
      const seed=p.rows.find(r=>r.path===row.path);
      if(!seed || seed.raw!==row.raw || seed.type!==type.id)return new Notice("저장된 원본이 달라졌습니다. 최신 기록을 확인하세요.");
      require("./lab-view").openLab(p,p.rows,seed);
    });
    action(bar,"copy","검토 내용 복사",async()=>{
      try {
        await navigator.clipboard.writeText(reportText(row.title,brief,result.textContent));
        new Notice("검토 내용을 복사했습니다.");
      } catch {new Notice("클립보드에 접근하지 못했습니다.");}
    });
    let input;
    if(Object.hasOwn(parameters,type.id)){
      const [name,initial]=parameters[type.id];
      const label=root.createEl("label",{cls:"rs-calc"});
      label.createSpan({text:name});
      input=label.createEl("input",{attr:{type:"number",min:"1",max:"1000000000",step:"1",inputmode:"numeric","aria-label":name}});
      input.value=initial??"";
      input.oninput=calculate;
    }
    const result=root.createDiv({cls:"rs-insight",attr:{role:"status"}});
    function calculate(){
      result.setText(insights(type.id,brief.values,input?.value));
      result.hidden=!result.textContent;
    }
    calculate();
    const list=root.createDiv("rs-check-list");
    for(const {key,label,value} of brief.items){
      const btn=list.createEl("button",{cls:"rs-check-field",attr:{type:"button","aria-label":label+" 편집"}});
      btn.createSpan({text:label});
      btn.createEl("strong",{text:value.trim()||"작성하기"});
      if(!value.trim())btn.addClass("is-blank");
      btn.onclick=()=>{
        const field=edit.inputs.find(([k])=>k===key)?.[1];
        if(!field?.isConnected)return;
        this.close();
        const section=field.closest("details");
        if(section)section.open=true;
        requestAnimationFrame(()=>{field.focus();field.scrollIntoView({block:"center"});});
      };
    }
    root.createDiv({cls:"rs-reflect",text:brief.question});
    if(!brief.target)return;
    const group=root.createDiv("rs-handoff");
    group.createEl("strong",{text:"다음 기록 · "+brief.target.name});
    group.createEl("small",{text:row.path?"원본 링크를 포함한 새 초안":"원본 저장 전 · 링크 없는 새 초안"});
    const selected=brief.handoff.map(item=>{
      const label=group.createEl("label");
      const toggle=label.createEl("input",{attr:{type:"checkbox"}});
      toggle.checked=true;
      label.createSpan({text:item.from+" → "+item.label});
      return [item,toggle];
    });
    const create=action(group,"file-plus-2","후속 초안 만들기",async()=>{
      if(create.disabled || !edit.contentEl.isConnected)return;
      create.disabled=true;
      try {
        const file=current(p.app.vault,row.path);
        if(row.path && (!file || (await p.store.read(file))?.raw!==row.raw || file.path!==row.path))
          throw Error("원본이 바뀌었습니다. 최신 기록을 확인하세요.");
        if(p.stopped || !root.isConnected || !edit.contentEl.isConnected)return;
        if(p.byId.get(brief.target.id)!==brief.target)throw Error("양식이 변경됐습니다. 도구를 다시 여세요.");
        const draft=p.capture("",brief.target.id);
        draft.title=[row.title,brief.target.name].filter(Boolean).join(" · ");
        for(const [item,toggle] of selected)if(toggle.checked)draft.fields[item.key]=item.value;
        this.close();
        if(file)p.editLinked(draft,file);
        else p.edit(draft,true);
      } catch(e){new Notice(e.message);}
      finally {create.disabled=false;}
    },"후속 초안 만들기");
    create.addClass("mod-cta");
  }
}
module.exports={Workbench};
