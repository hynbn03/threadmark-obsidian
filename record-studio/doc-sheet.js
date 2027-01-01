const { Notice, setIcon } = require("obsidian");
const { action, badge, field, strip } = require("./ui");
const { layout, sectionNames } = require("./depth");
const { isDetail } = require("./specialties");
const { tags, presetFields, localDay } = require("./model");
const { syncBodyFields, SUMMARY_START } = require("./doc-sync");
const { validPath, extraHeader } = require("./store");
const wellness = require("./wellness");
const { clockField, readClock } = require("./clock");

const HOST_CLS = "rs-doc-host";
const ACTIVE_CLS = "rs-doc-active";
const NO_EXTRA_CLS = "rs-doc-no-extra";
const BODY_SKIP_KEYS = new Set(["poem", "draft"]);

function readFieldValue(el) {
  return el.parentElement?.classList?.contains("rs-clock") ? readClock(el.value) : el.value;
}

function typeSig(type, layouts) {
  if (!type) return "";
  return JSON.stringify([type.name, type.color, type.icon, type.fields, layouts || null]);
}

function runLeafCleanups(entry) {
  if (!entry) return;
  if (entry.hosts) {
    for (const host of entry.hosts) {
      for (const panel of host.querySelectorAll(".dpc-time-panel")) {
        try { if (panel.matches(":popover-open")) panel.hidePopover(); } catch {}
      }
    }
  }
  if (entry.cleanups) {
    while (entry.cleanups.length) {
      const fn = entry.cleanups.pop();
      try { fn(); } catch {}
    }
  }
}

class DocSheetController {
  constructor(p) {
    this.p = p;
    this.leaves = new WeakMap();
    this.collapsed = new Set();
    this.savingPaths = new Set();
    this.recentSaves = new Map();
    this.timers = new Map();
    this.pendingFlush = new Map();
    this.queues = new Map();
  }

  register() {
    const { p } = this;
    const refreshActive = () => {
      void this.flushAll();
      this.refreshAll();
    };
    p.registerEvent(p.app.workspace.on("active-leaf-change", refreshActive));
    p.registerEvent(p.app.workspace.on("layout-change", () => this.refreshAll()));
    p.registerEvent(p.app.workspace.on("file-open", () => this.refreshAll()));
    p.registerEvent(p.app.vault.on("modify", file => {
      if (!file?.path) return;
      if (this.savingPaths.has(file.path) || (this.recentSaves.get(file.path) || 0) > Date.now()) return;
      this.refreshPath(file.path);
    }));
    p.registerEvent(p.app.vault.on("rename", file => {
      if (file?.path) this.refreshAll();
    }));
    const flushPage = () => { void this.flushAll(); };
    p.registerDomEvent(window, "pagehide", flushPage);
    p.registerDomEvent(document, "visibilitychange", () => { if (document.hidden) flushPage(); });
    p.register(() => {
      void this.flushAll();
      for (const timer of this.timers.values()) clearTimeout(timer);
      this.timers.clear();
      this.pendingFlush.clear();
      this.unmountAll();
    });
    p.app.workspace.onLayoutReady(() => this.refreshAll());
  }

  flushAll() {
    const jobs = [];
    for (const [key, fn] of [...this.pendingFlush.entries()]) {
      this.pendingFlush.delete(key);
      jobs.push(fn());
    }
    return Promise.all(jobs);
  }

  enqueuePath(path, task) {
    const prev = this.queues.get(path) || Promise.resolve();
    const next = prev.then(task, task);
    const settled = next.then(() => {
      if (this.queues.get(path) === settled) this.queues.delete(path);
    }, () => {
      if (this.queues.get(path) === settled) this.queues.delete(path);
    });
    this.queues.set(path, settled);
    return next;
  }

  unmountAll() {
    this.p.app.workspace.iterateAllLeaves?.(leaf => {
      if (leaf?.view?.getViewType?.() === "markdown") this.clearLeaf(leaf);
    });
  }

