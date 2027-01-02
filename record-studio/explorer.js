const { ItemView, Menu, Modal, Notice, SuggestModal, setIcon } = require("obsidian");
const { strip, action, cached, revealList } = require("./ui");
const { files, folder, neighbors, pageOf, allFolders, displayName } = require("./explorer-model");
const { EXPLORE, pathMatcher, presetFields } = require("./model");

const modes = [
  ["folder", "folder-open", "폴더", "폴더가 비어 있습니다."],
  ["recent", "history", "최근 수정", "최근 수정한 파일이 없습니다."],
  ["pins", "pin", "고정", "고정한 파일이 없습니다."]
];
const directions = [
  ["all", "network", "전체"],
  ["incoming", "arrow-down-left", "들어오는 링크"],
  ["outgoing", "arrow-up-right", "나가는 링크"]
];
const sorts = [
  ["name", "이름순"],
  ["recent", "최신 수정순"],
  ["form", "양식별"]
];
const initial = () => ({ mode: "folder", path: "/", query: "", page: 0, direction: "all", sort: "name" });

const joinPath = (dir, name) => (!dir || dir === "/" ? name : dir + "/" + name);
const parentOf = path => {
  const i = path.lastIndexOf("/");
  return i < 0 ? "/" : path.slice(0, i);
};
const isMarkdown = file => file?.extension === "md" || /\.md$/i.test(file?.name || "");
const statusOf = row => row?.fields?.stage || row?.fields?.status || row?.fields?.state || "";
const invalidNamePattern = /[\\/:*?"<>|]/;

function control(parent, key, icon, label, run, caption) {
  const button = action(parent, icon, label, run, caption);
  button.dataset.action = key;
  return button;
}

class FolderPicker extends SuggestModal {
  constructor(app, onChoose, placeholder = "이동할 폴더 검색 · 이름, 경로, 초성") {
    super(app);
    this.onChoose = onChoose;
    this.folders = allFolders(app.vault);
    this.setPlaceholder(placeholder);
  }
  getSuggestions(query) {
    const q = query.trim();
    if (!q) return this.folders;
    const match = pathMatcher(q);
    return this.folders.filter(item => match({ path: item.path + " " + item.name }));
  }
  renderSuggestion(item, el) {
    el.addClass("rs-pick", "rs-ex-folder-pick");
    const icon = el.createSpan("rs-ex-pick-icon");
    setIcon(icon, item.path === "/" ? "home" : "folder");
    const copy = el.createDiv("rs-ex-pick-copy");
    copy.createEl("strong", { text: item.name });
    if (item.path !== "/" && item.path !== item.name) {
      copy.createSpan({ cls: "rs-ex-path", text: item.path });
    }
  }
  onChooseSuggestion(item) {
    this.onChoose(item.path);
  }
}

class NamePrompt extends Modal {
  constructor(app, title, placeholder, onSubmit, initialValue = "", confirmLabel = "확인") {
    super(app);
    this.title = title;
    this.placeholder = placeholder;
    this.onSubmit = onSubmit;
    this.initialValue = initialValue;
    this.confirmLabel = confirmLabel;
  }
  onOpen() {
    this.modalEl.addClass("rs-dialog", "rs-ex-prompt");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: this.title });
    const input = contentEl.createEl("input", {
      cls: "rs-ex-input",
      attr: {
        type: "text",
        placeholder: this.placeholder,
        value: this.initialValue,
        "aria-label": this.placeholder
      }
    });
    const error = contentEl.createDiv({ cls: "rs-ex-error", attr: { role: "alert" } });
    const actions = contentEl.createDiv("rs-line rs-ex-prompt-actions");
    const cancelBtn = actions.createEl("button", { cls: "rs-action", text: "취소", attr: { type: "button" } });
    const confirmBtn = actions.createEl("button", { cls: "rs-action mod-cta", text: this.confirmLabel, attr: { type: "button" } });
    cancelBtn.onclick = () => this.close();
    const submit = async () => {
      const value = input.value.trim();
      if (!value) {
        error.textContent = "이름을 입력하세요.";
        input.focus();
        return;
      }
      if (invalidNamePattern.test(value)) {
        error.textContent = "사용할 수 없는 문자(/ \\ : * ? \" < > |)가 포함되어 있습니다.";
        input.focus();
        return;
      }
      if (value === "." || value === "..") {
        error.textContent = "사용할 수 없는 이름입니다.";
        input.focus();
        return;
      }
      error.textContent = "";
      confirmBtn.disabled = true;
      try {
        const ok = await this.onSubmit(value);
        if (ok !== false) this.close();
      } catch (err) {
        error.textContent = err?.message || String(err);
      } finally {
        confirmBtn.disabled = false;
      }
    };
    confirmBtn.onclick = submit;
    input.onkeydown = e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    };
    input.focus();
    if (this.initialValue) input.select();
  }
  onClose() {
    this.contentEl.empty();
  }
}

