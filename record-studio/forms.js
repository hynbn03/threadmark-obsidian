const { Modal, Notice, SuggestModal, setIcon } = require("obsidian");
const { capture, tags, matches, localDay, presetFields } = require("./model");
const { strip, action, badge, field, footer, savedNotice, choice } = require("./ui");
const {id,reconcile,copyOf}=require("./recovery");
const {showConflict}=require("./recovery-dialog");
const { details, NotePicker } = require("./details");
const { common, attributesMessage, extras } = require("./context");
const { contextOf, validContext } = require("./facets");
const { isDetail } = require("./specialties");
const {modes,sectionNames,layout,preference,expanded,carryValues,carryFields}=require("./depth");

class Picker extends SuggestModal {
  constructor(plugin, choose) {
    super(plugin.app);
    this.p = plugin;
    this.choose = choose;
    this.setPlaceholder("양식 검색 · 이름, 분야, 초성");
  }
  getSuggestions(query) {
    const recent = [...this.p.prefs.pins, ...this.p.prefs.recent];
    const rank = id => recent.includes(id) ? recent.indexOf(id) : 99;
    return this.p.types.filter(t => matches([t.group,t.name,...t.fields.filter(f=>!f.hidden).map(f=>f.label)].join(" "), query.trim())).sort((a,b) => rank(a.id)-rank(b.id));
  }
  renderSuggestion(t, el) {
    el.addClass("rs-pick");
    badge(el, t);
    el.createSpan({ text:t.group });
  }
  onChooseSuggestion(t) { this.choose(t); }
}
const {movedSource,current,inspect,observe,linkFor,rebind,checkLinks,snapshot,insertAt}=require("./links");
class LinkPicker extends SuggestModal {
  constructor(p, editor, file) {
    super(p.app);
    this.p=p;
    this.editor=editor;
    this.file=file;
    this.before=snapshot(editor,file);
    this.setPlaceholder("연결할 기록 검색 · 제목, 태그, 경로");
  }
  getSuggestions(query) {
    const path=this.before.path;
    return this.p.rows.filter(r=>r.path!==path && matches([r.title,r.path,...r.tags,this.p.kind(r.type).name].join(" "),query.trim()))
      .map(row=>({row,file:current(this.app.vault,row.path),here:row.source===path && !row.sourceIssue}))
      .filter(item=>item.file).sort((a,b)=>Number(b.here)-Number(a.here)).slice(0,80);
  }
  renderSuggestion({row,here}, el) {
    el.addClass("rs-pick");
    const info=el.createDiv("rs-link-info");
    info.createDiv({text:row.title});
    info.createEl("small",{text:(here?"이 노트에서 · ":"")+row.path});
    badge(el,this.p.kind(row.type));
  }
  async onChooseSuggestion({row,file}) {
    try {
      const latest=await this.p.store.read(file);
      this.p.ensureWritable();
      if(this.p.stopped || latest?.raw!==row.raw || latest?.path!==row.path)
        throw Error("기록이 이동하거나 변경됐습니다. 다시 선택하세요.");
      insertAt(this.app,this.editor,this.file,this.before,file,linkFor(this.app,file,this.before.path));
    } catch(e) { new Notice(e.message); }
  }
}
let listId = 0;
function previousValues(el, records, key) {
  const values = new Set();
  for (const r of records) {
    const text = r.fields[key];
    if (text && text.length < 100) values.add(text);
    if (values.size === 24) break;
  }
  if (!values.size || !el.isConnected) return;
  const list = el.parentElement.createEl("datalist");
  list.id = "rs-values-"+(++listId);
  for (const value of values) list.createEl("option",{value});
  el.setAttribute("list",list.id);
}
class Edit extends Modal {
  constructor(plugin, row, returnTo) {
    super(plugin.app);
    this.p = plugin;
    this.draftId=row.draftId||id();
    this.row = observe(plugin.app.vault,row);
    this.refs=row.refs||new Map();
    this.depths=row.depths || new Map();
    this.values=row.drafts;
    this.initialType=row.initialType || row.type;
    this.defaults=row.defaults || {};
    this.back = returnTo;
  }
  onOpen() {
    const { p, row, contentEl: root } = this;
    this.modalEl.addClass("rs-dialog");
    const type = p.kind(row.type);
    const presets=this.defaults[type.id] ||= (row.path && this.initialType===type.id ? {} : presetFields(type));
    this.setTitle(row.path ? "기록 편집" : "새 기록");
    this.conflict=root.createDiv({cls:"rs-conflict",attr:{role:"status"}});
    this.conflict.hidden=true;
    const top = root.createDiv({ cls:"rs-line" });
    badge(top,type);
    if (!row.path || row.type === "memo" || this.values) action(top, "chevrons-up-down", "양식 변경", () => {
      new Picker(p, target => {
        if (target.id === row.type) return;
        const draft = this.collect();
        this.values ||= {};
        this.values[row.type] = draft.fields;
        const fields={...(this.values[target.id] || presetFields(target))};
        for(const key of Object.keys(common(fields))) delete fields[key];
        this.row = { ...draft, type:target.id, fields:{...fields,...common(draft.fields)} };
        root.empty();
        this.onOpen();
        this.dirty = true;
      }).open();
    });
    const star = action(top, "star", "즐겨찾기", () => {
      this.starred = !this.starred;
      star.ariaPressed = String(this.starred);
      this.dirty = true;
    });
    this.starred = row.starred;
    star.addClass("rs-star");
    star.ariaPressed = String(row.starred);
    this.titleInput = root.createEl("textarea", { cls:"rs-title", attr:{ rows:"1","aria-label":"제목", placeholder:"제목" } });
    const fitTitle=()=>{
      if(typeof CSS!=="undefined" && CSS.supports("field-sizing","content")) return;
      this.titleInput.style.height="auto";
      this.titleInput.style.height=(this.titleInput.scrollHeight+2)+"px";
    };
    this.titleInput.oninput=fitTitle;
    this.titleInput.onkeydown=e=>{
      if(e.key==="Enter" && !e.isComposing && e.keyCode!==229 && !e.ctrlKey && !e.metaKey){
        e.preventDefault();
        this.body.focus();
      }
    };
    this.titleInput.value = row.title;
    this.titleObserver?.disconnect();
    let width;
    this.titleObserver=new ResizeObserver(([entry])=>{
      if(width!==entry.contentRect.width) {
        width=entry.contentRect.width;
        fitTitle();
      }
    });
    this.titleObserver.observe(this.titleInput);
    requestAnimationFrame(fitTitle);
    this.body = root.createEl("textarea", { cls:"rs-body", attr:{ "aria-label":"본문", placeholder:"내용을 자유롭게 적어 보세요." } });
    this.body.value = row.body;
    this.originalBody=this.body.value;
    this.origin=root.createDiv("rs-source");
    this.details=details(this,root);
    this.showSource();
    const grid = root.createDiv({ cls:"rs-grid" });
    const groups=layout(type,p.prefs.layouts?.[type.id]);
    const names=sectionNames(type,groups);
    const boxes=[];
    this.inputs=[];
    this.detailKeys=new Set(type.fields.filter(isDetail).map(f=>f.key));
    const suggestFields=[];
    for(const [section,defs] of Object.entries(groups)) {
      if(!defs.length) continue;
      let group=grid;
      if(section!=="core") {
        const cls=section==="deep"?"rs-special":section==="expert"?"rs-expert":"rs-more";
        const box=grid.createEl("details",{cls:"rs-full rs-details rs-tier "+cls});
        const name=names[section];
        const summary=box.createEl("summary",{cls:"rs-section"});
        summary.createSpan({cls:"rs-section-name",text:name});
        setIcon(summary.createSpan({cls:"rs-chevron",attr:{"aria-hidden":"true"}}),"chevron-right");
        const preview=defs.map(f=>f.label).filter(label=>label!==name).join(" · ");
        if(preview) summary.createSpan({cls:"rs-tier-preview",text:preview});
        group=box.createDiv("rs-grid");
        boxes.push({box,section,defs});
      }
      for(const def of defs) {
        const el=field(group,def,row.fields[def.key]);
        this.inputs.push([def.key,el]);
        if(def.type==="text") suggestFields.push([def.key,el]);
      }
    }
    const inputs=this.inputs;
    const loading=!p.ready || !p.views.size;
    const ready=loading ? p.reload() : Promise.resolve();
    if(boxes.length) {
      const defaults={inherit:"기본 · "+(modes[p.prefs.defaultDepth]||"자동"),...modes};
      const select=choice(top,"양식별 표시 깊이 · 저장 시 기억",defaults,
        this.depths.get(type.id) || preference(p.prefs,type.id));
      select.addClass("rs-depth");
      const apply=()=>{
        for(const {box,section,defs} of boxes) {
          const populated=inputs.some(([key,el])=>box.contains(el) && el.value.trim() && el.value!==presets[key]);
          box.open=populated || expanded(section,select.value,defs,p.prefs,p.rows,row);
        }
      };
      apply();
      if(loading) {
        const initial=boxes.map(({box})=>box.open);
        ready.then(()=>{
          if(select.isConnected && boxes.every(({box},i)=>box.open===initial[i])) apply();
        });
      }
      select.onchange=()=>{
        this.depths.set(type.id,select.value);
        this.dirty=true;
        apply();
      };
    }
    grid.addEventListener("input",this.details.sync);
    if(suggestFields.length) ready.then(()=>{
      if(!grid.isConnected) return;
      const records=p.rows.filter(r=>r.type===type.id);
      for(const [key,el] of suggestFields) previousValues(el,records,key);
    });
    if (type.writing) {
      const count = root.createDiv("rs-count");
      const update = () => {
        const text = [this.body.value,...this.inputs.filter(([key])=>key==="draft"||key==="poem").map(([,el])=>el.value)].join("").normalize();
        count.textContent = "본문·원고 "+Array.from(text).length+"자 · 공백 제외 "+Array.from(text.replace(/\s/g,"")).length+"자";
      };
      update();
      this.body.oninput = grid.oninput = update;
    }
    this.tag = field(grid,{ label:"태그", placeholder:"쉼표 또는 공백으로 구분" },row.tags.join(", "));
    this.review = field(grid,{ label:"다시 볼 날짜", type:"date" }, row.review);
    if (type.review || row.review) {
      const shortcuts = strip(grid,"rs-full");
      for (const d of [1,3,7,14]) action(shortcuts,"calendar-plus",d+"일 후 복습",() => {
        this.review.value = localDay(d);
        this.dirty = true;
      }, d===1 ? "내일" : d+"일 후");
    }
    if(this.values) {
      const pending=carryValues(this.values,row.type,this.defaults,id=>p.kind(id));
      if(pending.length) {
        const saved=root.createEl("details",{cls:"rs-details rs-tier"});
        saved.createEl("summary",{text:"이전 양식에서 이어지는 항목 "+pending.length+"개"});
        for(const [label,value] of pending) {
          saved.createEl("strong",{text:label});
          saved.createDiv({cls:"rs-answer",text:value});
        }
      }
    }
    const foot = footer(root);
    if (row.path) action(foot,"file-text","Markdown 열기",() => {
      this.close();
      p.openNote(row.path);
    });
    action(foot,"x","취소",() => { this.discard = true; this.close(); }, "취소");
    this.saveBtn = action(foot, "check", "저장", () => this.submit(), "저장");
    this.saveBtn.addClass("mod-cta");
    root.oninput = () => { this.dirty = true; };
    root.onkeydown = e => {
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.submit();
      }
    };
    requestAnimationFrame(()=>{ if(root.isConnected) (this.openContext ? root.querySelector(".rs-zone input") : this.titleInput).focus({preventScroll:true}); });
  }
  showSource() {
    const root=this.origin, row=this.row;
    const {bar:tools}=this.details;
    if(row.source) tools.before(root);
    else tools.prepend(root);
    root.empty();
    const issue=inspect(this.app.vault,row);
    if(issue) root.createDiv({cls:"rs-issue",text:issue,attr:{role:"status"}});
    const bar=strip(root);
    if(row.source) {
      const open=action(bar,"file-text","출처 열기: "+row.source,()=>this.p.openSource(row),row.source);
      open.addClass("rs-origin");
      open.disabled=!!issue;
    }
    const label=row.source?"출처 변경":"출처 지정";
    action(bar,"file-search",label,()=>new NotePicker(this,file=>this.changeSource(file)).open(),row.source?"":label);
    if(row.source) action(bar,"unlink","출처 해제",()=>this.changeSource());
    const moved=movedSource(this.app.vault,row);
    if(moved) {
      const path=moved.path;
      action(root,"file-symlink","이동한 파일로 다시 연결",()=>{
        if(current(this.app.vault,path)!==moved) return this.showSource();
        this.changeSource(moved);
      },"다시 연결: "+path).addClass("rs-origin");
    }
    if(row.fields.$task) root.createEl("small",{text:"출처를 바꾸거나 해제하면 작업 연결도 해제됩니다."});
  }
  changeSource(file) {
    try {
      const draft=this.collect();
      const line=file ? linkFor(this.app,file,draft.path) : "";
      this.row=rebind(draft,file,line);
      this.body.value=this.row.body;
      this.originalBody=this.body.value;
      this.body.dispatchEvent(new Event("input",{bubbles:true}));
      this.showSource();
      this.dirty=true;
    } catch(e) { new Notice(e.message); }
  }
  collect() {
    const fields={...this.row.fields};
    for(const [key,el] of this.inputs) {
      if(!el.value && this.detailKeys.has(key)) delete fields[key];
      else fields[key]=el.value;
    }
    return { ...this.row, refs:this.refs, title:this.titleInput.value.trim().replace(/[\r\n]+/g," "), body:this.body.value===this.originalBody ? this.row.body : this.body.value,
      fields:this.details.collect(fields),
      starred:this.starred, tags:tags(this.tag.value), review:this.review.value };
  }
  set dirty(value) {
    this.changed=value;
    if(!value || !this.p?.recovery || this.wasClosed || this.timer) return;
    // Throttle continuous typing; a debounce alone can leave a long draft unprotected.
    this.timer=setTimeout(()=>this.checkpoint(),300);
  }
  get dirty() {return this.changed;}
  draftRow(draft) {
    return {...draft,depths:this.depths,drafts:this.values,defaults:this.defaults,initialType:this.initialType,
      draftId:this.draftId,draftAt:Date.now()};
  }
  checkpoint(draft) {
    clearTimeout(this.timer);
    this.timer=null;
    if(!this.p.recovery || this.discard || this.wasClosed || !this.dirty) return;
    this.p.recovery.put(this.draftId,this.draftRow(draft||this.collect()));
  }
  externalChange() {
    if(this.wasClosed || !this.conflict.hidden) return;
    this.conflict.hidden=false;
    this.conflict.setText("원문 변경 감지 · 저장할 때 최신 내용과 비교합니다.");
  }
  async submit({disk,copy}={}) {
    if (this.saving || this.wasClosed) return;
    let next;
    const draft=this.collect();
    try { next=carryFields(draft,this.values,this.defaults,id=>this.p.kind(id)); }
    catch(e) { return new Notice(e.message); }
    const attr=extras(next.fields) || [];
    const message=attributesMessage(attr);
    if(message) return new Notice(message);
    const context=contextOf(next,this.p.kind(next.type));
    if(!validContext({...context,time:next.fields.$time||""})) {
      this.details.show(true);
      return new Notice("시각을 지정하려면 날짜도 선택하세요. 장소와 날짜를 확인하세요.");
    }
    next.title ||= capture(next.body).title || [...this.inputs.map(([,el])=>el.value),...attr.map(([,v])=>v),next.fields.$where].find(v=>v?.trim())?.split("\n")[0].slice(0,76);
    if (!next.title) { this.titleInput.focus(); return new Notice("제목이나 내용을 입력하세요."); }
    this.dirty=true;
    this.checkpoint(draft);
    if(copy) next=copyOf(next);
    if(disk) {
      const {merged}=reconcile(next,disk);
      if(!merged) return showConflict(this,next);
      next=merged;
    }
    if(disk && !validContext({...contextOf(next,this.p.kind(next.type)),time:next.fields.$time||""})) {
      return new Notice("병합된 일정의 날짜와 시각을 확인하세요. 사본으로 저장할 수 있습니다.");
    }
    this.contentEl.inert = this.saving = this.saveBtn.disabled = true;
    try {
      await this.p.write(next,true,()=>checkLinks(this.app.vault,next,this.refs),this.depths.get(next.type));
    } catch (e) {
      if(this.wasClosed) this.keepDraft(draft);
      else if(e.conflict) {
        await showConflict(this,draft);
        return;
      }
      else this.showSource();
      return new Notice(e.message);
    } finally { this.contentEl.inert = this.saving = this.saveBtn.disabled = false; }
    this.discard=true;
    if(this.wasClosed) this.p.recovery?.drop(this.draftId);
    try { this.onSaved?.(); }
    catch(error) { console.error("[record-studio] post-save callback failed",error); }
    if(!this.wasClosed) this.close();
    savedNotice("기록을 저장했습니다.",this.contentEl);
  }
  keepDraft(draft) {
    const row=this.draftRow(draft);
    this.p.drafts.push(row);
    const local=this.p.recovery?.put(this.draftId,row);
    new Notice(local?"이 기기에 초안을 보관했습니다.":"이번 세션에서만 초안을 이어 쓸 수 있습니다.");
    this.p.redraw();
  }
  onClose() {
    if(this.wasClosed) return;
    this.wasClosed=true;
    clearTimeout(this.timer);
    this.p.openEdits?.delete(this);
    if(this.discard) this.p.recovery?.drop(this.draftId);
    this.titleObserver?.disconnect();
    if (this.dirty && !this.discard && !this.saving) this.keepDraft(this.collect());
    else this.p.redraw();
    if(this.restoreFocus)this.restoreFocus();
    else if (this.back?.isConnected) this.back.focus();
  }
}
class Review extends Modal {
  constructor(p, rows) {
    super(p.app);
    this.p = p;
    this.rows = rows;
    this.pos = 0;
  }
  onOpen() {
    this.modalEl.addClass("rs-dialog");
    const root = this.contentEl;
    root.empty();
    const row = this.rows[this.pos];
    if (!row) { this.close(); new Notice("복습을 마쳤습니다."); return; }
    this.setTitle("복습 "+(this.pos+1)+" / "+this.rows.length);
    const type = this.p.kind(row.type);
    badge(root,type);
    const prompt = type.fields.find(f=>f.key===type.promptKey && !f.hidden)?.key;
    root.createEl("h3",{text:(prompt && row.fields[prompt]) || row.title});
    const reveal = action(root,"eye","내용 확인",()=>{
      reveal.remove();
      if (row.body) root.createDiv({cls:"rs-answer",text:row.body});
      for (const f of type.fields) {
        if (!row.fields[f.key] || f.key===prompt || f.hidden) continue;
        root.createEl("strong",{text:f.label});
        root.createDiv({cls:"rs-answer",text:row.fields[f.key]});
      }
      for (const [label,value] of extras(row.fields)||[]) {
        if(!value) continue;
        root.createEl("strong",{text:label});
        root.createDiv({cls:"rs-answer",text:value});
      }
      const bar = footer(root);
      for (const [days,label] of [[1,"내일"],[3,"3일 뒤"],[7,"일주일 뒤"],[0,"마침"]]) {
        action(bar,days?"calendar-clock":"check",label,async()=>{
          if (this.busy) return;
          this.busy = true;
          try {
            await this.p.write({...row,review:days?localDay(days):""},false);
            this.pos++;
            if(root.isConnected) this.onOpen();
          } catch (error) { new Notice(error.message); }
          finally { this.busy = false; }
        },label);
      }
      bar.firstElementChild.focus();
    },"내용 확인");
    reveal.addClass("mod-cta");
    reveal.focus();
  }
}
module.exports = { Edit, Picker, Review, LinkPicker };