  clearLeaf(leaf) {
    const el = leaf?.view?.contentEl;
    runLeafCleanups(this.leaves.get(leaf));
    if (!el) {
      this.leaves.delete(leaf);
      return;
    }
    el.removeClass(ACTIVE_CLS);
    el.removeClass(NO_EXTRA_CLS);
    el.style.removeProperty("--rs-doc-ink");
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
    const prev = this.leaves.get(leaf);
    const activeEl = view.contentEl.ownerDocument?.activeElement;
    const indexed = this.p.rowsByPath?.get(file.path);
    const curTypeSig = row => typeSig(this.p.kind(row.type), this.p.prefs.layouts?.[row.type]);
    const needsRender = row => !prev || prev.path !== row.path || prev.raw !== row.raw || prev.typeSig !== curTypeSig(row) || !prev.hosts.every(h => h.isConnected);
    const isFocusedInCard = row => prev && prev.path === row.path && activeEl && prev.hosts.some(h => h.contains(activeEl));
    const sigChanged = indexed && prev && prev.path === indexed.path && prev.typeSig !== curTypeSig(indexed);

    if (indexed && needsRender(indexed) && !isFocusedInCard(indexed)) {
      this.renderLeaf(leaf, view, file, indexed, !prev || prev.path !== indexed.path);
    }

    const indexedTime = indexed?.updated ? Date.parse(indexed.updated) : 0;
    const staleIndexed = indexed && file.stat?.mtime && (!indexedTime || file.stat.mtime > indexedTime);
    if (indexed && !staleIndexed && !sigChanged) return;

    let row;
    try {
      row = await this.p.store.read(file, true);
    } catch {
      return;
    }
    if (view.file !== file) return;
    if (!row) {
      this.clearLeaf(leaf);
      return;
    }
    const cur = this.leaves.get(leaf);
    const curActive = view.contentEl.ownerDocument?.activeElement;
    if (cur && cur.path === row.path && cur.raw === row.raw && cur.typeSig === curTypeSig(row) && cur.hosts.every(h => h.isConnected)) {
      return;
    }
    if (cur && cur.path === row.path && curActive && cur.hosts.some(h => h.contains(curActive))) {
      return;
    }
    this.renderLeaf(leaf, view, file, row, !cur || cur.path !== row.path);
  }

  renderLeaf(leaf, view, file, row, animate = false) {
    const { p } = this;
    const root = view.contentEl;
    runLeafCleanups(this.leaves.get(leaf));
    const type = p.kind(row.type);
    const sig = typeSig(type, p.prefs.layouts?.[row.type]);
    root.addClass(ACTIVE_CLS);
    root.toggleClass(NO_EXTRA_CLS, !(row[extraHeader]?.length));
    root.style.setProperty("--rs-doc-ink", type.color || "#36ac97");
    for (const old of root.querySelectorAll("." + HOST_CLS)) old.remove();
    const hosts = [];
    const syncers = [];
    const cleanups = [];
    const targets = this.mountTargets(view);
    const isCollapsed = this.collapsed.has(row.path);

    for (const container of targets) {
      const host = document.createElement("div");
      host.className = HOST_CLS;
      const meta = container.querySelector(":scope > .metadata-container") || container.querySelector(":scope > .inline-title");
      if (meta) meta.after(host);
      else container.prepend(host);
      hosts.push(host);
      syncers.push(this.buildCard(host, leaf, view, file, row, type, isCollapsed, syncers, cleanups, animate));
    }

    this.leaves.set(leaf, { path: row.path, raw: row.raw, typeSig: sig, hosts, syncers, cleanups });
  }

