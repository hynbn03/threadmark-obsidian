const { ItemView, Notice, setIcon } = require("obsidian");
const { strip, action, cached } = require("./ui");
const { files, folder, neighbors, pageOf } = require("./explorer-model");

const EXPLORE = "record-studio-explorer";
const modes = [
  ["folder","folder-open","폴더","폴더가 비어 있습니다."],
  ["recent","history","최근 수정","최근 수정한 파일이 없습니다."],
  ["pins","pin","고정","고정한 파일이 없습니다."]
];
const directions = [["all","network","전체"],["incoming","arrow-down-left","들어오는 링크"],["outgoing","arrow-up-right","나가는 링크"]];
const initial = () => ({mode:"folder",path:"/",query:"",page:0,direction:"all"});

function control(parent, key, icon, label, run, caption) {
  const button = action(parent,icon,label,run,caption);
  button.dataset.action = key;
  return button;
}

class Explorer extends ItemView {
  constructor(leaf,plugin) {
    super(leaf);
    this.p = plugin;
    this.state = initial();
    this.history = [];
    this.expanded=new WeakMap();
  }
  getViewType() { return EXPLORE; }
  getDisplayText() { return "연결 탐색기"; }
  getIcon() { return "compass"; }

  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass("rs-view","rs-explorer");
    this.p.views.add(this);
    this.p.reload();
    const hub = root.createDiv("rs-ex-hub");
    const header = strip(hub,"rs-header");
    this.backButton = control(header,"back","arrow-left","뒤로",()=>this.back());
    header.createEl("h2",{text:this.getDisplayText()});
    control(header,"collapse","fold-vertical","하위 폴더 모두 접기",()=>{
      this.expanded=new WeakMap();
      this.draw();
    });
    const search = strip(hub,"rs-ex-search");
    setIcon(search.createSpan(),"search");
    this.query = search.createEl("input",{attr:{type:"search",placeholder:"전체 파일 검색 · 경로 · 초성","aria-label":"보관함 전체 파일 검색"}});
    this.clear = control(search,"clear","x","검색 지우기",()=>this.search(""));
    this.query.oninput = ()=>this.search(this.query.value);
    this.tabs = strip(hub,"rs-ex-bar");
    this.tabButtons=modes.map(([key,icon,label])=>control(this.tabs,key,icon,label,()=>{
      const {path}=this.state;
      const next=key==="folder" && folder(this.app.vault.getAbstractFileByPath(path))?path:"/";
      this.go({mode:key,path:next},true);
    },label));
    this.context = hub.createDiv("rs-ex-context");
    this.status = hub.createDiv({cls:"rs-ex-status",attr:{role:"status","aria-atomic":"true"}});
    this.results = hub.createDiv({cls:"rs-ex-results",attr:{role:"list","aria-label":"탐색 결과"}});
    this.searchRows=new Map();
    this.pages=new Map();
    this.registerDomEvent(root,"scroll",()=>{this.scrolled=!!root.scrollTop;});
    this.pager = strip(hub,"rs-ex-bar rs-ex-pages");
    hub.onkeydown = e=>this.key(e);
    const refresh = ()=>{
      if(!this.timer) this.timer=setTimeout(()=>{this.timer=null;this.draw();},32);
    };
    for (const event of ["create","delete","rename"]) this.registerEvent(this.app.vault.on(event,()=>{
      this.searchRows.clear();
      this.pages.clear();
      refresh();
    }));
    this.registerEvent(this.app.vault.on("modify",()=>{
      if(this.state.mode==="recent" && !this.state.query.trim()) refresh();
    }));
    this.registerEvent(this.app.metadataCache.on("resolved",()=>{
      if (this.state.mode === "links") refresh();
    }));
    this.draw();
  }
  async onClose() {
    clearTimeout(this.timer);
    this.timer=null;
    this.p.views.delete(this);
    this.pages.clear();
    this.searchRows.clear();
    this.contentEl.empty();
    this.results = null;
  }

  search(query) {
    if (!this.state.query.trim()) this.beforeSearch = this.state.page;
    this.state.query = query;
    this.state.page = query.trim() ? 0 : this.beforeSearch || 0;
    this.draw();
    if(this.query.ownerDocument.activeElement!==this.query)this.query.focus();
    if(this.scrolled)this.contentEl.scrollTop=0;
  }
  go(next, reset = false) {
    if (reset) this.history = [];
    else this.history.push({state:this.state,focus:this.focusKey(),offset:this.contentEl.scrollTop,before:this.beforeSearch});
    this.state = {...initial(),...next};
    this.draw();
    this.contentEl.scrollTop = 0;
    this.first();
  }
  async focusPath(path) {
    if (path) this.go({mode:"links",path});
    else this.query?.focus();
  }
  back() {
    if (this.state.query.trim()) return this.search("");
    const last = this.history.pop();
    if (!last) return;
    this.state = last.state;
    this.beforeSearch = last.before;
    this.draw();
    if (!this.restore(last.focus)) this.first();
    this.contentEl.scrollTop = last.offset;
  }
  focusKey() {
    const el = this.contentEl.ownerDocument.activeElement;
    if (!this.contentEl.contains(el) || !el.dataset.action) return;
    return {key:el.dataset.action,path:el.closest("[data-path]")?.dataset.path};
  }
  restore(target) {
    if (!target) return false;
    const button = [...this.contentEl.querySelectorAll("button[data-action]")]
      .find(el=>el.dataset.action === target.key && el.closest("[data-path]")?.dataset.path === target.path);
    if (!button || button.disabled || button.hidden) return false;
    button.focus({preventScroll:true});
    return true;
  }
  first() {
    (this.results?.querySelector(".rs-ex-open") || this.query)?.focus();
  }
  key(e) {
    if (e.isComposing || e.keyCode === 229 || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === "Escape" && !this.backButton.disabled) {
      e.preventDefault();
      e.stopPropagation();
      return this.back();
    }
    const buttons = [...this.results.querySelectorAll(".rs-ex-open")];
    if (!buttons.length) return;
    if (e.target === this.query && e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat) buttons[0].click();
      return;
    }
    const entry=e.target.closest(".rs-ex-row");
    if(entry && ["ArrowLeft","ArrowRight"].includes(e.key)){
      const toggle=entry.querySelector(":scope > [data-action=expand]");
      const right=e.key==="ArrowRight";
      const parent=entry.parentElement.closest(".rs-ex-folder");
      if(toggle && (toggle.ariaExpanded==="true")!==right) toggle.click();
      else if(right)entry.querySelector(".rs-ex-branch .rs-ex-open")?.focus();
      else parent?.querySelector(".rs-ex-open")?.focus();
      e.preventDefault();
      return;
    }
    if (!["ArrowDown","ArrowUp"].includes(e.key)) return;
    const index = buttons.indexOf(e.target.closest(".rs-ex-row")?.querySelector(".rs-ex-open"));
    if (index < 0 && e.target !== this.query) return;
    e.preventDefault();
    const next = index + (e.key === "ArrowDown" ? 1 : -1);
    (next < 0 ? this.query : buttons[Math.min(next,buttons.length-1)]).focus();
  }

  draw() {
    if (!this.results) return;
    const focus = this.focusKey();
    const {mode,path,query,direction,page} = this.state;
    const {vault,metadataCache} = this.app;
    const searching = !!query.trim();
    const linked = !searching && mode === "links";
    if (this.query.value !== query) this.query.value = query;
    this.clear.hidden = !query;
    this.backButton.disabled = !searching && !this.history.length;
    for(const btn of this.tabButtons)btn.ariaPressed=String(!searching && btn.dataset.action===mode);
    this.context.empty();
    this.pager.empty();
    if(this.pinSnapshot!==this.p.prefs.filePins){
      this.pinSnapshot=this.p.prefs.filePins;
      this.pages.clear();
    }
    this.pinned = new Set(this.p.prefs.filePins || []);
    let rows, empty, label;
    if (linked) {
      label = "연결된 파일";
      const file = vault.getAbstractFileByPath(path);
      rows = [];
      if (!file || folder(file)) empty = "파일을 찾을 수 없습니다: " + path;
      else {
        this.row(this.context,file,null,true);
        const all = neighbors(vault,metadataCache.resolvedLinks || {},path,this.p.rows);
        const bar = strip(this.context,"rs-ex-bar");
        for (const [key,icon,text] of directions) {
          const subset = key === "all" ? all : all.filter(row=>row[key]);
          if (key === direction) rows = subset;
          const btn = control(bar,key,icon,text,()=>{
            this.state.direction = key;
            this.state.page = 0;
            this.draw();
          },text+" "+subset.length);
          btn.ariaPressed = String(key === direction);
        }
        empty = "표시할 연결이 없습니다.";
      }
    } else {
      if (!searching && mode === "folder") this.breadcrumbs(path);
      const info = modes.find(item=>item[0] === mode);
      label = searching ? "전체 검색 결과" : info[2];
      const find=()=>files(vault,mode,path,query,this.pinned);
      rows = searching ? cached(this.searchRows,query,find) : find();
      empty = searching ? "일치하는 파일이 없습니다." : rows ? info[3] : "폴더를 찾을 수 없습니다.";
      rows ||= [];
    }
    const {index,pages,items} = pageOf(rows,page);
    this.state.page = index;
    this.status.textContent = label+" · "+rows.length+"개"+(pages > 1 ? " · "+(index+1)+" / "+pages+" 페이지" : "");
    if (!rows.length) this.status.createDiv({cls:"rs-ex-empty",text:empty});
    // Cache only flat file-search pages. Trees, date labels and edges are live.
    if(searching){
      const page=cached(this.pages,index+":"+query,()=>{
        const list=this.results.cloneNode(false);
        for(const file of items)this.row(list,file);
        return list;
      },6);
      if(page!==this.results)this.results.replaceWith(page);
      this.results=page;
    } else {
      if(this.searching){
        const list=this.results.cloneNode(false);
        this.results.replaceWith(list);
        this.results=list;
      }
      this.results.empty();
      for(const item of items)this.row(this.results,linked ? item.file : item,linked ? item : null);
    }
    this.searching=searching;
    if (pages > 1) {
      const turn = delta=>{
        this.state.page += delta;
        this.draw();
        this.first();
      };
      control(this.pager,"prev","chevron-left","이전 페이지",()=>turn(-1)).disabled = !index;
      this.pager.createSpan({text:(index+1)+" / "+pages});
      control(this.pager,"next","chevron-right","다음 페이지",()=>turn(1)).disabled = index+1 === pages;
    }
    if (focus && !this.restore(focus)) this.first();
  }

  breadcrumbs(path) {
    const nav = this.context.createEl("nav",{cls:"rs-line rs-ex-bar rs-ex-crumbs",attr:{"aria-label":"폴더 경로"}});
    const parts = path === "/" ? [] : path.split("/");
    ["보관함",...parts].forEach((name,i)=>{
      const target = parts.slice(0,i).join("/") || "/";
      const btn = control(nav,"crumb-"+i,i ? "chevron-right" : "home",target,
        ()=>this.go({path:target}),name);
      if (target === path) {
        btn.ariaCurrent = "page";
        btn.disabled = true;
      }
    });
  }

  row(parent,file,edge,center = false) {
    const {name,path,extension} = file;
    const dir = folder(file);
    const row = parent.createDiv({cls:"rs-ex-row",attr:{"data-path":path,role:center ? "group" : "listitem"}});
    if (center) row.addClass("rs-ex-center");
    if(dir) {
      row.addClass("rs-ex-folder");
      const expanded=this.expanded.has(file);
      const toggle=control(row,"expand",expanded?"chevron-down":"chevron-right",
        (expanded?"접기: ":"펼치기: ")+path,()=>{
          if(expanded)this.expanded.delete(file);
          else this.expanded.set(file,16);
          this.draw();
        });
      toggle.ariaExpanded=String(expanded);
    }
    const icon = dir ? "folder" : extension === "md" ? "file-text" : "paperclip";
    const open = control(row,"open",icon,(dir ? "폴더 이동: " : "열기: ")+path,
      ()=>dir ? this.go({path}) : this.p.openNote(path));
    open.addClass("rs-ex-open");
    const copy = open.createSpan("rs-ex-copy");
    copy.createEl("strong",{text:name});
    const dirPath=path.slice(0,-name.length).replace(/\/$/,"");
    if (dirPath && (center || edge || this.state.query.trim() || this.state.mode!=="folder"))
      copy.createSpan({cls:"rs-ex-path",text:dirPath,attr:{title:path}});
    if(dir) {
      copy.createSpan({cls:"rs-ex-total",text:String(file.children.length)});
      if(!this.expanded.has(file))return;
      const branch=row.createDiv({cls:"rs-ex-branch",attr:{role:"list","aria-label":path}});
      const children=files(this.app.vault,"folder",path,"",[] )||[];
      const limit=this.expanded.get(file);
      if(!children.length)branch.createSpan({cls:"rs-ex-empty",text:"빈 폴더"});
      for(const child of children.slice(0,limit))this.row(branch,child);
      if(limit<children.length)control(branch,"more","chevron-down","하위 항목 더 보기: "+path,()=>{
        this.expanded.set(file,limit+16);
        this.draw();
        const group=[...this.results.querySelectorAll(".rs-ex-branch")].find(el=>el.ariaLabel===path);
        group?.children[limit]?.querySelector(".rs-ex-open")?.focus();
      },"더 보기 · "+(children.length-limit));
      return;
    }
    if (edge) {
      const text = [edge.incoming && "들어옴 "+edge.incoming,edge.outgoing && "나감 "+edge.outgoing].filter(Boolean).join(" · ");
      copy.createSpan({cls:"rs-ex-edge",text});
      open.ariaLabel = "열기: "+path+" · "+text;
    } else if (!center && this.state.mode === "recent" && !this.state.query.trim()) {
      copy.createSpan({cls:"rs-ex-date",text:new Date(file.stat.mtime).toLocaleString("ko-KR")});
    }
    const reveal=control(row,"actions","ellipsis","파일 작업: "+path,()=>{
      const previous=this.contentEl.querySelector("[data-action=actions][aria-expanded=true]");
      if(previous && previous!==reveal) {
        previous.ariaExpanded="false";
        previous.nextElementSibling.hidden=true;
      }
      side.hidden=!side.hidden;
      if(!side.hidden && !side.childElementCount)this.fileTools(side,file,center);
      reveal.ariaExpanded=String(!side.hidden);
      this.actionFile=side.hidden ? null : file;
      this.pages.clear();
    });
    const side = strip(row,"rs-ex-tools");
    side.hidden=this.actionFile!==file;
    reveal.ariaExpanded=String(!side.hidden);
    if(this.pinned.has(path))reveal.addClass("rs-flagged");
    if(!side.hidden)this.fileTools(side,file,center);
  }
  fileTools(side,file,center) {
    const {path}=file;
    if (!center) control(side,"links","network","연결 탐색: "+path,()=>this.focusPath(path));
    const pinned = this.pinned.has(path);
    const pin = control(side,"pin","pin",(pinned ? "고정 해제: " : "고정: ")+path,async()=>{
      if (pin.hasAttribute("aria-disabled")) return;
      pin.ariaDisabled = "true";
      try {
        await this.p.update(({filePins = []})=>({
          filePins:pinned ? filePins.filter(key=>key !== path) : [...new Set([path,...filePins])]
        }));
      } catch (error) { new Notice(error.message); }
      finally { pin.removeAttribute("aria-disabled"); }
    });
    pin.ariaPressed = String(pinned);
    control(side,"template","layout-template","양식으로 연결: "+path,()=>this.p.linkedRecord(file));
    control(side,"record","file-plus-2","이 파일과 연결된 새 기록: "+path,()=>{
      this.p.editLinked(this.p.capture("","memo"),file);
    });
  }
}

module.exports = { Explorer, EXPLORE };
