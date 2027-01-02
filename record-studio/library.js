const { ItemView, Notice, setIcon, Menu } = require("obsidian");
const { capture, due, localDay, search, digest, collections, initialFilter } = require("./model");
const { strip, action, badge, revealList, savedNotice, cached } = require("./ui");
const {id,copyOf}=require("./recovery");
const { Review } = require("./forms");
const { Manager, Builder, Guide } = require("./studio");
const { Browse, caption } = require("./browse");
const {active,desk,dayOf,connectRow}=require("./planner");
const {agenda}=require("./calendar");
const {openPlace,placeFor}=require("./places");
const { inherit, extras } = require("./context");
const { contextOf } = require("./facets");
const { isDetail } = require("./specialties");
const { sourceBody } = require("./links");
const { stripSummary } = require("./doc-sync");
const { PreviewPanel, QuickPreviewModal } = require("./preview");
const { filterDisplayTags, parseTaskStats } = require("./task-utils");
const { renderHome } = require("./home");
const {VIEW}=require("./model");
const {FOLDER}=require("./store");
const mainButtons=".rs-open, tbody td:first-child button";
const fieldOrder=new Intl.Collator("ko",{numeric:true});
const {Shelf}=require("./tab-view");
const {scopes,sorts,refine,eligible}=require("./tabs");
function options(el,items) {
  for(const [value,text] of items) el.createEl("option",{value,text});
}
function select(parent, label, items, value, change) {
  const el = parent.createEl("select",{attr:{"aria-label":label}});
  options(el,items);
  el.value = value;
  el.onchange = () => change(el.value);
  return el;
}
function actions(anchor) {
  const menu=new Menu();
  const add=(icon,label,run)=>menu.addItem(i=>i.setIcon(icon).setTitle(label).onClick(run));
  const show=()=>{
    if(!anchor.getBoundingClientRect) return menu.showAtMouseEvent(anchor);
    const {left:x,bottom:y}=anchor.getBoundingClientRect();
    menu.showAtPosition({x,y});
  };
  return {menu,add,show};
}
const ZOTERO_META_RE = /^(?:Citekey|Authors?|Year|DOI|URL|Title|Journal|Tags|Date|Created|Modified)\s*:\s*.*$/i;
const BOILERPLATE_LINE_RE = /^(?:to\s*do|review|idea|day\s*planner)\s*:?$/i;
const HR_RE = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const PRIORITY_EMOJI_RE = /(?:🔺|⏫|🔼|🔽|⏬|⬆\uFE0F?|⬇\uFE0F?)/g;

