const { Notice, setIcon } = require("obsidian");
const { action, badge, field, strip } = require("./ui");
const { layout, sectionNames } = require("./depth");
const { isDetail } = require("./specialties");
const { tags } = require("./model");
const { syncBodyFields } = require("./doc-sync");
const { validPath } = require("./store");

const HOST_CLS = "rs-doc-host";
const ACTIVE_CLS = "rs-doc-active";
const BODY_SKIP_KEYS = new Set(["poem", "draft"]);

function readFieldValue(el) {
  return typeof el.readClock === "function" ? el.readClock() : el.value;
}

class DocSheetController {
  constructor(p) {
    this.p = p;
    this.leaves = new WeakMap();
    this.collapsed = new Set();
    this.savingPaths = new Set();
    this.timers = new Map();
  }

  register() {
    const { p } = this;
    const refreshActive = () => this.refreshAll();
    p.registerEvent(p.app.workspace.on("active-leaf-change", refreshActive));
    p.registerEvent(p.app.workspace.on("layout-change", refreshActive));
    p.registerEvent(p.app.workspace.on("file-open", refreshActive));
    p.registerEvent(p.app.vault.on("modify", file => {
      if (file?.path && !this.savingPaths.has(file.path)) this.refreshPath(file.path);
    }));
    p.registerEvent(p.app.vault.on("rename", (file) => {
      if (file?.path) this.refreshAll();
    }));
    p.register(() => {
      for (const timer of this.timers.values()) clearTimeout(timer);
      this.timers.clear();
      this.unmountAll();
    });
    p.app.workspace.onLayoutReady(() => this.refreshAll());
  }

  unmountAll() {
    this.p.app.workspace.iterateAllLeaves?.(leaf => {
      if (leaf?.view?.getViewType?.() === "markdown") this.clearLeaf(leaf);
    });
  }

  clearLeaf(leaf) {
    const el = leaf?.view?.contentEl;
    if (!el) return;
    el.removeClass(ACTIVE_CLS);
    for (const node of el.querySelectorAll("." + HOST_CLS)) node.remove();
    this.leaves.delete(leaf);
  }

  refreshAll() {
    this.p.app.workspace.iterateAllLeaves?.(leaf => {
      if (leaf?.view?.getViewType?.() === "markdown") void this.syncLeaf(leaf);
    });
  }

  refreshPath(path) {
    this.p.app.workspace.iterateAllLeaves?.(leaf => {
      if (leaf?.view?.getViewType?.() === "markdown" && leaf.view.file?.path === path) {
        void this.syncLeaf(leaf);
      }
    });
  }

  mountTargets(view) {
    const root = view?.contentEl;
    if (!root) return [];
    const targets = [];
    for (const sel of [".markdown-source-view .cm-sizer", ".markdown-reading-view .markdown-preview-sizer"]) {
      const sizer = root.querySelector(sel);
      if (sizer) targets.push(sizer);
    }
    if (!targets.length) targets.push(root);
    return targets;
  }

  async syncLeaf(leaf) {
    const view = leaf?.view;
    const file = view?.file;
    if (!view?.contentEl || !file || file.extension !== "md" || !validPath(file.path)) {
      this.clearLeaf(leaf);
      return;
    }
    if (this.savingPaths.has(file.path)) return;
    let row;
    try {
      row = await this.p.store.read(file, false);
    } catch {
      return;
    }
    if (view.file !== file) return;
    if (!row) {
      this.clearLeaf(leaf);
      return;
    }
    const prev = this.leaves.get(leaf);
    const activeEl = view.contentEl.ownerDocument?.activeElement;
    if (prev && prev.path === row.path && prev.raw === row.raw && prev.hosts.every(h => h.isConnected)) {
      return;
    }
    if (prev && prev.path === row.path && activeEl && prev.hosts.some(h => h.contains(activeEl))) {
      return;
    }
    this.renderLeaf(leaf, view, file, row);
  }

