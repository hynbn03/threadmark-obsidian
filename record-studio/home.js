const { Notice, setIcon } = require("obsidian");
const { due, localDay, initialFilter } = require("./model");
const { extractOpenTasks, toggleTaskAtIndex } = require("./task-utils");
const { Review } = require("./forms");
const { Builder, Manager } = require("./studio");

function isTodayDaily(row, today) {
  if (!row || row.type !== "daily-log") return false;
  return row.fields?.day === today || (row.title || "").trim() === today;
}

function collectOpenTasks(rows, today, maxTasks = 8, maxNotes = 30) {
  const candidates = rows
    .filter(r => r && typeof r.body === "string" && r.body.includes("[ ]"))
    .sort((a, b) => {
      const aToday = isTodayDaily(a, today) ? 1 : 0;
      const bToday = isTodayDaily(b, today) ? 1 : 0;
      if (aToday !== bToday) return bToday - aToday;
      const aDaily = a.type === "daily-log" ? 1 : 0;
      const bDaily = b.type === "daily-log" ? 1 : 0;
      if (aDaily !== bDaily) return bDaily - aDaily;
      return (b.updated || "").localeCompare(a.updated || "");
    })
    .slice(0, maxNotes);

  const items = [];
  for (const row of candidates) {
    const remaining = maxTasks - items.length;
    if (remaining <= 0) break;
    const tasks = extractOpenTasks(row.body, remaining);
    for (const task of tasks) {
      items.push({ row, index: task.index, text: task.text });
      if (items.length >= maxTasks) break;
    }
  }
  return items;
}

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

async function toggleHomeTask(p, row, taskIndex, checkbox) {
  const file = p.app.vault.getAbstractFileByPath(row.path);
  if (!file || file.extension !== "md") {
    checkbox.checked = !checkbox.checked;
    new Notice("해당 파일을 찾을 수 없습니다.");
    return;
  }
  checkbox.disabled = true;
  try {
    let changed = false;
    await p.app.vault.process(file, raw => {
      const next = toggleTaskAtIndex(raw, taskIndex, false);
      if (next == null) return raw;
      changed = true;
      return next;
    });
    if (!changed) {
      checkbox.checked = !checkbox.checked;
      new Notice("할 일 위치를 다시 확인해 주세요.");
      return;
    }
    const refreshed = await p.store.read(file, false);
    if (refreshed) p.setRow(refreshed);
    p.redraw();
    p.docSheet?.refreshPath(file.path);
  } catch (err) {
    checkbox.checked = !checkbox.checked;
    new Notice(err?.message || "할 일을 갱신하지 못했습니다.");
  } finally {
    if (checkbox.isConnected) checkbox.disabled = false;
  }
}

