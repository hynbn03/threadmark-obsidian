const { setIcon } = require("obsidian");
const { due, localDay, initialFilter } = require("./model");
const { Builder, Manager } = require("./studio");
const { renderHomeTaskSection } = require("./task-panel");

function pickRecentRows(rows, max = 6) {
  const sorted = [...rows].sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
  const starred = sorted.filter(r => r.starred).slice(0, 3);
  const picked = [];
  const seen = new Set();
  for (const r of starred) {
    if (seen.has(r.path)) continue;
    seen.add(r.path);
    picked.push(r);
  }
  for (const r of sorted) {
    if (picked.length >= max) break;
    if (seen.has(r.path)) continue;
    seen.add(r.path);
    picked.push(r);
  }
  return picked;
}

function latestByType(rows) {
  const map = new Map();
  for (const r of rows) {
    if (!r?.type) continue;
    const prev = map.get(r.type);
    if (!prev || (r.updated || "") > (prev.updated || "")) map.set(r.type, r);
  }
  return map;
}

function renderHome(lib, container, p) {
  const rows = p.rows || [];
  const today = localDay();
  const prevScroll = container.scrollTop;
  const wasTaskFocused = container.contains(container.ownerDocument?.activeElement)
    && container.ownerDocument?.activeElement?.classList?.contains("rs-tp-input");

  container.empty();
  const home = container.createDiv("rs-home");

  if (!p.ready) {
    const sk = home.createDiv({ cls: "rs-home-skeleton", attr: { role: "status", "aria-label": "기록실을 불러오는 중" } });
    sk.createDiv({ cls: "rs-sk-label", text: "기록실을 불러오는 중…" });
    sk.createDiv("rs-sk-bar is-wide");
    sk.createDiv("rs-sk-bar");
    sk.createDiv("rs-sk-bar is-short");
    const grid = sk.createDiv("rs-sk-grid");
    for (let i = 0; i < 3; i++) grid.createDiv("rs-sk-card");
    return;
  }

  // 1. 지금 할 일 (no-code filter, sort, priority, due date, batch actions)
  renderHomeTaskSection(lib, home, p);

  // 2. 내 양식
  const formsSec = home.createEl("section", { cls: "rs-home-section rs-home-forms-sec" });
  const formsHead = formsSec.createDiv("rs-home-sec-head");
  const formsTitleWrap = formsHead.createDiv("rs-home-sec-title");
  formsTitleWrap.createEl("h3", { text: "내 양식" });
  const counts = p.typeCounts?.() || new Map();
  const usedTypes = p.types
    .filter(t => (counts.get(t.id) || 0) > 0)
    .sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || a.name.localeCompare(b.name));
  if (usedTypes.length) {
    formsTitleWrap.createSpan({ cls: "rs-home-count", text: String(usedTypes.length) });
  }
  const formsLinks = formsHead.createDiv("rs-home-sec-links");
  const newFormBtn = formsLinks.createEl("button", {
    cls: "rs-home-link",
    attr: { type: "button" },
    text: "+ 새 양식"
  });
  newFormBtn.onclick = () => new Builder(p).open();
  const manageBtn = formsLinks.createEl("button", {
    cls: "rs-home-link",
    attr: { type: "button" },
    text: "양식 관리"
  });
  manageBtn.onclick = () => new Manager(p).open();

  if (!usedTypes.length) {
    const empty = formsSec.createDiv("rs-home-empty");
    empty.createEl("p", { text: "아직 양식을 입힌 노트가 없습니다." });
    const btns = empty.createDiv("rs-home-empty-actions");
    const browseBtn = btns.createEl("button", {
      cls: "mod-cta",
      attr: { type: "button" },
      text: "양식 둘러보기"
    });
    browseBtn.onclick = () => p.pick();
    const exploreBtn = btns.createEl("button", {
      attr: { type: "button" },
      text: "기존 파일 찾기"
    });
    exploreBtn.onclick = () => { void p.openExplorer(); };
  } else {
    const latest = latestByType(rows);
    const grid = formsSec.createDiv("rs-home-forms");
    for (const t of usedTypes) {
      const n = counts.get(t.id) || 0;
      const lastRow = latest.get(t.id);
      const card = grid.createDiv("rs-home-form-card");
      card.dataset.typeId = t.id;
      card.style.setProperty("--ink", t.color || "#36ac97");

      const openBtn = card.createEl("button", {
        cls: "rs-home-form-open",
        attr: { type: "button", "aria-label": `${t.name} · ${n}` }
      });
      const top = openBtn.createDiv("rs-home-form-top");
      const iconEl = top.createSpan({ cls: "rs-home-form-icon", attr: { "aria-hidden": "true" } });
      setIcon(iconEl, t.icon || "file-text");
      top.createSpan({ cls: "rs-home-form-name", text: t.name });
      top.createSpan({ cls: "rs-home-form-count", text: String(n) });
      if (lastRow) {
        openBtn.createDiv({
          cls: "rs-home-form-latest",
          text: lastRow.title || "제목 없음",
          attr: { title: lastRow.title || "" }
        });
      }
      openBtn.onclick = () => {
        lib.browseAll = false;
        lib.change({ ...initialFilter(), type: t.id, property: "", value: "" });
      };

      const addBtn = card.createEl("button", {
        cls: "rs-home-form-add",
        attr: { type: "button", "aria-label": `${t.name} 새 기록`, title: `${t.name} 새 기록` }
      });
      setIcon(addBtn, "plus");
      addBtn.onclick = e => {
        e.stopPropagation();
        p.edit(p.capture("", t.id));
      };
    }
  }

  // 3. 최근 · 고정
  if (rows.length) {
    const recentSec = home.createEl("section", { cls: "rs-home-section rs-home-recent-sec" });
    const recentHead = recentSec.createDiv("rs-home-sec-head");
    const recentTitleWrap = recentHead.createDiv("rs-home-sec-title");
    recentTitleWrap.createEl("h3", { text: "최근 · 고정" });
    const recentLinks = recentHead.createDiv("rs-home-sec-links");
    const allBtn = recentLinks.createEl("button", {
      cls: "rs-home-link",
      attr: { type: "button" },
      text: `전체 보기 (${rows.length})`
    });
    allBtn.onclick = () => {
      lib.browseAll = true;
      lib.resetScroll = true;
      lib.draw();
    };

    const recentRows = pickRecentRows(rows, 6);
    const list = recentSec.createDiv("rs-home-recent");
    for (const row of recentRows) {
      const type = p.kind(row.type);
      const item = list.createDiv("rs-home-row");
      item.dataset.recordPath = row.path;
      item.style.setProperty("--ink", type.color || "#36ac97");

      const openBtn = item.createEl("button", {
        cls: "rs-open rs-home-row-open",
        attr: { type: "button", "aria-label": `${row.title || "제목 없음"} · ${type.name}` }
      });
      const ic = openBtn.createSpan({ cls: "rs-home-row-icon", attr: { "aria-hidden": "true" } });
      setIcon(ic, type.icon || "file-text");
      openBtn.createSpan({ cls: "rs-home-row-title", text: row.title || "제목 없음" });
      openBtn.createSpan({ cls: "rs-home-row-type", text: type.name });
      if (row.starred) {
        const st = openBtn.createSpan({ cls: "rs-home-row-star", attr: { "aria-hidden": "true" } });
        setIcon(st, "star");
      }
      if (row.review && due(row, today)) {
        openBtn.createSpan({ cls: "rs-home-row-due", text: "복습" });
      }
      if (row.updated) {
        openBtn.createSpan({ cls: "rs-home-row-date", text: localDay(0, row.updated).slice(5) });
      }
      openBtn.onclick = () => { void p.openNote(row.path); };
    }
  }

  if (prevScroll) container.scrollTop = prevScroll;
  if (wasTaskFocused) {
    container.querySelector(".rs-tp-input")?.focus({ preventScroll: true });
  }
}

module.exports = { renderHome };