  buildCard(host, leaf, view, file, initialRow, type, isCollapsed, siblingSyncers, cleanups, animate = false) {
    const { p } = this;
    let currentRow = initialRow;
    let dirty = false;
    const card = host.createDiv({ cls: animate ? "rs-doc-card rs-doc-enter" : "rs-doc-card" });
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
    star.ariaPressed = String(!!currentRow.starred);

    const dirPath = currentRow.path.includes("/") ? currentRow.path.slice(0, currentRow.path.lastIndexOf("/")) : "/";
    const folderName = dirPath === "/" ? "/" : dirPath.split("/").pop();
    const folderBtn = top.createEl("button", {
      cls: "rs-doc-folder",
      attr: { type: "button", title: "폴더 이동: " + dirPath, "aria-label": "폴더 이동: " + dirPath }
    });
    setIcon(folderBtn.createSpan({ cls: "rs-doc-folder-icon", attr: { "aria-hidden": "true" } }), "folder");
    const folderLabel = folderBtn.createSpan({ cls: "rs-doc-folder-name", text: folderName });
    folderBtn.onclick = () => {
      new (require("./explorer").FolderPicker)(p.app, async chosen => {
        const curDir = currentRow.path.includes("/") ? currentRow.path.slice(0, currentRow.path.lastIndexOf("/")) : "/";
        if (chosen === curDir) return;
        if (dirty) await persist({});
        try {
          const moved = await p.moveRecord(currentRow, chosen);
          if (moved && typeof moved === "object" && moved.path) currentRow = moved;
          const nextDir = currentRow.path.includes("/") ? currentRow.path.slice(0, currentRow.path.lastIndexOf("/")) : "/";
          const nextName = nextDir === "/" ? "/" : nextDir.split("/").pop();
          folderLabel.textContent = nextName;
          folderBtn.title = folderBtn.ariaLabel = "폴더 이동: " + nextDir;
          new Notice("폴더를 이동했습니다.");
        } catch (e) {
          new Notice(e.message);
        }
      }).open();
    };

    const status = top.createSpan({ cls: "rs-doc-status", attr: { role: "status" } });

    const tools = strip(top, "rs-doc-actions");
    const isWriting = Boolean(type.writing);
    let reflectOn = isWriting
      ? Boolean(typeof currentRow.body === "string" && currentRow.body.includes(SUMMARY_START))
      : p.prefs.autoReflect !== false;
    const reflectBtn = action(tools, "file-check-2", "문서 본문에 양식 요약 자동 반영", async () => {
      if (isWriting) {
        reflectOn = !reflectOn;
        reflectBtn.ariaPressed = String(reflectOn);
        if (reflectOn) await persist({});
        return;
      }
      const next = !(p.prefs.autoReflect !== false);
      const ok = await p.updateFromControl({ autoReflect: next });
      if (ok !== false) {
        reflectOn = next;
        reflectBtn.ariaPressed = String(next);
        if (next) await persist({});
      }
    }, "본문 반영");
    reflectBtn.ariaPressed = String(reflectOn);

    action(tools, "sliders-horizontal", "상세 편집 창 열기", async () => {
      if (dirty) await persist({});
      else if (currentRow._partial) {
        try {
          const fresh = await p.store.read(file, false);
          if (fresh) currentRow = fresh;
        } catch (e) {
          new Notice(e.message);
          return;
        }
      }
      p.edit(currentRow);
    });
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
    const presets = presetFields(type);
    const inputs = [];
    const detailKeys = new Set(type.fields.filter(isDetail).map(f => f.key));
    const isWellness = wellness.forms.includes(type.id);
    const isDose = wellness.isDose(type.id);
    const clockHost = p.app?.keymap ? {
      app: p.app,
      scope: leaf?.view?.scope || p.app.scope,
      modalEl: card,
      register(fn) { if (typeof fn === "function") cleanups.push(fn); },
      registerDomEvent(target, evt, handler, options) {
        target.addEventListener(evt, handler, options);
        cleanups.push(() => target.removeEventListener(evt, handler, options));
      }
    } : null;

    const initialFields = currentRow.fields || {};
    const visibleCore = (groups.core || []).filter(def => !(type.writing && BODY_SKIP_KEYS.has(def.key) && !initialFields[def.key]));
    if (!groups.core?.length) card.addClass("rs-doc-compact");
    if (visibleCore.filter(def => def.type === "long").length >= 2) card.addClass("rs-doc-dense-ta");

    const renderGroup = (parent, defs) => {
      const grid = parent.createDiv("rs-doc-grid");
      const rowFields = currentRow.fields || {};
      const visible = defs.filter(def => !(type.writing && BODY_SKIP_KEYS.has(def.key) && !rowFields[def.key]));
      let run = [];
      const flushRun = () => {
        if (run.length % 2 === 1) run[run.length - 1].addClass("rs-doc-span");
        run = [];
      };
      for (let i = 0; i < visible.length; i++) {
        const def = visible[i];
        const useClock = isDose && (def.key === "actual" || def.key === "scheduled");
        const el = useClock
          ? clockField(grid, def.label, rowFields[def.key], clockHost)
          : field(grid, def, rowFields[def.key]);
        const fieldWrap = useClock ? el.parentElement.parentElement : el.parentElement;
        if (def.type === "long") {
          flushRun();
          fieldWrap.addClass("rs-doc-span");
        } else {
          run.push(fieldWrap);
        }
        if (def.type === "date") {
          const syncEmpty = () => el.classList.toggle("rs-date-empty", !el.value);
          syncEmpty();
          el.addEventListener("input", syncEmpty);
          el.addEventListener("change", syncEmpty);
        }
        inputs.push([def.key, el]);
      }
      flushRun();
      if (!grid.childElementCount) grid.remove();
    };

    if (groups.core?.length) renderGroup(bodyWrap, groups.core);

    const wellnessAnchor = bodyWrap.createDiv("rs-doc-wellness-anchor");
    let metricEl = null;
    if (isWellness) {
      metricEl = wellnessAnchor.createDiv({ cls: "rs-doc-metric", attr: { role: "status" } });
      metricEl.hidden = true;
    }

    const metaRow = bodyWrap.createDiv("rs-doc-meta");
    const tagInput = field(metaRow, { label: "태그", placeholder: "쉼표 또는 공백으로 구분" }, (currentRow.tags || []).join(", "));
    const reviewInput = field(metaRow, { label: "다시 볼 날짜", type: "date" }, currentRow.review || "");
    const syncReviewEmpty = () => reviewInput.classList.toggle("rs-date-empty", !reviewInput.value);
    syncReviewEmpty();
    reviewInput.addEventListener("input", syncReviewEmpty);
    reviewInput.addEventListener("change", syncReviewEmpty);

    const extraSections = Object.entries(groups).filter(([sec, defs]) => sec !== "core" && defs.length);
    const hasExtraValue = extraSections.some(([, defs]) =>
      defs.some(d => {
        const val = currentRow.fields?.[d.key];
        return Boolean(val) && val !== (presets[d.key] || "");
      })
    );
    let moreHint = null;
    const extraDefs = extraSections.flatMap(([, defs]) => defs);
    const updateMoreHint = () => {
      if (!moreHint) return;
      const filled = extraDefs
        .map(d => {
          const pair = inputs.find(([k]) => k === d.key);
          const val = pair ? readFieldValue(pair[1]).trim() : (currentRow.fields?.[d.key] || "").trim();
          return val ? `${d.label}: ${val.split(/\r?\n/, 1)[0].slice(0, 28)}` : "";
        })
        .filter(Boolean);
      if (filled.length) {
        moreHint.textContent = filled.slice(0, 2).join(" · ") + (filled.length > 2 ? ` +${filled.length - 2}` : "");
        moreHint.addClass("rs-doc-more-filled");
      } else {
        moreHint.textContent = extraDefs.map(d => d.label).slice(0, 4).join(" · ");
        moreHint.removeClass("rs-doc-more-filled");
      }
    };
    if (extraSections.length) {
      const more = bodyWrap.createEl("details", { cls: "rs-doc-more" });
      more.open = hasExtraValue;
      const summary = more.createEl("summary");
      summary.createSpan({ text: "세부·심화 항목" });
      moreHint = summary.createSpan({ cls: "rs-doc-more-hint" });
      for (const [sec, defs] of extraSections) {
        const sub = more.createDiv("rs-doc-sub");
        sub.createEl("div", { cls: "rs-doc-sub-title", text: names[sec] });
        renderGroup(sub, defs);
      }
      updateMoreHint();
    }

    const inputMap = Object.fromEntries(inputs);
    if (isDose && inputMap.actual) {
      const nowBtn = action(wellnessAnchor, "clock", "현재 시각", () => {
        const d = new Date();
        if (inputMap.day) {
          inputMap.day.value = localDay(0, d);
          inputMap.day.classList.toggle("rs-date-empty", !inputMap.day.value);
        }
        const hhmm = d.toTimeString().slice(0, 5);
        if (typeof inputMap.actual.setClock === "function") inputMap.actual.setClock(hhmm);
        else inputMap.actual.value = hhmm;
        inputMap.actual.removeAttribute("aria-invalid");
        inputMap.actual.dispatchEvent(new Event("input", { bubbles: true }));
        dirty = true;
        void persist({});
      }, "현재 시각");
      nowBtn.addClass("rs-doc-clock-now");
      if (metricEl) wellnessAnchor.insertBefore(nowBtn, metricEl);
    }
    if (!wellnessAnchor.childElementCount) wellnessAnchor.remove();

    const updateMetric = () => {
      if (!metricEl) return;
      const f = Object.fromEntries(inputs.map(([k, el]) => [k, readFieldValue(el)]));
      const issueText = wellness.issue(type.id, f);
      let text = issueText || wellness.insight(type.id, f);
      let isIssue = Boolean(issueText);
      const med = (f.medicine || "").trim().toLowerCase();
      if (isDose && med && f.day && f.actual && Array.isArray(p.rows) && p.rows.some(other =>
        other.path !== currentRow.path &&
        wellness.isDose(other.type) &&
        wellness.taken(other.fields) &&
        other.fields.day === f.day &&
        other.fields.actual === f.actual &&
        (other.fields.medicine || "").trim().toLowerCase() === med
      )) {
        text = "같은 제품과 시각의 실시 기록이 있습니다. 중복 여부를 확인하세요.";
        isIssue = true;
      }
      metricEl.hidden = !text;
      metricEl.textContent = text;
      metricEl.toggleClass("rs-doc-metric-issue", isIssue);
    };
    updateMetric();

    const focusEditor = () => {
      if (typeof view?.editor?.focus === "function") view.editor.focus();
    };

    const syncValuesFrom = (saved) => {
      currentRow = saved;
      dirty = false;
      star.ariaPressed = String(saved.starred);
      if (isWriting) {
        if (typeof saved.body === "string" && saved.body.includes(SUMMARY_START)) reflectOn = true;
        reflectBtn.ariaPressed = String(reflectOn);
      } else {
        reflectOn = p.prefs.autoReflect !== false;
        reflectBtn.ariaPressed = String(reflectOn);
      }
      for (const [key, el] of inputs) {
        const val = saved.fields[key] || "";
        if (typeof el.setClock === "function") {
          if (readFieldValue(el) !== val) el.setClock(val);
        } else if (el.value !== val) {
          el.value = val;
        }
        if (el.tagName === "SELECT") el.classList.toggle("rs-select-empty", !el.value);
        if (el.type === "date") el.classList.toggle("rs-date-empty", !el.value);
        const urlBtn = el.parentElement?.querySelector?.(".rs-url-open");
        if (urlBtn) urlBtn.disabled = !/^https?:\/\//i.test((el.value || "").trim());
      }
      const nextTags = saved.tags.join(", ");
      if (tagInput.value !== nextTags) tagInput.value = nextTags;
      if (reviewInput.value !== (saved.review || "")) reviewInput.value = saved.review || "";
      syncReviewEmpty();
      updateMoreHint();
      updateMetric();
    };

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
      const shouldReflect = nextForm.writing
        ? (isWriting ? reflectOn : Boolean(typeof nextRow.body === "string" && nextRow.body.includes(SUMMARY_START)))
        : (p.prefs.autoReflect !== false);
      if (shouldReflect) {
        nextRow.body = syncBodyFields(nextRow.body, nextRow, nextForm);
      }
      return nextRow;
    };