function renderHome(lib, container, p) {
  const rows = p.rows || [];
  const today = localDay();
  const prevScroll = container.scrollTop;
  const draftValue = lib._homeTaskDraft || "";
  const wasTaskFocused = container.contains(container.ownerDocument?.activeElement)
    && container.ownerDocument?.activeElement?.classList?.contains("rs-home-task-input");

  container.empty();
  const home = container.createDiv("rs-home");

  if (!p.ready) {
    home.createDiv({ cls: "rs-home-loading", text: "불러오는 중" });
    return;
  }

  // 1. 지금 할 일
  const nowSec = home.createEl("section", { cls: "rs-home-section rs-home-now" });
  const nowHead = nowSec.createDiv("rs-home-sec-head");
  const nowTitleWrap = nowHead.createDiv("rs-home-sec-title");
  nowTitleWrap.createEl("h3", { text: "지금 할 일" });
  const openTasks = collectOpenTasks(rows, today, 8, 30);
  if (openTasks.length) {
    nowTitleWrap.createSpan({ cls: "rs-home-count", text: String(openTasks.length) });
  }
  const nowLinks = nowHead.createDiv("rs-home-sec-links");
  const dueReviews = rows
    .filter(r => due(r, today))
    .sort((a, b) => (a.review || "").localeCompare(b.review || ""));
  if (p.drafts?.length) {
    const draftBtn = nowLinks.createEl("button", {
      cls: "rs-home-link",
      attr: { type: "button" },
      text: `이어 쓸 초안 (${p.drafts.length})`
    });
    draftBtn.onclick = () => (p.drafts.length > 1 ? p.recoveryDialog() : p.resume());
  }
  if (dueReviews.length) {
    const revStart = nowLinks.createEl("button", {
      cls: "rs-home-link is-accent",
      attr: { type: "button" },
      text: "복습 시작"
    });
    revStart.onclick = () => new Review(p, dueReviews).open();
  }

  const taskForm = nowSec.createDiv("rs-home-task-form");
  const plusIcon = taskForm.createSpan({ cls: "rs-home-task-plus", attr: { "aria-hidden": "true" } });
  setIcon(plusIcon, "plus");
  const taskInput = taskForm.createEl("input", {
    cls: "rs-home-task-input",
    attr: {
      type: "text",
      placeholder: "오늘 할 일 추가 후 Enter",
      "aria-label": "오늘 할 일 추가"
    }
  });
  taskInput.value = draftValue;
  taskInput.oninput = () => {
    lib._homeTaskDraft = taskInput.value;
  };
  let addingTask = false;
  taskInput.onkeydown = async e => {
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.repeat || addingTask) return;
    const text = taskInput.value.trim();
    if (!text) return;
    e.preventDefault();
    addingTask = true;
    taskInput.disabled = true;
    try {
      await p.openTodayDailyNote(text, { open: false });
      lib._homeTaskDraft = "";
      taskInput.value = "";
      new Notice("오늘 일지에 할 일을 추가했습니다.");
    } catch (err) {
      new Notice(err?.message || "할 일을 추가하지 못했습니다.");
    } finally {
      addingTask = false;
      if (taskInput.isConnected) {
        taskInput.disabled = false;
        taskInput.focus();
      }
    }
  };

  if (openTasks.length) {
    const list = nowSec.createDiv("rs-home-tasks");
    for (const item of openTasks) {
      const taskRow = list.createDiv("rs-home-task-row");
      taskRow.dataset.taskPath = item.row.path;
      const checkbox = taskRow.createEl("input", {
        cls: "rs-home-task-check",
        attr: { type: "checkbox", "aria-label": item.text }
      });
      checkbox.onchange = () => { void toggleHomeTask(p, item.row, item.index, checkbox); };

      const textBtn = taskRow.createEl("button", {
        cls: "rs-home-task-text",
        attr: { type: "button" },
        text: item.text
      });
      textBtn.onclick = () => { void p.openNote(item.row.path); };

      const srcLabel = item.row.title || "노트";
      const srcBtn = taskRow.createEl("button", {
        cls: "rs-home-task-src",
        attr: { type: "button", title: item.row.path },
        text: srcLabel
      });
      srcBtn.onclick = () => { void p.openNote(item.row.path); };
    }
  } else {
    nowSec.createDiv({ cls: "rs-home-quiet", text: "남은 할 일이 없습니다." });
  }

  if (dueReviews.length) {
    const revWrap = nowSec.createDiv("rs-home-reviews" + (dueReviews.length === 1 ? " is-single" : ""));
    revWrap.createDiv({
      cls: "rs-home-subhead",
      text: `복습 예정 (${dueReviews.length})`
    });
    const revList = revWrap.createDiv("rs-home-review-list");
    for (const row of dueReviews.slice(0, 4)) {
      const revRow = revList.createDiv("rs-home-review-row");
      const titleBtn = revRow.createEl("button", {
        cls: "rs-home-review-title",
        attr: { type: "button" },
        text: row.title || "제목 없음"
      });
      titleBtn.onclick = () => { void p.openNote(row.path); };
      const actions = revRow.createDiv("rs-home-review-actions");
      const openBtn = actions.createEl("button", {
        cls: "rs-home-mini",
        attr: { type: "button" },
        text: "열기"
      });
      openBtn.onclick = () => { void p.openNote(row.path); };
      const snoozeBtn = actions.createEl("button", {
        cls: "rs-home-mini",
        attr: { type: "button" },
        text: "1주 미루기"
      });
      snoozeBtn.onclick = async () => {
        try { await p.write({ ...row, review: localDay(7) }, false); }
        catch (err) { new Notice(err?.message || "복습일을 변경하지 못했습니다."); }
      };
      const doneBtn = actions.createEl("button", {
        cls: "rs-home-mini is-done",
        attr: { type: "button" },
        text: "완료"
      });
      doneBtn.onclick = async () => {
        try { await p.write({ ...row, review: "" }, false); }
        catch (err) { new Notice(err?.message || "복습을 완료 처리하지 못했습니다."); }
      };
    }
  }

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
    const nextInput = container.querySelector(".rs-home-task-input");
    nextInput?.focus({ preventScroll: true });
  }
}

module.exports = { renderHome };
