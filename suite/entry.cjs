"use strict";
const {Modal,Notice,setIcon,PluginSettingTab,Setting}=require("obsidian");
const language=require("./language.cjs");
const Base=require("threadmark:plugin");
const en=language.english,studio=THREADMARK_STUDIO;
const title=en?"Getting started":"시작 가이드";
const records="record-studio:", planner="daily-planner-custom:";
const steps=studio?[
  ["sticky-note",en?"Capture a thought":"한 줄 남기기",en?"Try “Look up the exhibition dates”. A title is enough. Save when ready.":"‘전시 일정 알아보기’처럼 제목만 적어도 됩니다. 내용은 나중에 채우세요.",records+"new"],
  ["layout-list",en?"Choose a form":"양식 고르기",en?"Try a book or a place. Fill only what matters today.":"독서나 장소를 찾아보세요. 오늘 필요한 항목부터 채우면 됩니다.",records+"pick"],
  ["library",en?"Find it again":"내 기록 찾기",en?"Search by title in Record Studio. Open a result to add a source or a date.":"기록실에서 제목을 검색하세요. 기록을 열어 출처나 날짜를 덧붙일 수 있습니다.",records+"open"],
  ["book-open",en?"Forms & syntax guide":"양식 작성법과 문법 가이드",en?"See field types, JSON pack rules, search syntax and file format.":"항목 유형, 양식 JSON 문법, 검색·연결 방법과 저장 형식을 확인하세요.",records+"guide"]
]:[
  ["calendar-days",en?"Open your day":"오늘 펼치기",en?"Check the date, then double-click an empty slot to choose a start time.":"날짜를 확인한 뒤 원하는 시간대의 빈 곳을 두 번 클릭해 보세요.",planner+"open-timeline"],
  ["plus",en?"Add a task":"빠른 추가",en?"Type “09:00-09:30 Read” and press Enter. Check the day and daily note folder first.":"‘09:00-09:30 독서’를 입력하고 Enter를 누르세요. 날짜와 데일리 노트 폴더를 먼저 확인하세요.",planner+"quick-add"],
  ["columns-3",en?"Plan the week":"주간 조정",en?"Drag your task to another day. Change the scheduled date only to keep the source in place.":"작업을 다른 날로 끌어 보세요. ‘예정일만 변경’을 고르면 원문은 그대로 둡니다.",planner+"open-week"]
];
class Tour extends Modal {
  onOpen(){
    const root=this.contentEl;
    this.setTitle(title);
    root.addClass("tm-guide");
    root.createEl("strong",{text:studio?(en?"Record Studio":"기록실"):"Threadmark Timeline"});
    for(const [icon,label,detail,id] of steps){
      const button=root.createEl("button",{attr:{type:"button"}});
      setIcon(button.createSpan(),icon);
      const text=button.createSpan();
      text.createEl("b",{text:label});
      text.createEl("small",{text:detail});
      setIcon(button.createSpan(),"chevron-right");
      button.onclick=()=>this.run(id);
    }
    const other=studio?planner+"open-timeline":records+"open";
    if(this.app.commands?.findCommand?.(other) || this.app.commands?.commands?.[other]){
      const label=studio?(en?"Open Threadmark Timeline":"타임라인 열기"):(en?"Open Record Studio":"기록실 열기");
      const jump=root.createEl("a",{text:label,attr:{href:"#"}});
      jump.onclick=e=>{e.preventDefault();this.run(other);};
    }
  }
  run(id){
    this.close();
    if(!this.app.commands?.executeCommandById?.(id))
      new Notice(en?"Enable the plugin and try again.":"해당 플러그인을 켜고 다시 시도해 주세요.");
  }
  onClose(){this.contentEl.empty();}
}
module.exports=class Threadmark extends Base{
  threadmarkLanguage(root){
    const row=new Setting(root).setName("Language · 언어");
    const note=()=>row.setDesc(language.resolve(this.app)!==en
      ?"Restart Obsidian to apply. · 다시 시작하면 변경됩니다."
      :en?"Shared by both plugins in this vault on this device.":"이 기기의 현재 볼트에서 두 플러그인에 공통 적용됩니다.");
    note();
    row.addDropdown(menu=>menu.addOptions({auto:en?"Follow Obsidian":"Obsidian 언어 따르기",ko:"한국어",en:"English"})
      .setValue(language.choice(this.app)).onChange(value=>{
        try{language.save(this.app,value);note();}
        catch{menu.setValue(language.choice(this.app));new Notice(en?"Could not save language.":"언어를 저장하지 못했습니다.");}
      }));
  }
  async onload(){
    await super.onload();
    const open=()=>new Tour(this.app).open();
    const plugin=this;
    if(studio) this.addSettingTab(new class extends PluginSettingTab{
      display(){
        this.containerEl.empty();
        plugin.threadmarkLanguage(this.containerEl);
        new Setting(this.containerEl).setName(title).addButton(b=>b.setButtonText(en?"Open":"열기").onClick(open));
        new Setting(this.containerEl)
          .setName(en?"Forms & syntax guide":"사용법과 양식 문법 가이드")
          .setDesc(en?"Field types, JSON pack syntax, search shortcuts and Markdown format.":"항목 입력 문법, 양식 JSON 규칙, 검색·연결 방법과 저장 형식을 확인합니다.")
          .addButton(b=>b.setButtonText(en?"Open":"열기").onClick(()=>plugin.app.commands?.executeCommandById?.(records+"guide")));
      }
    }(this.app,this));
    this.addCommand({id:"getting-started",name:title,callback:open});
    const key="threadmark.guide."+this.manifest.id+"."+(en?"en":"ko");
    let active=true;
    this.register(()=>{active=false;});
    this.app.workspace.onLayoutReady(()=>{
      if(!active || this.app.loadLocalStorage?.(key))return;
      const message=document.createDocumentFragment();
      const row=document.createElement("div");
      row.className="tm-intro";
      message.append(row);
      row.createEl("strong",{text:this.manifest.name});
      const action=row.createEl("button",{text:title,attr:{type:"button"}});
      const notice=new Notice(message,12000);
      action.onclick=()=>{notice.hide();open();};
      this.register(()=>notice.hide());
      this.app.saveLocalStorage?.(key,true);
    });
  }
};
