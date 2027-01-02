const { Notice, Menu, setIcon } = require("obsidian");
const { action, badge, field, syncPillSelect, strip } = require("./ui");
const { layout } = require("./depth");
const { isDetail } = require("./specialties");
const { tags, presetFields, localDay, initialFilter } = require("./model");
const { syncBodyFields, stripSummary, SUMMARY_START } = require("./doc-sync");
const { validPath, extraHeader, parseExtraProps, serializeExtraProps, isValidExtraPropKey } = require("./store");
const wellness = require("./wellness");
const { clockField, readClock } = require("./clock");
const { parseTaskStats, appendTaskToBody, detectLegacyTemplateNoise, cleanLegacyTemplateNoise, appendTasksToBody, extractTasks } = require("./task-utils");
const { createNoteTaskSection, findCarryoverInfo, markCarryoverImported, carryoverSignature } = require("./task-panel");
const { effectiveBodyTemplate } = require("./note-templates");
const { isDate } = require("./facets");

function placeHost(container, host) {
  const modHeader = container.querySelector(":scope > .mod-header");
  if (modHeader) {
    modHeader.appendChild(host);
    return;
  }
  const meta = container.querySelector(":scope > .metadata-container") || container.querySelector(":scope > .inline-title");
  if (meta) {
    meta.after(host);
    return;
  }
  const cmContent = container.querySelector(":scope > .cm-contentContainer");
  if (cmContent) {
    cmContent.before(host);
    return;
  }
  container.prepend(host);
}

function formatNavDateLabel(isoDay) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDay || ""));
  if (!m) return isoDay || "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  if (!Number.isFinite(d.getTime())) return isoDay;
  const wk = new Intl.DateTimeFormat("ko-KR", { weekday: "short" }).format(d);
  return `${isoDay} (${wk})`;
}

