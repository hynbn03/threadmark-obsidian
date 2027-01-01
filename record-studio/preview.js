'use strict';

const { MarkdownRenderer, Component, Modal, setIcon, Notice } = require("obsidian");
const { stripSummary } = require("./doc-sync");
const { badge, action, strip } = require("./ui");
const { localDay } = require("./model");
const wellness = require("./wellness");
const { contextOf } = require("./facets");
const { extras } = require("./context");
const { FOLDER } = require("./store");

const URL_RE = /^https?:\/\/[^\s<>]+$/i;

function isHttpUrl(value) {
  return typeof value === "string" && URL_RE.test(value.trim());
}

function appendField(grid, label, value, full = false) {
  const item = grid.createDiv(full ? "rs-pv-field rs-pv-field-full" : "rs-pv-field");
  item.createSpan({ cls: "rs-pv-field-k", text: label });
  const valEl = item.createSpan("rs-pv-field-v");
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
    hostEl.empty();
    hostEl.addClass("rs-pv");
    hostEl.style.setProperty("--ink", type.color);

    const head = hostEl.createDiv("rs-pv-head");
    const meta = strip(head, "rs-pv-meta");
    badge(meta, type);
    const dir = row.path?.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : "";
    if (dir && dir !== FOLDER) {
      const folderLabel = dir.split("/").pop();
      meta.createSpan({ cls: "rs-folder-crumb", text: folderLabel, attr: { title: dir } });
    }
    if (row.sourceIssue) {
      meta.createSpan({ cls: "rs-issue", text: row.sourceIssue });
    }
    if (row.updated) {
      meta.createSpan({ cls: "rs-pv-date", text: localDay(0, row.updated), attr: { title: "수정일" } });
    }

    const star = action(meta, "star", "즐겨찾기", async () => {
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
        }
      } catch (e) {
        new Notice(e.message);
      } finally {
        star.ariaBusy = "false";
      }
    });
    star.addClass("rs-star", "rs-pv-star");
    star.ariaPressed = String(!!row.starred);

    head.createEl("h3", { cls: "rs-pv-title", text: row.title || "" });

    const actions = strip(head, "rs-pv-actions");
    action(actions, "file-text", "편집기에서 열기", () => p.openNote(this.currentPath), "편집기에서 열기");
    action(actions, "sliders-horizontal", "빠른 편집", () => p.edit(this.currentRow || row), "빠른 편집");
    if (row.source) {
      action(actions, "link", "출처 열기", () => p.openSource(this.currentRow || row), "출처 열기");
    }
    if (typeof opts.onClose === "function") {
      action(actions, "x", "닫기", () => opts.onClose()).addClass("rs-pv-close");
    }

    const scroll = hostEl.createDiv("rs-pv-scroll");
    const detailsWrap = scroll.createDiv("rs-pv-details");
    const bodyEl = scroll.createDiv("rs-pv-body");

    bodyEl.addEventListener("click", e => {
      const link = e.target?.closest?.("a.internal-link");
      if (!link) return;
      e.preventDefault();
      const href = link.getAttribute("data-href") || link.getAttribute("href") || "";
      if (href) p.app.workspace.openLinkText(href, this.currentPath, false);
    });

    const renderDetails = current => {
      detailsWrap.empty();
      const rowFields = current.fields || {};
      if (wellness.forms.includes(current.type)) {
        const metric = wellness.insight(current.type, rowFields);
        if (metric) {
          const banner = detailsWrap.createDiv("rs-pv-metric");
          setIcon(banner.createSpan("rs-pv-metric-icon"), "activity");
          banner.createSpan({ text: metric });
        }
      }

      const grid = detailsWrap.createDiv("rs-pv-fields");
      const seenValues = new Set();
      let hasField = false;

      for (const f of type.fields) {
        if (f.hidden) continue;
        const raw = rowFields[f.key];
        const val = typeof raw === "string" ? raw.trim() : "";
        if (!val) continue;
        hasField = true;
        seenValues.add(val);
        const full = f.type === "long" || val.includes("\n") || val.length > 60;
        appendField(grid, f.label, val, full);
      }

      const { when, time, where } = contextOf(current, type);
      const whenText = [when, time].filter(Boolean).join(" ");
      if (whenText && (time || !seenValues.has(when))) {
        hasField = true;
        appendField(grid, "일정", whenText, false);
      }
      if (where && !seenValues.has(where)) {
        hasField = true;
        appendField(grid, "장소", where.replaceAll("/", " › "), false);
      }
      if (current.review) {
        hasField = true;
        appendField(grid, "복습일", current.review, false);
      }
      for (const [k, v] of extras(rowFields) || []) {
        const val = typeof v === "string" ? v.trim() : "";
        if (!val) continue;
        hasField = true;
        appendField(grid, k, val, val.includes("\n") || val.length > 60);
      }
      if (!hasField) grid.remove();

      const tagsList = current.tags || [];
      if (tagsList.length) {
        const tagRow = detailsWrap.createDiv("rs-pv-tags");
        for (const tag of tagsList) {
          tagRow.createSpan({ cls: "rs-pv-tag", text: "#" + tag });
        }
      }
    };

    const renderBody = rawBody => {
      bodyEl.empty();
      const cleaned = stripSummary(rawBody || "");
      if (!cleaned.trim()) {
        bodyEl.createDiv({ cls: "rs-pv-empty", text: "작성된 본문이 없습니다." });
        return;
      }
      const md = bodyEl.createDiv("rs-pv-md");
      const rendered = MarkdownRenderer.render(p.app, cleaned, md, this.currentPath, this.component);
      Promise.resolve(rendered).catch(() => {});
    };

    renderDetails(row);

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
        renderDetails(full);
        renderBody(full.body);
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
