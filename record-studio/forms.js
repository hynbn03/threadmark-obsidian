const { Modal, Notice, SuggestModal, setIcon } = require("obsidian");
const { capture, tags, textMatcher, localDay, presetFields } = require("./model");
const { strip, action, badge, field, controlText, footer, savedNotice, choice } = require("./ui");
const {id,reconcile,copyOf}=require("./recovery");
const {showConflict}=require("./recovery-dialog");
const { details, NotePicker } = require("./details");
const { common, attributesMessage, extras } = require("./context");
const { contextOf, validContext, isTime } = require("./facets");
const { SUMMARY_START, syncBodyFields } = require("./doc-sync");
const { isDetail } = require("./specialties");
const wellness=require("./wellness");
const {clockField,readClock,clockError}=require("./clock");
const {modes,sectionNames,layout,preference,expanded,carryValues,carryFields}=require("./depth");

function fieldValue(el) {
  return el.parentElement.classList.contains("rs-clock") ? readClock(el.value) : controlText(el);
}
function normalizeFolder(folder) {
  if (!folder || folder === "/") return "";
  const cleaned = String(folder).replace(/^\/+|\/+$/g, "");
  if (!cleaned || cleaned.split("/").some(part => !part || part.startsWith("."))) return "";
  return cleaned;
}

