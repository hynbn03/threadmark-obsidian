const {Modal,Notice}=require("obsidian");
const {strip,action,field,choice,footer,revealList}=require("./ui");
const {initialFilter,collections}=require("./model");
const {scopes,sorts,icons,colors,defaults,builtin,validShelf,visible,startup,editShelf,eligible}=require("./tabs");
const {id}=require("./recovery");
const LAST="record-studio:last-tab";
const config=p=>p.shelf||defaults;
function select(root,label,items,value) {
  const box=root.createEl("label",{cls:"rs-field"});
  box.createSpan({text:label});
  return choice(box,label,items,value);
}
function definition(tab) {
  return builtin(tab)?{filter:{...initialFilter(),scope:tab.id},table:false,create:""}:tab;
}
class Shelf {
  constructor(view,parent,actions) {
    this.view=view;
    this.p=view.p;
    this.actions=actions;
    this.bar=strip(parent,"rs-shelf");
    this.bar.setAttribute("role","group");
    this.bar.ariaLabel="기록 탭";
    this.list=strip(this.bar,"rs-tab-list");
    this.more=action(this.bar,"chevrons-right","다른 탭",e=>this.overflow(e.currentTarget));
    action(this.bar,"plus","탭 추가 및 관리",e=>this.add(e.currentTarget));
    this.observer=new ResizeObserver(()=>this.fit());
    this.observer.observe(this.list);
    this.sync();
  }
  sync() {
    const s=config(this.p.prefs);
    if(s===this.source)return;
    let last;
    if(!this.source && s.start==="last") {
      try {last=this.p.app.loadLocalStorage(LAST);} catch { /* Device storage optional. */ }
    }
    const prev=this.active;
    this.source=s;
    const tabs=visible(s);
    const next=tabs.find(t=>t.id===prev?.id) || startup(s,last);
    if(!prev || prev.id!==next.id || JSON.stringify(definition(prev))!==JSON.stringify(definition(next)))this.apply(next);
    else this.active=next;
    this.list.empty();
    this.buttons=tabs.map(tab=>{
      const b=action(this.list,tab.icon,tab.name,()=>this.open(tab),tab.name);
      b.dataset.tab=tab.id;
      if(tab.color)b.style.setProperty("--rs-tab-color",tab.color);
      b.oncontextmenu=e=>{e.preventDefault();this.menu(e,tab);};
      b.onkeydown=e=>{
        if(e.key==="ContextMenu" || (e.shiftKey && e.key==="F10")){e.preventDefault();this.menu(b,tab);}
      };
      b.draggable=true;
      b.ondragstart=e=>{this.drag=tab;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",tab.name);};
      b.ondragend=()=>{this.drag=null;};
      b.ondragover=e=>{if(this.drag)e.preventDefault();};
      b.ondrop=e=>{
        const from=this.drag;
        if(!from || from===tab)return;
        e.preventDefault();
        const rect=b.getBoundingClientRect();
        const before=e.clientX<rect.left+rect.width/2?tab.id:tabs[tabs.indexOf(tab)+1]?.id||null;
        if(before!==from.id)this.patch(from.id,{pinned:!!tab.pinned},before);
      };
      return b;
    });
    this.highlight();
  }
  highlight(){
    for(const b of this.buttons)b.ariaPressed=String(b.dataset.tab===this.active?.id);
    this.fit();
  }
  fit() {
    const width=this.list.clientWidth;
    if(!width)return;
    const active=this.buttons.find(b=>b.ariaPressed==="true");
    this.more.hidden=false;
    for(const b of this.buttons)b.hidden=false;
    const lengths=new Map(this.buttons.map(b=>[b,b.offsetWidth+2]));
    let space=this.list.clientWidth+2;
    this.more.hidden=[...lengths.values()].reduce((a,b)=>a+b,0)<=space+this.more.offsetWidth+2;
    if(this.more.hidden)return;
    if(active)space-=lengths.get(active);
    for(const b of this.buttons)if(b!==active) {
      b.hidden=space<lengths.get(b);
      if(!b.hidden)space-=lengths.get(b);
    }
  }
  apply(tab) {
    const v=this.view, f=definition(tab);
    v.filter={...initialFilter(),...f.filter};
    v.rules=f.rules||[];
    v.table=f.table;
    v.resetScroll=true;
    v.limit=60;
    this.active=tab;
  }
  open(tab) {
    const v=this.view,switched=this.active?.id!==tab.id;
    if(builtin(tab) && this.active && builtin(this.active)) {
      v.filter.scope=tab.id;
      v.resetScroll=true;
      v.limit=60;
      this.active=tab;
    }else this.apply(tab);
    if(this.source.start==="last") {
      try {this.p.app.saveLocalStorage(LAST,tab.id);} catch {new Notice("이 기기에서 마지막 탭을 기억하지 못했습니다.");}
    }
    v.draw();
    if(switched)revealList(v.results,0,true);
  }
  patch(key,changes,before) {
    return this.p.updateFromControl(p=>({shelf:editShelf(config(p),key,changes,before)}));
  }
  overflow(anchor) {
    const {add,show,menu}=this.actions(anchor);
    for(const t of visible(this.source))add(t.icon,t.name,()=>this.open(t));
    menu.addSeparator();
    add("settings-2","탭 관리",()=>this.manage());
    show();
  }
  manage(){new Manage(this).open();}
  menu(anchor,t) {
    const {add,show,menu}=this.actions(anchor);
    add("pencil",builtin(t)?"이름과 모양 편집":"이름과 조건 편집",()=>this.edit(t,true));
    add("copy","탭 복제",()=>this.edit({...definition(t),name:t.name+" 복사본",icon:t.icon,color:t.color}));
    add(t.pinned?"pin-off":"pin",t.pinned?"고정 해제":"앞에 고정",()=>this.patch(t.id,{pinned:!t.pinned}));
    add("eye-off","탭 숨기기",()=>this.patch(t.id,{hidden:true}));
    menu.addSeparator();
    add("settings-2","탭 관리",()=>this.manage());
    show();
  }
  edit(seed={},existing=false) {new TabEditor(this,seed,existing).open();}
  current() {
    const {filter,table,rules}=this.view;
    this.edit({filter,table,rules,name:filter.query||filter.collection||this.p.kind(filter.type).name||"",create:this.active?.create});
  }
  add(anchor) {
    const {add,menu,show}=this.actions(anchor);
    add("sliders-horizontal","조건으로 새 탭",()=>this.edit());
    add("search","현재 보기를 탭으로",()=>this.current());
    add("layout-template","양식으로 만들기",()=>this.edit({icon:"layers",focus:"type"}));
    add("tag","태그로 만들기",()=>this.edit({icon:"tag",focus:"tag"}));
    if(this.p.prefs.saved.length)add("bookmark","저장한 보기에서 만들기",()=>{
      const list=this.actions(anchor);
      for(const v of this.p.prefs.saved)list.add("bookmark",v.name,()=>this.edit(v));
      list.show();
    });
    menu.addSeparator();
    add("settings-2","탭 관리",()=>this.manage());
    show();
  }
}
class Manage extends Modal {
  constructor(shelf){super(shelf.p.app);this.s=shelf;}
  onOpen(){
    this.modalEl.addClass("rs-dialog","rs-tab-settings");
    this.setTitle("탭 관리");
    this.draw();
  }
  draw(){
    const {contentEl:root,s}=this;
    const scroll=root.querySelector(".rs-scroll")?.scrollTop||0;
    root.empty();
    const {items,start}=s.source;
    const first=select(root,"시작 탭",{last:"마지막으로 사용한 탭",...Object.fromEntries(visible(s.source).map(t=>[t.id,t.name]))},start);
    first.onchange=async()=>{
      const value=first.value;
      if(!await s.p.updateFromControl(p=>{
        const shelf={...config(p),start:value};
        if(!validShelf(shelf))throw Error("시작 탭을 다시 선택하세요.");
        return {shelf};
      }))this.draw();
    };
    for(const [i,t] of items.entries()){
      const line=strip(root,"rs-tab-setting");
      const edit=action(line,t.icon,t.name+" 편집",()=>{this.close();s.edit(t,true);},t.name);
      edit.style.setProperty("--rs-tab-color",t.color);
      const change=async(patch,before)=>{if(await s.patch(t.id,patch,before))this.draw();};
      for(const d of [-1,1]){
        const other=items[i+d];
        const button=action(line,d<0?"arrow-up":"arrow-down",t.name+(d<0?" 위로":" 아래로"),()=>change({},items[d<0?i-1:i+2]?.id||null));
        button.disabled=!other || !!other.pinned!==!!t.pinned;
      }
      action(line,t.pinned?"pin-off":"pin",t.name+(t.pinned?" 고정 해제":" 고정"),()=>change({pinned:!t.pinned})).ariaPressed=String(!!t.pinned);
      action(line,t.hidden?"eye-off":"eye",t.name+(t.hidden?" 표시":" 숨기기"),()=>change({hidden:!t.hidden})).ariaPressed=String(!t.hidden);
      if(!builtin(t))action(line,"trash-2",t.name+" 삭제",()=>this.confirm("‘"+t.name+"’ 탭을 삭제할까요?",()=>change(null)));
    }
    const foot=footer(root);
    action(foot,"rotate-ccw","기본 탭 복원",()=>this.confirm("사용자 탭을 모두 지우고 기본 탭을 복원할까요?",async()=>{
      if(await s.p.updateFromControl({shelf:defaults}))this.draw();
    }),"기본값 복원");
    action(foot,"plus","새 탭",()=>{this.close();s.edit();},"새 탭").addClass("mod-cta");
    root.querySelector(".rs-scroll").scrollTop=scroll;
  }
  confirm(title,run){
    const box=new Modal(this.app);
    box.setTitle(title);
    box.contentEl.createEl("p",{text:"기록과 저장한 보기는 유지됩니다."});
    const line=strip(box.contentEl,"modal-button-container");
    action(line,"x","취소",()=>box.close(),"취소");
    action(line,"check","확인",()=>{box.close();run();},"확인").addClass("mod-warning");
    box.open();
  }
}
class TabEditor extends Modal {
  constructor(s,seed,existing){super(s.p.app);this.s=s;this.seed=seed;this.existing=existing;}
  onOpen(){
    const {s,seed,existing,contentEl:root}=this, {p}=s;
    this.modalEl.addClass("rs-dialog","rs-tab-settings");
    this.setTitle(existing?"탭 편집":"새 탭");
    const grid=root.createDiv("rs-grid");
    const name=field(grid,{label:"탭 이름"},(seed.name||"").slice(0,48));
    name.maxLength=48;
    const icon=select(grid,"아이콘",icons,seed.icon||"bookmark");
    const palette=strip(grid,"rs-full rs-palette");
    let color=seed.color||"";
    for(const [i,c] of colors.entries()){
      const label=["기본","파랑","초록","황금","주황","보라","분홍"][i];
      const swatch=action(palette,c?"check":"rotate-ccw",label,()=>{
        color=c;
        for(const b of palette.children)b.ariaPressed=String(b===swatch);
      });
      if(c)swatch.style.setProperty("--swatch",c);
      swatch.ariaPressed=String(color===c);
    }
    let read=()=>({}),focus=name;
    if(!existing || !builtin(seed)) {
      const f={...initialFilter(),...seed.filter};
      const types=Object.fromEntries(p.types.map(t=>[t.id,t.name]));
      const scope=select(grid,"범위",scopes,f.scope);
      const type=select(grid,"양식",{"":"모든 양식",...types},f.type);
      const query=field(grid,{label:"검색어",placeholder:"초성 · #태그"},f.query);
      const tag=field(grid,{label:"태그 모음",placeholder:"여행/국내"},f.collection);
      const list=grid.createEl("datalist",{attr:{id:"tags-"+id()}});
      for(const [value] of collections(p.rows))list.createEl("option",{value});
      tag.setAttribute("list",list.id);
      const sort=select(grid,"정렬",{...sorts,timeline:"일정순"},f.chronological?"timeline":f.sort);
      const mode=select(grid,"보기",{list:"목록",table:"표"},seed.table?"table":"list");
      const create=select(grid,"새 기록 양식",{"":"기본 동작",...types},seed.create||f.type);
      create.parentElement.addClass("rs-full");
      if(seed.focus==="type")focus=type;
      if(seed.focus==="tag")focus=tag;
      const rules=(seed.rules||[]).map(r=>({...r}));
      if(f.property && f.value)rules.unshift({key:f.property,value:f.value,exclude:false});
      const box=grid.createDiv("rs-full rs-tab-rules");
      const draw=()=>{
        box.empty();
        const fields=eligible(p.byId.get(type.value));
        const choices=Object.fromEntries(fields.map(f=>[f.key,f.label]));
        for(const [n,r] of rules.entries()){
          const line=strip(box,"rs-tab-rule");
          const key=choice(line,"조건 항목",Object.hasOwn(choices,r.key)?choices:{...choices,[r.key]:"사용할 수 없음"},r.key);
          key.onchange=()=>{r.key=key.value;r.value="";draw();};
          const op=choice(line,"일치 방식",{yes:"포함",no:"제외"},r.exclude?"no":"yes");
          op.onchange=()=>{r.exclude=op.value==="no";};
          const def=fields.find(f=>f.key===r.key);
          const val=def?.type==="select"?choice(line,"조건 값",{"":"값 선택",...Object.fromEntries([...def.options,r.value].filter(Boolean).map(x=>[x,x]))},r.value)
            :line.createEl("input",{attr:{"aria-label":"조건 값",placeholder:"조건 값"}});
          val.value=r.value;
          val.oninput=val.onchange=()=>{r.value=val.value;};
          action(line,"x","조건 삭제",()=>{rules.splice(n,1);draw();});
        }
        if(fields.length)action(box,"list-filter-plus","항목 조건 추가",()=>{
          rules.push({key:fields.find(f=>!rules.some(r=>r.key===f.key))?.key||fields[0].key,value:"",exclude:false});draw();
        },"항목 조건 추가");
      };
      draw();
      type.onchange=()=>{
        if(!name.value && seed.focus==="type")name.value=types[type.value]||"";
        if(!create.value || create.value===f.type)create.value=type.value;
        f.type=type.value;
        rules.length=0;draw();
      };
      tag.onchange=()=>{if(!name.value && seed.focus==="tag")name.value=tag.value.split("/").at(-1).slice(0,48);};
      for(const k of ["where","when","created","topic","source","audit"])if(f[k])
        action(grid,"x","조건 제거: "+k,e=>{f[k]=initialFilter()[k];e.currentTarget.remove();},k==="audit"?"출처 점검":f[k]);
      read=()=>{
        const keys=new Set(eligible(p.byId.get(type.value)).map(f=>f.key));
        if(rules.some(r=>!keys.has(r.key) || !r.value.trim()))throw Error("조건 항목과 값을 확인하세요.");
        if(f.type && !type.value)throw Error("사용할 수 없는 양식입니다. 양식을 다시 선택하세요.");
        return {filter:{...f,scope:scope.value,type:type.value,query:query.value.trim(),collection:tag.value.trim().replace(/^#/,""),
          property:"",value:"",sort:sort.value==="timeline"?f.sort:sort.value,chronological:sort.value==="timeline"},
          table:mode.value==="table",create:create.value,rules};
      };
    }
    const foot=footer(root);
    action(foot,"x","취소",()=>this.close(),"취소");
    const save=action(foot,"check","탭 저장",async()=>{
      if(!name.value.trim()){name.focus();return new Notice("탭 이름을 입력하세요.");}
      save.disabled=true;
      try {
        const key=existing?seed.id:"tab-"+id();
        const patch={name:name.value.trim(),icon:icon.value,color,...read()};
        const ok=await p.updateFromControl(prefs=>{
          const shelf=config(prefs);
          if(existing && JSON.stringify(shelf.items.find(t=>t.id===key))!==JSON.stringify(seed))throw Error("탭 설정이 변경됐습니다. 다시 열어 주세요.");
          return {shelf:editShelf(shelf,key,patch)};
        });
        if(ok){
          this.close();
          const tab=visible(s.source).find(t=>t.id===key);
          if(tab && !existing)s.open(tab);
        }
      }catch(e){new Notice(e.message);}
      finally{save.disabled=false;}
    },"저장");
    save.addClass("mod-cta");
    name.onkeydown=e=>{if(e.key==="Enter" && !e.isComposing && e.keyCode!==229)save.click();};
    focus.focus();
  }
}
module.exports={Shelf};