  renderLeaf(leaf, view, file, row) {
    const { p } = this;
    const root = view.contentEl;
    root.addClass(ACTIVE_CLS);
    for (const old of root.querySelectorAll("." + HOST_CLS)) old.remove();
    const type = p.kind(row.type);
    const hosts = [];
    const targets = this.mountTargets(view);
    const isCollapsed = this.collapsed.has(row.path);

    for (const container of targets) {
      const host = document.createElement("div");
      host.className = HOST_CLS;
      const meta = container.querySelector(":scope > .metadata-container") || container.querySelector(":scope > .inline-title");
      if (meta) meta.after(host);
      else container.prepend(host);
      hosts.push(host);
      this.buildCard(host, leaf, file, row, type, isCollapsed);
    }

    this.leaves.set(leaf, { path: row.path, raw: row.raw, hosts });
  }

  buildCard(host, leaf, file, initialRow, type, isCollapsed) {
    const { p } = this;
    let currentRow = initialRow;
    const card = host.createDiv({ cls: "rs-doc-card" });
    card.style.setProperty("--ink", type.color || "#36ac97");
    if (isCollapsed) card.addClass("rs-doc-collapsed");

    const top = strip(card, "rs-doc-top");
    const kindBtn = top.createEl("button", { cls: "rs-doc-kind", attr: { type: "button", title: "양식 변경" } });
    badge(kindBtn, type);
    setIcon(kindBtn.createSpan({ cls: "rs-doc-caret" }), "chevrons-up-down");
    kindBtn.onclick = () => {
      new (require("./forms").Picker)(p, async target => {
        if (target.id === currentRow.type) return;
        await persist({ type: target.id });
      }).open();
    };

    const star = action(top, "star", "즐겨찾기", () => {
      const next = !currentRow.starred;
      star.ariaPressed = String(next);
      void persist({ starred: next });
    });
    star.addClass("rs-star");
    star.ariaPressed = String(currentRow.starred);

    const status = top.createSpan({ cls: "rs-doc-status", attr: { role: "status" } });

    const tools = strip(top, "rs-doc-actions");
    const reflectOn = p.prefs.autoReflect !== false;
    const reflectBtn = action(tools, "file-check-2", "문서 본문에 양식 요약 자동 반영", async () => {
      const next = !(p.prefs.autoReflect !== false);
      await p.updateFromControl({ autoReflect: next });
      reflectBtn.ariaPressed = String(next);
      if (next) await persist({});
    }, "본문 반영");
    reflectBtn.ariaPressed = String(reflectOn);

    action(tools, "sliders-horizontal", "상세 편집 창 열기", () => p.edit(currentRow));
    action(tools, "library", "기록실 열기", () => p.open());
    const toggle = action(tools, isCollapsed ? "chevron-down" : "chevron-up", isCollapsed ? "양식 펼치기" : "양식 접기", () => {
      const next = !card.classList.toggle("rs-doc-collapsed");
      if (next) this.collapsed.delete(currentRow.path);
      else this.collapsed.add(currentRow.path);
      toggle.empty();
      setIcon(toggle.createSpan(), next ? "chevron-up" : "chevron-down");
      toggle.ariaLabel = toggle.title = next ? "양식 접기" : "양식 펼치기";
    });

    const bodyWrap = card.createDiv("rs-doc-content");
    const groups = layout(type, p.prefs.layouts?.[type.id]);
    const names = sectionNames(type, groups);
    const inputs = [];
    const detailKeys = new Set(type.fields.filter(isDetail).map(f => f.key));

    const renderGroup = (parent, defs) => {
      const grid = parent.createDiv("rs-doc-grid");
      for (const def of defs) {
        if (type.writing && BODY_SKIP_KEYS.has(def.key) && !currentRow.fields[def.key]) continue;
        const el = field(grid, def, currentRow.fields[def.key]);
        if (def.type === "long") el.parentElement.addClass("rs-doc-span");
        inputs.push([def.key, el]);
      }
      if (!grid.childElementCount) grid.remove();
    };

    if (groups.core?.length) renderGroup(bodyWrap, groups.core);

    const extraSections = Object.entries(groups).filter(([sec, defs]) => sec !== "core" && defs.length);
    const hasExtraValue = extraSections.some(([, defs]) => defs.some(d => currentRow.fields[d.key]));
    if (extraSections.length) {
      const more = bodyWrap.createEl("details", { cls: "rs-doc-more" });
      more.open = hasExtraValue;
      const summary = more.createEl("summary");
      summary.createSpan({ text: "세부·심화 항목" });
      const labels = extraSections.flatMap(([, defs]) => defs.map(d => d.label)).slice(0, 4).join(" · ");
      if (labels) summary.createSpan({ cls: "rs-doc-more-hint", text: labels });
      for (const [sec, defs] of extraSections) {
        const sub = more.createDiv("rs-doc-sub");
        sub.createEl("div", { cls: "rs-doc-sub-title", text: names[sec] });
        renderGroup(sub, defs);
      }
    }

    const metaRow = bodyWrap.createDiv("rs-doc-meta");
    const tagInput = field(metaRow, { label: "태그", placeholder: "쉼표 또는 공백으로 구분" }, currentRow.tags.join(", "));
    const reviewInput = field(metaRow, { label: "다시 볼 날짜", type: "date" }, currentRow.review);

    if (type.writing) {
      const tip = bodyWrap.createDiv({ cls: "rs-doc-tip", text: "본문과 원고는 아래 편집기에서 자유롭게 작성하세요. 위 항목들은 문서 속성과 요약에 함께 기록됩니다." });
      tip.setAttribute("aria-live", "off");
    }

    const collectDraft = (patch = {}) => {
      const fields = { ...currentRow.fields };
      for (const [key, el] of inputs) {
        const val = readFieldValue(el);
        if (!val && detailKeys.has(key)) delete fields[key];
        else fields[key] = val;
      }
      const nextType = patch.type || currentRow.type;
      const nextForm = p.kind(nextType);
      const nextRow = {
        ...currentRow,
        ...patch,
        fields,
        tags: tags(tagInput.value),
        review: reviewInput.value
      };
      if (p.prefs.autoReflect !== false) {
        nextRow.body = syncBodyFields(nextRow.body, nextRow, nextForm);
      }
      return nextRow;
    };

    const persist = async (patch = {}) => {
      const path = currentRow.path;
      const oldTimer = this.timers.get(path);
      if (oldTimer) { clearTimeout(oldTimer); this.timers.delete(path); }
      this.savingPaths.add(path);
      status.textContent = "저장 중…";
      try {
        // Re-read the latest disk body so edits made in Obsidian's Markdown editor below are never overwritten.
        const fresh = await p.store.read(file, false);
        if (!fresh) throw Error("노트를 다시 읽어 주세요.");
        currentRow = fresh;
        const next = collectDraft(patch);
        const saved = await p.write(next, false);
        currentRow = saved;
        status.textContent = "문서에 반영됨";
        const entry = this.leaves.get(leaf);
        if (entry) entry.raw = saved.raw;
        if (patch.type) {
          this.savingPaths.delete(path);
          this.renderLeaf(leaf, leaf.view, file, saved);
          return;
        }
        setTimeout(() => { if (status.isConnected && status.textContent === "문서에 반영됨") status.textContent = ""; }, 2200);
      } catch (e) {
        status.textContent = "";
        new Notice(e.message);
      } finally {
        this.savingPaths.delete(path);
      }
    };

    const schedule = () => {
      const path = currentRow.path;
      status.textContent = "입력 중…";
      const old = this.timers.get(path);
      if (old) clearTimeout(old);
      this.timers.set(path, setTimeout(() => {
        this.timers.delete(path);
        void persist({});
      }, 650));
    };

    bodyWrap.addEventListener("input", schedule);
    bodyWrap.addEventListener("change", () => void persist({}));
  }
}

function registerDocSheet(p) {
  const controller = new DocSheetController(p);
  controller.register();
  p.docSheet = controller;
  return controller;
}

module.exports = { registerDocSheet, DocSheetController };