class Picker extends SuggestModal {
  constructor(plugin, choose) {
    super(plugin.app);
    this.p = plugin;
    this.choose = choose;
    this.setPlaceholder("양식 검색 · 이름, 분야, 초성");
  }
  getSuggestions(query) {
    const counts = this.p.typeCounts?.() || new Map();
    const pins = this.p.prefs.pins || [];
    const recent = this.p.prefs.recent || [];
    const rank = t => {
      if (pins.includes(t.id)) return -10000 + pins.indexOf(t.id);
      const c = counts.get(t.id) || 0;
      if (c > 0) return -1000 - c;
      if (recent.includes(t.id)) return recent.indexOf(t.id);
      return 999;
    };
    const match=textMatcher(query.trim());
    return this.p.types.filter(t => match([t.group,t.name,...t.fields.filter(f=>!f.hidden).map(f=>f.label)].join(" "))).sort((a,b) => rank(a)-rank(b));
  }
  renderSuggestion(t, el) {
    const count = this.p.typeCounts?.().get(t.id) || 0;
    el.addClass("rs-pick");
    badge(el, t);
    const meta = el.createSpan({ cls: "rs-pick-meta" });
    if (count > 0) meta.createSpan({ cls: "rs-pick-count", text: count + "개" });
    meta.createSpan({ text: t.group });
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
    const path=this.before.path,keyword=query.trim(),match=textMatcher(keyword);
    const linked=[],other=[];
    for(const row of this.p.rows) {
      if(row.path===path)continue;
      const here=row.source===path && !row.sourceIssue;
      if(!here && other.length===80)continue;
      if(keyword && !match([row.title,row.path,...row.tags,this.p.kind(row.type).name].join(" ")))continue;
      const file=current(this.app.vault,row.path);
      if(file)(here?linked:other).push({row,file,here});
      if(linked.length===80)break;
    }
    return linked.concat(other).slice(0,80);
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
    this.targetFolder = normalizeFolder(
      row.path
        ? (row.path.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : "/")
        : (row.folder || plugin.app.workspace.getActiveFile()?.parent?.path || "")
    );
    this.back = returnTo;
  }
  onOpen() {
    const { p, row, contentEl: root } = this;
    this.modalEl.addClass("rs-dialog");
    const type = p.kind(row.type);
    this.modalEl.toggleClass("rs-writing", Boolean(type.writing));
    const presets=this.defaults[type.id] ||= (row.path && this.initialType===type.id ? {} : presetFields(type));
    this.setTitle(row.path ? "기록 편집" : "새 기록");
    this.conflict=root.createDiv({cls:"rs-conflict",attr:{role:"status"}});
    this.conflict.hidden=true;
    const top = root.createDiv({ cls:"rs-line rs-edit-top" });
    const switchable = !row.path || row.type === "memo" || Boolean(this.values);
    const openPicker = () => {
      new Picker(p, target => {
        if (target.id === row.type) return;
        if(!this.sheet.validate())return;
        const draft = this.collect();
        if(draft.fields.$steps!=null&&!require("./sheets").decode(draft.fields.$steps,row.type))
          return new Notice("세부 기록을 읽지 못해 양식을 변경할 수 없습니다.");
        this.values ||= {};
        this.values[row.type] = draft.fields;
        const fields={...(this.values[target.id] || presetFields(target))};
        for(const key of Object.keys(common(fields))) delete fields[key];
        this.row = { ...draft, type:target.id, fields:{...fields,...common(draft.fields)} };
        root.empty();
        this.onOpen();
        this.dirty = true;
      }).open();
    };
    if (switchable) {
      const kindBtn = top.createEl("button", {
        cls: "rs-edit-kind",
        attr: { type: "button", "aria-label": "양식 변경", title: "양식 변경" }
      });
      kindBtn.style.setProperty("--ink", type.color || "#36ac97");
      badge(kindBtn, type);
      setIcon(kindBtn.createSpan({ cls: "rs-edit-caret", attr: { "aria-hidden": "true" } }), "chevrons-up-down");
      kindBtn.onclick = openPicker;
    } else {
      const kindPill = top.createSpan({ cls: "rs-edit-kind rs-edit-kind-static" });
      kindPill.style.setProperty("--ink", type.color || "#36ac97");
      badge(kindPill, type);
    }
    const star = action(top, "star", "즐겨찾기", () => {
      this.starred = !this.starred;
      star.ariaPressed = String(this.starred);
      this.dirty = true;
    });
    this.starred = row.starred;
    star.addClass("rs-star");
    star.ariaPressed = String(row.starred);
    const folderBtn = top.createEl("button", {
      cls: "rs-edit-folder",
      attr: { type: "button" }
    });
    setIcon(folderBtn.createSpan({ cls: "rs-edit-folder-icon", attr: { "aria-hidden": "true" } }), "folder");
    const folderLabel = folderBtn.createSpan({ cls: "rs-edit-folder-name" });
    const syncFolderLabel = () => {
      const name = this.targetFolder ? this.targetFolder.split("/").pop() : "기록실";
      const full = this.targetFolder || "기록실";
      folderLabel.textContent = name;
      folderBtn.title = folderBtn.ariaLabel = (this.row.path ? "폴더 이동: " : "저장 폴더: ") + full;
    };
    syncFolderLabel();
    folderBtn.onclick = () => {
      const { FolderPicker } = require("./explorer");
      new FolderPicker(this.app, async chosen => {
        if (!this.row.path) {
          this.targetFolder = normalizeFolder(chosen);
          syncFolderLabel();
          return;
        }
        const curDir = this.row.path.includes("/") ? this.row.path.slice(0, this.row.path.lastIndexOf("/")) : "/";
        if (chosen === curDir) return;
        try {
          const moved = await p.moveRecord(this.row, chosen);
          if (moved && typeof moved === "object" && moved.path) {
            this.row = observe(this.app.vault, moved);
          } else if (typeof moved === "string") {
            this.row = { ...this.row, path: moved };
          } else {
            const fileName = this.row.path.includes("/") ? this.row.path.slice(this.row.path.lastIndexOf("/") + 1) : this.row.path;
            const nextPath = chosen === "/" ? fileName : chosen.replace(/^\/+|\/+$/g, "") + "/" + fileName;
            this.row = { ...this.row, path: nextPath };
          }
          this.targetFolder = normalizeFolder(this.row.path.includes("/") ? this.row.path.slice(0, this.row.path.lastIndexOf("/")) : "");
          syncFolderLabel();
          new Notice("폴더를 이동했습니다.");
        } catch (e) {
          new Notice(e.message);
        }
      }).open();
    };
    const topRight = strip(top, "rs-edit-top-right");
    if (row.path) {
      action(topRight,"file-text","편집기에서 쓰기",async()=>{
        if (this.dirty) {
          await this.submit();
          if (!this.discard) return;
        } else this.close();
        p.openNote(this.row.path);
      },"편집기에서 쓰기").addClass("rs-top-open");
    }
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
    const card = root.createDiv({ cls: "rs-edit-card" });
    card.style.setProperty("--ink", type.color || "#36ac97");
    const grid = card.createDiv({ cls:"rs-grid rs-primary-fields" });
    this.body = root.createEl("textarea", { cls:"rs-body", attr:{ "aria-label":"본문", placeholder:"내용을 자유롭게 적어 보세요." } });
    this.body.value = row.body;
    this.originalBody=this.body.value;
    const fitBody=()=>{
      this.body.style.height="auto";
      this.body.style.height=Math.max(type.writing?200:96,Math.min(this.body.scrollHeight+4,Math.round(window.innerHeight*0.42)))+"px";
    };
    this.body.addEventListener("input",fitBody);
    requestAnimationFrame(fitBody);
    const drawer = root.createEl("details",{cls:"rs-details rs-tools-drawer"});
    drawer.open = Boolean(p.prefs.advanced || row.source || row.fields.$steps || row.fields.$when || row.fields.$where || this.openContext);
    const drawerHead = drawer.createEl("summary",{cls:"rs-section"});
    drawerHead.createSpan({cls:"rs-section-name",text:"도구 · 연결 · 세부 목록"});
    setIcon(drawerHead.createSpan({cls:"rs-chevron",attr:{"aria-hidden":"true"}}),"chevron-right");
    const drawerBody = drawer.createDiv("rs-tools-body");
    require("./block-view").toolbar(this,drawerBody);
    this.origin=drawerBody.createDiv("rs-source");
    this.details=details(this,drawerBody);
    this.showSource();
    this.sheet=require("./sheet-view").sheet(this,drawerBody);
    root.onchange=()=>this.sheet.refresh();
    this.details.zone.onclick=()=>this.sheet.refresh();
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
        const defaultPreview=defs.map(f=>f.label).filter(label=>label!==name).join(" · ");
        const previewEl=summary.createSpan({cls:"rs-tier-preview",text:defaultPreview});
        if(!defaultPreview) previewEl.hidden=true;
        group=box.createDiv("rs-grid");
        boxes.push({box,section,defs,previewEl,defaultPreview});
      }
      let run=[];
      const flushRun=()=>{
        if(run.length%2===1) run[run.length-1].addClass("rs-full");
        run=[];
      };
      for(let i=0; i<defs.length; i++) {
        const def=defs[i];
        const el=wellness.isDose(type.id)&&["actual","scheduled"].includes(def.key)
          ?clockField(group,def.label,row.fields[def.key],this):field(group,def,row.fields[def.key]);
        if (def.type==="long") flushRun();
        else run.push(el.parentElement);
        if (def.type==="date") {
          const syncEmpty=()=>el.classList.toggle("rs-date-empty",!el.value);
          syncEmpty();
          el.addEventListener("input",syncEmpty);
          el.addEventListener("change",syncEmpty);
        }
        this.inputs.push([def.key,el]);
        if(def.type==="text"&&el.tagName==="INPUT"&&(!wellness.isDose(type.id)||def.key==="medicine")) suggestFields.push([def.key,el]);
      }
      flushRun();
    }
    const inputs=this.inputs;
    const refreshTierPreviews=()=>{
      for(const {defs,previewEl,defaultPreview} of boxes) {
        const filled=defs
          .map(d=>{
            const pair=inputs.find(([k])=>k===d.key);
            const val=pair?fieldValue(pair[1]).trim():(row.fields[d.key]||"").trim();
            return val ? `${d.label}: ${val.split(/\r?\n/,1)[0].slice(0,28)}` : "";
          })
          .filter(Boolean);
        if(filled.length) {
          previewEl.textContent=filled.slice(0,2).join(" · ")+(filled.length>2?` +${filled.length-2}`:"");
          previewEl.hidden=false;
          previewEl.addClass("rs-tier-filled");
        } else {
          previewEl.textContent=defaultPreview;
          previewEl.hidden=!defaultPreview;
          previewEl.removeClass("rs-tier-filled");
        }
      }
    };
    refreshTierPreviews();
    grid.addEventListener("input",refreshTierPreviews);
    grid.addEventListener("change",refreshTierPreviews);
    const loading=!p.ready || !p.views.size;
    const ready=loading ? p.reload() : Promise.resolve();
    if(boxes.length) {
      const defaults={inherit:"기본 · "+(modes[p.prefs.defaultDepth]||"자동"),...modes};
      const select=choice(topRight,"양식별 표시 깊이 · 저장 시 기억",defaults,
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
    if(wellness.forms.includes(type.id)){
      const fields=Object.fromEntries(inputs);
      const preview=grid.createDiv({cls:"rs-full rs-live-metric",attr:{role:"status"}});
      const dose=wellness.isDose(type.id);
      if(dose && fields.actual && typeof fields.actual.setClock === "function"){
        const now=action(grid,"clock","현재 시각 입력",()=>{
          const d=new Date();
          if(fields.day) fields.day.value=localDay(0,d);
          fields.actual.setClock(d.toTimeString().slice(0,5));
          fields.actual.dispatchEvent(new Event("input",{bubbles:true}));
        },"현재 시각 입력");
        grid.insertBefore(now,boxes[0]?.box||null);
      }
      grid.insertBefore(preview,boxes[0]?.box||null);
      const refresh=()=>{
        const f=Object.fromEntries(inputs.map(([k,el])=>[k,fieldValue(el)]));
        const safeFields={...f};
        let text=wellness.issue(type.id,safeFields)||wellness.insight(type.id,safeFields);
        const medicine=(f.medicine||"").trim();
        if(dose&&medicine&&f.day&&f.actual&&p.rows.some(other=>other.path!==row.path&&
          wellness.isDose(other.type)&&wellness.taken(other.fields)&&other.fields.day===f.day&&
          other.fields.actual===f.actual&&other.fields.medicine?.trim().toLowerCase()===medicine.toLowerCase()))
          text="같은 제품과 시각의 실시 기록이 있습니다. 중복 여부를 확인하세요.";
        preview.hidden=!text;
        preview.setText(text);
      };
      grid.addEventListener("input",refresh);
      refresh();
      if(dose&&loading)ready.then(()=>{if(grid.isConnected)refresh();});
    }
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
      this.body.addEventListener("input",update);
      grid.addEventListener("input",update);
    }
    this.tag = field(grid,{ label:"태그", placeholder:"쉼표 또는 공백으로 구분" },row.tags.join(", "));
    this.review = field(grid,{ label:"다시 볼 날짜", type:"date" }, row.review);
    const syncReviewEmpty=()=>this.review.classList.toggle("rs-date-empty",!this.review.value);
    syncReviewEmpty();
    this.review.addEventListener("input",syncReviewEmpty);
    this.review.addEventListener("change",syncReviewEmpty);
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
    this.reflect = type.writing
      ? String(row.body || "").includes(SUMMARY_START)
      : p.prefs.autoReflect !== false;
    const reflectBtn = action(foot, "file-check-2", "문서 본문에 양식 요약 자동 반영", async () => {
      if (type.writing) {
        this.reflect = !this.reflect;
        reflectBtn.ariaPressed = String(this.reflect);
        return;
      }
      const next = !(p.prefs.autoReflect !== false);
      if (await p.updateFromControl({ autoReflect: next })) {
        this.reflect = next;
        reflectBtn.ariaPressed = String(next);
      }
    }, "본문 반영");
    reflectBtn.addClass("rs-foot-reflect");
    reflectBtn.ariaPressed = String(this.reflect);
    action(foot,"x","취소",() => { this.discard = true; this.close(); }, "취소");
    this.saveBtn = action(foot, "check", "저장", () => this.submit(), "저장");
    this.saveBtn.addClass("mod-cta");
    root.oninput = () => { this.dirty = true; };
    root.onkeydown = e => {
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if(!e.repeat)this.submit();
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
    this.sheet.collect(fields);
    for(const [key,el] of this.inputs) {
      if(!el.value && this.detailKeys.has(key)) delete fields[key];
      else fields[key]=fieldValue(el);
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
    if(this.sheet&&!this.sheet.validate())return;
    let next;
    const draft=this.collect();
    try { next=carryFields(draft,this.values,this.defaults,id=>this.p.kind(id)); }
    catch(e) { return new Notice(e.message); }
    const targetFolder = normalizeFolder(this.targetFolder);
    if (!next.path && targetFolder) next.folder = targetFolder;
    const attr=extras(next.fields) || [];
    const message=attributesMessage(attr);
    if(message) return new Notice(message);
    const context=contextOf(next,this.p.kind(next.type));
    if(!validContext({...context,time:next.fields.$time||""})) {
      this.details.show(true);
      if(next.fields.$time&&!isTime(next.fields.$time)){
        const input=this.contentEl.querySelector(".rs-zone .rs-clock > input");
        input.setAttribute("aria-invalid","true");
        input.focus();
        return new Notice(clockError);
      }
      return new Notice("시각을 지정하려면 날짜도 선택하세요. 장소와 날짜를 확인하세요.");
    }
    if(!next.title&&(wellness.isDose(next.type)||next.type==="medical-history"))
      next.title=[this.p.kind(next.type).name,next.fields.day||localDay(),next.fields.actual].filter(Boolean).join(" ");
    next.title ||= capture(next.body).title || [...this.inputs.map(([,el])=>el.value),...attr.map(([,v])=>v),next.fields.$where].find(v=>v?.trim())?.split("\n")[0].slice(0,76);
    if(!next.title&&next.fields.$steps)next.title=require("./sheets").decode(next.fields.$steps,next.type)?.[0]?.title?.trim().slice(0,76);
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
    const issue=wellness.issue(next.type,next.fields);
    if(issue)return new Notice(issue);
    const shouldReflect = this.reflect !== undefined
      ? this.reflect
      : (this.p.kind(next.type).writing
          ? String(next.body || "").includes(SUMMARY_START)
          : this.p.prefs.autoReflect !== false);
    if(shouldReflect) next.body=syncBodyFields(next.body,next,this.p.kind(next.type));
    this.contentEl.inert = this.saving = this.saveBtn.disabled = true;
    try {
      await this.p.write(next,true,()=>{
        checkLinks(this.app.vault,next,this.refs);
        this.checkTaskSource?.(next);
      },this.depths.get(next.type));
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
    this.stopBlockPreview?.();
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