const HOST_CLS = "rs-doc-host";
const PROMPT_CLS = "rs-doc-prompt-host";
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
    this.revealed = new Map();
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
    for (const node of el.querySelectorAll("." + HOST_CLS + ", ." + PROMPT_CLS)) node.remove();
    this.leaves.delete(leaf);
  }

  mountPrompt(leaf, view, file) {
    const root = view?.contentEl;
    if (!root) return;
    const prev = this.leaves.get(leaf);
    if (prev?.promptOnly && prev.path === file.path && prev.hosts?.every(h => h.isConnected)) return;
    runLeafCleanups(prev);
    root.removeClass(ACTIVE_CLS);
    root.removeClass(NO_EXTRA_CLS);
    root.style.removeProperty("--rs-doc-ink");
    for (const node of root.querySelectorAll("." + HOST_CLS + ", ." + PROMPT_CLS)) node.remove();
    const sizer = root.querySelector(".markdown-source-view .cm-sizer");
    if (!sizer) return;
    const host = document.createElement("div");
    host.className = PROMPT_CLS;
    placeHost(sizer, host);
    const bar = host.createDiv("rs-doc-prompt");
    const btn = bar.createEl("button", {
      cls: "rs-doc-prompt-btn",
      attr: { type: "button", title: "이 노트에 기록실 양식 적용", "aria-label": "양식 입히기" }
    });
    const iconSpan = btn.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(iconSpan, "plus");
    btn.createSpan({ text: "양식 입히기" });
    btn.onclick = () => this.p.applyForm(file);
    if (isDate(file.basename.slice(0, 10))) {
      const dailyBtn = bar.createEl("button", {
        cls: "rs-doc-prompt-btn is-daily-suggest",
        attr: { type: "button", title: "이 날짜 노트에 하루 한 줄 일지 양식 적용" },
        text: "하루 한 줄 일지로 전환"
      });
      dailyBtn.onclick = () => this.p.applyForm(file, this.p.kind("daily-log"));
    }
    this.leaves.set(leaf, { path: file.path, promptOnly: true, hosts: [host] });
  }

  refreshAll() {
    if (this.p.app?.workspace?.layoutReady === false) return;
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

  refreshCarryover() {
    if (this.p.app?.workspace?.layoutReady === false) return;
    this.p.app.workspace.iterateAllLeaves?.(leaf => {
      if (leaf?.view?.getViewType?.() !== "markdown") return;
      const entry = this.leaves.get(leaf);
      if (!entry || entry.promptOnly) return;
      const row = this.p.rowsByPath?.get(entry.path);
      if (!row || row.type !== "daily-log") return;
      const nextCarrySig = carryoverSignature(this.p, row);
      if (entry.carrySig !== nextCarrySig) {
        entry.carrySig = nextCarrySig;
        for (const syncFn of entry.syncers || []) syncFn(row);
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
    const needsRender = row => !prev || prev.promptOnly || prev.path !== row.path || prev.raw !== row.raw || prev.typeSig !== curTypeSig(row) || !prev.hosts.every(h => h.isConnected);
    const isFocusedInCard = row => prev && prev.path === row.path && activeEl && prev.hosts.some(h => h.contains(activeEl));
    const sigChanged = indexed && prev && prev.path === indexed.path && prev.typeSig !== curTypeSig(indexed);

    if (indexed && needsRender(indexed) && !isFocusedInCard(indexed)) {
      this.renderLeaf(leaf, view, file, indexed, !prev || prev.path !== indexed.path);
    } else if (indexed && indexed.type === "daily-log" && prev && !prev.promptOnly && prev.path === indexed.path && prev.raw === indexed.raw && prev.typeSig === curTypeSig(indexed) && prev.hosts.every(h => h.isConnected)) {
      const nextCarrySig = carryoverSignature(this.p, indexed);
      if (prev.carrySig !== nextCarrySig) {
        prev.carrySig = nextCarrySig;
        for (const syncFn of prev.syncers || []) syncFn(indexed);
      }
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
    if (this.savingPaths.has(file.path) || (this.recentSaves.get(file.path) || 0) > Date.now()) return;
    if (!row) {
      this.mountPrompt(leaf, view, file);
      return;
    }
    const latestIndexed = this.p.rowsByPath?.get(file.path);
    const cur = this.leaves.get(leaf);
    if (cur && latestIndexed && latestIndexed.raw && cur.raw === latestIndexed.raw && row.raw !== latestIndexed.raw) {
      return;
    }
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
    for (const old of root.querySelectorAll("." + HOST_CLS + ", ." + PROMPT_CLS)) old.remove();
    const hosts = [];
    const syncers = [];
    const cleanups = [];
    const targets = this.mountTargets(view);
    const isCollapsed = this.collapsed.has(row.path);

    for (const container of targets) {
      const host = document.createElement("div");
      host.className = HOST_CLS;
      placeHost(container, host);
      hosts.push(host);
      syncers.push(this.buildCard(host, leaf, view, file, row, type, isCollapsed, syncers, cleanups, animate));
    }

    const carrySig = row.type === "daily-log" ? carryoverSignature(p, row) : "";
    this.leaves.set(leaf, { path: row.path, raw: row.raw, typeSig: sig, carrySig, hosts, syncers, cleanups });
    p.syncStatusBar?.();
  }

  buildCard(host, leaf, view, file, initialRow, type, isCollapsed, siblingSyncers, cleanups, animate = false) {
    const { p } = this;
    let currentRow = initialRow;
    let dirty = false;
    const isDaily = type.id === "daily-log";
    const card = host.createDiv({ cls: (animate ? "rs-doc-card rs-doc-enter" : "rs-doc-card") + (isDaily ? " rs-doc-daily" : "") });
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

    const hasDayField = isDaily || type.fields?.some(f => !f.hidden && f.key === "day" && f.type === "date");
    let dateNavLabel = null;
    let dateTodayBtn = null;
    const resolveCurDay = r => {
      const fd = r?.fields?.day;
      if (typeof fd === "string" && isDate(fd)) return fd;
      const td = (r?.title || "").slice(0, 10);
      if (isDate(td)) return td;
      return isDaily ? localDay() : "";
    };
    const syncDateNav = r => {
      if (!dateNavLabel) return;
      const curDay = resolveCurDay(r);
      dateNavLabel.textContent = curDay ? formatNavDateLabel(curDay) : "";
      if (dateTodayBtn) dateTodayBtn.hidden = !isDaily || curDay === localDay();
    };
    if (hasDayField) {
      const nav = top.createDiv("rs-doc-date-nav");
      const prevBtn = nav.createEl("button", {
        cls: "rs-doc-nav-btn",
        attr: { type: "button", title: "이전 날짜 기록", "aria-label": "이전 날짜 기록" }
      });
      setIcon(prevBtn, "chevron-left");
      prevBtn.onclick = () => { void p.navigateDatedNote?.(currentRow, -1); };
      dateNavLabel = nav.createSpan({ cls: "rs-doc-date-label" });
      const nextBtn = nav.createEl("button", {
        cls: "rs-doc-nav-btn",
        attr: { type: "button", title: "다음 날짜 기록", "aria-label": "다음 날짜 기록" }
      });
      setIcon(nextBtn, "chevron-right");
      nextBtn.onclick = () => { void p.navigateDatedNote?.(currentRow, 1); };
      if (isDaily) {
        dateTodayBtn = nav.createEl("button", {
          cls: "rs-doc-nav-today",
          attr: { type: "button", title: "오늘 일지로 이동" },
          text: "오늘"
        });
        dateTodayBtn.onclick = () => { void p.openTodayDailyNote?.(); };
      }
      syncDateNav(currentRow);
    }

    const star = action(top, "star", "즐겨찾기", () => {
      const next = !currentRow.starred;
      star.ariaPressed = String(next);
      void persist({ starred: next });
    });
    star.addClass("rs-star");
    star.ariaPressed = String(!!currentRow.starred);

    const dirPath = currentRow.path.includes("/") ? currentRow.path.slice(0, currentRow.path.lastIndexOf("/")) : "/";
    const folderName = dirPath === "/" ? "/" : dirPath.split("/").pop();
    const openFolderPicker = () => {
      new (require("./explorer").FolderPicker)(p.app, async chosen => {
        const curDir = currentRow.path.includes("/") ? currentRow.path.slice(0, currentRow.path.lastIndexOf("/")) : "/";
        if (chosen === curDir) return;
        if (dirty) await persist({});
        try {
          const moved = await p.moveRecord(currentRow, chosen);
          if (moved && typeof moved === "object" && moved.path) currentRow = moved;
          new Notice("폴더를 이동했습니다.");
        } catch (e) {
          new Notice(e.message);
        }
      }).open();
    };

    const taskChip = top.createEl("button", {
      cls: "rs-doc-task-chip",
      attr: { type: "button", title: "할 일 보드 열기/닫기", "aria-label": "할 일 보드 열기/닫기", "aria-pressed": "false" }
    });
    setIcon(taskChip.createSpan({ cls: "rs-doc-task-chip-icon", attr: { "aria-hidden": "true" } }), "check-square");
    const taskPillText = taskChip.createSpan({ cls: "rs-doc-tasks-text" });
    const taskBar = taskChip.createSpan({ cls: "rs-doc-tasks-bar" });
    const taskBarFill = taskBar.createSpan({ cls: "rs-doc-tasks-fill" });

    let noteTaskPanel = null;
    let taskAddRow = null;
    let taskAddInput = null;
    const syncTaskChipState = () => {
      const open = Boolean(noteTaskPanel?.isOpen?.());
      taskChip.setAttribute("aria-pressed", String(open));
      taskChip.toggleClass("is-open", open);
    };
    const syncTaskPill = (bodyStr) => {
      const stats = parseTaskStats(typeof bodyStr === "string" ? bodyStr : "");
      const show = stats.total > 0 || isDaily;
      taskChip.hidden = !show;
      if (stats.total > 0) {
        taskPillText.textContent = `할 일 ${stats.done}/${stats.total}`;
        taskChip.toggleClass("is-done", stats.done === stats.total);
        taskBar.hidden = false;
        taskBarFill.style.width = `${Math.round((stats.done / stats.total) * 100)}%`;
      } else {
        taskPillText.textContent = "할 일";
        taskChip.removeClass("is-done");
        taskBar.hidden = true;
      }
      syncTaskChipState();
      return stats;
    };
    syncTaskPill(currentRow.body);
    taskChip.onclick = () => {
      if (noteTaskPanel) {
        noteTaskPanel.toggleOpen();
        syncTaskChipState();
      }
    };
    const taskAddBtn = null;

    const syncCtxQuick = () => {
      syncExtrasLayout?.();
    };

    const status = top.createSpan({ cls: "rs-doc-status", attr: { role: "status" } });

    const tools = strip(top, "rs-doc-actions");
    const isWriting = Boolean(type.writing);
    const skipAutoReflect = isWriting || type.id === "daily-log";
    let reflectOn = skipAutoReflect
      ? Boolean(typeof currentRow.body === "string" && currentRow.body.includes(SUMMARY_START))
      : p.prefs.autoReflect !== false;
    const toggleReflect = async () => {
      if (skipAutoReflect) {
        reflectOn = !reflectOn;
        if (reflectOn) await persist({});
        return;
      }
      const next = !(p.prefs.autoReflect !== false);
      const ok = await p.updateFromControl({ autoReflect: next });
      if (ok !== false) {
        reflectOn = next;
        if (next) await persist({});
      }
    };
    const openDetailModal = async () => {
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
    };
    const moreBtn = action(tools, "more-horizontal", "더 보기", e => {
      const menu = new Menu();
      const sameCount = p.typeCounts?.().get(type.id) || 0;
      const curDir = currentRow.path.includes("/") ? currentRow.path.slice(0, currentRow.path.lastIndexOf("/")) : "/";
      const curDirName = curDir === "/" ? "/" : curDir.split("/").pop();
      menu.addItem(i => i.setIcon("folder-input").setTitle(`폴더 이동 · ${curDirName}`).onClick(() => openFolderPicker()));
      menu.addItem(i => i.setIcon("library").setTitle(`같은 양식 노트 보기 (${sameCount})`).onClick(() => p.open(null, type.id)));
      menu.addItem(i => i.setIcon(reflectOn ? "check" : "file-check-2")
        .setTitle(reflectOn ? "본문 요약 반영 켜짐" : "본문 요약 반영")
        .onClick(() => { void toggleReflect(); }));
      if (noteTaskPanel) {
        menu.addItem(i => i.setIcon("check-square").setTitle(noteTaskPanel.isOpen() ? "할 일 보드 닫기" : "할 일 보드 열기").onClick(() => {
          noteTaskPanel.toggleOpen();
          syncTaskChipState();
        }));
      }
      if (effectiveBodyTemplate(type)) {
        menu.addItem(i => i.setIcon("file-text").setTitle("본문 템플릿 삽입").onClick(() => {
          void insertFormTemplate();
        }));
      }
      if (typeof openPropsTray === "function") {
        const propCount = parseExtraProps(currentRow[extraHeader] || []).filter(e => e.kind === "scalar" || e.kind === "list").length;
        menu.addItem(i => i.setIcon("tags")
          .setTitle(propCount > 0 ? "문서 속성 편집" : "문서 속성 추가")
          .onClick(() => openPropsTray(propCount === 0)));
      }
      menu.addSeparator();
      menu.addItem(i => i.setIcon("sliders-horizontal").setTitle("상세 편집 창 열기").onClick(() => { void openDetailModal(); }));
      menu.addItem(i => i.setIcon("layout-list").setTitle("양식 편집").onClick(() => {
        const isBuiltin = Boolean(p.builtinById?.has?.(type.id));
        new (require("./studio").Builder)(p, type, false, isBuiltin).open();
      }));
      menu.addItem(i => i.setIcon("home").setTitle("기록실 열기").onClick(() => p.open()));
      menu.showAtMouseEvent(e);
    });
    moreBtn.addClass("rs-doc-more-btn");
    tools.insertBefore(star, moreBtn);
    const reflectBtn = { get ariaPressed() { return String(reflectOn); }, set ariaPressed(_v) {} };
    const toggle = action(tools, isCollapsed ? "chevron-down" : "chevron-up", isCollapsed ? "양식 펼치기" : "양식 접기", () => {
      const next = !card.classList.toggle("rs-doc-collapsed");
      if (next) this.collapsed.delete(currentRow.path);
      else this.collapsed.add(currentRow.path);
      toggle.empty();
      setIcon(toggle.createSpan(), next ? "chevron-up" : "chevron-down");
      toggle.ariaLabel = toggle.title = next ? "양식 접기" : "양식 펼치기";
    });

    const bodyWrap = card.createDiv("rs-doc-content");
    if (taskAddBtn) {
      taskAddRow = bodyWrap.createDiv("rs-doc-task-add");
      taskAddRow.hidden = true;
      setIcon(taskAddRow.createSpan({ cls: "rs-doc-task-add-icon", attr: { "aria-hidden": "true" } }), "check-square");
      taskAddInput = taskAddRow.createEl("input", {
        attr: { type: "text", placeholder: "할 일 추가 후 Enter", "aria-label": "할 일 추가" }
      });
      taskAddInput.addEventListener("keydown", async e => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          taskAddRow.hidden = true;
          return;
        }
        if (e.key !== "Enter") return;
        e.preventDefault();
        e.stopPropagation();
        const text = taskAddInput.value.trim();
        if (!text) { taskAddRow.hidden = true; return; }
        taskAddInput.disabled = true;
        try {
          if (dirty) await persist({});
          this.savingPaths.add(file.path);
          await p.app.vault.process(file, raw => {
            const m = /^(\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))/.exec(raw);
            if (m) return m[1] + appendTaskToBody(raw.slice(m[1].length), text);
            return appendTaskToBody(raw, text);
          });
          taskAddInput.value = "";
          const fresh = await p.store.read(file, false);
          if (fresh) {
            currentRow = fresh;
            p.setRow?.(fresh);
            this.recentSaves.set(file.path, Date.now() + 350);
            const entry = this.leaves.get(leaf);
            if (entry) {
              entry.raw = fresh.raw;
              for (const syncFn of entry.syncers || []) syncFn(fresh);
            } else {
              syncTaskPill(fresh.body);
            }
          }
          taskAddInput.focus();
        } catch (err) {
          new Notice(err?.message || "할 일을 추가하지 못했습니다.");
        } finally {
          this.savingPaths.delete(file.path);
          taskAddInput.disabled = false;
        }
      });
    }

    const groups = layout(type, p.prefs.layouts?.[type.id]);
    const presets = presetFields(type);
    const inputs = [];
    const fieldWraps = new Map();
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

    let revealedKeys = this.revealed.get(currentRow.path);
    if (!revealedKeys) {
      revealedKeys = new Set();
      this.revealed.set(currentRow.path, revealedKeys);
    }

    const initialFields = currentRow.fields || {};
    const skipCoreKey = def => (type.writing && BODY_SKIP_KEYS.has(def.key) && !initialFields[def.key]) || (isDaily && def.key === "day");
    const visibleCore = (groups.core || []).filter(def => !skipCoreKey(def));
    if (!groups.core?.length) card.addClass("rs-doc-compact");
    if (visibleCore.filter(def => def.type === "long").length >= 2) card.addClass("rs-doc-dense-ta");

    const syncGridSpans = (grid) => {
      if (!grid) return;
      const items = [...grid.children].filter(el => !el.classList.contains("rs-field-dormant"));
      for (const el of grid.children) {
        if (!el.dataset.rsLong) el.removeClass("rs-doc-span");
      }
      let run = [];
      const flush = () => {
        if (run.length % 2 === 1) run[run.length - 1].addClass("rs-doc-span");
        run = [];
      };
      for (const el of items) {
        if (el.dataset.rsLong === "1") {
          flush();
          el.addClass("rs-doc-span");
        } else {
          run.push(el);
        }
      }
      flush();
      grid.toggleClass("rs-grid-empty", items.length === 0);
    };

    const renderGroup = (parent, defs, extraCls = "") => {
      const grid = parent.createDiv(("rs-doc-grid " + extraCls).trim());
      const rowFields = currentRow.fields || {};
      const visible = defs.filter(def => !((type.writing && BODY_SKIP_KEYS.has(def.key) && !rowFields[def.key]) || (isDaily && def.key === "day")));
      for (let i = 0; i < visible.length; i++) {
        const def = visible[i];
        const useClock = isDose && (def.key === "actual" || def.key === "scheduled");
        const usePills = !useClock && def.type === "select" && (def.options?.length || 0) > 0 && (def.options?.length || 0) <= 6;
        const el = useClock
          ? clockField(grid, def.label, rowFields[def.key], clockHost)
          : field(grid, usePills ? { ...def, pills: true } : def, rowFields[def.key]);
        const fieldWrap = useClock ? el.parentElement.parentElement : el.parentElement;
        if (def.type === "long" || usePills) {
          fieldWrap.dataset.rsLong = "1";
          fieldWrap.addClass("rs-doc-span");
        }
        if (def.type === "date") {
          const syncEmpty = () => el.classList.toggle("rs-date-empty", !el.value);
          syncEmpty();
          el.addEventListener("input", syncEmpty);
          el.addEventListener("change", syncEmpty);
        }
        inputs.push([def.key, el]);
        fieldWraps.set(def.key, fieldWrap);
      }
      syncGridSpans(grid);
      if (!grid.childElementCount) {
        grid.remove();
        return null;
      }
      return grid;
    };

    if (groups.core?.length) renderGroup(bodyWrap, groups.core);

    const wellnessAnchor = bodyWrap.createDiv("rs-doc-wellness-anchor");
    let metricEl = null;
    if (isWellness) {
      metricEl = wellnessAnchor.createDiv({ cls: "rs-doc-metric", attr: { role: "status" } });
      metricEl.hidden = true;
    }

    const moreDefs = groups.more || [];
    const deepExpertDefs = [...(groups.deep || []), ...(groups.expert || [])];
    const allExtraDefs = [...moreDefs, ...deepExpertDefs];
    const extrasGrid = allExtraDefs.length ? renderGroup(bodyWrap, allExtraDefs, "rs-doc-extras-grid") : null;

    const metaRow = bodyWrap.createDiv("rs-doc-meta");
    let currentTags = [...(currentRow.tags || [])];
    const tagWrap = metaRow.createDiv("rs-field rs-field-tags");
    tagWrap.createSpan({ text: "태그" });
    const tagEditor = tagWrap.createDiv("rs-tag-editor");
    const tagList = tagEditor.createDiv("rs-tag-list");
    const tagAddInput = tagEditor.createEl("input", {
      cls: "rs-tag-add-input",
      attr: { type: "text", placeholder: "태그 추가", "aria-label": "태그 추가" }
    });
    const renderTags = () => {
      tagList.empty();
      for (const t of currentTags) {
        const pill = tagList.createSpan("rs-tag-pill");
        const linkBtn = pill.createEl("button", {
          cls: "rs-tag-link",
          attr: { type: "button", title: "#" + t },
          text: "#" + t
        });
        linkBtn.onclick = async () => {
          const lib = await p.open();
          lib?.change?.({ ...initialFilter(), query: "#" + t });
        };
        const delBtn = pill.createEl("button", {
          cls: "rs-tag-del",
          attr: { type: "button", title: "태그 삭제", "aria-label": "태그 삭제" }
        });
        setIcon(delBtn, "x");
        delBtn.onclick = e => {
          e.preventDefault();
          e.stopPropagation();
          currentTags = currentTags.filter(item => item !== t);
          renderTags();
          if (!currentTags.length) revealedKeys.delete("__tags");
          syncExtrasLayout();
          dirty = true;
          void persist({});
        };
      }
    };
    const commitTagDraft = (foldIfEmpty = false) => {
      const incoming = tags(tagAddInput.value);
      tagAddInput.value = "";
      if (incoming.length) {
        const merged = [...currentTags];
        const seen = new Set(merged.map(x => x.toLowerCase()));
        let changed = false;
        for (const t of incoming) {
          const clean = t.replace(/^#+/, "").trim();
          if (!clean || seen.has(clean.toLowerCase())) continue;
          seen.add(clean.toLowerCase());
          merged.push(clean);
          changed = true;
        }
        if (changed) {
          currentTags = merged;
          renderTags();
          syncExtrasLayout();
          dirty = true;
          void persist({});
          return;
        }
      }
      if (foldIfEmpty && !currentTags.length) {
        revealedKeys.delete("__tags");
        syncExtrasLayout();
      }
    };
    tagAddInput.addEventListener("keydown", e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter" || e.key === ",") {
        e.preventDefault();
        e.stopPropagation();
        commitTagDraft(false);
      } else if (e.key === "Backspace" && !tagAddInput.value && currentTags.length) {
        e.preventDefault();
        currentTags = currentTags.slice(0, -1);
        renderTags();
        syncExtrasLayout();
        dirty = true;
        void persist({});
      } else if (e.key === "Escape") {
        e.preventDefault();
        tagAddInput.value = "";
        tagAddInput.blur();
        if (!currentTags.length) {
          revealedKeys.delete("__tags");
          syncExtrasLayout();
        }
      }
    });
    tagAddInput.addEventListener("blur", () => {
      setTimeout(() => commitTagDraft(true), 0);
    });
    tagEditor.addEventListener("click", e => {
      if (e.target === tagEditor || e.target === tagList) tagAddInput.focus();
    });
    renderTags();

    const reviewInput = field(metaRow, { label: "다시 볼 날짜", type: "date" }, currentRow.review || "");
    const reviewWrap = reviewInput.parentElement;
    reviewWrap.addClass("rs-field-review");
    const syncReviewEmpty = () => reviewInput.classList.toggle("rs-date-empty", !reviewInput.value);
    syncReviewEmpty();
    reviewInput.addEventListener("input", syncReviewEmpty);
    reviewInput.addEventListener("change", () => {
      syncReviewEmpty();
      if (!reviewInput.value.trim()) {
        revealedKeys.delete("__review");
        syncExtrasLayout();
      }
    });
    reviewInput.addEventListener("blur", () => {
      if (!reviewInput.value.trim() && !currentRow.review) {
        revealedKeys.delete("__review");
        syncExtrasLayout();
      }
    });

    const reviewQuick = reviewWrap.createDiv("rs-review-quick");
    const quickReviewChoices = [
      ["내일", () => localDay(1)],
      ["1주", () => localDay(7)],
      ["해제", () => ""]
    ];
    for (const [labelText, getDay] of quickReviewChoices) {
      const qbtn = reviewQuick.createEl("button", {
        cls: labelText === "해제" ? "rs-review-qbtn is-clear" : "rs-review-qbtn",
        text: labelText,
        attr: { type: "button" }
      });
      qbtn.onclick = e => {
        e.preventDefault();
        e.stopPropagation();
        const nextVal = getDay();
        reviewInput.value = nextVal;
        syncReviewEmpty();
        if (!nextVal) {
          revealedKeys.delete("__review");
          syncExtrasLayout();
          if (currentRow.review || dirty) {
            dirty = true;
            void persist({});
          }
          return;
        }
        dirty = true;
        void persist({});
      };
    }

    if (extrasGrid) {
      extrasGrid.addEventListener("focusout", e => {
        const wrap = e.target?.closest?.(".rs-field");
        if (!wrap || (e.relatedTarget && wrap.contains(e.relatedTarget))) return;
        for (const def of allExtraDefs) {
          if (fieldWraps.get(def.key) === wrap && !isFieldPopulated(def.key)) {
            revealedKeys.delete(def.key);
            syncExtrasLayout();
            break;
          }
        }
      });
    }

    const chipBar = bodyWrap.createDiv("rs-doc-chip-bar");
    const promptTray = bodyWrap.createDiv("rs-doc-prompt-tray");
    promptTray.hidden = true;
    let promptTrayOpen = false;
    const propsTray = bodyWrap.createDiv("rs-doc-props-tray");
    propsTray.hidden = true;
    let propsTrayOpen = false;

    const commitExtraProps = async (entries) => {
      const nextLines = serializeExtraProps(entries);
      await persist({ [extraHeader]: nextLines });
    };

    const renderPropsTray = () => {
      const activeEl = propsTray.ownerDocument?.activeElement;
      if (activeEl && propsTray.contains(activeEl)) return;
      propsTray.empty();
      const entries = parseExtraProps(currentRow[extraHeader] || []);
      const editable = entries.filter(e => e.kind === "scalar" || e.kind === "list");
      if (editable.length) {
        const listEl = propsTray.createDiv("rs-doc-props-list");
        for (const entry of editable) {
          const rowEl = listEl.createDiv("rs-doc-prop-row");
          rowEl.createSpan({ cls: "rs-doc-prop-key", text: entry.key, attr: { title: entry.key } });
          const valInput = rowEl.createEl("input", {
            cls: "rs-doc-prop-val",
            attr: { type: "text", value: entry.value || "", "aria-label": entry.key }
          });
          const saveVal = () => {
            const rawVal = valInput.value;
            if (entry.kind === "list") {
              entry.items = rawVal.split(",").map(s => s.trim()).filter(Boolean);
              entry.value = entry.items.join(", ");
            } else {
              entry.value = rawVal;
            }
            entry.dirty = true;
            void commitExtraProps(entries);
          };
          valInput.addEventListener("change", saveVal);
          valInput.addEventListener("keydown", e => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") {
              e.preventDefault();
              saveVal();
              valInput.blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              valInput.value = entry.value || "";
              valInput.blur();
            }
          });
          const delBtn = rowEl.createEl("button", {
            cls: "rs-doc-prop-del",
            attr: { type: "button", title: "속성 삭제", "aria-label": "속성 삭제" }
          });
          setIcon(delBtn, "x");
          delBtn.onclick = () => {
            const nextEntries = entries.filter(item => item !== entry);
            void commitExtraProps(nextEntries);
          };
        }
      }
      const addRow = propsTray.createDiv("rs-doc-prop-add");
      const keyIn = addRow.createEl("input", {
        cls: "rs-doc-prop-key-in",
        attr: { type: "text", placeholder: "속성 이름", "aria-label": "속성 이름" }
      });
      const valIn = addRow.createEl("input", {
        cls: "rs-doc-prop-val-in",
        attr: { type: "text", placeholder: "속성 값", "aria-label": "속성 값" }
      });
      const addBtn = addRow.createEl("button", {
        cls: "rs-doc-prop-add-btn",
        text: "추가",
        attr: { type: "button" }
      });
      const submitAdd = () => {
        const key = keyIn.value.trim();
        const val = valIn.value.trim();
        if (!key) {
          keyIn.focus();
          return;
        }
        if (["record-studio", "type", "title", "created", "updated", "starred", "source", "review", "tags", "fields"].includes(key)) {
          new Notice("기록실 기본 항목은 상단 카드에서 편집하세요.");
          keyIn.focus();
          return;
        }
        if (!isValidExtraPropKey(key)) {
          new Notice("사용할 수 없는 속성 이름입니다.");
          keyIn.focus();
          return;
        }
        const exists = entries.some(item => item.key && item.key.toLowerCase() === key.toLowerCase());
        if (exists) {
          new Notice("이미 있는 속성입니다.");
          keyIn.focus();
          return;
        }
        const isListKey = (key === "aliases" || key === "cssclasses") && val.includes(",");
        const nextEntry = isListKey
          ? { kind: "list", key, items: val.split(",").map(s => s.trim()).filter(Boolean), value: val, dirty: true }
          : { kind: "scalar", key, value: val, dirty: true };
        keyIn.value = "";
        valIn.value = "";
        void commitExtraProps([...entries, nextEntry]);
      };
      addBtn.onclick = submitAdd;
      for (const inp of [keyIn, valIn]) {
        inp.addEventListener("keydown", e => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") {
            e.preventDefault();
            submitAdd();
          }
        });
      }
    };

    var openPropsTray = (focusKeyInput = false) => {
      propsTrayOpen = true;
      propsTray.hidden = false;
      renderPropsTray();
      syncExtrasLayout();
      if (focusKeyInput) propsTray.querySelector(".rs-doc-prop-key-in")?.focus?.();
    };

    const isFieldPopulated = (key) => {
      const pair = inputs.find(([k]) => k === key);
      const val = pair ? readFieldValue(pair[1]).trim() : (currentRow.fields?.[key] || "").trim();
      return Boolean(val) && val !== (presets[key] || "");
    };

    const focusWrap = (wrap) => {
      const target = wrap?.querySelector?.(".rs-pill-btn, input:not(.rs-sr-select), select:not(.rs-sr-select), textarea");
      target?.focus?.();
    };

    var syncExtrasLayout = () => {
      for (const def of allExtraDefs) {
        const wrap = fieldWraps.get(def.key);
        if (!wrap) continue;
        const active = revealedKeys.has(def.key) || isFieldPopulated(def.key);
        wrap.toggleClass("rs-field-dormant", !active);
      }
      if (extrasGrid) syncGridSpans(extrasGrid);

      const tagsActive = revealedKeys.has("__tags") || currentTags.length > 0;
      const reviewActive = revealedKeys.has("__review") || Boolean(reviewInput.value.trim());
      tagWrap.toggleClass("rs-field-dormant", !tagsActive);
      reviewWrap.toggleClass("rs-field-dormant", !reviewActive);
      tagWrap.toggleClass("rs-doc-span", tagsActive && !reviewActive);
      reviewWrap.toggleClass("rs-doc-span", reviewActive && !tagsActive);
      metaRow.toggleClass("rs-grid-empty", !tagsActive && !reviewActive);

      chipBar.empty();
      promptTray.empty();

      for (const def of moreDefs) {
        const wrap = fieldWraps.get(def.key);
        if (!wrap || !wrap.classList.contains("rs-field-dormant")) continue;
        const chip = chipBar.createEl("button", {
          cls: "rs-doc-add-chip",
          text: "+ " + def.label,
          attr: { type: "button" }
        });
        chip.onclick = () => {
          revealedKeys.add(def.key);
          syncExtrasLayout();
          focusWrap(wrap);
        };
      }

      if (!tagsActive) {
        const chip = chipBar.createEl("button", {
          cls: "rs-doc-add-chip",
          text: "+ 태그",
          attr: { type: "button" }
        });
        chip.onclick = () => {
          revealedKeys.add("__tags");
          syncExtrasLayout();
          tagAddInput.focus();
        };
      }

      if (!reviewActive) {
        const chip = chipBar.createEl("button", {
          cls: "rs-doc-add-chip",
          text: "+ 복습일",
          attr: { type: "button" }
        });
        chip.onclick = () => {
          revealedKeys.add("__review");
          syncExtrasLayout();
          reviewInput.focus();
        };
      }

      if (isDaily) {
        const noteDay = currentRow.fields?.day || (currentRow.title || "").slice(0, 10);
        const isRecentDaily = /^\d{4}-\d{2}-\d{2}$/.test(noteDay) && noteDay >= localDay(-1);
        if (isRecentDaily) {
          const carryInfo = findCarryoverInfo ? findCarryoverInfo(p, currentRow) : { source: null, tasks: [], allOpenKeys: [] };
          if (carryInfo.tasks.length) {
            const cBtn = chipBar.createEl("button", {
              cls: "rs-doc-add-chip rs-doc-ctx-chip",
              attr: { type: "button", title: "최근 일지의 미완료 할 일 가져오기" },
              text: `최근 미완료 +${carryInfo.tasks.length}`
            });
            cBtn.onclick = async () => {
              const payloads = carryInfo.tasks.map(t => ({ text: t.cleanText || t.rawText, priority: t.priority, due: t.due }));
              let added = 0;
              await mutateFile(raw => {
                const m = /^(\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))/.exec(raw);
                const prefix = m ? m[1] : "";
                const content = m ? raw.slice(m[1].length) : raw;
                const before = extractTasks(content, { includeDone: true }).length;
                const nextBody = appendTasksToBody(content, payloads, { dedupe: true });
                const after = extractTasks(nextBody, { includeDone: true }).length;
                added = Math.max(0, after - before);
                return prefix + nextBody;
              });
              if (carryInfo.source) {
                markCarryoverImported(currentRow.path, carryInfo.source.row.path, carryInfo.source.day, carryInfo.allOpenKeys);
              }
              this.refreshCarryover();
              new Notice(added ? `최근 일지의 미완료 할 일 ${added}개를 가져왔습니다.` : "이미 모두 반영되어 있습니다.");
            };
          }
        }
        const hasNoise = detectLegacyTemplateNoise(currentRow?.raw || currentRow?.body || "").hasNoise;
        if (hasNoise) {
          const clBtn = chipBar.createEl("button", {
            cls: "rs-doc-add-chip rs-doc-ctx-chip is-clean",
            attr: { type: "button", title: "오래된 템플릿 코드 정리" },
            text: "템플릿 정리"
          });
          clBtn.onclick = async () => {
            let cleaned = false;
            await mutateFile(raw => {
              const next = cleanLegacyTemplateNoise(raw);
              if (next === raw) return raw;
              cleaned = true;
              return next;
            });
            new Notice(cleaned ? "오래된 템플릿 코드를 정리했습니다." : "정리할 템플릿 코드가 없습니다.");
          };
        }
      }

      const dormantDeep = deepExpertDefs.filter(def => {
        const wrap = fieldWraps.get(def.key);
        return wrap && wrap.classList.contains("rs-field-dormant");
      });
      if (dormantDeep.length) {
        const deepBtn = chipBar.createEl("button", {
          cls: "rs-doc-deep-toggle",
          text: `심화 질문 (${dormantDeep.length})`,
          attr: { type: "button", "aria-expanded": String(promptTrayOpen) }
        });
        deepBtn.onclick = () => {
          promptTrayOpen = !promptTrayOpen;
          deepBtn.setAttribute("aria-expanded", String(promptTrayOpen));
          promptTray.hidden = !promptTrayOpen;
        };
        for (const def of dormantDeep) {
          const pchip = promptTray.createEl("button", {
            cls: "rs-doc-prompt-chip",
            text: "+ " + def.label,
            attr: { type: "button", title: def.placeholder || def.label }
          });
          pchip.onclick = () => {
            revealedKeys.add(def.key);
            syncExtrasLayout();
            focusWrap(fieldWraps.get(def.key));
          };
        }
        promptTray.hidden = !promptTrayOpen;
      } else {
        promptTrayOpen = false;
        promptTray.hidden = true;
      }

      const editablePropCount = parseExtraProps(currentRow[extraHeader] || []).filter(e => e.kind === "scalar" || e.kind === "list").length;
      const propsBtn = chipBar.createEl("button", {
        cls: editablePropCount > 0 ? "rs-doc-add-chip rs-doc-props-toggle" : "rs-doc-add-chip rs-doc-props-toggle",
        text: editablePropCount > 0 ? `문서 속성 (${editablePropCount})` : "+ 문서 속성",
        attr: { type: "button", "aria-expanded": String(propsTrayOpen) }
      });
      propsBtn.onclick = () => {
        propsTrayOpen = !propsTrayOpen;
        propsBtn.setAttribute("aria-expanded", String(propsTrayOpen));
        propsTray.hidden = !propsTrayOpen;
        if (propsTrayOpen) {
          renderPropsTray();
          if (editablePropCount === 0) propsTray.querySelector(".rs-doc-prop-key-in")?.focus?.();
        }
      };
      propsTray.hidden = !propsTrayOpen;
      if (propsTrayOpen) renderPropsTray();

      const hasBodyTemplate = Boolean(effectiveBodyTemplate(type));
      const cleanBody = stripSummary(typeof currentRow.body === "string" ? currentRow.body : "").trim();
      if (hasBodyTemplate && !cleanBody) {
        const tplChip = chipBar.createEl("button", {
          cls: "rs-doc-add-chip",
          text: "+ 본문 템플릿 넣기",
          attr: { type: "button" }
        });
        tplChip.onclick = () => { void insertFormTemplate(); };
      }

      chipBar.hidden = !chipBar.childElementCount;
    };
    syncExtrasLayout();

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
      if (skipAutoReflect) {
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
        if (el.tagName === "SELECT") syncPillSelect(el);
        if (el.type === "date") el.classList.toggle("rs-date-empty", !el.value);
        const urlBtn = el.parentElement?.querySelector?.(".rs-url-open");
        if (urlBtn) urlBtn.disabled = !/^https?:\/\//i.test((el.value || "").trim());
      }
      const nextTags = Array.isArray(saved.tags) ? saved.tags : [];
      if (nextTags.join("\0") !== currentTags.join("\0")) {
        currentTags = [...nextTags];
        renderTags();
      }
      if (reviewInput.value !== (saved.review || "")) reviewInput.value = saved.review || "";
      syncReviewEmpty();
      syncDateNav(saved);
      syncTaskPill(saved.body);
      noteTaskPanel?.update(saved);
      syncExtrasLayout();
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
        tags: [...currentTags],
        review: reviewInput.value
      };
      if (Object.prototype.hasOwnProperty.call(patch, extraHeader)) {
        nextRow[extraHeader] = Array.isArray(patch[extraHeader]) ? [...patch[extraHeader]] : [];
      } else if (Object.prototype.hasOwnProperty.call(currentRow, extraHeader)) {
        nextRow[extraHeader] = Array.isArray(currentRow[extraHeader]) ? [...currentRow[extraHeader]] : [];
      }
      const shouldReflect = (nextForm.writing || nextType === "daily-log")
        ? (skipAutoReflect ? reflectOn : Boolean(typeof nextRow.body === "string" && nextRow.body.includes(SUMMARY_START)))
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
          const savedMsg = skipAutoReflect && !reflectOn ? "저장됨" : "문서에 반영됨";
          if (status.isConnected) status.textContent = savedMsg;
          const entry = this.leaves.get(leaf);
          if (entry) entry.raw = saved.raw;
          const allSyncers = new Set([...siblingSyncers, ...(entry?.syncers || [])]);
          for (const syncSibling of allSyncers) {
            if (syncSibling !== syncValuesFrom) syncSibling(saved);
          }
          if (patch.type) {
            this.savingPaths.delete(path);
            this.renderLeaf(leaf, view, file, saved);
            return;
          }
          if (Object.prototype.hasOwnProperty.call(patch, extraHeader)) {
            syncExtrasLayout();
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

    const mutateFile = async (fn) => {
      if (dirty) await persist({});
      const path = file.path;
      return this.enqueuePath(path, async () => {
        this.savingPaths.add(path);
        try {
          await p.app.vault.process(file, fn);
          const fresh = await p.store.read(file, false);
          if (fresh) {
            currentRow = fresh;
            p.setRow?.(fresh);
            this.recentSaves.set(path, Date.now() + 350);
            const entry = this.leaves.get(leaf);
            if (entry) {
              entry.raw = fresh.raw;
              for (const syncFn of entry.syncers || []) syncFn(fresh);
            } else {
              syncTaskPill(fresh.body);
              noteTaskPanel?.update(fresh);
            }
          }
        } finally {
          this.savingPaths.delete(path);
        }
      });
    };

    const insertFormTemplate = async () => {
      const rendered = p.renderFormTemplate?.(type, {
        title: currentRow.title || file.basename,
        folder: folderName === "/" ? "" : folderName,
        fields: currentRow.fields || {}
      });
      if (!rendered) return;
      await mutateFile(raw => {
        const m = /^(\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))/.exec(raw);
        const prefix = m ? m[1] : "";
        const body = m ? raw.slice(m[1].length) : raw;
        const trimmed = body.replace(/\s+$/, "");
        return prefix + (trimmed ? trimmed + "\n\n" + rendered : rendered);
      });
      new Notice("본문 템플릿을 삽입했습니다.");
    };

    noteTaskPanel = createNoteTaskSection(bodyWrap, {
      p,
      file,
      type,
      defaultOpen: false,
      getRow: () => currentRow,
      mutateFile
    });

    bodyWrap.addEventListener("input", e => {
      if (e.target === taskAddInput || e.target?.closest?.(".rs-tp, .rs-doc-props-tray, .rs-tag-editor")) return;
      updateMetric();
      schedule();
    });
    bodyWrap.addEventListener("change", e => {
      if (e.target === taskAddInput || e.target?.closest?.(".rs-tp, .rs-doc-props-tray, .rs-tag-editor")) return;
      syncExtrasLayout();
      updateMetric();
      dirty = true;
      void persist({});
    });
    card.addEventListener("focusout", e => {
      if (dirty && (!e.relatedTarget || !card.contains(e.relatedTarget))) {
        void persist({});
      }
    });
    bodyWrap.addEventListener("keydown", e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.target?.closest?.(".rs-tp, .rs-doc-props-tray, .rs-tag-editor")) return;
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