function normalizeCompare(text) {
  return String(text ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[\s"'“”‘’()[\].,:;\-–—]+|[\s"'“”‘’()[\].,:;\-–—]+$/g, "")
    .trim();
}

function titleEchoCandidates(title) {
  const candidates = new Set();
  const norm = normalizeCompare(title);
  if (norm) candidates.add(norm);
  const raw = String(title ?? "").trim();
  const citeMatch = raw.match(/^@[^\s]+\s*[-–—:]\s*(.+)$/);
  if (citeMatch) {
    const after = normalizeCompare(citeMatch[1]);
    if (after) candidates.add(after);
  }
  return candidates;
}

function unwrapInline(text) {
  return text
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, alias) => (alias !== undefined ? alias : target.split("/").pop()).trim())
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|~~|\*|`/g, "");
}

function cleanSnippet(raw, title = "") {
  const text = stripSummary(String(raw ?? ""))
    // Strip fenced code blocks including unclosed trailing fences (e.g. ```tasks ...).
    .replace(/(?:^|\r?\n)[ \t]*(`{3,})[^\n]*(?:\r?\n[\s\S]*?(?:\r?\n[ \t]*\1[ \t]*(?=\r?\n|$)|$)|$)/g, "\n")
    .replace(/(?:^|\r?\n)[ \t]*(~{3,})[^\n]*(?:\r?\n[\s\S]*?(?:\r?\n[ \t]*\1[ \t]*(?=\r?\n|$)|$)|$)/g, "\n")
    // Strip Templater and Mustache expressions including truncated ones.
    .replace(/<%[\s\S]*?(?:%>|$)/g, " ")
    .replace(/\{\{[\s\S]*?(?:\}\}|$)/g, " ");

  const rawLines = text.split(/\r?\n/);
  const lines = [];
  for (let line of rawLines) {
    line = line.trim();
    if (!line || HR_RE.test(line)) continue;
    line = line.replace(/^(?:>[ \t]?)+/, "").trim();
    if (!line || HR_RE.test(line)) continue;
    line = line.replace(/^#{1,6}[ \t]+/, "").trim();
    if (!line) continue;
    line = line.replace(/\[\s*(?:to\s*do|review|idea|day\s*planner)\s*\]/gi, " ").trim();
    if (!line || BOILERPLATE_LINE_RE.test(line)) continue;

    let checked = false;
    const taskMatch = line.match(/^(?:[-*+]|\d+\.)?[ \t]*\[([ xX])\][ \t]*(.*)$/);
    if (taskMatch) {
      checked = taskMatch[1].toLowerCase() === "x";
      line = taskMatch[2].trim();
      if (!line) continue;
    } else {
      line = line.replace(/^(?:[-*+]|\d+\.)[ \t]+/, "").trim();
    }
    line = line.replace(PRIORITY_EMOJI_RE, " ");
    line = line.replace(/\[\s\]/g, " ");
    line = unwrapInline(line).replace(/\s+/g, " ").trim();
    if (!line || HR_RE.test(line) || BOILERPLATE_LINE_RE.test(line) || ZOTERO_META_RE.test(line)) continue;
    lines.push(checked ? "✓ " + line : line);
  }

  const echoes = title ? titleEchoCandidates(title) : null;
  if (echoes?.size) {
    while (lines.length && echoes.has(normalizeCompare(lines[0]))) {
      lines.shift();
    }
  }

  const deduped = [];
  for (const line of lines) {
    if (deduped.length && deduped[deduped.length - 1] === line) continue;
    deduped.push(line);
  }
  return deduped.join(" · ");
}
const snippetCache = new WeakMap();
function rowSnippet(row, previewKey) {
  let entry = snippetCache.get(row);
  if (!entry) {
    const bodyText = typeof row.body === "string" ? sourceBody(row).body : "";
    entry = { prose: cleanSnippet(bodyText, row.title || ""), fields: Object.create(null) };
    snippetCache.set(row, entry);
  }
  if (!previewKey) return entry.prose.slice(0, 180);
  if (!(previewKey in entry.fields)) entry.fields[previewKey] = cleanSnippet(row.fields?.[previewKey], "");
  return entry.fields[previewKey].slice(0, 180);
}
function quickRow(value, filter, p, create) {
  const {type,collection}=filter;
  const url = /^https?:\/\/\S+$/i.test(value.trim());
  const row = p.capture(value, create || (url && (!type || type === "memo") ? "bookmark" : type || "memo"), collection);
  const link = p.kind(row.type).fields.find(f => f.type === "url");
  if (url && link) {
    try {
      const parsed = new URL(value.trim());
      row.fields[link.key] = parsed.href;
      row.title = parsed.hostname;
      row.body = "";
    } catch { /* Keep unrecognised text as a plain note. */ }
  }
  return inherit(row,filter);
}
class Library extends ItemView {
  constructor(leaf,p) {
    super(leaf);
    this.p = p;
    this.filter = initialFilter();
    this.limit = 60;
    this.pendingQuick=0;
    this.queryFrame = null;
    this.previewOpen = false;
    this.previewPath = "";
    this.previewTimer = null;
    this.browseAll = false;
  }
  getViewType() { return VIEW; }
  getDisplayText() { return "기록실"; }
  getIcon() { return "library"; }
  isHomeMode() {
    const f = this.filter;
    return !this.browseAll
      && !f.type
      && !(f.query || "").trim()
      && f.scope === "all"
      && !f.collection
      && !f.source
      && !f.audit
      && !f.property
      && !f.value
      && !f.when
      && !f.where
      && !f.topic
      && !f.chronological
      && !(this.rules?.length);
  }
  goHome() {
    this.browseAll = false;
    this.expanded = false;
    this.browse.axis = "";
    this.closePreview();
    this.change(initialFilter());
  }
  async onOpen() {
    const {contentEl:root,p} = this;
    this.last=this.shortcuts=this.cache=this.catalog=this.nodes=this.rowStyle=this.memo=null;
    this.lastRows=[];
    root.empty();
    root.addClass("rs-view","rs-library");
    p.views.add(this);
    const hub = root.createDiv("rs-hub");
    this.hub = hub;

    // Single 44px topbar: title | inline search | 오늘 일지 | + 새 기록 | ···
    const header = strip(hub,"rs-header rs-topbar");
    const headerTitle = header.createEl("button", {
      cls: "rs-topbar-brand",
      attr: { type: "button", title: "기록실 홈으로", "aria-label": "기록실 홈으로" }
    });
    headerTitle.createEl("h2",{text:"기록실"});
    headerTitle.onclick = () => this.goHome();
    this.headerCount = headerTitle.createSpan({ cls: "rs-header-count", attr: { role: "status" } });

    const searchBox = strip(header,"rs-search rs-topbar-search");
    setIcon(searchBox.createSpan(),"search");
    this.query = searchBox.createEl("input",{attr:{type:"search",placeholder:"검색 · 초성 · #태그","aria-label":"기록 검색"}});
    this.query.oninput = () => {
      this.cancelQueryFrame();
      const win = this.query.ownerDocument?.defaultView || window;
      this.queryFrame = win.requestAnimationFrame(() => {
        this.queryFrame = null;
        if (this.query) this.change({query:this.query.value});
      });
    };
    this.clearQuery = action(searchBox,"x","검색어 지우기",()=>{
      this.cancelQueryFrame();
      this.change({query:""});
      this.query.focus();
    });

    const todayBtn = action(header,"calendar-check","오늘 일지 열기",()=>void p.openTodayDailyNote(),"오늘 일지");
    todayBtn.addClass("rs-topbar-today");
    this.newRecord=action(header,"plus","양식을 골라 기록",()=>{
      if(this.create)p.edit(quickRow("",this.filter,p,this.create));
      else p.pick(this.filter.collection,this.filter);
    },"새 기록");
    this.newRecord.addClass("mod-cta","rs-topbar-new");
    this.toolsBtn=action(header,"ellipsis","더 보기",e=>this.toolsMenu(e.currentTarget));
    this.toolsBtn.addClass("rs-tools-btn");
    this.toolsBtn.setAttribute("aria-haspopup","menu");

    // Contextual subbar (shown ONLY outside Home mode)
    const subbar = strip(hub,"rs-subbar");
    this.subbar = subbar;
    subbar.hidden = true;
    const subLeft = strip(subbar,"rs-subbar-left");
    this.backHomeBtn = action(subLeft,"arrow-left","기록실 홈으로",()=>this.goHome(),"홈");
    this.backHomeBtn.addClass("rs-subbar-back");
    this.subTitleWrap = strip(subLeft,"rs-subbar-title");
    this.subIcon = this.subTitleWrap.createSpan({cls:"rs-subbar-icon",attr:{"aria-hidden":"true"}});
    this.subTitle = this.subTitleWrap.createEl("h3",{text:""});
    this.subCount = this.subTitleWrap.createSpan({cls:"rs-subbar-count"});
    this.statusPills = strip(subbar,"rs-status-pills");
    const subRight = strip(subbar,"rs-subbar-right");
    this.toggle = action(subRight,"list-filter","필터와 정렬",()=>{this.expanded=!this.expanded;this.draw();},"필터");
    this.mode = action(subRight,"table-2","표 보기",()=>{this.table=!this.table;this.draw();revealList(this.results);},"표");
    this.previewBtn = action(subRight,"panel-right","미리보기",()=>this.togglePreview(),"미리보기");
    this.previewBtn.ariaPressed = "false";
    this.subAdd = action(subRight,"plus","이 양식으로 새 기록",()=>{
      if(this.filter.type) p.edit(quickRow("",this.filter,p,this.filter.type));
      else p.pick(this.filter.collection,this.filter);
    });
    this.subAdd.addClass("rs-subbar-add");

    this.extra = strip(hub,"rs-extra");
    this.extra.hidden = true;
    this.types = select(this.extra,"양식",[],"",type=>this.change({type,property:"",value:""}));
    this.collection = select(this.extra,"태그 모음",[],"",collection=>this.change({collection}));
    this.property = select(this.extra,"항목 조건",[],"",property=>this.change({property,value:""}));
    this.value = select(this.extra,"항목 값",[],"",value=>this.change({value}));
    this.order = select(this.extra,"정렬",Object.entries(sorts),"updated",sort=>this.change({sort}));
    action(this.extra,"bookmark","저장한 보기",e=>this.savedMenu(e.currentTarget),"저장한 보기");

    // Keep compatibility elements safely instantiated & hidden so external callers never throw.
    const doc = root.ownerDocument || document;
    const openResume = () => p.drafts.length>1 ? p.recoveryDialog() : p.resume();
    const openPlanner = () => {
      const date=dayOf(p,this.filter);
      if(active(p)) desk(p,date);
      else agenda(p,date);
    };
    this.resume = doc.createElement("button");
    this.resume.type = "button";
    this.resume.onclick = openResume;
    this.planner = doc.createElement("button");
    this.planner.type = "button";
    this.planner.dataset.connected = String(!!active(p));
    this.planner.onclick = openPlanner;
    const hiddenChrome = hub.createDiv("rs-hidden-chrome");
    hiddenChrome.hidden = true;
    const captureWrap = hiddenChrome.createDiv("rs-capture-wrap");
    this.captureWrap = captureWrap;
    const captureLine = strip(captureWrap,"rs-capture");
    this.quick = captureLine.createEl("input",{attr:{type:"text",placeholder:"한 줄 메모 또는 링크","aria-label":"한 줄 기록"}});
    this.quickId=id();
    this.send = action(captureLine,"corner-down-left","바로 저장",()=>this.saveQuick());
    this.recent = strip(captureWrap,"rs-recent");
    this.bookmarks = strip(hiddenChrome,"rs-recent rs-bookmarks");
    const shelfHost = strip(hiddenChrome,"rs-tabs");
    this.shelf=new Shelf(this,shelfHost,actions);
    this.usedForms = strip(hiddenChrome,"rs-used-forms");
    this.browse=new Browse(this,hiddenChrome);
    if (this.browse.bar) this.extra.prepend(this.browse.bar);
    this.browse.chips?.remove();
    this.browse.panel?.remove();
    if (this.browse.chips) hub.insertBefore(this.browse.chips, this.extra.nextSibling);
    if (this.browse.panel) hub.insertBefore(this.browse.panel, this.browse.chips.nextSibling);

    this.warning=action(hub,"file-warning","형식을 확인할 기록 보기",e=>this.warningMenu(e.currentTarget));
    this.warning.addClass("rs-warning");
    this.warningText=this.warning.createSpan();
    this.info = strip(hub,"rs-info");
    const workspace = hub.createDiv("rs-workspace");
    this.workspace = workspace;
    this.results = workspace.createDiv("rs-results");
    this.previewPane = workspace.createEl("aside",{cls:"rs-preview-pane"});
    this.previewPane.hidden = true;
    this.previewPanel = new PreviewPanel(p,this.previewPane,{
      onClose:()=>this.closePreview(),
      onMutate:()=>{ void this.p.reload(); }
    });
    this.query.onkeydown=this.results.onkeydown=e=>this.navigate(e);
    this.results.onscroll=()=>{this.scrolled=this.results.scrollTop>0;};
    this.draw();
    if (p.ensureLoaded) p.ensureLoaded();
    else void p.reload();
  }
  rowByPath(path) {
    if (!path) return null;
    return this.p.rowsByPath?.get(path) || this.lastRows?.find(r => r.path === path) || null;
  }
  isWidePreview() {
    return (this.contentEl?.clientWidth || 0) >= 820;
  }
  markPreviewing(path) {
    if (!this.results) return;
    for (const el of this.results.querySelectorAll(".is-previewing")) el.classList.remove("is-previewing");
    if (!path) return;
    for (const el of this.results.querySelectorAll("[data-record-path]")) {
      if (el.dataset.recordPath === path) {
        el.classList.add("is-previewing");
        break;
      }
    }
  }
  previewRow(row) {
    if (!row) return;
    if (!this.isWidePreview()) {
      new QuickPreviewModal(this.p, row).open();
      return;
    }
    this.previewOpen = true;
    this.previewPath = row.path;
    this.previewPane.hidden = false;
    this.hub?.classList.add("rs-preview-open");
    this.previewBtn?.setAttribute("aria-pressed", "true");
    this.markPreviewing(row.path);
    this.previewPanel?.show(row);
  }
  closePreview() {
    clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.previewOpen = false;
    this.previewPath = "";
    if (this.previewPane) this.previewPane.hidden = true;
    this.hub?.classList.remove("rs-preview-open");
    this.previewBtn?.setAttribute("aria-pressed", "false");
    this.markPreviewing("");
    this.previewPanel?.clear();
  }
  togglePreview() {
    if (this.previewOpen) {
      this.closePreview();
      return;
    }
    const focused = this.results?.ownerDocument?.activeElement;
    const focusedPath = focused && this.results.contains(focused)
      ? focused.closest("[data-record-path]")?.dataset.recordPath
      : "";
    const targetRow = this.rowByPath(focusedPath) || this.lastRows?.[0] || null;
    if (!targetRow) {
      if (this.isWidePreview()) {
        this.previewOpen = true;
        this.previewPane.hidden = false;
        this.hub?.classList.add("rs-preview-open");
        this.previewBtn?.setAttribute("aria-pressed", "true");
        this.previewPanel?.clear();
        this.previewPane.createDiv({ cls: "rs-pv-empty", text: "미리볼 기록을 선택하세요." });
      }
      return;
    }
    this.previewRow(targetRow);
  }
  navigate(e) {
    if(e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const fromSearch=e.target===this.query;
    if(!fromSearch && !e.target.matches(".rs-open, tbody td:first-child button")) return;
    if(!fromSearch && (e.key===" " || e.code==="Space")) {
      const line=e.target.closest("[data-record-path]");
      const row=this.rowByPath(line?.dataset.recordPath);
      if(row) {
        e.preventDefault();
        e.stopPropagation();
        this.previewRow(row);
      }
      return;
    }
    if(fromSearch && e.key!=="ArrowDown") return;
    if(!["ArrowDown","ArrowUp","Home","End","Escape"].includes(e.key)) return;
    const items=Array.from(this.results.querySelectorAll(mainButtons));
    const index=items.indexOf(e.target);
    const next={ArrowDown:index+1,ArrowUp:index-1,Home:0,End:items.length-1,Escape:-1}[e.key];
    const target=next<0 ? this.query : items[next];
    if(!target && e.key==="ArrowDown" && index===items.length-1){
      const more=this.results.querySelector(":scope > .rs-more");
      if(more){e.preventDefault();e.stopPropagation();more.click();}
      return;
    }
    if(!target) return;
    e.preventDefault();
    e.stopPropagation();
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"nearest",inline:"nearest"});
    if(this.previewOpen && this.isWidePreview() && target!==this.query) {
      const path=target.closest?.("[data-record-path]")?.dataset.recordPath;
      const row=this.rowByPath(path);
      if(row && path!==this.previewPath) {
        clearTimeout(this.previewTimer);
        this.previewPath=path;
        this.markPreviewing(path);
        this.previewTimer=setTimeout(()=>{
          this.previewTimer=null;
          if(this.previewOpen && this.isWidePreview() && this.previewPath===path) {
            this.previewPanel?.show(row);
          }
        },60);
      }
    }
  }
  clearQuick(reset=true) {
    clearTimeout(this.quickTimer);
    this.quickTimer=null;
    this.p.recovery.drop(this.quickId);
    if(reset) this.quick.value="";
    this.syncCaptureActive?.();
  }
  checkpoint() {
    const row=this.quickDraft();
    if(row) this.p.recovery.put(row.draftId,row);
    return row;
  }
  quickDraft(take=false) {
    clearTimeout(this.quickTimer);
    this.quickTimer=null;
    if(!this.quick?.value.trim()) return;
    const row=quickRow(this.quick.value,this.filter,this.p,this.create);
    row.draftId=this.quickId;
    if(take) {
      this.quick.value="";
      this.quickId=id();
      this.syncCaptureActive?.();
    }
    return row;
  }
  cancelQueryFrame() {
    if (!this.queryFrame) return;
    const win = this.query?.ownerDocument?.defaultView || window;
    win.cancelAnimationFrame(this.queryFrame);
    this.queryFrame = null;
  }
  async onClose() {
    this.cancelQueryFrame();
    clearTimeout(this.captureBlurTimer);
    this.captureBlurTimer = null;
    clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.previewPanel?.destroy();
    this.previewPanel = null;
    const row=this.checkpoint();
    if(row && !this.quick.disabled) this.p.drafts.push({...row,draftAt:Date.now()});
    this.shelf.observer.disconnect();
    this.p.views.delete(this);
    this.contentEl.empty();
  }
  async saveQuick() {
    const { quick,p } = this;
    if (quick.disabled || !quick.value.trim()) return;
    // Hand off this draft before awaiting I/O. Further input owns a new checkpoint.
    const value=quick.value,filter=JSON.stringify(this.filter);
    const row=this.quickDraft(true), fresh=this.quickId;
    p.recovery.put(row.draftId,row);
    this.pendingQuick++;
    this.send.setAttribute("aria-busy","true");
    if(quick.ownerDocument.activeElement===this.send)quick.focus();
    try {
      await p.write(row);
    } catch(e) {
      if(quick.isConnected && this.quickId===fresh && !quick.value && filter===JSON.stringify(this.filter)){
        this.quickId=row.draftId;
        quick.value=value;
        new Notice(e.message);
      }else{
        p.drafts.push({...row,draftAt:Date.now()});
        p.redraw();
        new Notice(e.message+" · 저장하지 못한 기록은 초안에서 이어 쓸 수 있습니다.");
      }
      return;
    } finally {
      if(!--this.pendingQuick)this.send.removeAttribute("aria-busy");
    }
    p.recovery.drop(row.draftId);
    savedNotice(p.kind(row.type).name+" 저장 완료",quick);
  }
  openSaved(view) {
    this.table=!!view.table;
    this.change({...initialFilter(),...view.filter},view.rules||[]);
    this.quick.focus();
  }
  warningMenu(anchor) {
    const {show,add}=actions(anchor);
    for(const path of this.p.store.warnings) add("file-text",path,()=>this.p.openNote(path));
    show();
  }
  toolsMenu(anchor) {
    const {p,filter}=this;
    const rows=this.lastRows||[];
    const {menu,show}=actions(anchor);
    const addOpt=(icon,label,run,disabled=false)=>menu.addItem(i=>{
      i.setIcon(icon).setTitle(label).onClick(run);
      if(disabled) i.setDisabled(true);
    });
    addOpt("sliders-horizontal","양식 관리",()=>new Manager(p).open());
    addOpt("folder-search","연결 탐색기",()=>p.openExplorer());
    addOpt("calendar-clock","일정과 기록(달력)",()=>{
      const date=dayOf(p,filter);
      if(active(p)) desk(p,date);
      else agenda(p,date);
    });
    addOpt("bell","생활과 알림",()=>p.openReminders());
    menu.addSeparator();
    addOpt("panels-top-left","분야 작업대",()=>require("./lab-view").openLab(p,rows),!rows.length);
    addOpt("blocks","분야 도구 모음",()=>require("./lab-tool-view").openTools(p,rows,filter.type));
    addOpt("chart-column","통계",()=>p.openStats({...require("./stats").initial(),
      types:filter.type?[filter.type]:[],paths:rows.length===p.rows.length&&!filter.type&&!filter.query?[]:rows.map(r=>r.path)}),!rows.length);
    menu.addSeparator();
    addOpt("book-open","사용법과 양식 문법 가이드",()=>new Guide(p).open());
    addOpt("file-plus-2","새 양식 노트 만들기",()=>p.createFormNote());
    addOpt("file-pen-line","초안 이어 쓰기",()=>p.drafts.length>1?p.recoveryDialog():p.resume(),!p.draft);
    menu.addSeparator();
    addOpt("copy","결과 Markdown 복사",async()=>{
      try {
        await navigator.clipboard.writeText(digest(rows,id=>p.kind(id)));
        new Notice(rows.length===1?"1개 기록을 복사했습니다.":rows.length+"개 기록을 복사했습니다.");
      } catch { new Notice("클립보드에 접근할 수 없습니다."); }
    },!rows.length);
    show();
  }
  savedMenu(anchor) {
    const {menu,add,show}=actions(anchor);
    const {p,filter} = this;
    const views = p.prefs.saved;
    const def = p.kind(filter.type).fields.find(f=>f.key===filter.property);
    const name = [filter.audit && "출처 점검",caption(filter),filter.chronological?"일정순":"",filter.query,filter.source,filter.collection,filter.type && p.kind(filter.type).name,
      def?.label,filter.value,...this.rules.map(r=>(r.exclude?"제외 ":"")+r.value),scopes[filter.scope],!filter.chronological&&this.order.selectedOptions[0].text,this.table?"표":""].filter(Boolean).join(" · ");
    const current = {name,filter:{...filter},table:!!this.table};
    if(this.rules.length)current.rules=this.rules;
    add("plus","현재 보기를 탭으로",()=>this.shelf.current());
    if (!views.some(v=>v.name===name)) add("bookmark-plus","현재 보기 저장",()=>p.updateFromControl(({saved})=>({saved:[...saved,current]})));
    for (const v of views) add("bookmark",v.name,()=>this.openSaved(v));
    if (views.length) {
      menu.addSeparator();
      for (const v of views) add("x","보기 삭제 · "+v.name,()=>p.updateFromControl(({saved})=>({saved:saved.filter(x=>x!==v)})));
    }
    menu.addSeparator();
    add("history","초안 및 기기 저장본 관리",()=>p.recoveryDialog());
    show();
  }
  change(values,rules) {
    if(values.scope) {
      this.shelf.active=rules?null:this.shelf.source.items.find(t=>t.id===values.scope && !t.hidden);
      this.rules=rules||[];
    }else if(values.type!==undefined && values.type!==this.filter.type)this.rules=[];
    const switched=values.scope && values.scope!==this.filter.scope;
    Object.assign(this.filter,values);
    this.limit = 60;
    this.resetScroll=true;
    this.draw();
    if(switched) revealList(this.results);
  }
  renderSubbar(rows, date) {
    const { p, filter } = this;
    const type = filter.type ? p.kind(filter.type) : null;
    if (this.subIcon) {
      this.subIcon.empty();
      if (type) {
        this.subIcon.hidden = false;
        this.subIcon.style.setProperty("--ink", type.color || "#36ac97");
        setIcon(this.subIcon, type.icon || "file-text");
      } else {
        this.subIcon.hidden = true;
      }
    }
    const label = type
      ? type.name
      : (filter.query || "").trim()
        ? `"${filter.query.trim()}"`
        : filter.audit
          ? "출처 점검"
          : filter.scope === "review"
            ? "복습 예정"
            : filter.scope === "star"
              ? "즐겨찾기"
              : filter.scope === "today"
                ? "오늘"
                : filter.collection
                  ? `#${filter.collection}`
                  : "전체 기록";
    if (this.subTitle) this.subTitle.textContent = label;
    if (this.subCount) this.subCount.textContent = p.ready ? String(rows.length) : "…";
    if (this.subAdd) {
      this.subAdd.hidden = !type;
      if (type) {
        this.subAdd.ariaLabel = this.subAdd.title = `${type.name} 새 기록`;
      }
    }
    if (!this.statusPills) return;
    this.statusPills.empty();
    if (!type) {
      this.statusPills.hidden = true;
      return;
    }
    const statusField = type.fields?.find(f => !f.hidden && f.type === "select" && Array.isArray(f.options) && f.options.length > 0 && f.options.length <= 6);
    if (!statusField) {
      this.statusPills.hidden = true;
      return;
    }
    const baseFilter = { ...filter, property: "", value: "" };
    const allOfType = search(p.rows, baseFilter, p.byId, date);
    const optionCounts = new Map();
    for (const r of allOfType) {
      const v = r.fields?.[statusField.key];
      if (v) optionCounts.set(v, (optionCounts.get(v) || 0) + 1);
    }
    this.statusPills.hidden = false;
    const allActive = !filter.value || filter.property !== statusField.key;
    const allPill = this.statusPills.createEl("button", {
      cls: "rs-status-pill",
      attr: { type: "button", "aria-pressed": String(allActive) }
    });
    allPill.createSpan({ text: "전체" });
    allPill.createSpan({ cls: "rs-status-pill-count", text: String(allOfType.length) });
    allPill.onclick = () => this.change({ property: "", value: "" });
    for (const opt of statusField.options) {
      const activePill = filter.property === statusField.key && filter.value === opt;
      const n = optionCounts.get(opt) || 0;
      const pill = this.statusPills.createEl("button", {
        cls: "rs-status-pill",
        attr: { type: "button", "aria-pressed": String(activePill) }
      });
      pill.createSpan({ text: opt });
      pill.createSpan({ cls: "rs-status-pill-count", text: String(n) });
      pill.onclick = () => {
        if (activePill) this.change({ property: "", value: "" });
        else this.change({ property: statusField.key, value: opt });
      };
    }
  }
  filters() {
    const {p,filter} = this;
    this.extra.hidden=!this.expanded;
    this.toggle.ariaExpanded = String(this.expanded);
    this.toggle.ariaPressed = String(this.expanded||!!filter.collection||!!filter.value);
    if (!this.expanded) return;
    const fill = (el,title,items,selected) => {
      el.empty();
      options(el,[["",title],...items]);
      if (selected && !items.some(([v])=>v===selected)) options(el,[[selected,selected]]);
      el.value=selected;
    };
    if (this.cache?.rows!==p.rows || this.cache.catalog!==p.types || this.cache.type!==filter.type || this.cache.key!==filter.property) {
      const fields = eligible(p.kind(filter.type));
      const values = filter.property ? [...new Set(p.rows.filter(r=>r.type===filter.type)
        .map(r=>r.fields[filter.property]).filter(Boolean))].sort(fieldOrder.compare) : [];
      fill(this.collection,"모든 태그",collections(p.rows).map(([tag,n])=>[tag,tag+" ("+n+")"]),filter.collection);
      fill(this.property,"모든 항목",fields.map(f=>[f.key,f.label]),filter.property);
      fill(this.value,"모든 값",values.map(v=>[v,v]),filter.value);
      this.property.hidden=!fields.length;
      this.value.hidden=!filter.property;
      this.cache={rows:p.rows,catalog:p.types,type:filter.type,key:filter.property};
    }
    for(const key of ["collection","property","value"]) this[key].value=filter[key];
  }
  draw() {
    this.shelf.sync();
    const {p,filter,results} = this;
    const date=localDay(), key=JSON.stringify([filter,this.rules]);
    const home = this.isHomeMode();
    if (this.advanced!==p.prefs.advanced) this.expanded=this.advanced=p.prefs.advanced;
    const state=[p.rows,p.store.warnings.size,p.prefs,p.ready,p.failed,p.draft,p.drafts?.length||0,active(p),this.limit,this.table,this.expanded,this.browse.axis,date,key,this.shelf.active?.id,home];
    const reset=this.resetScroll && this.scrolled;
    this.resetScroll=false;
    if(this.last?.every((v,i)=>v===state[i])) {
      if(reset) results.scrollTop=0;
      return;
    }
    this.hub?.classList.toggle("rs-is-home", home);
    this.hub?.classList.toggle("rs-in-collection", !home && Boolean(filter.type));
    if (this.subbar) this.subbar.hidden = home;
    this.warning.hidden=!p.store.warnings.size;
    this.warningText.textContent="목록 제외 "+p.store.warnings.size+"건 · 원문 확인";
    if (this.resume) {
      this.resume.hidden = !p.draft;
      this.resume.ariaLabel = this.resume.title = (p.drafts.length>1?"복구함":"초안 이어 쓰기")+" · "+p.drafts.length+"개";
    }
    if (this.planner) this.planner.dataset.connected=String(!!active(p));
    this.clearQuery.hidden=!filter.query;
    if (this.query.value !== filter.query) this.query.value = filter.query;
    const create=this.shelf.active?.create;
    this.create=p.byId.has(create)?create:"";
    this.newRecord.ariaLabel=this.newRecord.title=this.create?p.kind(this.create).name+" 작성":"양식을 골라 기록";
    if (this.headerCount) this.headerCount.textContent = "";

    if (home) {
      if (this.previewOpen) this.closePreview();
      this.extra.hidden = true;
      if (this.browse.chips) this.browse.chips.hidden = true;
      if (this.browse.panel) this.browse.panel.hidden = true;
      this.info.empty();
      const showHomeInfo = Boolean(p.settingsBlocked || p.failed);
      this.info.toggleClass("rs-info-quiet", !showHomeInfo);
      if (showHomeInfo) {
        if (p.settingsBlocked) this.info.createSpan({ cls: "rs-issue", text: "설정 복구 필요 · 읽기 전용" });
        if (p.failed) action(this.info, "refresh-cw", "기록 다시 읽기", () => p.reload(), "다시 읽기");
      }
      this.lastRows = p.rows;
      this.rowStyle = null;
      renderHome(this, results, p);
      this.last = state;
      return;
    }

    // Card lists update in place; leave scroll anchoring to the browser.
    const offset=this.table && this.scrolled && !reset ? results.scrollTop : 0;
    const typeCounts = p.typeCounts?.() || new Map();
    const usedTypes = p.types
      .filter(t => (typeCounts.get(t.id) || 0) > 0)
      .sort((a, b) => (typeCounts.get(b.id) || 0) - (typeCounts.get(a.id) || 0) || a.name.localeCompare(b.name));
    if (this.catalog !== p.types || this.catalogRows !== p.rows || this.catalogType !== filter.type) {
      this.catalog = p.types;
      this.catalogRows = p.rows;
      this.catalogType = filter.type;
      this.types.empty();
      this.types.createEl("option", { text: `모든 양식 (${p.rows.length})`, value: "" });
      for (const t of usedTypes) {
        const n = typeCounts.get(t.id) || 0;
        this.types.createEl("option", { text: `${t.name} (${n})`, value: t.id });
      }
      if (filter.type && !usedTypes.some(t => t.id === filter.type)) {
        const sel = p.kind(filter.type);
        this.types.createEl("option", { text: `${sel.name} (0)`, value: sel.id });
      }
    }
    this.types.value = filter.type;
    this.types.hidden = false;
    this.browse.bar.ariaLabel = "분류 탐색";
    this.order.value = filter.sort;
    this.order.hidden=filter.chronological;
    this.filters();
    if(this.highlighted!==this.shelf.active) {
      this.highlighted=this.shelf.active;
      this.shelf.highlight();
    }
    if(this.memo?.data!==p.rows || this.memo.catalog!==p.types || this.memo.date!==date) {
      if(this.nodes && this.memo?.data!==p.rows) {
        const live=new Set(p.rows);
        for(const row of this.nodes.keys()) if(!live.has(row)) this.nodes.delete(row);
      }
      this.memo={data:p.rows,catalog:p.types,date,queries:new Map(),issues:p.rows.some(r=>r.sourceIssue)};
    }
    const rows=this.browse.draw(cached(this.memo.queries,key,()=>refine(search(p.rows,filter,p.byId,date),this.rules,p.byId.get(filter.type))));
    this.lastRows=rows;
    this.renderSubbar(rows, date);
    this.info.empty();
    const countLabel = p.failed ? "갱신 실패" : p.ready ? (rows.length === 1 ? "1개" : rows.length + "개") : "불러오는 중";
    const context = [filter.audit && "출처 점검",filter.source,filter.collection && "#"+filter.collection,filter.value,...this.rules.map(r=>(r.exclude?"제외 ":"")+r.value)].filter(Boolean).join(" · ");
    const hasCompare = rows.some(r=>r.fields?.$steps);
    const hasReview = Boolean(rows.length && filter.scope==="review");
    const hasIssues = Boolean(!filter.audit && this.memo.issues);
    const showInfo = Boolean(p.settingsBlocked || p.failed || hasIssues || context || hasReview || hasCompare || filter.chronological);
    this.info.toggleClass("rs-info-quiet", !showInfo);
    if (showInfo) {
      if(p.settingsBlocked) this.info.createSpan({cls:"rs-issue",text:"설정 복구 필요 · 읽기 전용"});
      if(p.failed) action(this.info,"refresh-cw","기록 다시 읽기",()=>p.reload(),"다시 읽기");
      this.info.createSpan({text:countLabel,attr:{role:"status"}});
      if (hasIssues)
        action(this.info,"unlink","출처 점검",()=>this.change({...initialFilter(),audit:true}),"출처 점검");
      if (context) this.info.createSpan({cls:"rs-context",text:context,attr:{title:context}});
      if (hasReview)
        action(this.info,"play","복습 시작",()=>new Review(p,rows).open(),"복습 시작");
      if (hasCompare) action(this.info,"chart-no-axes-combined","검색 결과로 세부 비교",()=>{
        p.openInsights({mode:"compare",period:"all",type:filter.type||undefined,scope:rows.map(r=>r.path)});
      },"세부 비교").addClass("rs-compare-open");
      if (context || filter.chronological)
        action(this.info,"x","조건 지우기",()=>this.goHome(),"초기화");
    }
    this.mode.ariaPressed = String(!!this.table);
    const focused=results.ownerDocument.activeElement;
    const previous=results.contains(focused)?this.returnTarget(focused):null;
    if (!rows.length) results.empty();
    if (!rows.length) {
      this.last=state;
      if(!p.ready) return;
      const empty = results.createDiv("rs-empty");
      setIcon(empty.createSpan(),"notebook-pen");
      empty.createEl("strong",{text:p.rows.length ? "조건에 맞는 기록이 없습니다" : "첫 기록을 남겨 보세요"});
      if (!p.rows.length) action(empty,"plus","양식 둘러보기",()=>p.pick(),"양식 둘러보기");
      if(!p.rows.length) action(empty,"folder-search","기존 파일 찾기",()=>p.openExplorer(),"기존 파일 찾기");
      if(previous)this.query.focus();
      return;
    }
    const visible = rows.slice(0,this.limit);
    this.patchRows(visible);
    // Evict only after the whole pass: a cached row may still be ahead of the cursor.
    while(this.nodes.size>Math.max(300,visible.length)){
      const stale=this.nodes.keys().next().value;
      this.nodes.delete(stale);
    }
    if (rows.length>this.limit) action(results,"chevron-down","더 보기",()=>{
      const index=this.limit;
      this.limit+=60;
      this.draw();
      results.querySelectorAll(mainButtons)[index]?.focus();
    },"더 보기").addClass("rs-more");
    if(offset || reset) results.scrollTop=offset;
    if(this.previewOpen && this.previewPath && this.previewPanel && !this.previewPane.hidden) {
      const updated=this.p.rowsByPath?.get(this.previewPath) || rows.find(r=>r.path===this.previewPath);
      if(!updated) {
        this.previewPath="";
        this.previewPanel.clear();
        this.previewPane.createDiv({cls:"rs-pv-empty",text:"미리볼 기록을 선택하세요."});
      } else {
        this.markPreviewing(this.previewPath);
        const cur=this.previewPanel.currentRow;
        if(cur && cur.path===updated.path && cur!==updated) {
          const metaChanged=cur.starred!==updated.starred || cur.title!==updated.title || cur.updated!==updated.updated || cur.review!==updated.review;
          if(!updated._partial || metaChanged) this.previewPanel.show(updated);
        }
      }
    }
    this.last=state;
    if(previous && focused!==results.ownerDocument.activeElement)previous();
  }
  returnTarget(button) {
    const line=button.closest("[data-record-path]");
    if(!line)return null;
    const path=line.dataset.recordPath;
    const index=[...this.results.querySelectorAll("[data-record-path]")].indexOf(line);
    const star=button.classList.contains("rs-star");
    return ()=>{
      if(!this.results.isConnected)return;
      const lines=[...this.results.querySelectorAll("[data-record-path]")];
      const target=lines.find(el=>el.dataset.recordPath===path)||lines[Math.min(index,lines.length-1)];
      const next=(star && target?.querySelector(".rs-star"))||target?.querySelector(mainButtons)||this.query;
      next.focus({preventScroll:true});
      next.scrollIntoView({block:"nearest",inline:"nearest"});
    };
  }
  openRow(row,button) {
    void this.p.openNote(row.path);
  }
  patchRows(rows) {
    const {results,p,filter}=this;
    const {type,chronological}=filter;
    const fields=this.table && type?p.kind(type).fields.filter(f=>!f.hidden && (!isDetail(f)||rows.some(r=>r.fields[f.key]))):[];
    const added=this.table?[...new Set(rows.flatMap(r=>(extras(r.fields)||[]).map(([name])=>name)))]:[];
    const style=this.table?["table",p.types,type,JSON.stringify([fields.map(f=>f.key),added])]:
      ["cards",p.types,filter.where,active(p),this.memo.date,chronological];
    if(!this.rowStyle || !style.every((v,i)=>v===this.rowStyle[i])) {
      this.nodes=new Map();
      this.rowStyle=style;
      results.empty();
    }
    let host=results;
    if(this.table) {
      results.querySelector(":scope > .rs-more")?.remove();
      host=results.querySelector("tbody");
      if(!host) {
        results.empty();
        const table=results.createEl("table");
        const head=table.createEl("thead").createEl("tr");
        for(const text of ["제목","양식",...fields.map(f=>f.label),...added,"일정","장소","태그","복습일","수정"])head.createEl("th",{text});
        host=table.createEl("tbody");
      }
    }
    const keep=new Set(rows.map(r=>this.nodes.get(r)));
    const headers=new Map();
    for(const node of [...host.children]) {
      if(!this.table && chronological && node.matches(".rs-day"))headers.set(node.textContent,node);
      else if(!keep.has(node))node.remove();
    }
    let current=host.firstChild,day=null;
    const place=node=>{
      if(node!==current && (current || node.parentNode!==host))host.insertBefore(node,current);
      current=node.nextSibling;
    };
    for(const row of rows) {
      if(!this.table && chronological) {
        const {when}=contextOf(row,p.kind(row.type));
        if(day!==when) {
          const title=when||"일정 미정";
          place(headers.get(title)||host.createEl("h3",{cls:"rs-day",text:title}));
          headers.delete(title);
          day=when;
        }
      }
      const node=this.nodes.get(row)||(this.table?this.tableRow(host,row,fields,added):this.drawRow(row));
      place(node);
      this.nodes.delete(row);
      this.nodes.set(row,node);
    }
    for(const h of headers.values())h.remove();
  }
  tableRow(body,row,fields,added) {
    const tr = body.createEl("tr");
    tr.dataset.recordPath=row.path;
    const title = row.title || "";
    const rowFields = row.fields || {};
    const tagsList = row.tags || [];
    action(tr.createEl("td"),"file-pen-line",title,e=>this.openRow(row,e.currentTarget),title);
    const c=contextOf(row,this.p.kind(row.type)), pairs=new Map(extras(rowFields)||[]);
    for (const value of [this.p.kind(row.type).name,...fields.map(f=>rowFields[f.key]),...added.map(key=>pairs.get(key)),[c.when,c.time].filter(Boolean).join(" "),c.where,tagsList.join(", "),row.review,row.updated?localDay(0,row.updated):""])
      tr.createEl("td",{text:value || "",attr:{title:value || ""}});
    return tr;
  }
  drawRow(row) {
    const {p} = this;
    const type = p.kind(row.type);
    const title = row.title || "";
    const rowFields = row.fields || {};
    const tagsList = row.tags || [];
    const line = this.results.createDiv("rs-row");
    line.dataset.recordPath=row.path;
    line.style.setProperty("--ink",type.color);
    const main = line.createEl("button",{cls:"rs-open",attr:{type:"button","aria-label":title+" · "+type.name}});
    main.onclick = () => {
      if (this.previewOpen && this.isWidePreview()) {
        this.previewRow(row);
      } else {
        this.openRow(row, main);
      }
    };
    main.ondblclick = () => this.openRow(row, main);
    const meta = main.createSpan("rs-line rs-meta");
    badge(meta,type);
    const taskStats = parseTaskStats(typeof row.body === "string" ? row.body : "");
    if (taskStats.total > 0) {
      const done = taskStats.done === taskStats.total;
      meta.createSpan({
        cls: "rs-task-pill" + (done ? " is-done" : ""),
        text: `✓ ${taskStats.done}/${taskStats.total}`,
        attr: { title: "할 일 완료 현황" }
      });
    }
    const status = type.fields.find(f=>!f.hidden && f.type==="select" && rowFields[f.key]);
    if (row.sourceIssue) meta.createSpan({cls:"rs-issue",text:row.sourceIssue});
    if (status) meta.createSpan({text:rowFields[status.key]});
    if (row.review) meta.createSpan({cls:due(row)?"rs-due":"",text:"복습 "+row.review.slice(5)});
    const dir = row.path?.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : "";
    if (dir && dir !== FOLDER) {
      const folderLabel = dir.split("/").pop();
      meta.createSpan({cls:"rs-folder-crumb",text:folderLabel,attr:{title:dir}});
    }
    const copy=main.createSpan("rs-copy");
    copy.createEl("strong",{text:title});
    const {when,time,where}=contextOf(row,type);
    const showWhen = !this.filter.chronological && when && title.trim() !== when;
    const facts=[showWhen && when,time || (this.filter.chronological && when && "종일"),where && where!==this.filter.where && where.replaceAll("/"," › ")].filter(Boolean);
    if (facts.length) copy.createSpan({cls:"rs-facts",text:facts.join("  ·  ")});
    const values=(extras(rowFields)||[]).filter(([,value])=>value);
    if(values.length) copy.createSpan({cls:"rs-snippet",text:values.map(([k,v])=>k+" "+v).join(" · ")});
    const chips=[];
    for(const f of type.fields) {
      if(chips.length>=3) break;
      if(f.hidden || f===status) continue;
      const rawVal=rowFields[f.key];
      if(typeof rawVal!=="string" || !rawVal.trim()) continue;
      if(f.type==="date" && (rawVal.trim()===title.trim() || rawVal.trim()===when)) continue;
      const cleanVal=cleanSnippet(rawVal,"");
      if(!cleanVal) continue;
      const truncated=cleanVal.length>36 ? cleanVal.slice(0,35).trimEnd()+"…" : cleanVal;
      chips.push([f.label,truncated]);
    }
    if(chips.length) {
      const chipWrap=copy.createSpan("rs-card-fields");
      for(const [k,v] of chips) {
        const chip=chipWrap.createSpan("rs-card-field");
        chip.createSpan({cls:"rs-card-field-k",text:k});
        chip.createSpan({cls:"rs-card-field-v",text:v});
      }
    }
    const snippet = rowSnippet(row);
    if (snippet) copy.createSpan({cls:"rs-snippet",text:snippet});
    const displayTags = filterDisplayTags(tagsList, row, taskStats.total);
    if (displayTags.length) {
      const tagWrap = copy.createSpan("rs-tags");
      for (const tag of displayTags.slice(0, 3)) {
        tagWrap.createSpan({ cls: "rs-tag-pill", text: tag });
      }
      if (displayTags.length > 3) {
        tagWrap.createSpan({
          cls: "rs-tag-pill rs-tag-more",
          text: `+${displayTags.length - 3}`,
          attr: { title: displayTags.slice(3).join(", ") }
        });
      }
    }
    main.setAttribute("aria-description",[...meta.children,...copy.children].filter(node=>!node.matches(".rs-kind,strong")).map(node=>{
      if(node.matches(".rs-card-fields")) return [...node.children].map(c=>[...c.children].map(s=>s.textContent).join(" ")).join(" · ");
      if(node.matches(".rs-tags")) return [...node.children].map(c=>c.textContent).join(", ");
      return node.textContent;
    }).join(" · "));
    const side = strip(line,"rs-side");
    action(side,"eye","미리보기",()=>this.previewRow(row)).addClass("rs-secondary");
    const star = action(side,"star","즐겨찾기",async () => {
      if(star.ariaBusy==="true")return;
      star.ariaBusy="true";
      try { await p.write({...row,starred:!row.starred},false); }
      catch(e) { new Notice(e.message); }
      finally {star.ariaBusy="false";}
    });
    star.addClass("rs-star");
    star.ariaPressed = String(!!row.starred);
    if (!this.filter.chronological && row.updated) side.createSpan({text:localDay(0,row.updated).slice(5),attr:{title:"수정일"}});
    action(side,"ellipsis","기록 메뉴",e=>this.menu(row,e.currentTarget));
    line.oncontextmenu = e=>{e.preventDefault();this.menu(row,e);};
    return line;
  }
  menu(row,anchor) {
    const p=this.p, {menu,add,show}=actions(anchor);
    add("file-text","노트 편집기에서 열기",()=>p.openNote(row.path));
    add("sliders-horizontal","상세 편집 창 열기",()=>p.edit(row));
    add("timer","활동 타이머",()=>p.openTimer(row));
    if(require("./wellness").forms.includes(row.type)){
      add("bell-plus","알림 추가",()=>{
        const f=row.fields;
        const start=row.type==="medical-history"?f.next:row.type==="skill-session"?f["detail-retry"]:row.type==="skill-goal"?f.due:null;
        p.openReminders("manage",{type:row.type,start,time:f.scheduled});
      });
    }
    add("network","연결 탐색",()=>p.openExplorer(row.path));
    const dir = row.path?.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : "";
    if (dir && dir !== FOLDER)
      add("folder-open","폴더에서 보기",()=>p.openExplorer().then(v=>v?.openFolder ? v.openFolder(dir) : v?.go?.({mode:"folder",path:dir},true)));
    add("panels-top-left","분야 작업대에서 비교",()=>require("./lab-view").openLab(p,p.rows,row));
    const {when,where}=contextOf(row,p.kind(row.type));
    if(where || row.fields.map || row.fields.$geo)
      add("map-pin","지도에서 확인",()=>openPlace(p,placeFor(row,where)));
    add("calendar-days","월간 달력",()=>agenda(p,when||dayOf(p,this.filter)));
    if(active(p)) add("calendar-plus","플래너에 연결",()=>connectRow(p,row));
    add("file-plus-2","이어서 기록",()=>{
      const file=p.app.vault.getAbstractFileByPath(row.path);
      if (!file) return new Notice("원문을 찾지 못했습니다.");
      const next=p.capture("","memo");
      if (when) next.fields.$when=when;
      if (where) next.fields.$where=where;
      next.tags=[...row.tags];
      p.editLinked(next,file);
    });
    const extra=extras(row.fields);
    if (extra?.length) add("list-plus","추가 항목으로 양식 만들기",()=>new Builder(p,{
      name:row.title,group:"내 양식",icon:"list-plus",color:"#329985",
      fields:extra.map(([label])=>({label,type:"text"}))
    },true).open());
    add("copy-plus","복사해서 새 기록",()=>{
      if(require("./wellness").isDose(row.type)){
        const next=p.capture("",row.type);
        next.fields.medicine=row.fields.medicine||"";
        return p.edit(next);
      }
      const {fields}=copyOf(row);
      p.edit({...capture("",row.type,row.source),fields,tags:[...row.tags],body:row.body});
    });
    if (row.source) add("link","출처 열기",()=>p.openSource(row));
    for (const f of p.kind(row.type).fields) {
      if(f.hidden || f.key==="map" && ["restaurant","place","destination"].includes(row.type)) continue;
      const link = row.fields[f.key];
      if (f.type==="url" && /^https?:\/\//i.test(link))
        add("external-link",f.label+" 열기",()=>window.open(link,"_blank","noopener,noreferrer"));
    }
    menu.addSeparator();
    for (const [text,days] of [["내일 복습",1],["일주일 뒤 복습",7],["복습일 해제",0]]) {
      if (days || row.review) add("calendar-clock",text,()=>p.write({...row,review:days?localDay(days):""},false).catch(e=>new Notice(e.message)));
    }
    show();
  }
}
module.exports = { VIEW, Library, cleanSnippet };