    const timerKey = host;
    const clearPending = () => {
      const oldTimer = this.timers.get(timerKey);
      if (oldTimer) { clearTimeout(oldTimer); this.timers.delete(timerKey); }
      this.pendingFlush.delete(timerKey);
    };

    const persist = (patch = {}) => {
      clearPending();
      const path = currentRow.path;
      return this.enqueuePath(path, async () => {
        if (!host.isConnected && !dirty && !Object.keys(patch).length) return;
        this.savingPaths.add(path);
        if (status.isConnected) status.textContent = "저장 중…";
        try {
          const fresh = await p.store.read(file, false);
          if (!fresh || fresh._partial) throw Error("노트를 다시 읽어 주세요.");
          currentRow = fresh;
          const next = collectDraft(patch);
          const saved = await p.write(next, false);
          currentRow = saved;
          dirty = false;
          this.recentSaves.set(path, Date.now() + 350);
          const savedMsg = isWriting && !reflectOn ? "저장됨" : "문서에 반영됨";
          if (status.isConnected) status.textContent = savedMsg;
          const entry = this.leaves.get(leaf);
          if (entry) entry.raw = saved.raw;
          for (const syncSibling of siblingSyncers) {
            if (syncSibling !== syncValuesFrom) syncSibling(saved);
          }
          if (patch.type) {
            this.savingPaths.delete(path);
            this.renderLeaf(leaf, view, file, saved);
            return;
          }
          setTimeout(() => { if (status.isConnected && status.textContent === savedMsg) status.textContent = ""; }, 2200);
        } catch (e) {
          if (status.isConnected) status.textContent = "";
          new Notice(e.message);
        } finally {
          this.savingPaths.delete(path);
        }
      });
    };

