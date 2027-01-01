"use strict";
const {Notice}=require("obsidian");
const {strip,field,action}=require("./ui");
const {raster}=require("./blocks");
const limit=20*1024*1024;
function imageFile(e){
  return Array.from((e.clipboardData||e.dataTransfer)?.files||[]).find(f=>raster.test(f.name));
}
function imageEditor(ctx){
  const {block,editor,preview,tools,app,path,refresh}=ctx;
  const {vault,metadataCache}=app;
  let selected,stamp,upload,url,validated=false;
  const resolve=address=>metadataCache.getFirstLinkpathDest(address,path)||vault.getAbstractFileByPath(address);
  function bind(existing,reuse=false){
    selected=existing;
    stamp=existing&&{path:existing.path,mtime:existing.stat.mtime,size:existing.stat.size,reuse};
  }
  const release=()=>{if(url)URL.revokeObjectURL(url);url=null;};
  const file=editor.createEl("input",{attr:{type:"file",accept:".png,.jpg,.jpeg,.gif,.bmp,.webp,.avif"}});
  file.hidden=true;
  action(tools,"file-up","파일 선택",()=>file.click(),"파일 선택");
  const search=field(editor,{label:"볼트 이미지",type:"search",placeholder:"파일명 또는 폴더"});
  const list=editor.createDiv("rs-b-files");
  const all=vault.getFiles().filter(f=>raster.test(f.path)).sort((a,b)=>b.stat.mtime-a.stat.mtime);
  const name=editor.createDiv("rs-b-meta");
  const bar=strip(editor,"rs-b-bar");
  const width=field(bar,{label:"너비 (px)",placeholder:"원본"},block.width);
  const slider=editor.createEl("input",{cls:"rs-b-zoom",attr:{type:"range",min:"32",max:"1600",step:"1","aria-label":"너비 (px)"}});
  slider.oninput=()=>{width.value=slider.value;refresh();};
  width.inputMode="numeric";
  for(const n of ["","240","480","720"])action(bar,"",n||"원본",()=>{width.value=n;refresh();},n||"원본");
  const alt=field(editor,{label:"대체 텍스트"},block.alt||"");
  alt.parentElement.hidden=!block.md;
  const annotations=require("./block-figure").annotate(editor,preview,block);
  const {image}=annotations;
  const info=preview.createDiv("rs-b-meta");
  function select(existing,local,reuse=false){
    release();bind(existing,reuse);upload=local;validated=false;
    if(local)url=URL.createObjectURL(local);
    if(local||existing){
      image.src=url||vault.getResourcePath(existing);
      name.setText(local?local.name+" · "+Math.ceil(local.size/1024)+" KB":existing.path);
    }else{name.setText(block.path||"");image.removeAttribute("src");}
    info.empty();
    refresh();
  }
  image.onload=()=>{
    validated=image.naturalWidth>0;
    info.setText(image.naturalWidth+" × "+image.naturalHeight+" px");
    refresh();
  };
  image.onerror=()=>{validated=false;info.setText("이미지를 읽을 수 없습니다.");};
  function take(local){
    if(!local)return;
    if(!raster.test(local.name)||local.size>limit)return new Notice("지원하는 이미지 파일을 선택하세요. 최대 20 MB입니다.");
    select(null,local);
  }
  file.onchange=()=>{take(file.files[0]);file.value="";};
  const panel=ctx.root;
  panel.ondragover=e=>{if(e.dataTransfer.types.includes("Files"))e.preventDefault();};
  panel.ondrop=panel.onpaste=e=>{
    const f=imageFile(e);
    if(f){e.preventDefault();take(f);}
  };
  let count=24;
  function draw(){
    list.empty();
    const q=search.value.trim().toLowerCase();
    const items=all.filter(f=>f.path.toLowerCase().includes(q));
    for(const f of items.slice(0,count)){
      const btn=action(list,"image",f.path,()=>select(f,null),f.path);
      const thumb=btn.createEl("img",{attr:{alt:"",loading:"lazy",src:vault.getResourcePath(f)}});
      btn.prepend(thumb);
      btn.ariaPressed=String(selected===f);
      btn.onclick=()=>{select(f,null);for(const el of list.children)el.ariaPressed=String(el===btn);};
    }
    if(items.length>count)action(list,"chevron-down","더 보기",()=>{count+=24;draw();},"더 보기");
    if(!items.length&&search.value)list.createDiv({cls:"rs-b-meta",text:"이미지 없음"});
  }
  search.oninput=()=>{count=24;draw();};
  width.oninput=alt.oninput=refresh;
  if(ctx.file)take(ctx.file);else select(block.path&&resolve(block.path),null,true);
  draw();
  const suffix=()=>{
    const raw=width.value.trim();
    if(raw&&!/^[1-9]\d{0,4}(?:x[1-9]\d{0,4})?$/.test(raw))throw Error("이미지 너비를 확인하세요.");
    return raw?"|"+raw:"";
  };
  function source(){
    if(!selected&&!upload)throw Error("이미지를 선택하세요.");
    if(!validated)throw Error("이미지를 읽을 수 없습니다.");
    // TFile.path mutates on rename. Even an unchanged short link can resolve elsewhere.
    const reuse=selected&&stamp.reuse;
    const address=reuse?block.path:selected?.path||upload.name;
    if(selected&&(stamp.changed||selected.path!==stamp.path||selected.stat.mtime!==stamp.mtime||
       selected.stat.size!==stamp.size||vault.getAbstractFileByPath(stamp.path)!==selected||
       resolve(address)!==selected))throw Error("원본 파일이 변경되었습니다.");
    if(block.md&&/[\[\]\\\n|]/.test(alt.value))throw Error("대체 텍스트의 특수 문자를 확인하세요.");
    if(/[\[\]|#^:\r\n]/.test(address))throw Error("이미지 경로의 특수 문자를 확인하세요.");
    if(block.md){
      const href=reuse?block.href:"<"+encodeURI(address)+">";
      return annotations.wrap("!["+alt.value+suffix()+"]("+href+")");
    }
    return annotations.wrap("![["+address+suffix()+"]]");
  }
  const modified=vault.on("modify",file=>{if(file===selected)stamp.changed=true;});
  return {source,dispose(){vault.offref(modified);image.onload=image.onerror=null;release();},
    inline:()=>!annotations.enabled(),render(){
    image.hidden=!upload&&!selected;
    slider.hidden=image.hidden;
    slider.max=String(Math.max(image.naturalWidth,1600));
    slider.value=width.value.split("x")[0]||String(image.naturalWidth);
    image.style.width=width.value.split("x")[0]?Number(width.value.split("x")[0])+"px":"auto";
    image.alt=alt.value||selected?.name||upload?.name||"";
    suffix();
  },async prepare(current){
    if(!upload)return;
    source();
    const local=upload;
    const unchanged=()=>{
      if(!current())return false;
      if(upload!==local)throw Error("원본 파일이 변경되었습니다.");
      return true;
    };
    const bytes=await local.arrayBuffer();
    if(!unchanged())return;
    const dest=await app.fileManager.getAvailablePathForAttachment(local.name.replace(/[\\/:*?"<>|]/g,"_"),path);
    if(!unchanged())return;
    if(/[\[\]|#^:\r\n]/.test(dest))throw Error("이미지 경로의 특수 문자를 확인하세요.");
    const created=await vault.createBinary(dest,bytes);
    if(!current()||upload!==local)new Notice("첨부파일은 볼트에 보관되었습니다. "+dest);
    if(!unchanged())return;
    upload=null;bind(created);
  }};
}
module.exports={imageFile,imageEditor};
