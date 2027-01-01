'use strict';

const { MarkdownRenderer, Component, Modal, setIcon, Notice } = require("obsidian");
const { stripSummary } = require("./doc-sync");
const { badge, action, strip } = require("./ui");
const { localDay } = require("./model");
const wellness = require("./wellness");
const { contextOf } = require("./facets");
const { extras } = require("./context");
const { FOLDER } = require("./store");
const {
  filterDisplayTags,
  parseTaskStats,
  toggleTaskAtIndex,
  appendTaskToBody
} = require("./task-utils");

const URL_RE = /^https?:\/\/[^\s<>]+$/i;
const FRONTMATTER_RE = /^\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

function isHttpUrl(value) {
  return typeof value === "string" && URL_RE.test(value.trim());
}

function stripFrontmatter(raw) {
  const text = String(raw ?? "");
  const match = FRONTMATTER_RE.exec(text);
  return match ? text.slice(match[0].length) : text.replace(/^\ufeff/, "");
}

function appendProp(list, label, value) {
  const item = list.createSpan("rs-pv-prop");
  item.createSpan({ cls: "rs-pv-prop-k", text: label });
  const valEl = item.createSpan("rs-pv-prop-v");
  const text = String(value ?? "").trim();
  if (isHttpUrl(text)) {
    valEl.createEl("a", {
      cls: "rs-pv-link",
      text,
      attr: { href: text, target: "_blank", rel: "noopener noreferrer" }
    });
  } else {
    valEl.setText(text);
  }
}

class PreviewPanel {
  constructor(p, hostEl, opts = {}) {
    this.p = p;
    this.hostEl = hostEl;
    this.opts = opts;
    this.component = null;
    this.token = 0;
    this.currentPath = "";
    this.currentRow = null;
  }

  resetComponent() {
    if (this.component) {
      this.component.unload();
      this.component = null;
    }
    this.component = new Component();
    this.component.load();
  }

