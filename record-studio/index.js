const { Plugin, Notice, Menu, setIcon } = require("obsidian");
const { motionModes } = require("./ui");
const { RecordStore, enqueue, whenIdle, validPath, FOLDER } = require("./store");
const { preferences,recoverPreferences,settingsPatch,afterSave } = require("./preferences");
const {Recovery}=require("./recovery");

const { inherit } = require("./context");
const { isDate } = require("./facets");
const { templates, extensions } = require("./templates");
const { VIEW, EXPLORE, capture, presetFields, initialFilter, catalogOrder, localDay } = require("./model");
const { appendTaskToBody, formatTaskText, extractTasks } = require("./task-utils");
const { effectiveBodyTemplate, renderNoteTemplate, shiftIsoDay } = require("./note-templates");
const { registerPlanner } = require("./planner");
const { enhance } = require("./specialties");
const {observe,attach,linkFor,inspect}=require("./links");
const builtins=Object.freeze([templates[0],...extensions,...templates.slice(1)].map(enhance));
const builtinById=new Map(builtins.map(t=>[t.id,t]));

module.exports = class Studio extends Plugin {
  async onload() {
    this.mountBootVeil();
    this.builtins = builtins;
    this.builtinById = builtinById;
    this.views = new Set();
    this.openEdits=new Set();
    this.recovery=new Recovery(this.app,message=>new Notice(message,10000));
    this.drafts=this.recovery.drafts();
    const flush=()=>{
      for(const view of [...this.openEdits,...this.views]) view.checkpoint?.();
    };
    this.registerDomEvent(window,"pagehide",flush);
    this.registerDomEvent(document,"visibilitychange",()=>{if(document.hidden) flush();});
    this.register(()=>{
      flush();
      for(const edit of this.openEdits) edit.close();
    });
    this.managers = new Set();
    this.commandsByKind = new Map();
    this.commandsByTool = new Map();
    this.store = new RecordStore(this.app.vault, this.app.metadataCache);
    this.rows = [];
    this.rowsByPath = new Map();
    this.changes = new Set();
    try {
      this.loadedData=await this.readSettings();
      this.prefs=preferences(this.loadedData,builtins);
    }
    catch {
      this.settingsBlocked=true;
      this.prefs=recoverPreferences(this.loadedData,builtins);
      new Notice("기록실 설정을 읽지 못했습니다. 덮어쓰기를 막기 위해 읽기 전용으로 열었습니다. data.json을 확인하고 플러그인을 다시 켜세요.",12000);
    }
    const documents=new Set([document]);
    this.app.workspace.iterateAllLeaves?.(leaf=>{
      const doc=leaf.containerEl?.ownerDocument;
      if(doc) documents.add(doc);
    });
    this.syncMotion=()=>{
      const mode=this.prefs.motion;
      for(const doc of documents){
        doc.body.dataset.rsMotion=Object.hasOwn(motionModes,mode)?mode:"standard";
        if(doc.body.dataset.rsMotion!=="standard"){
          for(const animation of doc.getAnimations())if(animation.id==="rs-navigate")animation.cancel();
        }
      }
    };
    this.registerEvent(this.app.workspace.on("window-open",(_,win)=>{
      documents.add(win.document);
      this.syncMotion();
    }));
    this.registerEvent(this.app.workspace.on("window-close",(_,win)=>documents.delete(win.document)));
    this.register(()=>{for(const doc of documents) delete doc.body.dataset.rsMotion;});
    this.syncMotion();
    this.catalog();
    registerPlanner(this);
    require("./stats-view").registerStats(this);
    require("./insight-view").registerInsights(this);
    require("./reminder-view").registerReminders(this);
    require("./activity-view").registerActivity(this);
    require("./doc-sheet").registerDocSheet(this);
    this.registerView(VIEW, leaf => new (require("./library").Library)(leaf,this));
    this.registerView(EXPLORE, leaf => new (require("./explorer").Explorer)(leaf,this));
    this.addRibbonIcon("folder-search","연결 탐색기",()=>this.openExplorer());
    this.addRibbonIcon("library","기록실 열기",()=>this.open());
    const command = (id,name,callback) => this.addCommand({id,name,callback});
    command("open","기록실 열기",()=>this.open());
    command("open-today-daily","오늘 일지 열기",()=>this.openTodayDailyNote());
    command("prev-daily-note","이전 날짜 일지 열기",()=>{
      const file=this.app.workspace.getActiveFile();
      const row=file && (this.rowsByPath?.get(file.path) || null);
      if (row) return this.navigateDatedNote(row,-1);
      return this.openDailyNoteForDate(shiftIsoDay(localDay(),-1));
    });
    command("next-daily-note","다음 날짜 일지 열기",()=>{
      const file=this.app.workspace.getActiveFile();
      const row=file && (this.rowsByPath?.get(file.path) || null);
      if (row) return this.navigateDatedNote(row,1);
      return this.openDailyNoteForDate(shiftIsoDay(localDay(),1));
    });
    require("./block-view").register(this);
    command("lab","분야 작업대 열기",async()=>{
      await this.reload();
      if(!this.stopped && !this.failed)require("./lab-view").openLab(this,this.rows);
    });
    command("tools","분야 도구 모음",()=>require("./lab-tool-view").openTools(this));
    command("new-tool","새 도구 만들기",()=>require("./lab-tool-view").openTools(this,null,"",true));
    this.syncToolCommands();
    if (typeof this.addStatusBarItem === "function") {
      this.statusItem = this.addStatusBarItem();
      this.statusItem.addClass("rs-status-item");
      this.statusItem.style.display = "none";
      this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.syncStatusBar()));
      this.registerEvent(this.app.workspace.on("file-open", () => this.syncStatusBar()));
      this.app.workspace.onLayoutReady(() => this.syncStatusBar());
    }
    command("explorer","연결 탐색기 열기",()=>this.openExplorer());
    command("neighbors","현재 노트의 연결 탐색",()=>this.openExplorer(this.app.workspace.getActiveFile()?.path));
    command("destination","여행지 기록",()=>this.edit(this.capture("","destination")));
    this.registerEvent(this.app.workspace.on("file-menu",(menu,file)=>{
      if (!file.extension) {
        if (!Array.isArray(file.children)) return;
        const currentId=this.prefs.folderForms?.[file.path];
        const currentName=currentId ? this.kind(currentId).name : "";
        menu.addItem(i=>i.setIcon("folder-cog")
          .setTitle(currentName ? "폴더 기본 양식 변경 · "+currentName : "폴더 기본 양식 지정")
          .onClick(()=>this.setFolderForm(file.path)));
        if (currentId) menu.addItem(i=>i.setIcon("x")
          .setTitle("폴더 기본 양식 해제")
          .onClick(()=>this.clearFolderForm(file.path)));
        return;
      }
      menu.addItem(i=>i.setIcon("network").setTitle("연결 탐색기에서 보기").onClick(()=>this.openExplorer(file.path)));
      if (file.extension==="md" && validPath(file.path))
        menu.addItem(i=>i.setIcon("layout-list").setTitle("이 노트에 기록실 양식 적용").onClick(()=>this.applyForm(file)));
      menu.addItem(i=>i.setIcon("file-plus-2").setTitle("기록실 양식으로 연결").onClick(()=>this.linkedRecord(file)));
    }));
    command("apply-form-here","현재 노트에 기록실 양식 적용",()=>{
      const file=this.app.workspace.getActiveFile();
      if (!file || file.extension!=="md") return new Notice("먼저 Markdown 노트를 여세요.");
      return this.applyForm(file);
    });
    command("new-form-note","새 양식 노트 만들기",()=>this.createFormNote());
    command("insert-form-template","현재 양식 본문 템플릿 삽입",async()=>{
      const file=this.app.workspace.getActiveFile();
      if (!file || file.extension!=="md") return new Notice("먼저 Markdown 노트를 여세요.");
      const row=this.rowsByPath?.get(file.path) || await this.store.read(file,false);
      if (!row) return new Notice("먼저 이 노트에 기록실 양식을 적용하세요.");
      const type=this.kind(row.type);
      const rendered=this.renderFormTemplate(type,{
        title:row.title || file.basename,
        folder:file.parent?.name || "",
        fields:row.fields || {}
      });
      if (!rendered) return new Notice("이 양식에는 본문 템플릿이 없습니다.");
      this.ensureWritable();
      await this.app.vault.process(file,raw=>{
        const m=/^(\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))/.exec(raw);
        const prefix=m?m[1]:"";
        const body=m?raw.slice(m[1].length):raw;
        const trimmed=body.replace(/\s+$/,"");
        return prefix+(trimmed ? trimmed+"\n\n"+rendered : rendered);
      });
      const updated=await this.store.read(file,false);
      if (updated) this.setRow(updated);
      this.redraw();
      this.docSheet?.refreshPath(file.path);
      new Notice("본문 템플릿을 삽입했습니다.");
    });
    command("new","빠른 메모",()=>this.edit(capture("")));
    command("pick","양식을 골라 기록",()=>this.pick());
    command("build","내 양식 만들기",()=>new (require("./studio").Builder)(this).open());
    command("manager","양식 관리",()=>new (require("./studio").Manager)(this).open());
    command("guide","사용법과 양식 문법 가이드",()=>new (require("./studio").Guide)(this).open());
    command("audit-sources","출처 점검",async()=>{
      const library=await this.open();
      this.sourcesDirty=true;
      await this.reload();
      library.change({...initialFilter(),audit:true});
    });
    command("review","복습할 기록 보기",()=>this.open("review"));
    command("resume","초안 이어 쓰기",()=>this.resume());
    command("recovery","초안 및 기기 저장본 관리",()=>this.recoveryDialog());
    this.addCommand({id:"linked", name:"이 노트에서 수집한 기록",editorCallback:async(editor,view)=>{
      if (!view.file) return;
      const source = view.file.path;
      const library = await this.open();
      library.change({...initialFilter(),source});
    }});
    const fromSelection = (editor,view) => {
      const text = editor.getSelection();
      if (!text.trim()) return new Notice("기록할 부분을 선택하세요.");
      const row = capture(text,"memo",view.file?.path);
      row.body = text;
      this.edit(view.file ? attach(row,view.file) : row,true);
    };
    this.addCommand({id:"clip", name:"선택문과 출처 기록", editorCallback:fromSelection});
    this.addCommand({id:"insert-link",name:"기록 링크 삽입",editorCallback:async(editor,view)=>{
      if (!view.file) return;
      const picker=new (require("./forms").LinkPicker)(this,editor,view.file);
      await this.reload();
      if(this.failed || this.stopped) return;
      picker.open();
      return picker;
    }});
    this.registerEvent(this.app.workspace.on("editor-menu",(menu,editor,view)=>{
      if (editor.getSelection().trim()) menu.addItem(item => item.setIcon("notebook-pen")
        .setTitle("기록실에 선택문 저장").onClick(()=>fromSelection(editor,view)));
    }));
    const handle = (event,file,oldPath) => {
      if(event==="create" && file?.extension==="md" && validPath(file.path)) {
        const formId=this.folderFormFor(file.path);
        if(formId && this.byId.has(formId)) {
          setTimeout(()=>void this.autoApplyFolderForm(file,formId),260);
        }
      }
      if(event==="rename"){
        const follows=key=>key===oldPath||key.startsWith(oldPath+"/");
        if(this.prefs.filePins.some(follows)) this.updateFromControl(({filePins})=>({
          filePins:[...new Set(filePins.map(key=>follows(key)?file.path+key.slice(oldPath.length):key))]
        }));
        if(file?.extension==="md" && typeof oldPath==="string" && validPath(file.path)) {
          const oldStem=oldPath.slice(oldPath.lastIndexOf("/")+1).replace(/\.md$/i,"");
          if(oldStem && oldStem!==file.basename) {
            setTimeout(()=>void this.syncTitleOnRename(file,oldStem),180);
          }
        }
      }
      for(const edit of this.openEdits) {
        if(edit.row.path && [file.path,oldPath].includes(edit.row.path) && !edit.saving) edit.externalChange();
      }
      if (!this.ready && !this.loading) return;
      if(event!=="modify") this.sourcesDirty=true;
      for (const path of [file.path,oldPath]) {
        if (path==="기록실" || (event==="rename" && Array.isArray(file.children))) this.full=true;
        else if (typeof path==="string" && validPath(path)) this.changes.add(path);
      }
      if ((this.full || this.changes.size || this.sourcesDirty) && !this.timer && (this.views.size || this.desks.size))
        this.timer=setTimeout(()=>this.reload(),32);
    };
    for (const event of ["create","delete","modify","rename"]) this.registerEvent(this.app.vault.on(event,(file,old)=>handle(event,file,old)));
    this.register(()=>{clearTimeout(this.timer);this.cancelHydration();this.dismissBootVeil(true,false);this.stopped=true;});
    // Hydrate instantly from metadataCache (0 disk I/O), then backfill full snapshots in chunks.
    this.app.workspace.onLayoutReady(()=>{
      if(this.stopped) return;
      this.scheduleBootVeilDismiss();
      if(!this.ready && !this.loading && !this.failed) {
        const cached=typeof this.store.listCached==="function" ? this.store.listCached() : [];
        if(cached.length) {
          this.indexRows(cached);
          this.ready=true;
          this.redraw();
          this.docSheet?.refreshAll();
          this.scheduleHydration();
          return;
        }
        if(this.views.size > 0) {
          if(window.requestIdleCallback) {
            const id=window.requestIdleCallback(()=>{
              if(this.stopped || this.loading || this.ready || this.failed) return;
              void this.reload();
            });
            this.register(()=>window.cancelIdleCallback(id));
          } else {
            const id=setTimeout(()=>{
              if(this.stopped || this.loading || this.ready || this.failed) return;
              void this.reload();
            },120);
            this.register(()=>clearTimeout(id));
          }
          return;
        }
        if(window.requestIdleCallback) {
          const id=window.requestIdleCallback(()=>{
            if(this.stopped || this.loading || this.ready || this.failed) return;
            const files=this.app.vault.getMarkdownFiles?.() || this.app.vault.getAbstractFileByPath("기록실")?.children;
            if(files?.length>=200 && files.length<=10000 &&
              files.reduce((n,f)=>n+(f.stat?.size||0),0)<=32*1024*1024) void this.reload();
          });
          this.register(()=>window.cancelIdleCallback(id));
        }
      }
    });
  }
  syncToolCommands() {
    const tools=this.prefs.tools||[];
    for(const [id,name] of this.commandsByTool){
      if(tools.some(t=>t.id===id&&t.name===name))continue;
      this.removeCommand("run-"+id);
      this.commandsByTool.delete(id);
    }
    for(const {id,name} of tools){
      if(this.commandsByTool.has(id))continue;
      this.addCommand({id:"run-"+id,name:"내 도구 · "+name,
        callback:()=>require("./lab-tool-view").openTools(this,null,"",false,id)});
      this.commandsByTool.set(id,name);
    }
  }
  scheduleHydration() {
    if(this.stopped || this.hydrating) return;
    const kick=()=>{
      this.hydrationTimer=null;
      if(this.stopped || this.hydrating) return;
      const run=()=>{
        this.hydrationTimer=null;
        this.hydrationIdleId=null;
        if(this.stopped) return;
        void this.hydrateFull();
      };
      if(typeof window!=="undefined" && typeof window.requestIdleCallback==="function") {
        this.hydrationIdleId=window.requestIdleCallback(run);
      } else {
        this.hydrationTimer=setTimeout(run,16);
      }
    };
    this.hydrationTimer=setTimeout(kick,650);
  }
  cancelHydration() {
    if(this.hydrationIdleId!=null && typeof window!=="undefined" && typeof window.cancelIdleCallback==="function") {
      window.cancelIdleCallback(this.hydrationIdleId);
      this.hydrationIdleId=null;
    }
    if(this.hydrationTimer!=null) {
      clearTimeout(this.hydrationTimer);
      this.hydrationTimer=null;
    }
    const resolve=this.hydrationResolve;
    this.hydrationResolve=null;
    if(resolve) resolve();
    this.hydrating=false;
  }
  async hydrateFull() {
    if(this.stopped || this.hydrating) return;
    const targets=this.rows.filter(r=>r._partial).map(r=>r.path);
    if(!targets.length) return;
    this.hydrating=true;
    const CHUNK=24;
    let anyUpdated=false;
    let lastRedraw=Date.now();
    try {
      for(let i=0;i<targets.length;i+=CHUNK) {
        if(this.stopped) return;
        const slice=targets.slice(i,i+CHUNK);
        const loaded=await this.store.batch(slice,true);
        if(this.stopped) return;
        let chunkChanged=false;
        const nextRows=this.rows.slice();
        const nextMap=new Map(this.rowsByPath);
        for(let j=0;j<slice.length;j++) {
          const path=slice[j];
          const full=loaded[j];
          const cur=nextMap.get(path);
          if(!cur || !cur._partial) continue;
          if(!full) {
            nextMap.delete(path);
            const idx=nextRows.findIndex(r=>r.path===path);
            if(idx>=0) nextRows.splice(idx,1);
            chunkChanged=true;
            continue;
          }
          const checked=full.source ? observe(this.app.vault,full) : full;
          nextMap.set(path,checked);
          const idx=nextRows.findIndex(r=>r.path===path);
          if(idx>=0) nextRows[idx]=checked;
          chunkChanged=true;
        }
        if(chunkChanged) {
          anyUpdated=true;
          this.rows=nextRows;
          this.rowsByPath=nextMap;
          const now=Date.now();
          if(now-lastRedraw>=500) {
            lastRedraw=now;
            this.redraw();
          }
        }
        if(i+CHUNK<targets.length && !this.stopped) {
          await new Promise(resolve=>{
            this.hydrationResolve=resolve;
            const done=()=>{
              this.hydrationIdleId=null;
              this.hydrationTimer=null;
              if(this.hydrationResolve===resolve) this.hydrationResolve=null;
              resolve();
            };
            if(typeof window!=="undefined" && typeof window.requestIdleCallback==="function") {
              this.hydrationIdleId=window.requestIdleCallback(done);
            } else {
              this.hydrationTimer=setTimeout(done,16);
            }
          });
        }
      }
      if(anyUpdated && !this.stopped) {
        this.redraw();
        this.docSheet?.refreshAll();
      }
    } finally {
      this.hydrationResolve=null;
      this.hydrating=false;
    }
  }
  catalog() {
    const base=this.builtins || builtins;
    const overrides=this.prefs.overrides || {};
    const effectiveBuiltins=base.map(t=>Object.hasOwn(overrides,t.id) ? overrides[t.id] : t);
    this.types = catalogOrder([...effectiveBuiltins,...this.prefs.custom],this.prefs.pins);
    this.byId = new Map(this.types.map(t=>[t.id,t]));
    const listed = new Set([...this.prefs.pins,...this.prefs.custom.map(t=>t.id)]);
    if (this.prefs.legacyCommands) for (const t of templates) listed.add(t.id);
    listed.delete("memo");
    for (const [id,name] of this.commandsByKind) {
      if (listed.has(id) && this.byId.get(id)?.name===name) continue;
      this.removeCommand("new-"+id);
      this.commandsByKind.delete(id);
    }
    for (const id of listed) if (this.byId.has(id) && !this.commandsByKind.has(id)) {
      const {name} = this.byId.get(id);
      this.addCommand({id:"new-"+id,name:name+" 작성",callback:()=>this.edit(this.capture("",id))});
      this.commandsByKind.set(id,name);
    }
  }
  kind(id) {
    return this.byId.get(id) || {id,name:id,fields:[],color:"#978da6",icon:"file"};
  }
  ensureWritable() {
    if(this.settingsBlocked) throw Error("읽기 전용입니다. 기록실 data.json을 복구한 뒤 다시 켜세요.");
    if(this.stopped) throw Error("기록실이 종료되었습니다. 다시 열어 주세요.");
  }
  async readSettings() {
    const raw=await this.loadData();
    // Obsidian may also return null for an existing but unreadable file.
    if(raw==null && this.manifest?.dir && await this.app.vault.adapter.exists(this.manifest.dir+"/data.json"))
      throw Error("기록실 설정 형식이 잘못됐습니다.");
    return raw;
  }
  get preferenceQueue() {return whenIdle(this);}
  update(patch) {
    return enqueue(this,async()=>{
      this.ensureWritable();
      const values = typeof patch==="function" ? patch(this.prefs) : patch;
      if(!values) return;
      const raw=await this.readSettings();
      if(this.loadedData!=null && raw==null) throw Error("설정 파일이 사라져 저장을 중단했습니다.");
      const external=JSON.stringify(raw)!==JSON.stringify(this.loadedData);
      const remote=external ? preferences(raw,builtins) : this.prefs;
      const next=settingsPatch(this.prefs,remote,values);
      preferences(next,builtins);
      this.ensureWritable();
      await this.saveData(next);
      if(JSON.stringify(await this.readSettings())!==JSON.stringify(next))
        throw Error("저장 중 설정이 다시 변경됐습니다. 기록실을 다시 켜서 확인하세요.");
      this.loadedData=next;
      const motionChanged=this.prefs.motion!==next.motion;
      this.prefs=next;
      if(motionChanged) this.syncMotion();
      if (values.custom || values.pins || Object.hasOwn(values,"overrides") || external) this.catalog();
      if(values.tools || external)this.syncToolCommands();
      this.redraw();
      for (const manager of this.managers) this.refreshView(manager);
    });
  }
  async updateFromControl(patch) {
    try {await this.update(patch);}
    catch(e) {new Notice(e.message);return false;}
    return true;
  }
  capture(text,type="memo",collection="") {
    const row = capture(text,type);
    row.fields = presetFields(this.kind(type));
    if (collection && !row.tags.includes(collection)) row.tags.push(collection);
    return row;
  }
  get draft() { return this.drafts.at(-1); }
  recoveryDialog() {
    const dialog=new (require("./recovery-dialog").RecoveryDialog)(this);
    dialog.open();
    return dialog;
  }
  resume(row=this.draft) {
    if(!row || !this.drafts.includes(row)) return new Notice("보관한 초안이 없습니다.");
    const modal=this.edit(row,true);
    this.drafts.splice(this.drafts.indexOf(row),1);
    this.redraw();
    return modal;
  }
  edit(row,dirty=false,openContext=false) {
    if(row?._partial && row.path) {
      return this.store.read(row.path,false).then(full=>{
        if(this.stopped) return;
        if(!full) return new Notice("해당 파일을 찾을 수 없습니다.");
        this.setRow(full);
        return this.edit(full,dirty,openContext);
      }).catch(e=>{
        new Notice("기록을 읽지 못했습니다. "+e.message);
      });
    }
    const modal = new (require("./forms").Edit)(this,row,document.activeElement);
    modal.dirty = dirty;
    modal.openContext = openContext;
    modal.open();
    this.openEdits.add(modal);
    if(dirty) modal.checkpoint();
    return modal;
  }
  pick(collection="",filter={}) { new (require("./forms").Picker)(this,t=>this.edit(inherit(this.capture("",t.id,collection),filter))).open(); }
  folderFormFor(filePath) {
    const map=this.prefs?.folderForms;
    if (!map || !filePath || !filePath.includes("/")) return "";
    let dir=filePath.slice(0,filePath.lastIndexOf("/"));
    while (dir) {
      if (map[dir]) return map[dir];
      const slash=dir.lastIndexOf("/");
      dir=slash>0 ? dir.slice(0,slash) : "";
    }
    return "";
  }
  setFolderForm(folderPath) {
    new (require("./forms").Picker)(this,async t=>{
      const ok=await this.updateFromControl(({folderForms})=>({
        folderForms:{...(folderForms||{}),[folderPath]:t.id}
      }));
      if (ok) new Notice("폴더 기본 양식을 설정했습니다: "+t.name);
    }).open();
  }
  async clearFolderForm(folderPath) {
    const ok=await this.updateFromControl(({folderForms})=>{
      const next={...(folderForms||{})};
      delete next[folderPath];
      return {folderForms:next};
    });
    if (ok) new Notice("폴더 기본 양식을 해제했습니다.");
  }
  async syncTitleOnRename(file,oldStem) {
    if (this.stopped || this.settingsBlocked) return;
    if (this.app.vault.getAbstractFileByPath(file.path)!==file) return;
    let row;
    try { row=await this.store.read(file,false); }
    catch { return; }
    if (!row || row.title!==oldStem || row.title===file.basename) return;
    try {
      await this.write({...row,title:file.basename},false);
      this.docSheet?.refreshPath(file.path);
    } catch {}
  }
  renderFormTemplate(type, opts = {}) {
    const rawTpl = effectiveBodyTemplate(type);
    if (!rawTpl) return "";
    let yesterdayTasks = opts.yesterdayTasks;
    if (!yesterdayTasks && type?.id === "daily-log") {
      const curDay = opts.fields?.day || opts.title || localDay();
      const earlier = (this.rows || [])
        .filter(r => r && r.type === "daily-log")
        .map(r => ({ row: r, day: r.fields?.day || (r.title || "").trim() || "" }))
        .filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.day) && x.day < curDay)
        .sort((a, b) =>
          b.day.localeCompare(a.day)
          || String(b.row.updated || "").localeCompare(String(a.row.updated || ""))
          || String(a.row.path || "").localeCompare(String(b.row.path || ""))
        );
      const latest = earlier[0];
      if (latest) {
        const open = extractTasks(latest.row.body || "", { includeDone: false });
        if (open.length) yesterdayTasks = open;
      }
    }
    return renderNoteTemplate(rawTpl, {
      title: opts.title || "",
      folder: opts.folder || "",
      dirPath: opts.dirPath || "",
      baseDay: opts.baseDay || opts.fields?.day || "",
      form: type?.name || "",
      fields: opts.fields || {},
      yesterdayTasks
    });
  }
  async autoApplyFolderForm(file,formId) {
    if (this.stopped || this.settingsBlocked) return;
    if (this.app.vault.getAbstractFileByPath(file.path)!==file) return;
    let raw;
    try { raw=await this.app.vault.read(file); }
    catch { return; }
    if (raw.trim()) return;
    const type=this.byId.get(formId);
    if (!type) return;
    const fields=presetFields(type);
    const stem=file.basename;
    const day=stem.slice(0,10);
    if (isDate(day) && type.fields.some(f=>f.key==="day" && f.type==="date")) fields.day=day;
    const folderName=file.parent?.name?.replace(/^\d+\.\s*/,"") || "";
    const dirPath=file.parent?.path && file.parent.path!=="/" ? file.parent.path : "";
    if (type.id==="course" && !fields.course && folderName) fields.course=folderName;
    try {
      const tplBody=this.renderFormTemplate(type,{title:stem,folder:folderName,dirPath,baseDay:fields.day||"",fields});
      if (tplBody) await this.app.vault.modify(file,tplBody);
      const saved=await this.store.adopt(file,{type:type.id,title:stem,fields},()=>this.ensureWritable());
      this.setRow(saved);
      this.redraw();
      this.docSheet?.refreshPath(saved.path);
    } catch {}
  }
  async createFormNote(type) {
    if (!type) return new (require("./forms").Picker)(this,t=>this.createFormNote(t)).open();
    try {
      this.ensureWritable();
      const activeFile=this.app.workspace.getActiveFile();
      const dir=activeFile?.parent?.path || "";
      const today=new Date();
      const stamp=[today.getFullYear(),String(today.getMonth()+1).padStart(2,"0"),String(today.getDate()).padStart(2,"0")].join("-");
      const baseTitle=type.id==="daily-log" ? stamp : type.name+" "+stamp;
      const fields=presetFields(type);
      const folderName=activeFile?.parent?.name || "";
      let file;
      if (dir && dir!=="/" && !dir.startsWith(".")) {
        let name=baseTitle, n=1;
        while (this.app.vault.getAbstractFileByPath(dir+"/"+name+".md")) name=baseTitle+" ("+(++n)+")";
        const tplBody=this.renderFormTemplate(type,{title:name,folder:folderName,dirPath:dir,baseDay:fields.day||stamp,fields});
        file=await this.app.vault.create(dir+"/"+name+".md",tplBody);
        const saved=await this.store.adopt(file,{type:type.id,title:name,fields},()=>this.ensureWritable());
        this.setRow(saved);
        this.redraw();
        await this.openNote(saved.path);
        this.docSheet?.refreshPath(saved.path);
        return;
      }
      const tplBody=this.renderFormTemplate(type,{title:baseTitle,folder:FOLDER,dirPath:FOLDER,baseDay:fields.day||stamp,fields});
      const saved=await this.write({...this.capture("",type.id),title:baseTitle,fields,body:tplBody});
      await this.openNote(saved.path);
      this.docSheet?.refreshPath(saved.path);
    } catch(e) { new Notice(e.message); }
  }
  async applyForm(file,type) {
    if (!file || file.extension!=="md" || this.app.vault.getAbstractFileByPath(file.path)!==file)
      return new Notice("원본 파일을 다시 선택하세요.");
    const existing=await this.store.read(file);
    if (existing) {
      new Notice("이미 기록실 양식이 적용된 노트입니다.");
      await this.openNote(existing.path);
      this.docSheet?.refreshPath(existing.path);
      return;
    }
    if (!type) return new (require("./forms").Picker)(this,t=>this.applyForm(file,t)).open();
    try {
      this.ensureWritable();
      const fields=presetFields(type);
      const stemDay=file.basename.slice(0,10);
      if (isDate(stemDay) && type.fields.some(f=>f.key==="day" && f.type==="date")) fields.day=stemDay;
      const rawCurrent=await this.app.vault.read(file);
      const hdr=/^\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(rawCurrent);
      const currentBody=hdr ? rawCurrent.slice(hdr[0].length) : rawCurrent;
      if (!currentBody.trim()) {
        const dirPath=file.parent?.path && file.parent.path!=="/" ? file.parent.path : "";
        const tplBody=this.renderFormTemplate(type,{title:file.basename,folder:file.parent?.name || "",dirPath,baseDay:fields.day||"",fields});
        if (tplBody) {
          await this.app.vault.process(file,raw=>{
            const m=/^\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(raw);
            const prefix=m?m[0]:"";
            const body=m?raw.slice(m[0].length):raw;
            if (body.trim()) return raw;
            return prefix+tplBody;
          });
        }
      }
      const saved=await this.store.adopt(file,{
        type:type.id,
        title:file.basename,
        fields
      },()=>this.ensureWritable());
      this.setRow(saved);
      this.redraw();
      new Notice("양식을 적용했습니다. 노트 상단 양식 카드와 편집기에서 바로 작성하세요.");
      await this.openNote(saved.path);
      this.docSheet?.refreshPath(saved.path);
    } catch(e) {
      new Notice(e.message);
    }
  }
  linkedRecord(file,type) {
    if(!type) return new (require("./forms").Picker)(this,t=>this.linkedRecord(file,t)).open();
    if(this.app.vault.getAbstractFileByPath(file.path)!==file) return new Notice("원본 파일을 다시 선택하세요.");
    const row=this.capture("",type.id);
    row.title=file.basename+" · "+type.name;
    return this.editLinked(row,file);
  }
  editLinked(row,file) {
    try { return this.edit(attach(row,file,linkFor(this.app,file))); }
    catch(e) { new Notice(e.message); }
  }
  openSource(row) {
    const issue=inspect(this.app.vault,row);
    if(issue) return new Notice(issue+" · 편집창에서 출처를 확인하세요.");
    return this.openNote(row.source);
  }
  async show(type) {
    const ws=this.app.workspace;
    const leaf=ws.getLeavesOfType(type)[0] || (type===EXPLORE && ws.getLeftLeaf(false)) || ws.getLeaf("tab");
    if(leaf.view.getViewType()!==type) await leaf.setViewState({type,active:true});
    await ws.revealLeaf(leaf);
    return leaf.view;
  }
  async open(scope, typeId) {
    const view=await this.show(VIEW);
    if(typeId) view.change({...initialFilter(),type:typeId});
    else if(scope) view.change({...initialFilter(),scope,sort:"review"});
    return view;
  }
  async openTodayDailyNote(initialTask = "", opts = {}) {
    return this.openDailyNoteForDate(localDay(), initialTask, opts);
  }
  async openDailyNoteForDate(targetDay, initialTask = "", opts = {}) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(targetDay || "")) ? String(targetDay) : localDay();
    const rawTask = String(initialTask ?? "").trim();
    const taskText = rawTask ? formatTaskText(rawTask, { priority: opts.priority, due: opts.due }) : "";
    const shouldOpen = opts.open !== false;
    const isTargetDaily = r => r && r.type === "daily-log" && (r.fields?.day === day || (r.title || "").trim() === day);
    let target = (this.rows || []).find(isTargetDaily) || null;
    if (target) {
      const file = this.app.vault.getAbstractFileByPath(target.path);
      if (file?.extension === "md") {
        if (taskText) {
          this.ensureWritable();
          await this.app.vault.process(file, raw => appendTaskToBody(raw, taskText));
          const refreshed = await this.store.read(file, false);
          if (refreshed) {
            this.setRow(refreshed);
            target = refreshed;
          }
          this.redraw();
          this.docSheet?.refreshPath(file.path);
        }
        if (shouldOpen) await this.openNote(file.path);
        return target;
      }
    }
    this.ensureWritable();
    const recentDaily = (this.rows || [])
      .filter(r => r && r.type === "daily-log" && r.path?.includes("/"))
      .sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
    let dir = "";
    for (const r of recentDaily) {
      const parent = r.path.slice(0, r.path.lastIndexOf("/"));
      const folder = this.app.vault.getAbstractFileByPath(parent);
      if (parent && Array.isArray(folder?.children)) {
        dir = parent;
        break;
      }
    }
    if (!dir) dir = FOLDER;
    const type = this.kind("daily-log");
    const fields = { ...presetFields(type), day };
    const folderLabel = dir === FOLDER ? FOLDER : (dir.split("/").pop() || dir);
    const tplBody = this.renderFormTemplate(type, { title: day, folder: folderLabel, dirPath: dir, baseDay: day, fields });
    const initialBody = taskText ? appendTaskToBody(tplBody, taskText) : tplBody;
    let saved = null;
    if (dir && dir !== FOLDER) {
      const candidatePath = `${dir}/${day}.md`;
      const existingFile = this.app.vault.getAbstractFileByPath(candidatePath);
      if (existingFile?.extension === "md") {
        if (taskText) {
          await this.app.vault.process(existingFile, raw => appendTaskToBody(raw, taskText));
        }
        saved = await this.store.read(existingFile, false);
        if (!saved) {
          saved = await this.store.adopt(existingFile, { type: "daily-log", title: day, fields }, () => this.ensureWritable());
        }
      } else {
        const file = await this.app.vault.create(candidatePath, initialBody);
        saved = await this.store.adopt(file, { type: "daily-log", title: day, fields }, () => this.ensureWritable());
      }
      if (saved) {
        this.setRow(saved);
        this.redraw();
        this.docSheet?.refreshPath(saved.path);
      }
    } else {
      saved = await this.write({
        ...this.capture("", "daily-log"),
        title: day,
        fields,
        body: initialBody
      });
      if (saved) this.docSheet?.refreshPath(saved.path);
    }
    if (saved && shouldOpen) await this.openNote(saved.path);
    return saved;
  }
  async navigateDatedNote(row, delta) {
    if (!row) return;
    const dir = delta < 0 ? -1 : 1;
    if (row.type === "daily-log") {
      const curDay = /^\d{4}-\d{2}-\d{2}$/.test(row.fields?.day || "")
        ? row.fields.day
        : /^\d{4}-\d{2}-\d{2}$/.test((row.title || "").slice(0, 10))
          ? row.title.slice(0, 10)
          : localDay();
      return this.openDailyNoteForDate(shiftIsoDay(curDay, dir));
    }
    const dayKey = r => {
      const fd = r.fields?.day;
      if (typeof fd === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fd)) return fd;
      const td = (r.title || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(td)) return td;
      return r.created ? localDay(0, r.created) : "";
    };
    const curKey = dayKey(row);
    const siblings = (this.rows || [])
      .filter(r => r && r.type === row.type && r.path !== row.path)
      .map(r => ({ row: r, key: dayKey(r) }))
      .filter(x => x.key)
      .sort((a, b) => a.key.localeCompare(b.key) || a.row.path.localeCompare(b.row.path));
    const target = dir < 0
      ? siblings.filter(x => x.key < curKey || (x.key === curKey && x.row.path < row.path)).at(-1)
      : siblings.find(x => x.key > curKey || (x.key === curKey && x.row.path > row.path));
    if (!target) {
      return new Notice(dir < 0 ? "이전 날짜 기록이 없습니다." : "다음 날짜 기록이 없습니다.");
    }
    await this.openNote(target.row.path);
  }
  typeCounts() {
    const counts = new Map();
    for (const r of this.rows || []) {
      counts.set(r.type, (counts.get(r.type) || 0) + 1);
    }
    return counts;
  }
  syncStatusBar() {
    const el = this.statusItem;
    if (!el) return;
    const activeViewType = this.app.workspace.activeLeaf?.view?.getViewType?.();
    const file = activeViewType === "markdown" ? this.app.workspace.getActiveFile?.() : null;
    if (!file || file.extension !== "md" || !validPath(file.path)) {
      el.style.display = "none";
      return;
    }
    const row = this.rowsByPath?.get(file.path);
    el.empty();
    el.style.display = "inline-flex";
    if (row) {
      const t = this.kind(row.type);
      const counts = this.typeCounts();
      const n = counts.get(t.id) || 0;
      const btn = el.createEl("button", {
        cls: "rs-status-btn",
        attr: { type: "button", title: t.name + " · 양식 메뉴", "aria-label": t.name + " 양식 메뉴" }
      });
      btn.style.setProperty("--ink", t.color || "#36ac97");
      const iconSpan = btn.createSpan({ cls: "rs-status-icon", attr: { "aria-hidden": "true" } });
      setIcon(iconSpan, t.icon || "file-text");
      btn.createSpan({ text: t.name });
      btn.onclick = e => {
        const menu = new Menu();
        menu.addItem(i => i.setIcon("library").setTitle(`같은 양식 노트 보기 (${n})`).onClick(() => this.open(null, t.id)));
        menu.addItem(i => i.setIcon("repeat").setTitle("양식 변경").onClick(() => {
          new (require("./forms").Picker)(this, async target => {
            if (target.id === row.type) return;
            const fresh = await this.store.read(file, false);
            if (!fresh) return;
            await this.write({ ...fresh, type: target.id }, false);
            this.docSheet?.refreshPath(file.path);
          }).open();
        }));
        menu.addItem(i => i.setIcon("sliders-horizontal").setTitle("상세 편집").onClick(() => this.edit(row)));
        menu.addSeparator();
        menu.addItem(i => i.setIcon("settings-2").setTitle("양식 관리").onClick(() => new (require("./studio").Manager)(this).open()));
        menu.showAtMouseEvent(e);
      };
    } else {
      const btn = el.createEl("button", {
        cls: "rs-status-btn is-plain",
        attr: { type: "button", title: "이 노트에 기록실 양식 적용", "aria-label": "양식 입히기" }
      });
      const iconSpan = btn.createSpan({ cls: "rs-status-icon", attr: { "aria-hidden": "true" } });
      setIcon(iconSpan, "plus");
      btn.createSpan({ text: "양식 입히기" });
      btn.onclick = () => this.applyForm(file);
    }
  }
  async openExplorer(path) {
    const view=await this.show(EXPLORE);
    if(path) await view.focusPath(path);
    return view;
  }
  async openNote(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file?.extension) return new Notice("해당 파일을 찾을 수 없습니다.");
    await this.app.workspace.getLeaf("tab").openFile(file);
  }
  refreshView(view,method="draw") {
    try { view[method](); }
    catch(error) {
      console.error("[record-studio] view refresh failed",error);
      if(!this.renderWarning) new Notice("화면 갱신 실패 · 해당 창을 다시 열어 주세요.");
      this.renderWarning=true;
    }
  }
  indexRows(rows) {
    this.rows = rows;
    const map = new Map();
    for (const r of rows) map.set(r.path, r);
    this.rowsByPath = map;
  }
  setRow(saved) {
    if (!saved) return;
    this.rows = this.rows.filter(r => r.path !== saved.path);
    this.rows.unshift(saved);
    if (!this.rowsByPath) this.indexRows(this.rows);
    else this.rowsByPath.set(saved.path, saved);
  }
  async moveRecord(row, targetFolder) {
    const file = this.app.vault.getAbstractFileByPath(row.path);
    if (!file) throw new Error("해당 파일을 찾을 수 없습니다.");
    const destDir = !targetFolder || targetFolder === "/" ? "" : targetFolder.trim().replace(/^\/+|\/+$/g, "");
    const nextPath = destDir ? destDir + "/" + file.name : file.name;
    if (nextPath === file.path) return row;
    if (this.app.vault.getAbstractFileByPath(nextPath)) {
      throw new Error("대상 폴더에 같은 이름의 파일이 있습니다.");
    }
    await this.app.fileManager.renameFile(file, nextPath);
    const updated = { ...row, path: nextPath };
    this.rowsByPath?.delete(row.path);
    this.rows = this.rows.filter(r => r.path !== row.path && r.path !== nextPath);
    this.rows.unshift(updated);
    if (!this.rowsByPath) this.indexRows(this.rows);
    else this.rowsByPath.set(nextPath, updated);
    this.redraw();
    this.docSheet?.refreshPath(nextPath);
    return updated;
  }
  redraw() {
    for (const view of this.views) this.refreshView(view);
    for (const desk of this.desks) this.refreshView(desk,"refresh");
    this.syncStatusBar?.();
    this.docSheet?.refreshCarryover?.();
  }
  mountBootVeil() {
    if (typeof document === "undefined" || !document.body) return;
    if (document.body.classList.contains("rs-boot-done")) return;
    const hasLoadingStatus = Boolean(document.querySelector?.(".status-bar-item.mod-loading"));
    if (this.app?.workspace?.layoutReady !== false && !hasLoadingStatus) return;
    if (this.bootVeil) return;
    const veil = document.createElement("div");
    veil.className = "rs-boot-veil";
    veil.setAttribute("role", "status");
    veil.setAttribute("aria-live", "polite");
    veil.setAttribute("aria-busy", "true");
    if (veil.style) {
      veil.style.cssText = "position:fixed;top:var(--header-height,40px);left:0;right:0;bottom:0;z-index:99990;display:flex;align-items:center;justify-content:center;background:var(--background-primary,#1e1e2e);opacity:1;transition:opacity 220ms ease-out;pointer-events:all;";
    }
    const card = document.createElement("div");
    card.className = "rs-boot-card";
    if (card.style) {
      card.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:10px;padding:24px 28px;text-align:center;";
    }
    const spinner = document.createElement("div");
    spinner.className = "rs-boot-spinner";
    spinner.setAttribute("aria-hidden", "true");
    if (spinner.style) {
      spinner.style.cssText = "width:26px;height:26px;border-radius:50%;border:2px solid rgba(255,255,255,0.14);border-top-color:var(--interactive-accent,#8b5df6);";
    }
    const title = document.createElement("div");
    title.className = "rs-boot-title";
    title.textContent = "작업 공간을 준비하는 중...";
    if (title.style) {
      title.style.cssText = "font-size:14px;font-weight:600;color:var(--text-normal,#cdd6f4);letter-spacing:-0.01em;";
    }
    const sub = document.createElement("div");
    sub.className = "rs-boot-sub";
    sub.textContent = "기록과 편집기를 불러오고 있습니다";
    if (sub.style) {
      sub.style.cssText = "font-size:12px;color:var(--text-muted,#9aa0b4);";
    }
    card.appendChild(spinner);
    card.appendChild(title);
    card.appendChild(sub);
    veil.appendChild(card);
    document.body.appendChild(veil);
    document.body.classList.add("rs-booting");
    this.bootVeil = veil;
    this.bootVeilFailsafe = setTimeout(() => this.dismissBootVeil(false, true), 20000);
  }
  scheduleBootVeilDismiss(opts = {}) {
    if (typeof document === "undefined" || !document.body) return;
    if (document.body.classList.contains("rs-boot-done") && !this.bootVeil) return;
    const { settleMs = 650, toolbarCapMs = 2500, pollMs = 120 } = opts || {};
    const stillLoading = () => Boolean(document.querySelector?.(".status-bar-item.mod-loading"));
    const layoutNotReady = () => this.app?.workspace?.layoutReady === false;
    const hasExplodedToolbar = () => {
      const bars = document.querySelectorAll?.("#editingToolbarModalBar, #editingToolbarPopoverBar");
      if (!bars || !bars.length) return false;
      for (const el of bars) {
        const h = el.getBoundingClientRect?.().height || 0;
        if (h > 80) return true;
      }
      return false;
    };
    let started = false;
    let loadingClearedAt = null;
    const cancelSettle = () => {
      if (this.bootVeilSettleTimer != null) {
        clearTimeout(this.bootVeilSettleTimer);
        this.bootVeilSettleTimer = null;
      }
    };
    const stopWatchers = () => {
      if (this.bootVeilObserver) {
        try { this.bootVeilObserver.disconnect(); } catch {}
        this.bootVeilObserver = null;
      }
      if (this.bootVeilPoll != null) {
        clearInterval(this.bootVeilPoll);
        this.bootVeilPoll = null;
      }
      cancelSettle();
    };
    const commitDismiss = () => {
      if (started || this.stopped) return;
      started = true;
      stopWatchers();
      if (!this.bootVeil) {
        document.body.classList.add("rs-boot-done");
        return;
      }
      const win = document.defaultView || (typeof window !== "undefined" ? window : null);
      if (win && typeof win.requestAnimationFrame === "function") {
        win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
          if (!this.stopped) this.dismissBootVeil(false, true);
        }));
      } else {
        this.dismissBootVeil(false, true);
      }
    };
    const evaluate = () => {
      if (started || this.stopped) return;
      if (layoutNotReady() || stillLoading()) {
        loadingClearedAt = null;
        cancelSettle();
        return;
      }
      if (loadingClearedAt == null) loadingClearedAt = Date.now();
      if (hasExplodedToolbar() && (Date.now() - loadingClearedAt) < toolbarCapMs) {
        cancelSettle();
        return;
      }
      if (this.bootVeilSettleTimer == null) {
        this.bootVeilSettleTimer = setTimeout(() => {
          this.bootVeilSettleTimer = null;
          if (started || this.stopped) return;
          if (
            layoutNotReady() ||
            stillLoading() ||
            (hasExplodedToolbar() && (Date.now() - (loadingClearedAt || 0)) < toolbarCapMs)
          ) {
            evaluate();
            return;
          }
          commitDismiss();
        }, settleMs);
      }
    };
    stopWatchers();
    const watchRoot = document.querySelector?.(".status-bar") || document.body;
    const MO = (document.defaultView && document.defaultView.MutationObserver) || (typeof MutationObserver !== "undefined" ? MutationObserver : null);
    if (MO && watchRoot) {
      this.bootVeilObserver = new MO(() => evaluate());
      this.bootVeilObserver.observe(watchRoot, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    }
    this.bootVeilPoll = setInterval(() => evaluate(), pollMs);
    evaluate();
  }
  dismissBootVeil(immediate = false, markDone = false) {
    if (this.bootVeilFailsafe != null) {
      clearTimeout(this.bootVeilFailsafe);
      this.bootVeilFailsafe = null;
    }
    if (this.bootVeilSettleTimer != null) {
      clearTimeout(this.bootVeilSettleTimer);
      this.bootVeilSettleTimer = null;
    }
    if (this.bootVeilTimer != null) {
      clearTimeout(this.bootVeilTimer);
      this.bootVeilTimer = null;
    }
    if (this.bootVeilRemoveTimer != null) {
      clearTimeout(this.bootVeilRemoveTimer);
      this.bootVeilRemoveTimer = null;
    }
    if (this.bootVeilObserver) {
      try { this.bootVeilObserver.disconnect(); } catch {}
      this.bootVeilObserver = null;
    }
    if (this.bootVeilPoll != null) {
      clearInterval(this.bootVeilPoll);
      this.bootVeilPoll = null;
    }
    const body = typeof document !== "undefined" ? document.body : null;
    if (body) {
      if (markDone) body.classList.add("rs-boot-done");
      body.classList.remove("rs-booting");
    }
    const veil = this.bootVeil;
    if (!veil) return;
    if (immediate) {
      veil.remove?.();
      this.bootVeil = null;
      return;
    }
    veil.classList?.add("is-leaving");
    if (veil.style) {
      veil.style.opacity = "0";
      veil.style.pointerEvents = "none";
    }
    this.bootVeilRemoveTimer = setTimeout(() => {
      this.bootVeil?.remove?.();
      this.bootVeil = null;
      this.bootVeilRemoveTimer = null;
    }, 240);
  }
  ensureLoaded() {
    if (this.stopped || this.ready || this.loading || this.failed) return;
    if (this.app?.workspace?.layoutReady === false) return;
    const cached = typeof this.store?.listCached === "function" ? this.store.listCached() : [];
    if (cached.length) {
      this.indexRows(cached);
      this.ready = true;
      this.redraw();
      this.docSheet?.refreshAll();
      this.scheduleHydration();
      return;
    }
    void this.reload();
  }
  reload() {
    clearTimeout(this.timer);
    this.timer=null;
    if(this.loading) return this.loading;
    if(this.ready && !this.full && !this.sourcesDirty && !this.changes.size) return Promise.resolve();
    this.loading=this.drain().catch(e=>{
      this.full=true;
      if(!this.stopped) {
        this.failed=true;
        new Notice("기록을 읽지 못했습니다. "+e.message);
        this.redraw();
      }
    }).finally(()=>{this.loading=null;});
    return this.loading;
  }
  async drain() {
    // Events arriving during an asynchronous read belong to the next pass.
    const warnings=this.store.warnings?.size;
    let rows=this.rows;
    if(!this.ready) {
      const cached=typeof this.store.listCached==="function" ? this.store.listCached() : [];
      if(cached.length) {
        rows=cached;
        this.indexRows(cached);
        this.ready=true;
        this.redraw();
        this.docSheet?.refreshAll();
      }
      this.full=true;
    }
    while(this.full || this.changes.size) {
      const paths=[...this.changes];
      this.changes.clear();
      if(this.full) {
        this.full=false;
        rows=await this.store.list();
      } else {
        const changed=new Map(paths.map(path=>[path,null]));
        for(const row of rows) if(changed.has(row.path)) changed.set(row.path,row);
        const values=await this.store.batch(paths,false,changed);
        paths.forEach((path,i)=>{
          if(changed.get(path)===values[i]) changed.delete(path);
          else changed.set(path,values[i]);
        });
        if(changed.size) rows=rows.filter(row=>!changed.has(row.path)).concat([...changed.values()].filter(Boolean));
      }
      if(this.stopped) return;
    }
    if(this.sourcesDirty || rows!==this.rows) {
      this.sourcesDirty=false;
      const prior=new Map();
      if(rows!==this.rows) for(const r of this.rows) if(r.source) prior.set(r.path,r);
      for(let i=0;i<rows.length;i++) {
        const row=rows[i];
        if(!row.source) continue;
        const checked=observe(this.app.vault,row,prior.get(row.path));
        if(checked!==row) {
          if(rows===this.rows) rows=rows.slice();
          rows[i]=checked;
        }
      }
    }
    if(!this.ready || this.failed || rows!==this.rows || warnings!==this.store.warnings?.size) {
      this.failed=false;
      this.ready=true;
      this.indexRows(rows);
      this.redraw();
    }
  }
  async write(row,remember=true,check,depth) {
    let saved;
    this.ensureWritable();
    try { saved = await this.store.save(row,()=>{this.ensureWritable();check?.();});
      if(saved.source) saved=observe(this.app.vault,saved,check ? row : (this.rowsByPath?.get(saved.path) || this.rows.find(r=>r.path===saved.path))); }
    catch(e) {
      if (/Record changed|no longer exists/.test(e.message)) {
        this.changes.add(row.path);
        void this.reload();
        throw Object.assign(Error("원문이 변경됐습니다. 현재 파일을 확인하세요."),{conflict:true});
      }
      throw e;
    }
    this.recovery?.remember(saved);
    if (this.loading) this.changes.add(saved.path);
    this.setRow(saved);
    this.redraw();
    if (remember && (this.prefs.recent[0]!==saved.type || depth)) {
      try { await this.update(prefs=>afterSave(prefs,saved.type,depth)); }
      catch { new Notice("기록은 저장했지만 최근 양식 또는 표시 깊이는 갱신하지 못했습니다."); }
    }
    return saved;
  }
};