    const schedule = () => {
      dirty = true;
      if (status.isConnected) status.textContent = "입력 중…";
      const old = this.timers.get(timerKey);
      if (old) clearTimeout(old);
      this.pendingFlush.set(timerKey, () => persist({}));
      this.timers.set(timerKey, setTimeout(() => {
        this.timers.delete(timerKey);
        this.pendingFlush.delete(timerKey);
        void persist({});
      }, 650));
    };

    bodyWrap.addEventListener("input", () => { updateMoreHint(); updateMetric(); schedule(); });
    bodyWrap.addEventListener("change", () => { updateMoreHint(); updateMetric(); dirty = true; void persist({}); });
    card.addEventListener("focusout", e => {
      if (dirty && (!e.relatedTarget || !card.contains(e.relatedTarget))) {
        void persist({});
      }
    });
    bodyWrap.addEventListener("keydown", e => {
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target;
      if (e.key === "Escape") {
        e.preventDefault();
        if (dirty) void persist({});
        focusEditor();
        return;
      }
      if (e.key === "Enter" && target?.tagName === "INPUT") {
        e.preventDefault();
        const focusables = [...bodyWrap.querySelectorAll("input, select, textarea")].filter(el => el.offsetParent !== null);
        const idx = focusables.indexOf(target);
        if (idx >= 0 && idx + 1 < focusables.length) focusables[idx + 1].focus();
        else {
          if (dirty) void persist({});
          focusEditor();
        }
      }
    });

    return syncValuesFrom;
  }
}

function registerDocSheet(p) {
  const controller = new DocSheetController(p);
  controller.register();
  p.docSheet = controller;
  return controller;
}

module.exports = { registerDocSheet, DocSheetController };