  show(row) {
    if (!row) {
      this.clear();
      return;
    }
    const { p, hostEl, opts } = this;
    const token = ++this.token;
    this.resetComponent();
    this.currentPath = row.path || "";
    this.currentRow = row;

    const type = p.kind(row.type);
    const titleText = String(row.title || "").trim();
    hostEl.empty();
    hostEl.addClass("rs-pv");
    hostEl.style.setProperty("--ink", type.color);

    // Slim Top Bar (~40px, borderless editorial chrome)
    const topbar = hostEl.createDiv("rs-pv-topbar");
    const topLeft = strip(topbar, "rs-pv-topbar-left");
    badge(topLeft, type);
    const dir = row.path?.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : "";
    if (dir && dir !== FOLDER) {
      const folderLabel = dir.split("/").pop();
      topLeft.createSpan({ cls: "rs-folder-crumb", text: folderLabel, attr: { title: dir } });
    }
    if (row.sourceIssue) {
      topLeft.createSpan({ cls: "rs-issue", text: row.sourceIssue });
    }

    const actions = strip(topbar, "rs-pv-topbar-actions");
    const openBtn = action(actions, "file-text", "편집기에서 열기", () => p.openNote(this.currentPath), "열기");
    openBtn.addClass("rs-pv-open-btn");
    action(actions, "sliders-horizontal", "빠른 편집", () => p.edit(this.currentRow || row));
    if (row.source) {
      action(actions, "link", "출처 열기", () => p.openSource(this.currentRow || row));
    }

    const star = action(actions, "star", "즐겨찾기", async () => {
      if (star.ariaBusy === "true") return;
      star.ariaBusy = "true";
      try {
        let target = this.currentRow || row;
        if (target._partial && target.path) {
          const full = await p.store.read(target.path, false);
          if (!full) throw new Error("원문을 찾을 수 없습니다.");
          p.setRow?.(full);
          if (this.currentPath === full.path) this.currentRow = full;
          target = full;
        }
        const saved = await p.write({ ...target, starred: !target.starred }, false);
        if (token === this.token && this.currentPath === saved.path) {
          this.currentRow = saved;
          star.ariaPressed = String(!!saved.starred);
          opts.onMutate?.(saved);
        }
      } catch (e) {
        new Notice(e.message);
      } finally {
        star.ariaBusy = "false";
      }
    });
    star.addClass("rs-star", "rs-pv-star");
    star.ariaPressed = String(!!row.starred);

    if (typeof opts.onClose === "function") {
      action(actions, "x", "닫기", () => opts.onClose()).addClass("rs-pv-close");
    }

    // Single Unified Scroll Canvas
    const canvas = hostEl.createDiv("rs-pv-canvas");
    const docHead = canvas.createDiv("rs-pv-doc-head");
    const titleEl = docHead.createEl("h2", { cls: "rs-pv-title", text: row.title || "" });
    titleEl.dataset.ink = "true";
    const subEl = docHead.createDiv("rs-pv-sub");
    const propsWrap = canvas.createDiv("rs-pv-props");
    const bodyEl = canvas.createDiv("rs-pv-body");
    const addTaskWrap = canvas.createDiv("rs-pv-add-task");

    const addIcon = addTaskWrap.createSpan("rs-pv-add-icon");
    setIcon(addIcon, "plus");
    const addInput = addTaskWrap.createEl("input", {
      cls: "rs-pv-add-input",
      attr: {
        type: "text",
        placeholder: "할 일 추가 후 Enter",
        "aria-label": "할 일 추가"
      }
    });

    const togglingBoxes = new WeakSet();
    let activeMd = null;

    const renderSub = (current, stats) => {
      subEl.empty();
      const updatedDay = current.updated ? localDay(0, current.updated) : "";
      let hasSub = false;
      if (updatedDay && updatedDay !== titleText) {
        hasSub = true;
        subEl.createSpan({ cls: "rs-pv-date", text: updatedDay, attr: { title: "수정일" } });
      }
      if (stats && stats.total > 0) {
        hasSub = true;
        const pill = subEl.createSpan({
          cls: stats.done === stats.total ? "rs-pv-task-progress is-complete" : "rs-pv-task-progress",
          text: `할 일 ${stats.done}/${stats.total}`
        });
        pill.setAttribute("aria-live", "polite");
      }
      subEl.hidden = !hasSub;
    };

    const renderProps = (current, taskTotal) => {
      propsWrap.empty();
      const rowFields = current.fields || {};
      let hasAny = false;

      if (wellness.forms.includes(current.type)) {
        const metric = wellness.insight(current.type, rowFields);
        if (metric) {
          hasAny = true;
          const banner = propsWrap.createDiv("rs-pv-metric");
          setIcon(banner.createSpan("rs-pv-metric-icon"), "activity");
          banner.createSpan({ text: metric });
        }
      }

      const propList = propsWrap.createDiv("rs-pv-prop-list");
      const seenValues = new Set();
      let hasProp = false;

      for (const f of type.fields) {
        if (f.hidden) continue;
        const raw = rowFields[f.key];
        const val = typeof raw === "string" ? raw.trim() : "";
        if (!val) continue;
        seenValues.add(val);
        if (f.type === "date" && val === titleText) continue;
        hasProp = true;
        appendProp(propList, f.label, val);
      }

      const { when, time, where } = contextOf(current, type);
      const whenText = [when, time].filter(Boolean).join(" ");
      if (whenText && whenText !== titleText && (time || !seenValues.has(when))) {
        hasProp = true;
        appendProp(propList, "일정", whenText);
      }
      if (where && where !== titleText && !seenValues.has(where)) {
        hasProp = true;
        appendProp(propList, "장소", where.replaceAll("/", " › "));
      }
      if (current.review) {
        hasProp = true;
        appendProp(propList, "복습일", current.review);
      }
      for (const [k, v] of extras(rowFields) || []) {
        const val = typeof v === "string" ? v.trim() : "";
        if (!val) continue;
        hasProp = true;
        appendProp(propList, k, val);
      }
      if (!hasProp) propList.remove();
      else hasAny = true;

      const filteredTags = filterDisplayTags(current.tags, current, taskTotal);
      if (filteredTags.length > 0) {
        hasAny = true;
        const tagRow = propsWrap.createDiv("rs-pv-tags");
        for (const tag of filteredTags) {
          tagRow.createSpan({ cls: "rs-pv-tag", text: "#" + tag });
        }
      }

      propsWrap.hidden = !hasAny;
    };

    const syncAddTask = (current, taskTotal) => {
      addTaskWrap.hidden = !(taskTotal > 0 || current.type === "daily-log");
    };

    const syncAfterMutation = (nextRow, stats) => {
      this.currentRow = nextRow;
      p.setRow?.(nextRow);
      renderSub(nextRow, stats);
      syncAddTask(nextRow, stats.total);
      opts.onMutate?.(nextRow);
    };

    const renderBody = rawBody => {
      bodyEl.empty();
      activeMd = null;
      const cleaned = stripSummary(rawBody || "");
      if (!cleaned.trim()) {
        bodyEl.createDiv({ cls: "rs-pv-empty", text: "작성된 본문이 없습니다." });
        return;
      }
      const md = bodyEl.createDiv("rs-pv-md");
      activeMd = md;
      const rendered = MarkdownRenderer.render(p.app, cleaned, md, this.currentPath, this.component);
      Promise.resolve(rendered).then(() => {
        if (token !== this.token || activeMd !== md) return;
        for (const cb of md.querySelectorAll("input.task-list-item-checkbox")) {
          cb.disabled = false;
        }
      }).catch(() => {});
    };

    bodyEl.addEventListener("click", e => {
      const link = e.target?.closest?.("a.internal-link");
      if (!link) return;
      e.preventDefault();
      const href = link.getAttribute("data-href") || link.getAttribute("href") || "";
      if (href) p.app.workspace.openLinkText(href, this.currentPath, false);
    });

    bodyEl.addEventListener("change", async e => {
      const cb = e.target;
      if (!cb || !cb.matches?.("input.task-list-item-checkbox")) return;
      if (!activeMd || !activeMd.contains(cb) || togglingBoxes.has(cb)) return;
      if (token !== this.token || !this.currentPath) return;

      const boxes = [...activeMd.querySelectorAll("input.task-list-item-checkbox")];
      const idx = boxes.indexOf(cb);
      if (idx < 0) return;

      const prevRow = this.currentRow || row;
      const prevBody = prevRow.body || "";
      const prevStats = parseTaskStats(prevBody);
      const includeEmpty = boxes.length !== prevStats.total;
      const wantChecked = cb.checked;

      const file = p.app.vault.getAbstractFileByPath(this.currentPath);
      if (!file) {
        cb.checked = !wantChecked;
        new Notice("원문을 찾을 수 없습니다.");
        return;
      }

      togglingBoxes.add(cb);
      try {
        let matched = false;
        const nextRaw = await p.app.vault.process(file, raw => {
          const next = toggleTaskAtIndex(raw, idx, includeEmpty);
          if (next == null) return raw;
          matched = true;
          return next;
        });

        if (token !== this.token || this.currentPath !== file.path) return;
        if (!matched) {
          cb.checked = !wantChecked;
          new Notice("할 일 위치를 찾을 수 없습니다.");
          return;
        }

        const li = cb.closest("li");
        if (li) {
          li.classList.toggle("is-checked", wantChecked);
          li.setAttribute("data-task", wantChecked ? "x" : "");
        }
        cb.setAttribute("data-task", wantChecked ? "x" : " ");

        const nextBody = stripFrontmatter(nextRaw);
        const nextStats = parseTaskStats(nextBody);
        const nextRow = { ...(this.currentRow || row), body: nextBody, updated: Date.now() };
        syncAfterMutation(nextRow, nextStats);
      } catch (err) {
        if (token === this.token) cb.checked = !wantChecked;
        new Notice(err?.message || "할 일 상태를 저장하지 못했습니다.");
      } finally {
        togglingBoxes.delete(cb);
      }
    });

    addInput.addEventListener("keydown", async e => {
      if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
      const taskText = addInput.value.trim();
      if (!taskText) return;
      e.preventDefault();
      if (addInput.disabled || token !== this.token || !this.currentPath) return;

      const file = p.app.vault.getAbstractFileByPath(this.currentPath);
      if (!file) {
        new Notice("원문을 찾을 수 없습니다.");
        return;
      }

      addInput.disabled = true;
      try {
        const nextRaw = await p.app.vault.process(file, raw => appendTaskToBody(raw, taskText));
        if (token !== this.token || this.currentPath !== file.path) return;

        const nextBody = stripFrontmatter(nextRaw);
        const nextStats = parseTaskStats(nextBody);
        const nextRow = { ...(this.currentRow || row), body: nextBody, updated: Date.now() };
        addInput.value = "";
        renderProps(nextRow, nextStats.total);
        renderBody(nextBody);
        syncAfterMutation(nextRow, nextStats);
        canvas.scrollTop = canvas.scrollHeight;
      } catch (err) {
        new Notice(err?.message || "할 일을 추가하지 못했습니다.");
      } finally {
        addInput.disabled = false;
        if (token === this.token && addInput.isConnected) addInput.focus();
      }
    });

    const initialStats = row._partial ? { done: 0, total: 0 } : parseTaskStats(row.body || "");
    renderSub(row, initialStats);
    renderProps(row, initialStats.total);
    syncAddTask(row, initialStats.total);

    if (row._partial) {
      bodyEl.createDiv({ cls: "rs-pv-empty", text: "본문 불러오는 중..." });
      Promise.resolve(p.store.read(row.path, false)).then(full => {
        if (token !== this.token || this.currentPath !== row.path) return;
        if (!full) {
          bodyEl.empty();
          bodyEl.createDiv({ cls: "rs-pv-empty", text: "원문을 찾을 수 없습니다." });
          return;
        }
        this.currentRow = full;
        star.ariaPressed = String(!!full.starred);
        p.setRow?.(full);
        const fullStats = parseTaskStats(full.body || "");
        renderSub(full, fullStats);
        renderProps(full, fullStats.total);
        renderBody(full.body);
        syncAddTask(full, fullStats.total);
      }).catch(() => {
        if (token !== this.token || this.currentPath !== row.path) return;
        bodyEl.empty();
        bodyEl.createDiv({ cls: "rs-pv-empty", text: "본문을 불러오지 못했습니다." });
      });
    } else {
      renderBody(row.body);
    }
  }

  clear() {
    this.token++;
    this.currentPath = "";
    this.currentRow = null;
    if (this.component) {
      this.component.unload();
      this.component = null;
    }
    if (this.hostEl) {
      this.hostEl.empty();
      this.hostEl.removeClass("rs-pv");
    }
  }

  destroy() {
    this.clear();
  }
}

class QuickPreviewModal extends Modal {
  constructor(p, row) {
    super(p.app);
    this.p = p;
    this.row = row;
    this.panel = null;
  }

  onOpen() {
    this.modalEl.addClass("rs-dialog", "rs-pv-modal");
    this.contentEl.empty();
    this.panel = new PreviewPanel(this.p, this.contentEl, {
      onClose: () => this.close()
    });
    this.panel.show(this.row);
  }

  onClose() {
    this.panel?.destroy();
    this.panel = null;
    this.contentEl.empty();
  }
}

module.exports = { PreviewPanel, QuickPreviewModal };