class Explorer extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.p = plugin;
    this.state = initial();
    this.history = [];
    this.organizing = false;
    this.selected = new Set();
    this.searchFrame = null;
  }
  getViewType() { return EXPLORE; }
  getDisplayText() { return "연결 탐색기"; }
  getIcon() { return "compass"; }

  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass("rs-view", "rs-explorer");
    this.p.views.add(this);
    if (this.p.ensureLoaded) this.p.ensureLoaded();
    else this.p.reload();
    const hub = root.createDiv("rs-ex-hub");
    const header = strip(hub, "rs-header");
    this.backButton = control(header, "back", "arrow-left", "뒤로", () => this.back());
    header.createEl("h2", { text: this.getDisplayText() });
    const search = strip(hub, "rs-ex-search");
    setIcon(search.createSpan(), "search");
    this.query = search.createEl("input", {
      attr: {
        type: "search",
        placeholder: "전체 파일 검색 · 경로 · 초성",
        "aria-label": "보관함 전체 파일 검색"
      }
    });
    this.clear = control(search, "clear", "x", "검색 지우기", () => {
      this.cancelSearchFrame();
      this.search("");
    });
    this.query.oninput = () => {
      this.cancelSearchFrame();
      const win = this.query.ownerDocument?.defaultView || window;
      this.searchFrame = win.requestAnimationFrame(() => {
        this.searchFrame = null;
        if (this.query) this.search(this.query.value);
      });
    };
    this.tabs = strip(hub, "rs-ex-bar");
    this.tabButtons = modes.map(([key, icon, label]) => control(this.tabs, key, icon, label, () => {
      const { path } = this.state;
      const next = key === "folder" && folder(this.app.vault.getAbstractFileByPath(path)) ? path : "/";
      this.go({ mode: key, path: next }, true);
    }, label));
    this.context = hub.createDiv("rs-ex-context");
    this.status = hub.createDiv({ cls: "rs-ex-status", attr: { role: "status", "aria-atomic": "true" } });
    this.batch = hub.createDiv("rs-ex-batch");
    this.batch.hidden = true;
    this.results = hub.createDiv({ cls: "rs-ex-results", attr: { role: "list", "aria-label": "탐색 결과" } });
    this.searchRows = new Map();
    this.pages = new Map();
    this.registerDomEvent(root, "scroll", () => { this.scrolled = !!root.scrollTop; });
    this.pager = strip(hub, "rs-ex-bar rs-ex-pages");
    hub.onkeydown = e => this.key(e);
    const refresh = () => {
      if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.draw(); }, 32);
    };
    for (const event of ["create", "delete", "rename"]) {
      this.registerEvent(this.app.vault.on(event, () => {
        this.searchRows.clear();
        this.pages.clear();
        refresh();
      }));
    }
    this.registerEvent(this.app.vault.on("modify", () => {
      if ((this.state.mode === "recent" || this.state.sort === "recent") && !this.state.query.trim()) refresh();
    }));
    this.registerEvent(this.app.metadataCache.on("resolved", () => {
      if (this.state.mode === "links") refresh();
    }));
    this.draw();
  }
  cancelSearchFrame() {
    if (!this.searchFrame) return;
    const win = this.query?.ownerDocument?.defaultView || window;
    win.cancelAnimationFrame(this.searchFrame);
    this.searchFrame = null;
  }

  async onClose() {
    this.cancelSearchFrame();
    clearTimeout(this.timer);
    this.timer = null;
    this.p.views.delete(this);
    this.pages.clear();
    this.searchRows.clear();
    this.contentEl.empty();
    this.results = null;
  }

  recordsMap() {
    if (this.p.rowsByPath instanceof Map) return this.p.rowsByPath;
    const map = new Map();
    for (const r of (this.p.rows || [])) {
      if (r?.path) map.set(r.path, r);
    }
    return map;
  }

  search(query) {
    this.cancelSearchFrame();
    if (!this.state.query.trim()) this.beforeSearch = this.state.page;
    this.state.query = query;
    this.state.page = query.trim() ? 0 : this.beforeSearch || 0;
    this.draw();
    if (this.query.ownerDocument.activeElement !== this.query) this.query.focus();
    if (this.scrolled) this.contentEl.scrollTop = 0;
  }
  go(next, reset = false) {
    this.cancelSearchFrame();
    if (reset) this.history = [];
    else this.history.push({ state: this.state, focus: this.focusKey(), offset: this.contentEl.scrollTop, before: this.beforeSearch });
    const sort = next.sort ?? this.state.sort;
    this.state = { ...initial(), sort, ...next };
    if (this.selected.size) this.selected.clear();
    this.pages.clear();
    this.draw();
    this.contentEl.scrollTop = 0;
    this.first();
    if (this.results) revealList(this.results);
  }
  openFolder(dirPath) {
    this.go({ mode: "folder", path: dirPath || "/" }, true);
  }
  async focusPath(path) {
    if (path) this.go({ mode: "links", path });
    else this.query?.focus();
  }
  back() {
    this.cancelSearchFrame();
    if (this.state.query.trim()) return this.search("");
    const last = this.history.pop();
    if (!last) return;
    this.state = last.state;
    this.beforeSearch = last.before;
    this.selected.clear();
    this.draw();
    if (!this.restore(last.focus)) this.first();
    this.contentEl.scrollTop = last.offset;
    if (this.results) revealList(this.results);
  }
  focusKey() {
    const el = this.contentEl.ownerDocument.activeElement;
    if (!this.contentEl.contains(el) || !el.dataset.action) return;
    return { key: el.dataset.action, path: el.closest("[data-path]")?.dataset.path };
  }
  restore(target) {
    if (!target) return false;
    const button = [...this.contentEl.querySelectorAll("button[data-action]")]
      .find(el => el.dataset.action === target.key && el.closest("[data-path]")?.dataset.path === target.path);
    if (!button || button.disabled || button.hidden) return false;
    button.focus({ preventScroll: true });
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
    if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
    const current = e.target.closest(".rs-ex-row, .rs-ex-folder-card")?.querySelector(".rs-ex-open");
    const index = buttons.indexOf(current);
    if (index < 0 && e.target !== this.query) return;
    e.preventDefault();
    const next = index + (e.key === "ArrowDown" ? 1 : -1);
    (next < 0 ? this.query : buttons[Math.min(next, buttons.length - 1)]).focus();
  }

  toggleOrganize() {
    this.organizing = !this.organizing;
    if (!this.organizing) this.selected.clear();
    this.pages.clear();
    this.draw();
  }
  toggleSelect(path) {
    if (this.selected.has(path)) this.selected.delete(path);
    else this.selected.add(path);
    this.pages.clear();
    this.draw();
  }
  createFolderIn(baseDir) {
    new NamePrompt(this.app, "새 폴더 만들기", "폴더 이름", async name => {
      const target = joinPath(baseDir, name);
      if (this.app.vault.getAbstractFileByPath(target)) {
        throw new Error("같은 이름의 폴더가 이미 있습니다.");
      }
      await this.app.vault.createFolder(target);
      new Notice("폴더를 만들었습니다: " + name);
      return true;
    }).open();
  }
  createNoteIn(dir) {
    const formId = this.p.prefs?.folderForms?.[dir] || (dir && dir !== "/" ? this.p.folderFormFor?.(dir + "/_") : "");
    const presetType = formId && this.p.byId?.get(formId);
    if (presetType) return this.finishCreateNote(dir, presetType);
    new (require("./forms").Picker)(this.p, type => this.finishCreateNote(dir, type)).open();
  }
  async finishCreateNote(dir, type) {
    try {
      this.p.ensureWritable();
      const today = new Date();
      const stamp = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
      const baseTitle = type.id === "daily-log" ? stamp : type.name + " " + stamp;
      let name = baseTitle;
      let n = 1;
      while (this.app.vault.getAbstractFileByPath(joinPath(dir, name + ".md"))) {
        name = baseTitle + " (" + (++n) + ")";
      }
      const target = joinPath(dir, name + ".md");
      const file = await this.app.vault.create(target, "");
      const saved = await this.p.store.adopt(file, {
        type: type.id,
        title: name,
        fields: presetFields(type)
      }, () => this.p.ensureWritable());
      this.p.rows = this.p.rows.filter(r => r.path !== saved.path);
      this.p.rows.unshift(saved);
      this.p.redraw();
      await this.p.openNote(saved.path);
      this.p.docSheet?.refreshPath(saved.path);
    } catch (err) {
      new Notice(err.message);
    }
  }
  renameEntry(entry) {
    const md = isMarkdown(entry);
    const seed = md ? entry.name.replace(/\.md$/i, "") : entry.name;
    new NamePrompt(this.app, "이름 변경", "새 이름", async name => {
      const finalName = md && !/\.md$/i.test(name) ? name + ".md" : name;
      const nextPath = joinPath(parentOf(entry.path), finalName);
      if (nextPath === entry.path) return true;
      if (this.app.vault.getAbstractFileByPath(nextPath)) {
        throw new Error("같은 이름의 항목이 이미 있습니다.");
      }
      await this.app.fileManager.renameFile(entry, nextPath);
      if (this.selected.has(entry.path)) {
        this.selected.delete(entry.path);
        this.selected.add(nextPath);
      }
      new Notice("이름을 변경했습니다.");
      return true;
    }, seed, "변경").open();
  }
  async moveEntries(entries, destDir) {
    let moved = 0;
    let skipped = 0;
    let failed = 0;
    for (const entry of entries) {
      const dir = folder(entry);
      const nextPath = joinPath(destDir, entry.name);
      if (
        destDir === entry.path ||
        (dir && destDir.startsWith(entry.path + "/")) ||
        parentOf(entry.path) === destDir ||
        this.app.vault.getAbstractFileByPath(nextPath)
      ) {
        skipped++;
        continue;
      }
      try {
        await this.app.fileManager.renameFile(entry, nextPath);
        this.selected.delete(entry.path);
        moved++;
      } catch {
        failed++;
      }
    }
    const parts = [moved + "개 항목을 이동했습니다."];
    if (skipped) parts.push("건너뜀 " + skipped);
    if (failed) parts.push("실패 " + failed);
    new Notice(parts.join(" · "));
    this.pages.clear();
    this.draw();
  }
  moveEntry(entry) {
    new FolderPicker(this.app, destDir => this.moveEntries([entry], destDir)).open();
  }
  selectedEntries() {
    const out = [];
    for (const path of this.selected) {
      const entry = this.app.vault.getAbstractFileByPath(path);
      if (entry) out.push(entry);
    }
    return out;
  }
  batchMove() {
    const entries = this.selectedEntries();
    if (!entries.length) return new Notice("선택된 항목이 없습니다.");
    new FolderPicker(this.app, destDir => this.moveEntries(entries, destDir)).open();
  }
  batchGroup(baseDir) {
    const entries = this.selectedEntries();
    if (!entries.length) return new Notice("선택된 항목이 없습니다.");
    new NamePrompt(this.app, "새 폴더로 묶기", "새 폴더 이름", async name => {
      const target = joinPath(baseDir, name);
      if (this.app.vault.getAbstractFileByPath(target)) {
        throw new Error("같은 이름의 폴더가 이미 있습니다.");
      }
      await this.app.vault.createFolder(target);
      await this.moveEntries(entries, target);
      return true;
    }).open();
  }
  batchApplyForm() {
    const records = this.recordsMap();
    const targets = this.selectedEntries().filter(entry => !folder(entry) && isMarkdown(entry) && !records.has(entry.path));
    if (!targets.length) return new Notice("양식을 적용할 일반 마크다운 노트가 없습니다.");
    new (require("./forms").Picker)(this.p, async type => {
      let applied = 0;
      let failed = 0;
      for (const file of targets) {
        try {
          this.p.ensureWritable();
          const saved = await this.p.store.adopt(file, {
            type: type.id,
            title: file.basename || displayName(file),
            fields: presetFields(type)
          }, () => this.p.ensureWritable());
          this.p.rows = this.p.rows.filter(r => r.path !== saved.path);
          this.p.rows.unshift(saved);
          this.p.docSheet?.refreshPath(saved.path);
          applied++;
        } catch {
          failed++;
        }
      }
      this.p.redraw();
      const msg = [applied + "개 노트에 양식을 적용했습니다."];
      if (failed) msg.push("실패 " + failed);
      new Notice(msg.join(" · "));
    }).open();
  }

  draw() {
    if (!this.results) return;
    const focus = this.focusKey();
    const { mode, path, query, direction, page, sort } = this.state;
    const { vault, metadataCache } = this.app;
    const searching = !!query.trim();
    const linked = !searching && mode === "links";
    const isFolderMode = !searching && mode === "folder";
    const records = this.recordsMap();
    if (this.query.value !== query) this.query.value = query;
    this.clear.hidden = !query;
    this.backButton.disabled = !searching && !this.history.length;
    for (const btn of this.tabButtons) btn.ariaPressed = String(!searching && btn.dataset.action === mode);
    this.context.empty();
    this.pager.empty();
    if (this.pinSnapshot !== this.p.prefs.filePins) {
      this.pinSnapshot = this.p.prefs.filePins;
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
        this.row(this.context, file, null, true, records);
        const all = neighbors(vault, metadataCache.resolvedLinks || {}, path, this.p.rows);
        const bar = strip(this.context, "rs-ex-bar");
        for (const [key, icon, text] of directions) {
          const subset = key === "all" ? all : all.filter(row => row[key]);
          if (key === direction) rows = subset;
          const btn = control(bar, key, icon, text, () => {
            this.state.direction = key;
            this.state.page = 0;
            this.draw();
          }, text + " " + subset.length);
          btn.ariaPressed = String(key === direction);
        }
        empty = "표시할 연결이 없습니다.";
      }
    } else {
      if (isFolderMode) {
        this.breadcrumbs(path);
        this.actionBar(path);
      }
      const info = modes.find(item => item[0] === mode);
      label = searching ? "전체 검색 결과" : info[2];
      const find = () => files(vault, mode, path, query, this.pinned, sort, records);
      const cacheKey = query + "\0" + sort;
      rows = searching && !this.organizing ? cached(this.searchRows, cacheKey, find) : find();
      empty = searching ? "일치하는 파일이 없습니다." : rows ? info[3] : "폴더를 찾을 수 없습니다.";
      rows ||= [];
    }
    const { index, pages, items } = pageOf(rows, page);
    this.state.page = index;
    const pageSuffix = pages > 1 ? " · " + (index + 1) + " / " + pages + " 페이지" : "";
    if (isFolderMode) {
      const dirCount = rows.filter(folder).length;
      const fileCount = rows.length - dirCount;
      const summary = dirCount && fileCount
        ? "폴더 " + dirCount + " · 파일 " + fileCount
        : dirCount
          ? "폴더 " + dirCount + "개"
          : fileCount
            ? "파일 " + fileCount + "개"
            : "빈 폴더";
      this.status.textContent = summary + pageSuffix;
    } else {
      this.status.textContent = label + " · " + rows.length + "개" + pageSuffix;
    }
    if (!rows.length) this.status.createDiv({ cls: "rs-ex-empty", text: empty });
    this.renderBatchBar(isFolderMode ? path : "/", items);
    // Cache only flat file-search pages when not organizing.
    if (searching && !this.organizing) {
      const cacheKey = index + ":" + sort + ":" + query;
      const pageEl = cached(this.pages, cacheKey, () => {
        const list = this.results.cloneNode(false);
        for (const file of items) this.row(list, file, null, false, records);
        return list;
      }, 6);
      if (pageEl !== this.results) this.results.replaceWith(pageEl);
      this.results = pageEl;
    } else {
      if (this.searching) {
        const list = this.results.cloneNode(false);
        this.results.replaceWith(list);
        this.results = list;
      }
      this.results.empty();
      if (isFolderMode) {
        const dirs = items.filter(folder);
        const fileItems = items.filter(entry => !folder(entry));
        if (dirs.length) {
          const grid = this.results.createDiv({ cls: "rs-ex-folders", attr: { role: "list" } });
          for (const dir of dirs) this.folderCard(grid, dir);
        }
        if (fileItems.length) {
          const list = this.results.createDiv({ cls: "rs-ex-files", attr: { role: "list" } });
          for (const file of fileItems) this.row(list, file, null, false, records);
        }
      } else {
        for (const item of items) {
          this.row(this.results, linked ? item.file : item, linked ? item : null, false, records);
        }
      }
    }
    this.searching = searching && !this.organizing;
    if (pages > 1) {
      const turn = delta => {
        this.state.page += delta;
        this.draw();
        this.first();
      };
      control(this.pager, "prev", "chevron-left", "이전 페이지", () => turn(-1)).disabled = !index;
      this.pager.createSpan({ text: (index + 1) + " / " + pages });
      control(this.pager, "next", "chevron-right", "다음 페이지", () => turn(1)).disabled = index + 1 === pages;
    }
    if (focus && !this.restore(focus)) this.first();
  }

  breadcrumbs(path) {
    const nav = this.context.createEl("nav", { cls: "rs-line rs-ex-bar rs-ex-crumbs", attr: { "aria-label": "폴더 경로" } });
    const parts = path === "/" ? [] : path.split("/");
    const crumbs = [
      { name: "보관함", target: "/" },
      ...parts.map((name, i) => ({ name, target: parts.slice(0, i + 1).join("/") }))
    ];
    const collapsed = parts.length > 3;
    const shown = collapsed
      ? [crumbs[0], { ellipsis: true, skipped: crumbs.slice(1, -2).map(c => c.name).join(" / ") }, crumbs[crumbs.length - 2], crumbs[crumbs.length - 1]]
      : crumbs;
    shown.forEach((item, i) => {
      if (item.ellipsis) {
        nav.createSpan({ cls: "rs-ex-crumb-gap", text: "…", attr: { title: item.skipped } });
        return;
      }
      const btn = control(nav, "crumb-" + i, i ? "chevron-right" : "home", item.target,
        () => this.go({ path: item.target }), item.name);
      if (item.target === path) {
        btn.ariaCurrent = "page";
        btn.disabled = true;
      }
    });
  }

  actionBar(path) {
    const bar = strip(this.context, "rs-ex-actions-bar");
    control(bar, "new-folder", "folder-plus", "새 폴더 만들기", () => this.createFolderIn(path), "새 폴더");
    control(bar, "new-note", "file-plus-2", "여기에 새 노트", () => this.createNoteIn(path), "새 노트");
    const org = control(bar, "organize", "check-square", "정리", () => this.toggleOrganize(), "정리");
    org.ariaPressed = String(this.organizing);
    const currentSort = sorts.find(([v]) => v === this.state.sort)?.[1] || sorts[0][1];
    const sortBtn = bar.createEl("button", {
      cls: "rs-ex-sort-btn",
      attr: { type: "button", "aria-haspopup": "menu", "aria-label": "정렬 방식 선택", title: "정렬 방식 선택" }
    });
    setIcon(sortBtn.createSpan({ cls: "rs-ex-sort-icon", attr: { "aria-hidden": "true" } }), "arrow-up-down");
    sortBtn.createSpan({ text: currentSort });
    sortBtn.onclick = e => {
      const menu = new Menu();
      for (const [value, text] of sorts) {
        menu.addItem(item => item
          .setTitle(text)
          .setChecked(value === this.state.sort)
          .onClick(() => {
            if (value === this.state.sort) return;
            this.state.sort = value;
            this.state.page = 0;
            this.pages.clear();
            this.draw();
          }));
      }
      menu.showAtMouseEvent(e);
    };
  }

  renderBatchBar(baseDir, items) {
    this.batch.empty();
    this.batch.hidden = !this.organizing;
    if (!this.organizing) return;
    const pagePaths = items.map(item => (item.file || item).path);
    const allSelected = pagePaths.length > 0 && pagePaths.every(p => this.selected.has(p));
    this.batch.createSpan({ cls: "rs-ex-batch-count", text: this.selected.size + "개 선택" });
    const actions = strip(this.batch, "rs-ex-batch-actions");
    control(actions, "batch-move", "folder-input", "폴더로 이동", () => this.batchMove(), "폴더로 이동");
    control(actions, "batch-group", "folder-plus", "새 폴더로 묶기", () => this.batchGroup(baseDir), "새 폴더로 묶기");
    control(actions, "batch-form", "layout-list", "양식 일괄 적용", () => this.batchApplyForm(), "양식 일괄 적용");
    control(actions, "batch-all", allSelected ? "square" : "check-square", allSelected ? "선택 해제" : "전체 선택", () => {
      if (allSelected) {
        for (const p of pagePaths) this.selected.delete(p);
      } else {
        for (const p of pagePaths) this.selected.add(p);
      }
      this.pages.clear();
      this.draw();
    }, allSelected ? "선택 해제" : "전체 선택");
    control(actions, "batch-done", "check", "완료", () => this.toggleOrganize(), "완료");
  }

  folderCard(parent, dir) {
    const { name, path, children } = dir;
    const card = parent.createDiv({
      cls: "rs-ex-folder-card",
      attr: { "data-path": path, role: "listitem" }
    });
    if (this.organizing) card.addClass("is-organizing");
    if (this.selected.has(path)) card.addClass("is-selected");
    if (this.organizing) {
      const check = card.createEl("input", {
        cls: "rs-ex-check",
        attr: { type: "checkbox", "aria-label": "선택: " + path }
      });
      check.checked = this.selected.has(path);
      check.onchange = () => this.toggleSelect(path);
    }
    const open = control(card, "open", "folder", "폴더 이동: " + path, () => {
      if (this.organizing) this.toggleSelect(path);
      else this.go({ path });
    });
    open.addClass("rs-ex-open");
    const copy = open.createSpan("rs-ex-copy");
    copy.createEl("strong", { text: name });
    const meta = copy.createSpan("rs-ex-folder-meta");
    meta.createSpan({ cls: "rs-ex-total", text: String(children.length) });
    const formId = this.p.prefs?.folderForms?.[path];
    const form = formId && this.p.byId?.get(formId);
    if (form) {
      const badge = meta.createSpan("rs-ex-form");
      if (form.color) badge.style.setProperty("--ink", form.color);
      badge.createSpan("rs-ex-form-dot");
      badge.createSpan({ text: form.name });
    }
    if (!this.organizing) {
      const menuBtn = control(card, "folder-actions", "ellipsis", "폴더 작업: " + path, () => {
        this.openFolderMenu(menuBtn, dir);
      });
      menuBtn.addClass("rs-ex-card-menu");
    }
  }

  openFolderMenu(anchor, dir) {
    const menu = new Menu();
    const add = (icon, title, run) => menu.addItem(i => i.setIcon(icon).setTitle(title).onClick(run));
    add("folder-plus", "하위 폴더 만들기", () => this.createFolderIn(dir.path));
    add("file-plus-2", "여기에 새 노트", () => this.createNoteIn(dir.path));
    const currentId = this.p.prefs?.folderForms?.[dir.path];
    const currentName = currentId ? this.p.kind(currentId).name : "";
    add("folder-cog", currentName ? "폴더 기본 양식 변경 · " + currentName : "폴더 기본 양식 지정", () => {
      this.p.setFolderForm(dir.path);
    });
    if (currentId) {
      add("x", "폴더 기본 양식 해제", () => this.p.clearFolderForm(dir.path));
    }
    add("pencil", "이름 변경", () => this.renameEntry(dir));
    add("folder-input", "폴더로 이동", () => this.moveEntry(dir));
    if (anchor.getBoundingClientRect) {
      const { left: x, bottom: y } = anchor.getBoundingClientRect();
      menu.showAtPosition({ x, y });
    }
  }

  row(parent, file, edge, center = false, records = null) {
    const { name, path, extension } = file;
    const record = records?.get(path);
    const row = parent.createDiv({
      cls: "rs-ex-row",
      attr: { "data-path": path, role: center ? "group" : "listitem" }
    });
    if (center) row.addClass("rs-ex-center");
    if (this.organizing && !center) {
      row.addClass("is-organizing");
      if (this.selected.has(path)) row.addClass("is-selected");
      const check = row.createEl("input", {
        cls: "rs-ex-check",
        attr: { type: "checkbox", "aria-label": "선택: " + path }
      });
      check.checked = this.selected.has(path);
      check.onchange = () => this.toggleSelect(path);
    }
    const icon = extension === "md" ? "file-text" : "paperclip";
    const open = control(row, "open", icon, "열기: " + path, () => {
      if (this.organizing && !center) this.toggleSelect(path);
      else this.p.openNote(path);
    });
    open.addClass("rs-ex-open");
    const copy = open.createSpan("rs-ex-copy");
    copy.createEl("strong", { text: displayName(file) });
    const dirPath = path.slice(0, -name.length).replace(/\/$/, "");
    if (dirPath && (center || edge || this.state.query.trim() || this.state.mode !== "folder")) {
      copy.createSpan({ cls: "rs-ex-path", text: dirPath, attr: { title: path } });
    }
    if (record) {
      const form = this.p.byId?.get(record.type) || this.p.kind?.(record.type);
      const badge = copy.createSpan("rs-ex-form");
      if (form?.color) badge.style.setProperty("--ink", form.color);
      badge.createSpan("rs-ex-form-dot");
      badge.createSpan({ text: form?.name || record.type });
      const status = statusOf(record);
      if (status) badge.createSpan({ cls: "rs-ex-form-status", text: status });
    }
    if (edge) {
      const text = [edge.incoming && "들어옴 " + edge.incoming, edge.outgoing && "나감 " + edge.outgoing].filter(Boolean).join(" · ");
      copy.createSpan({ cls: "rs-ex-edge", text });
      open.ariaLabel = "열기: " + path + " · " + text;
    } else if (!center && this.state.mode === "recent" && !this.state.query.trim()) {
      copy.createSpan({ cls: "rs-ex-date", text: new Date(file.stat.mtime).toLocaleString("ko-KR") });
    }
    const reveal = control(row, "actions", "ellipsis", "파일 작업: " + path, () => {
      const previous = this.contentEl.querySelector("[data-action=actions][aria-expanded=true]");
      if (previous && previous !== reveal) {
        previous.ariaExpanded = "false";
        previous.nextElementSibling.hidden = true;
      }
      side.hidden = !side.hidden;
      if (!side.hidden && !side.childElementCount) this.fileTools(side, file, center);
      reveal.ariaExpanded = String(!side.hidden);
      this.actionFile = side.hidden ? null : file;
      this.pages.clear();
    });
    const side = strip(row, "rs-ex-tools");
    side.hidden = this.actionFile !== file;
    reveal.ariaExpanded = String(!side.hidden);
    if (this.pinned.has(path)) reveal.addClass("rs-flagged");
    if (!side.hidden) this.fileTools(side, file, center);
  }

  fileTools(side, file, center) {
    const { path } = file;
    if (!center) control(side, "links", "network", "연결 탐색: " + path, () => this.focusPath(path));
    const pinned = this.pinned.has(path);
    const pin = control(side, "pin", "pin", (pinned ? "고정 해제: " : "고정: ") + path, async () => {
      if (pin.hasAttribute("aria-disabled")) return;
      pin.ariaDisabled = "true";
      try {
        await this.p.update(({ filePins = [] }) => ({
          filePins: pinned ? filePins.filter(key => key !== path) : [...new Set([path, ...filePins])]
        }));
      } catch (error) { new Notice(error.message); }
      finally { pin.removeAttribute("aria-disabled"); }
    });
    pin.ariaPressed = String(pinned);
    if (isMarkdown(file) && !this.recordsMap().has(path)) {
      control(side, "apply-form", "layout-list", "양식 적용: " + path, () => this.p.applyForm(file));
    }
    control(side, "move", "folder-input", "폴더로 이동: " + path, () => this.moveEntry(file));
    control(side, "rename", "pencil", "이름 변경: " + path, () => this.renameEntry(file));
    control(side, "template", "layout-template", "양식으로 연결: " + path, () => this.p.linkedRecord(file));
    control(side, "record", "file-plus-2", "이 파일과 연결된 새 기록: " + path, () => {
      this.p.editLinked(this.p.capture("", "memo"), file);
    });
  }
}

module.exports = { Explorer, EXPLORE, FolderPicker };
