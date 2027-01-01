"use strict";
const {Modal,Notice}=require("obsidian");
const {strip,action,footer}=require("./ui");
const B=require("./blocks");
const {imageEditor,imageFile}=require("./block-image");
const {reader,dataEditor}=require("./block-data");
const Figure=require("./block-figure");
const {snapshot,sameEditor}=require("./links");
const kinds={table:["table-2","표"],chart:["chart-column","그래프"],image:["image","이미지"],math:["sigma","수식"],diagram:["workflow","흐름도"],code:["code-xml","코드"]};
const insert="자료 삽입",edit="자료 편집",command="자료 삽입 또는 편집";
const stale="원문이 바뀌었습니다. 다시 열어 주세요.";
function buttons(bar,run,captions=false){
  for(const [kind,[icon,label]] of Object.entries(kinds)){
    const b=action(bar,icon,label,()=>run(kind),captions?label:"");
    b.dataset.block=kind;
  }
}
class BlockModal extends Modal{
  constructor(session,block,kind,file){
    super(session.app);Object.assign(this,{session,block,kind,file});
  }
  onOpen(){
    const {kind,block,contentEl:root,session}=this;
    this.modalEl.addClass("rs-dialog","rs-block-modal");
    this.setTitle((block.kind?edit:insert)+" · "+kinds[kind][1]);
    const tools=strip(root,"rs-b-tools");
    const area=root.createDiv("rs-b-area");
    const editor=area.createDiv("rs-b-edit"),preview=area.createDiv("rs-b-preview");
    if(kind!=="code"){
      const toggle=action(tools,"eye","미리보기",()=>{
        toggle.ariaPressed=String(area.classList.toggle("rs-b-expanded"));
      });
      toggle.addClass("rs-b-expand");
      toggle.ariaPressed="false";
    }
    const foot=footer(root);
    const hint=root.createDiv({cls:"rs-b-hint",attr:{role:"status"}});
    foot.before(hint);
    this.warn=err=>{
      const restore=hint.contains(hint.ownerDocument.activeElement);
      hint.setText(err.message.slice(0,280));
      if(err.cell&&this.panel?.locate){
        const [row,col]=err.cell;
        const name="행"+" "+row+" · "+"열"+" "+(col+1);
        const jump=action(hint,"locate","오류 셀로 이동"+" · "+name,()=>this.panel.locate(row,col),name);
        if(restore)jump.focus();
      }
    };
    action(foot,"x","취소",()=>this.close(),"취소");
    const label=block.kind?"적용":"삽입";
    const save=action(foot,"check",label,()=>this.apply(),label);
    save.addClass("mod-cta");this.save=save;
    let revision=0;
    this.stopRefresh=()=>{revision++;clearTimeout(this.timer);};
    const refresh=()=>{
      const id=++revision,current=()=>!this.closed&&id===revision;
      clearTimeout(this.timer);
      this.timer=setTimeout(async()=>{
        if(!current()||!this.panel)return;
        try{
          await this.panel.render(current);
          if(current())hint.empty();
        }catch(err){if(current())this.warn(err);}
      },kind==="diagram"?260:65);
    };
    const init=kind==="image"?imageEditor:["chart","table"].includes(kind)?dataEditor:require("./block-source").sourceEditor;
    try{
      if(block.to-block.from>B.maxSize+100)throw Error("파일이 너무 큽니다.");
      const sheet=init===dataEditor?session.sheet?.():null;
      this.panel=init({root,tools,editor,preview,kind,refresh,app:this.app,path:session.path,block,file:this.file,sheet});
      refresh();
      requestAnimationFrame(()=>{
        if(!this.closed && root.isConnected && !editor.contains(root.ownerDocument.activeElement))this.panel.focus?.();
      });
    }catch(e){
      area.empty();tools.empty();save.disabled=true;
      hint.setText(e.message);
    }
    this.hint=hint;
    this.scope.register(["Mod"],"Enter",e=>{
      if(e.isComposing||e.keyCode===229)return;
      if(!save.disabled&&!e.repeat)this.apply();
      return false;
    });
  }
  async apply(){
    const {session,block,panel,save}=this;
    if(save.disabled||this.closed)return;
    const current=()=>!this.closed&&session.current();
    save.disabled=true;
    this.contentEl.querySelector(".rs-scroll").inert=true;
    try{
      if(!current())throw Error(stale);
      if(panel.prepare)await panel.prepare(current);
      if(!current())throw Error(stale);
      const raw=panel.source();
      const standalone=block.boundary||!panel.inline?.()&&(!block.kind||block.single&&(block.inline||raw.includes("\n"))||block.kind==="image"&&!block.figure);
      session.put(block,raw,standalone);
      this.close();
      // Applying a change rebuilds the index and preview, including the opener.
      const target=session.returnTo?.()||session.body;
      if(target?.isConnected&&!target.hidden)target.focus();
    }catch(e){
      if(this.closed)return;
      // A queued preview must not erase a failed commit's warning.
      this.stopRefresh();
      this.warn(e);new Notice(e.message);
      this.hint.querySelector("button")?.focus();
    }finally{save.disabled=!current();this.contentEl.querySelector(".rs-scroll")?.removeAttribute("inert");}
  }
  onClose(){this.closed=true;this.stopRefresh?.();this.panel?.dispose();this.contentEl.empty();}
}
function open(session,kind,file,existing){
  try{
    let block=existing||B.target(session.text,session.from,session.to,!session.body);
    if(!existing&&kind&&block.kind){
      if(!file&&(session.from!==session.to||session.from!==block.to&&session.from!==block.from)&&
        (kind===block.kind||["table","chart"].includes(kind)&&["table","chart"].includes(block.kind)))
        return new BlockModal(session,block,kind).open();
      if(session.from!==session.to||session.from!==block.to&&session.from!==block.from)
        return new Notice("기존 자료를 편집하거나 자료 밖을 선택하세요.");
      block={from:session.from,to:session.to,source:"",boundary:block.kind!=="image"&&!block.inline};
    }
    if(!session.current())throw Error(stale);
    const launch=k=>new BlockModal(session,block,k,file).open();
    if(kind||block.kind)return launch(kind||block.kind);
    const picker=new Modal(session.app);
    picker.modalEl.addClass("rs-dialog","rs-b-picker");picker.setTitle(insert);
    buttons(picker.contentEl.createDiv("rs-b-picker-grid"),k=>{picker.close();launch(k);},true);
    picker.open();
  }catch(e){new Notice(e.message);}
}
function register(p){
  reader(p);
  Figure.reader(p);
  function run(editor,view){
    const file=view?.file;
    if(!file)return new Notice(stale);
    const before=snapshot(editor,file),{path,text,start,pos}=before;
    const current=()=>!p.stopped&&view.file===file&&(!view.editor||view.editor===editor)&&sameEditor(p.app,editor,file,before);
    open({app:p.app,path,text,from:editor.posToOffset(start),to:editor.posToOffset(pos),current,
      put(block,raw,alone){
        if(!current())throw Error(stale);
        const {insert}=B.splice(text,block,raw,alone);
        editor.replaceRange(insert,editor.offsetToPos(block.from),editor.offsetToPos(block.to));
      }});
  }
  p.addCommand({id:"edit-block",name:command,editorCallback:run});
  p.registerEvent(p.app.workspace.on("editor-menu",(menu,editor,view)=>{
    if(view.file)menu.addItem(i=>i.setIcon("panels-top-left").setTitle(command).onClick(()=>run(editor,view)));
  }));
}
function toolbar(editView,root){
  const {body,p}=editView;
  editView.stopBlockPreview?.();
  const page=root.createDiv("rs-b-page");
  page.hidden=true;
  let release=()=>{};
  editView.stopBlockPreview=()=>{clearTimeout(timer);release();};
  const bar=strip(root,"rs-b-ribbon"),list=root.createDiv("rs-b-index");
  let saved=[],future=[],timer;
  list.hidden=true;
  function snapshot(){
    const text=body.value;
    const current=()=>!p.stopped&&body.isConnected&&body.value===text&&!editView.wasClosed&&!editView.saving;
    return {app:p.app,path:editView.row.path||"",body,text,from:body.selectionStart,to:body.selectionEnd,current,
      sheet:()=>B.worksheet(editView.row.type,editView.collect().fields),
      put(block,raw,alone=false){
        if(!current())throw Error(stale);
        const next=B.splice(text,block,raw,alone);
        if(text===next.text)return;
        saved.push({before:text,after:next.text,from:block.from,end:next.end});
        if(saved.length>12)saved.shift();
        future=[];update(next.text,next.end);
      }};
  }
  function update(text,pos){
    body.value=text;body.setSelectionRange(pos,pos);
    body.dispatchEvent(new Event("input",{bubbles:true}));draw();
  }
  function step(back){
    const src=back?saved:future,dst=back?future:saved,op=src.at(-1);
    if(!op||body.value!==(back?op.after:op.before))return new Notice(stale);
    dst.push(src.pop());update(back?op.before:op.after,back?op.from:op.end);
  }
  buttons(bar,k=>open(snapshot(),k));
  const pen=action(bar,"pencil-line",command,()=>open(snapshot()));
  pen.addClass("rs-b-pen");
  const eye=action(bar,"eye","미리보기",()=>{body.hidden=!body.hidden;draw();});
  const undo=action(bar,"undo-2","자료 변경 취소",()=>step(true)),redo=action(bar,"redo-2","자료 변경 다시 실행",()=>step(false));
  const index=action(bar,"layers","본문 자료",()=>{list.hidden=!list.hidden;draw();},"0");
  body.addEventListener("input",()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>{if(body.isConnected)draw();},180);
  });
  body.addEventListener("dblclick",()=>{
    const s=snapshot(),block=B.scan(s.text,false).found.find(b=>b.from<=s.from&&b.to>=s.to);
    if(block)open(s,null,null,block);
  });
  body.ondragover=e=>{if(e.dataTransfer.types.includes("Files"))e.preventDefault();};
  body.ondrop=body.onpaste=e=>{
    const file=imageFile(e);
    if(file){e.preventDefault();open(snapshot(),"image",file);}
  };
  function draw(){
    clearTimeout(timer);
    const s=snapshot(),{found}=B.scan(s.text,false);
    release();page.empty();
    if(!found.length)body.hidden=false;
    eye.hidden=!found.length;
    eye.ariaPressed=String(body.hidden);
    page.hidden=!body.hidden;
    if(!page.hidden)release=showPage(page,s,found);
    undo.hidden=saved.at(-1)?.after!==s.text;redo.hidden=future.at(-1)?.before!==s.text;
    index.lastChild.setText(String(found.length));index.disabled=!found.length;
    if(!found.length)list.hidden=true;
    index.ariaExpanded=String(!list.hidden);
    list.empty();
    if(list.hidden)return;
    for(const [i,b] of found.entries()){
      const row=strip(list,"rs-b-row");
      const [icon,label]=kinds[b.kind];
      const raw=s.text.slice(b.from,b.to);
      const caption=(b.path||b.grid?.[0]?.join(" · ")||(b.kind==="chart"?B.chart(b.source)?.title||label:b.source)||label).slice(0,90);
      const returnTo=()=>list.children[i]?.querySelector("[data-edit]");
      const btn=action(row,icon,edit+" · "+label,()=>open({...s,returnTo},null,null,b),caption);
      btn.dataset.edit=b.kind;
      if(b.kind==="image"){
        const f=p.app.metadataCache.getFirstLinkpathDest(b.path,s.path);
        if(f&&B.raster.test(f.path)){
          const image=btn.createEl("img",{attr:{loading:"lazy",src:p.app.vault.getResourcePath(f),alt:""}});
          btn.prepend(image);
        }
      }
      const modify=fn=>()=>{if(s.current())fn();else new Notice(stale);};
      action(row,"locate","원문 선택",modify(()=>{if(body.hidden)eye.click();body.focus();body.setSelectionRange(b.from,b.to);}));
      if(b.figure)action(row,"link","그림 참조 복사",()=>require("./stats-render").copyText(row,Figure.reference(b.figure.id)));
      action(row,"copy-plus","복제",modify(()=>s.put({from:b.to,to:b.to},b.figure?Figure.encode({...b.figure,id:crypto.randomUUID()}):raw,true)));
      action(row,"trash-2","본문에서 제거",modify(()=>s.put(b,"")));
    }
  }
  draw();
}
// A note may contain third-party executable fences. Preview only recognized data.
function showPage(page,s,found){
  const {dataTable,plot}=require("./block-data");
  const nodes=new Map(),dispose=[];
  let pos=0,active=true;
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(!entry.isIntersecting||!active)continue;
      const el=entry.target;
      observer.unobserve(el);
      render(el,nodes.get(el));
    }
  },{root:page,rootMargin:"100px"});
  async function render(el,b){
    const current=()=>active&&el.isConnected&&s.current();
    try{
      if(b.invalid||b.to-b.from>B.maxSize+100)throw Error();
      if(b.kind==="table")dataTable(el,b.grid,b.align);
      else if(b.kind==="chart"){
        const c=B.chart(b.source);
        if(!c)throw Error();
        dispose.push(plot(el,c).dispose);
      }else if(b.figure||b.lang==="threadmark-ref"){
        Figure.display(el,s.app,s.path,found,b);
      }else if(b.kind==="image"){
        const f=s.app.metadataCache.getFirstLinkpathDest(b.path,s.path);
        if(!f||!B.raster.test(f.path))throw Error();
        const image=el.createEl("img",{attr:{src:s.app.vault.getResourcePath(f),alt:b.alt||f.name}});
        if(b.width)image.width=Number(b.width.split("x")[0]);
      }else if(b.kind==="code")el.createEl("pre",{text:b.source});
      else{
        const stop=await require("./block-source").renderSource(el,b,current);
        if(stop){if(current())dispose.push(stop);else stop();}
      }
    }catch{if(current())el.setText(s.text.slice(b.from,b.to));}
  }
  for(const [i,b] of found.entries()){
    if(b.from>pos)page.createSpan({text:s.text.slice(pos,b.from)});
    const [icon,label]=kinds[b.kind];
    const wrap=page.createDiv("rs-b-figure");
    const head=strip(wrap);
    const title=b.lang==="threadmark-ref"?"그림 참조":b.lang&&b.kind==="code"?b.lang:label;
    const editAt=j=>()=>{
      const returnTo=()=>page.querySelectorAll(".rs-b-figure")[i]?.firstElementChild?.children[j];
      open({...s,returnTo},null,null,b);
    };
    action(head,icon,edit+" · "+label,editAt(0),title);
    action(head,"pencil-line",edit,editAt(1));
    const el=wrap.createDiv("rs-b-content");
    nodes.set(el,b);observer.observe(el);
    pos=b.to;
  }
  page.createSpan({text:s.text.slice(pos)});
  return ()=>{active=false;observer.disconnect();for(const fn of dispose)fn();};
}
module.exports={register,toolbar};
