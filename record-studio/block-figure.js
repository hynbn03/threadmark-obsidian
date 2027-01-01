"use strict";
const B=require("./blocks");
const {action,field,strip}=require("./ui");
const {MarkdownRenderChild,Notice}=require("obsidian");
const encode=f=>B.fence("threadmark-figure",JSON.stringify(f));
const reference=id=>B.fence("threadmark-ref",id);
const number=n=>"그림"+" "+n;
function overlay(stage,a,i){
  const border=stage.createDiv("rs-fig-region");
  Object.assign(border.style,{left:a.x*100+"%",top:a.y*100+"%",width:a.w*100+"%",height:a.h*100+"%"});
  border.createSpan({text:String(i+1)});
  return border;
}
function annotate(editor,preview,block){
  const stage=preview.createDiv("rs-fig-stage"),image=stage.createEl("img");
  const id=block.figure?.id||crypto.randomUUID();
  const marks=block.figure?.marks.map(m=>({...m}))||[];
  const caption=field(editor,{label:"그림 설명",placeholder:"선택 사항"},block.figure?.caption||"");
  caption.maxLength=300;
  const index=editor.createDiv();
  const mark=action(editor,"scan","영역 표시",()=>{
    mark.ariaPressed=String(mark.ariaPressed!=="true");
    stage.classList.toggle("rs-fig-pick",mark.ariaPressed==="true");
  },"영역 표시");
  function paint(){
    index.empty();
    stage.querySelectorAll(".rs-fig-region").forEach(el=>el.remove());
    marks.forEach((a,i)=>{
      overlay(stage,a,i);
      const row=strip(index,"rs-fig-label");
      row.createSpan({text:String(i+1)});
      const el=row.createEl("input",{type:"text",attr:{"aria-label":"주석"+" "+(i+1),placeholder:"주석"}});
      el.maxLength=150;el.value=a.text;el.oninput=()=>{a.text=el.value;};
      action(row,"x","삭제",()=>{marks.splice(i,1);paint();});
    });
    mark.disabled=marks.length>=24;
  }
  paint();
  stage.onpointerdown=e=>{
    if(mark.ariaPressed!=="true"||e.button||!e.isPrimary||!image.naturalWidth)return;
    e.preventDefault();
    const b=image.getBoundingClientRect();
    if(!b.width||!b.height)return;
    const clamp=x=>Math.min(1,Math.max(0,x));
    const pos=p=>[clamp((p.clientX-b.left)/b.width),clamp((p.clientY-b.top)/b.height)];
    const [x,y]=pos(e);
    let ghost,rect;
    stage.setPointerCapture(e.pointerId);
    stage.onpointermove=p=>{
      const [u,v]=pos(p);
      rect={x:Math.min(x,u),y:Math.min(y,v),w:Math.abs(u-x),h:Math.abs(v-y),text:""};
      ghost?.remove();ghost=overlay(stage,rect,marks.length);
    };
    stage.onlostpointercapture=stage.onpointercancel=stage.onpointerup=p=>{
      stage.onlostpointercapture=stage.onpointerup=stage.onpointermove=stage.onpointercancel=null;
      ghost?.remove();
      if(p.type!=="pointerup"||!rect||rect.w*b.width<5||rect.h*b.height<5)return;
      marks.push(rect);mark.click();paint();index.lastChild.querySelector("input").focus();
    };
  };
  const enabled=()=>!!(caption.value.trim()||marks.length||block.figure);
  return {image,enabled,wrap(embed){
    if(!enabled())return embed;
    const f={v:1,embed,id,caption:caption.value,marks};
    if(!B.figure(JSON.stringify(f)))throw Error("그림 정보를 확인하세요.");
    return encode(f);
  }};
}
function draw(el,app,path,block,n){
  const f=app.metadataCache.getFirstLinkpathDest(block.path,path)||app.vault.getAbstractFileByPath(block.path);
  if(!f?.extension||!B.raster.test(f.path)){el.setText(block.path);return;}
  const {id,marks,caption}=block.figure;
  const fig=el.createEl("figure",{cls:"rs-fig",attr:{"data-figure":id}});
  const stage=fig.createDiv("rs-fig-stage");
  const img=stage.createEl("img",{attr:{src:app.vault.getResourcePath(f),alt:block.alt||caption||f.name}});
  if(block.width)img.width=Number(block.width.split("x")[0]);
  marks.forEach((a,i)=>overlay(stage,a,i));
  fig.createEl("figcaption",{text:[number(n),caption].filter(Boolean).join(" · ")});
  if(marks.length){
    const ol=fig.createEl("ol");
    for(const m of marks)ol.createEl("li",{text:m.text||"—"});
  }
}
function display(el,app,path,found,block){
  const figures=found.filter(b=>b.figure);
  const id=block.figure?.id||block.source.trim();
  const targets=figures.filter(b=>b.figure.id===id);
  if(targets.length!==1){el.setText("그림 참조를 확인하세요.");return;}
  const n=figures.indexOf(targets[0])+1;
  if(block.figure)return draw(el,app,path,targets[0],n);
  action(el,"link",number(n),()=>{
    const root=el.closest(".rs-b-page,.workspace-leaf-content")||el.parentElement;
    const dest=root.querySelector('[data-figure="'+id+'"]');
    if(dest)dest.scrollIntoView({block:"center"});
    else app.workspace.openLinkText(path,path,false,{eState:{line:targets[0].line}});
  },number(n));
}
function reader(p){
  if(!p.registerMarkdownCodeBlockProcessor)return;
  const states=new Map();
  function update(path,state){
    const file=p.app.vault.getAbstractFileByPath(path);
    if(!file)return;
    const rev=++state.rev;
    p.app.vault.cachedRead(file).then(text=>{
      if(rev!==state.rev||!state.views.size)return;
      const found=B.scan(text).found.filter(b=>b.figure);
      let offset=0,line=0;
      for(const b of found){
        line+=text.slice(offset,b.from).split("\n").length-1;
        b.line=line;offset=b.from;
      }
      for(const view of state.views){
        view.containerEl.empty();
        display(view.containerEl,p.app,path,found,view.block);
      }
    }).catch(()=>{
      if(rev===state.rev)for(const v of state.views)v.containerEl.setText("그림 참조를 확인하세요.");
    });
  }
  function queue(path,state){
    clearTimeout(state.timer);
    state.timer=setTimeout(()=>update(path,state),60);
  }
  p.registerEvent(p.app.vault.on("modify",file=>{
    const state=states.get(file.path);
    if(state)queue(file.path,state);
  }));
  for(const lang of ["threadmark-figure","threadmark-ref"]){
    p.registerMarkdownCodeBlockProcessor(lang,(source,el,ctx)=>{
      const path=ctx.sourcePath;
      const block=lang==="threadmark-figure"?B.figure(source.trim()):B.figureId.test(source.trim())&&{source};
      if(!block){el.setText("그림 정보를 확인하세요.");return;}
      ctx.addChild(new class extends MarkdownRenderChild{
        onload(){
          this.block=block;
          if(!states.has(path))states.set(path,{views:new Set(),rev:0});
          const s=states.get(path);
          s.views.add(this);queue(path,s);
        }
        onunload(){
          const s=states.get(path);
          if(!s)return;
          s.views.delete(this);
          if(!s.views.size){clearTimeout(s.timer);states.delete(path);}
        }
      }(el));
    });
  }
  p.register(()=>{for(const s of states.values()){clearTimeout(s.timer);s.views.clear();}states.clear();});
}
module.exports={annotate,encode,reference,display,reader};
