const {Modal,Notice}=require("obsidian");
const {action,strip}=require("./ui");
const {copyOf,reconcile}=require("./recovery");
const {parse}=require("./store");

class RecoveryDialog extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.p=plugin;
  }
  onOpen() {
    this.modalEl.addClass("rs-dialog","rs-recovery");
    this.setTitle("이 기기의 복구함");
    this.draw();
    const rows=this.p.rows;
    this.p.reload().then(()=>{if(this.contentEl.isConnected && this.p.rows!==rows) this.draw();});
  }
  draw() {
    const {p,contentEl:root}=this;
    const recovery=p.recovery;
    root.empty();
    const section=(title,count)=>root.createEl("h3",{text:title+" · "+count});
    const entry=(title,meta)=>{
      const row=strip(root,"rs-recover-item");
      const info=row.createDiv();
      info.createEl("strong",{text:title||"제목 없는 기록"});
      info.createEl("small",{text:meta});
      return row;
    };
    const when=at=>new Date(at).toLocaleString("ko-KR",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
    section("초안",p.drafts.length);
    for(const draft of [...p.drafts].reverse()) {
      const row=entry(draft.title||draft.body.slice(0,70),p.kind(draft.type).name+" · "+when(draft.draftAt));
      action(row,"file-pen-line","초안 이어 쓰기",()=>{this.close();p.resume(draft);},"이어 쓰기");
      action(row,"trash-2","초안 삭제",e=>{
        const button=e.currentTarget;
        if(!button.hasClass("mod-warning")) {
          button.addClass("mod-warning");
          button.setText("삭제 확인");
          button.ariaLabel="초안 삭제 확인";
          return;
        }
        if(!recovery.drop(draft.draftId)) return;
        p.drafts=p.drafts.filter(x=>x!==draft);
        p.redraw();
        this.draw();
      });
    }
    if(!p.drafts.length) root.createEl("small",{text:"닫은 초안이 없습니다."});
    const history=recovery.history;
    section("최근 기기 저장본",history.length);
    root.createEl("small",{text:"이 기기에서 저장한 마지막 내용입니다. 최대 20개, 7일 동안 보관하며 복구할 때는 사본으로 엽니다."});
    const current=new Map(p.rows.map(row=>[row.path,row.raw]));
    for(const item of history) {
      const record=parse(item.raw,item.path);
      const state=!p.ready||p.failed?"확인 전":current.get(item.path)===item.raw?"원문과 동일":current.has(item.path)?"원문과 다름":"원문 확인 필요";
      const row=entry(record.title,state+" · "+when(item.at));
      if(state==="원문과 다름") row.addClass("rs-diverged");
      row.title=item.path;
      action(row,"copy-plus","사본으로 열기",()=>{this.close();p.edit(copyOf(record),true);},"사본");
    }
    const foot=strip(root,"rs-foot");
    action(foot,recovery.enabled?"pause":"play",recovery.enabled?"최근 저장본 보관 끄기":"최근 저장본 보관 켜기",e=>{
      if(recovery.enabled && history.length && !e.currentTarget.hasClass("mod-warning")) {
        e.currentTarget.addClass("mod-warning");
        e.currentTarget.setText("저장본 삭제 후 끄기");
        e.currentTarget.ariaLabel="저장본 삭제 후 끄기";
        return;
      }
      if(recovery.configure(!recovery.enabled)) this.draw();
    },recovery.enabled?"저장본 보관 끄기":"저장본 보관 켜기");
  }
}

async function showConflict(edit,mine) {
  const {p,conflict:box}=edit;
  let disk;
  try { disk=await p.store.read(mine.path); }
  catch { new Notice("현재 원문을 읽지 못했습니다. 내 편집본은 유지됩니다."); }
  if(edit.wasClosed) return;
  const {merged,conflicts,changed}=reconcile(mine,disk);
  const labels=new Map(p.kind(mine.type).fields.map(f=>[f.key,f.label]));
  const names=(conflicts.length?conflicts:changed).map(k=>labels.get(k)||k).join(", ");
  box.empty();
  box.hidden=false;
  box.createEl("strong",{text:disk?"원문이 변경됐습니다":"원문을 확인할 수 없습니다"});
  box.createDiv({text:merged?"다른 변경을 함께 반영할 수 있습니다. "+names:
    "원문을 덮어쓰지 않았습니다. "+names});
  if(disk && disk.body!==mine.body) {
    const preview=box.createEl("details");
    preview.createEl("summary",{text:"현재 원문 본문"});
    preview.createDiv({cls:"rs-answer",text:disk.body||"빈 본문"});
  }
  const bar=strip(box);
  if(merged) action(bar,"git-merge","변경 합치기",()=>edit.submit({disk}),"변경 합치기").addClass("mod-cta");
  action(bar,"copy-plus","내 편집본을 사본으로 저장",()=>edit.submit({copy:true}),"사본 저장");
  if(disk) action(bar,"file-text","현재 원문 열기",()=>{edit.close();p.openNote(mine.path);},"원문 보기");
  box.scrollIntoView({block:"nearest"});
  bar.querySelector("button").focus({preventScroll:true});
}

module.exports={RecoveryDialog,showConflict};
