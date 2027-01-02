const { Notice, Menu, setIcon } = require("obsidian");
const { due, localDay } = require("./model");
const { Review } = require("./forms");
const {
  PRIORITY_LEVELS,
  parseTaskLineMeta,
  extractTasks,
  updateTasksInMarkdown,
  appendTaskToBody,
  appendTasksToBody,
  detectLegacyTemplateNoise,
  cleanLegacyTemplateNoise
} = require("./task-utils");

const FILTER_STORAGE_KEY = "record-studio:task-filter:v1";
const PRIORITY_MAP = new Map(PRIORITY_LEVELS.map(p => [p.id, p]));
const DEFAULT_FILTER = {
  scope: "all",
  priority: "all",
  status: "open",
  sort: "priority",
  tag: ""
};

const SCOPE_OPTIONS = [
  ["all", "전체"],
  ["today", "오늘"],
  ["week", "최근 7일"],
  ["daily", "일일 노트"]
];

const PRIORITY_FILTER_OPTIONS = [
  ["all", "모든 우선순위", "우선순위"],
  ["high+", "높음 이상 (최상·높음)", "높음 이상"],
  ["highest", "최상만", "최상"],
  ["high", "높음만", "높음"],
  ["medium", "보통만", "보통"],
  ["none", "일반만", "일반"],
  ["low-", "낮음 이하", "낮음 이하"]
];

const STATUS_FILTER_OPTIONS = [
  ["open", "미완료만", "미완료"],
  ["all", "완료 포함", "완료 포함"],
  ["done", "완료만", "완료만"],
  ["has-due", "마감일 있음", "마감일 있음"],
  ["overdue", "기한 임박·지남", "기한 임박"]
];

const SORT_OPTIONS = [
  ["priority", "우선순위순"],
  ["updated", "최신순"],
  ["due", "마감일순"],
  ["note", "노트별"]
];

function isTodayDaily(row, today) {
  if (!row || row.type !== "daily-log") return false;
  return row.fields?.day === today || (row.title || "").trim() === today;
}

function rowDayOf(row) {
  const fday = row?.fields?.day;
  if (typeof fday === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fday)) return fday;
  const title = (row?.title || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(title)) return title;
  if (row?.updated) return localDay(0, row.updated);
  return "";
}

function loadTaskFilter() {
  try {
    const raw = window.localStorage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FILTER };
    const parsed = JSON.parse(raw);
    let scope = ["all", "today", "week", "daily"].includes(parsed?.scope) ? parsed.scope : "all";
    let priority = ["all", "high+", "highest", "high", "medium", "none", "low-"].includes(parsed?.priority) ? parsed.priority : "all";
    let status = ["open", "all", "done", "has-due", "overdue"].includes(parsed?.status) ? parsed.status : "open";
    // Migrate legacy filter keys cleanly
    if (parsed?.scope === "priority") {
      scope = "all";
      priority = "high+";
    }
    if (parsed?.status === undefined && parsed?.showDone === true) {
      status = "all";
    }
    const sort = ["priority", "updated", "due", "note"].includes(parsed?.sort) ? parsed.sort : "priority";
    const tag = typeof parsed?.tag === "string" ? parsed.tag : "";
    return { scope, priority, status, sort, tag };
  } catch {
    return { ...DEFAULT_FILTER };
  }
}

function saveTaskFilter(filter) {
  try {
    window.localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify({
      scope: filter.scope,
      priority: filter.priority,
      status: filter.status,
      sort: filter.sort,
      tag: filter.tag || ""
    }));
  } catch { /* Device storage optional. */ }
}

const CARRYOVER_STORAGE_KEY = "record-studio:carryover-imported:v1";
const carryoverMemory = new Map();

function getCarryoverStorage() {
  try {
    if (typeof window !== "undefined" && window?.localStorage) return window.localStorage;
  } catch { /* ignore */ }
  try {
    if (typeof localStorage !== "undefined" && localStorage) return localStorage;
  } catch { /* ignore */ }
  return null;
}

function readCarryoverMap() {
  const storage = getCarryoverStorage();
  if (storage) {
    try {
      const raw = storage.getItem(CARRYOVER_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed;
        }
      }
      return {};
    } catch { /* fall through to memory */ }
  }
  const out = {};
  for (const [k, v] of carryoverMemory.entries()) out[k] = v;
  return out;
}

function writeCarryoverMap(map) {
  const entries = Object.entries(map || {})
    .filter(([, v]) => v && typeof v === "object" && typeof v.sourcePath === "string" && typeof v.sourceDay === "string" && Array.isArray(v.keys))
    .sort((a, b) => (Number(b[1].at) || 0) - (Number(a[1].at) || 0))
    .slice(0, 60);
  const pruned = Object.fromEntries(entries);
  carryoverMemory.clear();
  for (const [k, v] of entries) carryoverMemory.set(k, v);
  const storage = getCarryoverStorage();
  if (storage) {
    try {
      storage.setItem(CARRYOVER_STORAGE_KEY, JSON.stringify(pruned));
    } catch { /* Device storage optional. */ }
  }
}

function markCarryoverImported(targetPath, sourcePath, sourceDay, openKeys) {
  if (!targetPath || !sourcePath || !sourceDay) return;
  const normalized = [...new Set((Array.isArray(openKeys) ? openKeys : []).map(k => String(k || "").trim()).filter(Boolean))];
  const map = readCarryoverMap();
  const prev = map[targetPath];
  const merged = prev && prev.sourcePath === sourcePath && prev.sourceDay === sourceDay && Array.isArray(prev.keys)
    ? [...new Set([...prev.keys, ...normalized])]
    : normalized;
  map[targetPath] = { sourcePath, sourceDay, keys: merged, at: Date.now() };
  writeCarryoverMap(map);
}

function resetCarryoverStore() {
  carryoverMemory.clear();
  const storage = getCarryoverStorage();
  if (storage) {
    try { storage.removeItem(CARRYOVER_STORAGE_KEY); } catch { /* ignore */ }
  }
}

function normalizeKey(text) {
  return parseTaskLineMeta(text).cleanText.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

function priorityLabel(id) {
  return PRIORITY_MAP.get(id)?.label || "일반";
}

function openMenuAt(anchor, menu) {
  const rect = anchor?.getBoundingClientRect?.();
  if (rect) menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  else menu.showAtMouseEvent(anchor);
}

function createMenuButton(parent, label, active, onClick, ariaLabel) {
  const btn = parent.createEl("button", {
    cls: "rs-tp-menu-btn" + (active ? " is-filtered" : ""),
    attr: { type: "button", "aria-haspopup": "menu", "aria-label": ariaLabel || label }
  });
  btn.createSpan({ cls: "rs-tp-menu-label", text: label });
  const caret = btn.createSpan({ cls: "rs-tp-menu-caret", attr: { "aria-hidden": "true" } });
  setIcon(caret, "chevron-down");
  btn.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    onClick(btn);
  };
  return btn;
}

function showPriorityMenu(anchor, currentId, onPick) {
  const menu = new Menu();
  for (const level of PRIORITY_LEVELS) {
    const title = level.emoji ? `${level.emoji} ${level.label}` : level.label;
    menu.addItem(item => {
      item.setTitle(title);
      if (typeof item.setChecked === "function") item.setChecked(level.id === currentId);
      else if (level.id === currentId) item.setIcon("check");
      item.onClick(() => onPick(level.id));
    });
  }
  openMenuAt(anchor, menu);
}

function showDueMenu(anchor, currentDue, onPick) {
  const menu = new Menu();
  const choices = [
    ["오늘", localDay(0)],
    ["내일", localDay(1)],
    ["3일 뒤", localDay(3)],
    ["다음 주", localDay(7)]
  ];
  for (const [label, day] of choices) {
    menu.addItem(item => {
      item.setTitle(`${label} (${day.slice(5)})`);
      if (typeof item.setChecked === "function") item.setChecked(currentDue === day);
      else if (currentDue === day) item.setIcon("check");
      item.onClick(() => onPick(day));
    });
  }
  if (currentDue) {
    menu.addSeparator();
    menu.addItem(item => {
      item.setIcon("x").setTitle("마감일 해제").onClick(() => onPick(""));
    });
  }
  openMenuAt(anchor, menu);
}

function showChoiceMenu(anchor, options, current, onPick) {
  const menu = new Menu();
  for (const [value, title] of options) {
    menu.addItem(item => {
      item.setTitle(title);
      if (typeof item.setChecked === "function") item.setChecked(value === current);
      else if (value === current) item.setIcon("check");
      item.onClick(() => onPick(value));
    });
  }
  openMenuAt(anchor, menu);
}

function matchesPriorityFilter(item, prioFilter) {
  if (!prioFilter || prioFilter === "all") return true;
  if (prioFilter === "high+") return item.priorityRank >= 4;
  if (prioFilter === "highest") return item.priority === "highest";
  if (prioFilter === "high") return item.priority === "high";
  if (prioFilter === "medium") return item.priority === "medium";
  if (prioFilter === "none") return item.priority === "none";
  if (prioFilter === "low-") return item.priorityRank <= 1;
  return true;
}

function matchesStatusFilter(item, statusFilter, today) {
  if (statusFilter === "all") return true;
  if (statusFilter === "done") return item.done;
  if (statusFilter === "has-due") return !item.done && Boolean(item.due);
  if (statusFilter === "overdue") return !item.done && Boolean(item.due) && item.due <= today;
  return !item.done;
}

function dueState(dueDate, today) {
  if (!dueDate) return "";
  if (dueDate < today) return "is-overdue";
  if (dueDate === today) return "is-today";
  return "";
}

function formatDueShort(dueDate, today) {
  if (!dueDate) return "";
  if (dueDate === today) return "오늘";
  if (dueDate === localDay(1)) return "내일";
  return dueDate.slice(5);
}

function taskKey(item) {
  return `${item.row.path}::${item.index}`;
}

function sortTasks(items, sortMode, today) {
  return items.slice().sort((a, b) => {
    if (sortMode === "priority") {
      if (b.priorityRank !== a.priorityRank) return b.priorityRank - a.priorityRank;
      const ad = a.due || "9999-99-99";
      const bd = b.due || "9999-99-99";
      if (ad !== bd) return ad.localeCompare(bd);
    } else if (sortMode === "due") {
      const ad = a.due || "9999-99-99";
      const bd = b.due || "9999-99-99";
      if (ad !== bd) return ad.localeCompare(bd);
      if (b.priorityRank !== a.priorityRank) return b.priorityRank - a.priorityRank;
    } else if (sortMode === "updated") {
      const at = isTodayDaily(a.row, today) ? 1 : 0;
      const bt = isTodayDaily(b.row, today) ? 1 : 0;
      if (at !== bt) return bt - at;
      const au = a.row?.updated || "";
      const bu = b.row?.updated || "";
      if (au !== bu) return bu.localeCompare(au);
    } else if (sortMode === "note") {
      const an = a.row?.title || a.row?.path || "";
      const bn = b.row?.title || b.row?.path || "";
      const cmp = an.localeCompare(bn, "ko");
      if (cmp !== 0) return cmp;
      return a.index - b.index;
    }
    if (a.row?.path !== b.row?.path) return (a.row?.path || "").localeCompare(b.row?.path || "");
    return a.index - b.index;
  });
}

function collectHomeTasks(rows, today, includeDone, maxNotes = 60) {
  const candidates = rows
    .filter(r => r && typeof r.body === "string" && (r.body.includes("[ ]") || (includeDone && /\[[xX]\]/.test(r.body))))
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
    const tasks = extractTasks(row.body, { includeDone });
    for (const t of tasks) {
      items.push({ ...t, row });
    }
  }
  return items;
}

function collectTagCounts(items) {
  const counts = new Map();
  for (const item of items) {
    for (const tag of item.tags || []) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"));
}

async function applyBatchOps(p, items, opBuilder) {
  const byPath = new Map();
  for (const item of items) {
    const path = item.row?.path;
    if (!path) continue;
    let list = byPath.get(path);
    if (!list) {
      list = [];
      byPath.set(path, list);
    }
    list.push(opBuilder(item));
  }
  let changedFiles = 0;
  let changedTasks = 0;
  const touched = [];
  for (const [path, ops] of byPath.entries()) {
    const file = p.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md") continue;
    let changed = false;
    await p.app.vault.process(file, raw => {
      const next = updateTasksInMarkdown(raw, ops);
      if (next == null) return raw;
      changed = true;
      return next;
    });
    if (changed) {
      changedFiles++;
      changedTasks += ops.length;
      touched.push(path);
      const refreshed = await p.store.read(file, false);
      if (refreshed) p.setRow(refreshed);
    }
  }
  if (changedFiles > 0) {
    p.redraw();
    for (const path of touched) p.docSheet?.refreshPath(path);
  }
  return { files: changedFiles, tasks: changedTasks };
}

function renderTaskComposer(parent, state, placeholder, onSubmit, onStateChange) {
  const bar = parent.createDiv("rs-tp-composer");
  const iconWrap = bar.createSpan({ cls: "rs-tp-composer-icon", attr: { "aria-hidden": "true" } });
  setIcon(iconWrap, "plus");
  const input = bar.createEl("input", {
    cls: "rs-tp-input",
    attr: { type: "text", placeholder, "aria-label": placeholder }
  });
  input.value = state.draft || "";
  input.oninput = () => { state.draft = input.value; };

  const prioBtn = bar.createEl("button", {
    cls: "rs-tp-chip rs-tp-prio-pick" + (state.priority !== "none" ? ` is-${state.priority}` : ""),
    attr: { type: "button", title: "우선순위 선택", "aria-label": "우선순위 선택" },
    text: priorityLabel(state.priority)
  });
  prioBtn.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    showPriorityMenu(prioBtn, state.priority, next => {
      state.priority = next;
      prioBtn.textContent = priorityLabel(next);
      prioBtn.className = "rs-tp-chip rs-tp-prio-pick" + (next !== "none" ? ` is-${next}` : "");
      onStateChange?.();
    });
  };

  const today = localDay();
  const dueBtn = bar.createEl("button", {
    cls: "rs-tp-chip rs-tp-due-pick" + (state.due ? " is-set" : ""),
    attr: { type: "button", title: "마감일 선택", "aria-label": "마감일 선택" },
    text: state.due ? formatDueShort(state.due, today) : "마감"
  });
  dueBtn.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    showDueMenu(dueBtn, state.due, next => {
      state.due = next;
      dueBtn.textContent = next ? formatDueShort(next, localDay()) : "마감";
      dueBtn.classList.toggle("is-set", Boolean(next));
      onStateChange?.();
    });
  };

  let busy = false;
  input.onkeydown = async e => {
    if (e.isComposing || e.keyCode === 229 || e.repeat) return;
    if (e.key === "Escape") {
      if (input.value) {
        input.value = "";
        state.draft = "";
      }
      return;
    }
    if (e.key !== "Enter" || busy) return;
    const text = input.value.trim();
    if (!text) return;
    e.preventDefault();
    e.stopPropagation();
    busy = true;
    input.disabled = true;
    try {
      await onSubmit(text, { priority: state.priority, due: state.due });
      state.draft = "";
      input.value = "";
    } catch (err) {
      new Notice(err?.message || "할 일을 추가하지 못했습니다.");
    } finally {
      busy = false;
      if (input.isConnected) {
        input.disabled = false;
        input.focus();
      }
    }
  };
  return { bar, input };
}

function renderTaskRow(list, item, opts) {
  const { today, batchMode, selected, onToggleSelect, onToggleDone, onChangePriority, onChangeDue, onPickTag, onOpenSource, showSource } = opts;
  const key = taskKey(item);
  const rowEl = list.createDiv("rs-tp-row" + (item.done ? " is-done" : "") + (batchMode && selected.has(key) ? " is-selected" : ""));
  rowEl.dataset.taskPath = item.row?.path || "";
  rowEl.dataset.taskIndex = String(item.index);

  const cb = rowEl.createEl("input", {
    cls: "rs-tp-check",
    attr: {
      type: "checkbox",
      "aria-label": batchMode ? `${item.displayText || item.cleanText} 선택` : (item.displayText || item.cleanText)
    }
  });
  cb.checked = batchMode ? selected.has(key) : item.done;
  cb.onchange = () => {
    if (batchMode) onToggleSelect(item, cb.checked);
    else void onToggleDone(item, cb.checked, cb);
  };

  if (item.priority !== "none") {
    const prioBtn = rowEl.createEl("button", {
      cls: `rs-tp-prio is-${item.priority}`,
      attr: { type: "button", title: "우선순위 변경", "aria-label": `우선순위: ${priorityLabel(item.priority)}` },
      text: priorityLabel(item.priority)
    });
    prioBtn.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      showPriorityMenu(prioBtn, item.priority, next => {
        if (next !== item.priority) void onChangePriority(item, next);
      });
    };
  }

  const labelWrap = rowEl.createDiv("rs-tp-body");
  const textBtn = labelWrap.createEl("button", {
    cls: "rs-tp-text",
    attr: { type: "button" },
    text: item.displayText || item.cleanText || item.rawText
  });
  textBtn.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    if (batchMode) {
      const next = !selected.has(key);
      cb.checked = next;
      onToggleSelect(item, next);
    } else if (onOpenSource) {
      onOpenSource(item.row);
    }
  };
  if (item.tags?.length) {
    for (const tag of item.tags) {
      const tagBtn = labelWrap.createEl("button", {
        cls: "rs-tp-inline-tag",
        attr: { type: "button", title: `#${tag} 필터` },
        text: `#${tag}`
      });
      tagBtn.onclick = e => {
        e.preventDefault();
        e.stopPropagation();
        onPickTag?.(tag);
      };
    }
  }

  const meta = rowEl.createDiv("rs-tp-meta");
  if (item.priority === "none") {
    const flagBtn = meta.createEl("button", {
      cls: "rs-tp-prio is-none",
      attr: { type: "button", title: "우선순위 지정", "aria-label": "우선순위 지정" }
    });
    const flagEl = flagBtn.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(flagEl, "flag");
    flagBtn.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      showPriorityMenu(flagBtn, item.priority, next => {
        if (next !== item.priority) void onChangePriority(item, next);
      });
    };
  }

  const dueBtn = meta.createEl("button", {
    cls: "rs-tp-due" + (item.due ? ` ${dueState(item.due, today)}` : " is-empty"),
    attr: { type: "button", title: item.due ? `마감일: ${item.due}` : "마감일 지정", "aria-label": item.due ? `마감일 ${item.due}` : "마감일 지정" }
  });
  if (item.due) {
    dueBtn.textContent = formatDueShort(item.due, today);
  } else {
    const calEl = dueBtn.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(calEl, "calendar");
  }
  dueBtn.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    showDueMenu(dueBtn, item.due, next => {
      if (next !== item.due) void onChangeDue(item, next);
    });
  };

  if (!item.due && (item.start || item.scheduled)) {
    const noteDate = item.scheduled || item.start;
    const prefix = item.scheduled ? "예정 " : "시작 ";
    meta.createSpan({
      cls: "rs-tp-date-note",
      text: prefix + noteDate.slice(5),
      attr: { title: prefix + noteDate }
    });
  }

  if (showSource && item.row) {
    const srcBtn = meta.createEl("button", {
      cls: "rs-tp-src",
      attr: { type: "button", title: item.row.path },
      text: item.row.title || "노트"
    });
    srcBtn.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      void onOpenSource?.(item.row);
    };
  }
}

function renderActiveFilterChips(parent, chips, onReset) {
  if (!chips.length) return;
  const bar = parent.createDiv("rs-tp-active-filters");
  for (const [label, clearFn] of chips) {
    const chip = bar.createEl("button", {
      cls: "rs-tp-filter-chip",
      attr: { type: "button", title: `${label} 해제` }
    });
    chip.createSpan({ text: label });
    const xEl = chip.createSpan({ cls: "rs-tp-filter-chip-x", attr: { "aria-hidden": "true" } });
    setIcon(xEl, "x");
    chip.onclick = () => clearFn();
  }
  const resetBtn = bar.createEl("button", {
    cls: "rs-tp-filter-reset",
    attr: { type: "button" },
    text: "초기화"
  });
  resetBtn.onclick = () => onReset();
}

function renderHomeTaskSection(lib, parent, p) {
  const rows = p.rows || [];
  const today = localDay();
  const weekAgo = localDay(-6);
  const weekAhead = localDay(7);
  if (!lib._taskFilter) lib._taskFilter = loadTaskFilter();
  if (lib._taskBatchMode === undefined) lib._taskBatchMode = false;
  if (!lib._taskSelected) lib._taskSelected = new Set();
  if (!lib._taskLimit) lib._taskLimit = 10;
  if (lib._taskQuery === undefined) lib._taskQuery = "";
  if (lib._taskSearchOpen === undefined) lib._taskSearchOpen = false;
  if (!lib._homeComposerState) lib._homeComposerState = { draft: lib._homeTaskDraft || "", priority: "none", due: "" };

  const filter = lib._taskFilter;
  const composerState = lib._homeComposerState;
  const rerender = () => {
    lib._homeTaskDraft = composerState.draft;
    lib.last = null;
    lib.draw();
  };

  const nowSec = parent.createEl("section", { cls: "rs-home-section rs-home-now rs-tp" });
  const nowHead = nowSec.createDiv("rs-home-sec-head");
  const nowTitleWrap = nowHead.createDiv("rs-home-sec-title");
  nowTitleWrap.createEl("h3", { text: "지금 할 일" });

  const needDone = filter.status === "all" || filter.status === "done";
  const allCollected = collectHomeTasks(rows, today, needDone, 60);
  const tagCounts = collectTagCounts(allCollected);
  if (filter.tag && !tagCounts.some(([t]) => t === filter.tag)) filter.tag = "";

  const queryNorm = (lib._taskQuery || "").trim().toLowerCase();
  const filtered = sortTasks(
    allCollected.filter(item => {
      if (!matchesStatusFilter(item, filter.status, today)) return false;
      if (!matchesPriorityFilter(item, filter.priority)) return false;
      if (filter.scope === "today") {
        if (!isTodayDaily(item.row, today) && item.due !== today) return false;
      } else if (filter.scope === "week") {
        const rday = rowDayOf(item.row);
        const inNoteWeek = rday && rday >= weekAgo && rday <= today;
        const inDueWeek = item.due && item.due >= weekAgo && item.due <= weekAhead;
        if (!inNoteWeek && !inDueWeek) return false;
      } else if (filter.scope === "daily") {
        if (item.row?.type !== "daily-log") return false;
      }
      if (filter.tag && !(item.tags || []).includes(filter.tag)) return false;
      if (queryNorm) {
        const hay = `${item.cleanText} ${item.row?.title || ""}`.toLowerCase();
        if (!hay.includes(queryNorm)) return false;
      }
      return true;
    }),
    filter.sort,
    today
  );

  const visibleKeys = new Set(filtered.map(taskKey));
  for (const k of [...lib._taskSelected]) {
    if (!visibleKeys.has(k)) lib._taskSelected.delete(k);
  }

  if (filtered.length) {
    nowTitleWrap.createSpan({ cls: "rs-home-count", text: String(filtered.length) });
  }

  const nowLinks = nowHead.createDiv("rs-home-sec-links");
  const dueReviews = rows
    .filter(r => due(r, today))
    .sort((a, b) => (a.review || "").localeCompare(b.review || ""));

  if ((allCollected.length || lib._taskBatchMode) && !lib._taskBatchMode) {
    const batchBtn = nowLinks.createEl("button", {
      cls: "rs-home-link",
      attr: { type: "button" },
      text: "일괄 선택"
    });
    batchBtn.onclick = () => {
      lib._taskBatchMode = true;
      rerender();
    };
  }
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

  // Filter strip (Zero native <select> — 100% themed Obsidian Menus)
  const filterStrip = nowSec.createDiv("rs-tp-filters");
  for (const [id, label] of SCOPE_OPTIONS) {
    const pill = filterStrip.createEl("button", {
      cls: "rs-tp-pill",
      attr: { type: "button", "aria-pressed": String(filter.scope === id) },
      text: label
    });
    pill.onclick = () => {
      filter.scope = id;
      lib._taskLimit = 10;
      saveTaskFilter(filter);
      rerender();
    };
  }

  const rightFilters = filterStrip.createDiv("rs-tp-filters-right");

  const prioOpt = PRIORITY_FILTER_OPTIONS.find(([id]) => id === filter.priority) || PRIORITY_FILTER_OPTIONS[0];
  createMenuButton(
    rightFilters,
    prioOpt[2],
    filter.priority !== "all",
    anchor => showChoiceMenu(
      anchor,
      PRIORITY_FILTER_OPTIONS.map(([id, title]) => [id, title]),
      filter.priority,
      next => {
        filter.priority = next;
        lib._taskLimit = 10;
        saveTaskFilter(filter);
        rerender();
      }
    ),
    "우선순위 필터"
  );

  if (tagCounts.length) {
    createMenuButton(
      rightFilters,
      filter.tag ? `#${filter.tag}` : "태그",
      Boolean(filter.tag),
      anchor => showChoiceMenu(
        anchor,
        [["", "모든 태그"], ...tagCounts.map(([tag, n]) => [tag, `#${tag} (${n})`])],
        filter.tag,
        next => {
          filter.tag = next;
          lib._taskLimit = 10;
          saveTaskFilter(filter);
          rerender();
        }
      ),
      "태그 필터"
    );
  }

  const statusOpt = STATUS_FILTER_OPTIONS.find(([id]) => id === filter.status) || STATUS_FILTER_OPTIONS[0];
  createMenuButton(
    rightFilters,
    statusOpt[2],
    filter.status !== "open",
    anchor => showChoiceMenu(
      anchor,
      STATUS_FILTER_OPTIONS.map(([id, title]) => [id, title]),
      filter.status,
      next => {
        filter.status = next;
        lib._taskLimit = 10;
        saveTaskFilter(filter);
        rerender();
      }
    ),
    "상태 필터"
  );

  const sortOpt = SORT_OPTIONS.find(([id]) => id === filter.sort) || SORT_OPTIONS[0];
  createMenuButton(
    rightFilters,
    sortOpt[1],
    false,
    anchor => showChoiceMenu(anchor, SORT_OPTIONS, filter.sort, next => {
      filter.sort = next;
      saveTaskFilter(filter);
      rerender();
    }),
    "할 일 정렬"
  );

  const searchToggle = rightFilters.createEl("button", {
    cls: "rs-tp-icon-btn" + (lib._taskSearchOpen || queryNorm ? " is-active" : ""),
    attr: { type: "button", title: "할 일 검색", "aria-label": "할 일 검색", "aria-pressed": String(Boolean(lib._taskSearchOpen)) }
  });
  setIcon(searchToggle.createSpan({ attr: { "aria-hidden": "true" } }), "search");
  searchToggle.onclick = () => {
    lib._taskSearchOpen = !lib._taskSearchOpen;
    if (!lib._taskSearchOpen) lib._taskQuery = "";
    rerender();
    if (lib._taskSearchOpen) {
      nowSec.querySelector(".rs-tp-search-input")?.focus();
    }
  };

  if (lib._taskSearchOpen || queryNorm) {
    const searchRow = nowSec.createDiv("rs-tp-search");
    setIcon(searchRow.createSpan({ cls: "rs-tp-search-icon", attr: { "aria-hidden": "true" } }), "search");
    const sInput = searchRow.createEl("input", {
      cls: "rs-tp-search-input",
      attr: { type: "search", placeholder: "할 일 내용 또는 노트 검색", "aria-label": "할 일 검색어" }
    });
    sInput.value = lib._taskQuery || "";
    sInput.oninput = () => {
      lib._taskQuery = sInput.value;
      const pos = sInput.selectionStart;
      rerender();
      const nextInput = parent.querySelector(".rs-tp-search-input");
      if (nextInput) {
        nextInput.focus({ preventScroll: true });
        try { if (pos != null) nextInput.setSelectionRange(pos, pos); } catch {}
      }
    };
    sInput.onkeydown = e => {
      if (e.key === "Escape") {
        lib._taskQuery = "";
        lib._taskSearchOpen = false;
        rerender();
      }
    };
    if (lib._taskQuery) {
      const clearBtn = searchRow.createEl("button", {
        cls: "rs-tp-search-clear",
        attr: { type: "button", "aria-label": "검색어 지우기" }
      });
      setIcon(clearBtn, "x");
      clearBtn.onclick = () => {
        lib._taskQuery = "";
        rerender();
      };
    }
  }

  // Active filter chips
  const activeChips = [];
  if (filter.scope !== "all") {
    const lbl = SCOPE_OPTIONS.find(([id]) => id === filter.scope)?.[1] || filter.scope;
    activeChips.push([lbl, () => { filter.scope = "all"; saveTaskFilter(filter); rerender(); }]);
  }
  if (filter.priority !== "all") {
    activeChips.push([`우선순위: ${prioOpt[2]}`, () => { filter.priority = "all"; saveTaskFilter(filter); rerender(); }]);
  }
  if (filter.tag) {
    activeChips.push([`#${filter.tag}`, () => { filter.tag = ""; saveTaskFilter(filter); rerender(); }]);
  }
  if (filter.status !== "open") {
    activeChips.push([statusOpt[2], () => { filter.status = "open"; saveTaskFilter(filter); rerender(); }]);
  }
  if (queryNorm) {
    activeChips.push([`"${lib._taskQuery.trim()}"`, () => { lib._taskQuery = ""; rerender(); }]);
  }
  renderActiveFilterChips(nowSec, activeChips, () => {
    Object.assign(filter, DEFAULT_FILTER);
    lib._taskQuery = "";
    lib._taskSearchOpen = false;
    lib._taskLimit = 10;
    saveTaskFilter(filter);
    rerender();
  });

  // No-code composer
  renderTaskComposer(
    nowSec,
    composerState,
    "오늘 할 일 추가 후 Enter",
    async (text, meta) => {
      await p.openTodayDailyNote(text, { open: false, priority: meta.priority, due: meta.due });
      lib._homeTaskDraft = "";
      new Notice("오늘 일지에 할 일을 추가했습니다.");
    }
  );

  // Batch action bar
  const visibleSlice = filtered.slice(0, lib._taskLimit);
  if (lib._taskBatchMode) {
    const batchBar = nowSec.createDiv("rs-tp-batch");
    const selectedItems = filtered.filter(it => lib._taskSelected.has(taskKey(it)));
    const allVisSelected = visibleSlice.length > 0 && visibleSlice.every(it => lib._taskSelected.has(taskKey(it)));

    const selAllBtn = batchBar.createEl("button", {
      cls: "rs-tp-batch-btn",
      attr: { type: "button" },
      text: allVisSelected ? "선택 해제" : "전체 선택"
    });
    selAllBtn.onclick = () => {
      if (allVisSelected) {
        for (const it of visibleSlice) lib._taskSelected.delete(taskKey(it));
      } else {
        for (const it of visibleSlice) lib._taskSelected.add(taskKey(it));
      }
      rerender();
    };
    batchBar.createSpan({ cls: "rs-tp-batch-count", text: `${selectedItems.length}개 선택` });

    const doneBtn = batchBar.createEl("button", {
      cls: "rs-tp-batch-btn is-primary",
      attr: { type: "button" },
      text: "일괄 완료"
    });
    doneBtn.disabled = !selectedItems.length;
    doneBtn.onclick = async () => {
      const res = await applyBatchOps(p, selectedItems, it => ({ index: it.index, checked: true }));
      lib._taskSelected.clear();
      lib._taskBatchMode = false;
      new Notice(`${res.tasks}개 할 일을 완료 처리했습니다.`);
      rerender();
    };

    if (selectedItems.some(it => it.done)) {
      const undoBtn = batchBar.createEl("button", {
        cls: "rs-tp-batch-btn",
        attr: { type: "button" },
        text: "미완료로"
      });
      undoBtn.onclick = async () => {
        const res = await applyBatchOps(p, selectedItems, it => ({ index: it.index, checked: false }));
        lib._taskSelected.clear();
        lib._taskBatchMode = false;
        new Notice(`${res.tasks}개 할 일을 미완료로 바꿨습니다.`);
        rerender();
      };
    }

    const prioAllBtn = createMenuButton(batchBar, "우선순위", false, anchor => {
      if (!selectedItems.length) return;
      showPriorityMenu(anchor, "none", async prio => {
        const res = await applyBatchOps(p, selectedItems, it => ({ index: it.index, priority: prio }));
        lib._taskSelected.clear();
        lib._taskBatchMode = false;
        new Notice(`${res.tasks}개 할 일 우선순위를 변경했습니다.`);
        rerender();
      });
    }, "일괄 우선순위 변경");
    prioAllBtn.disabled = !selectedItems.length;

    const nonToday = selectedItems.filter(it => !isTodayDaily(it.row, today));
    if (nonToday.length) {
      const moveBtn = batchBar.createEl("button", {
        cls: "rs-tp-batch-btn",
        attr: { type: "button" },
        text: "오늘로 가져오기"
      });
      moveBtn.onclick = async () => {
        try {
          const target = await p.openTodayDailyNote("", { open: false });
          if (!target) return;
          const file = p.app.vault.getAbstractFileByPath(target.path);
          if (!file) return;
          const payloads = nonToday.map(it => ({ text: it.cleanText || it.rawText, priority: it.priority, due: it.due }));
          let addedCount = 0;
          await p.app.vault.process(file, raw => {
            const m = /^(\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))/.exec(raw);
            const prefix = m ? m[1] : "";
            const body = m ? raw.slice(m[1].length) : raw;
            const before = extractTasks(body, { includeDone: true }).length;
            const nextBody = appendTasksToBody(body, payloads, { dedupe: true });
            const after = extractTasks(nextBody, { includeDone: true }).length;
            addedCount = Math.max(0, after - before);
            return prefix + nextBody;
          });
          const refreshed = await p.store.read(file, false);
          if (refreshed) p.setRow(refreshed);
          p.redraw();
          p.docSheet?.refreshPath(file.path);
          lib._taskSelected.clear();
          lib._taskBatchMode = false;
          new Notice(addedCount ? `오늘 일지로 ${addedCount}개 할 일을 가져왔습니다.` : "이미 오늘 일지에 있는 할 일입니다.");
          rerender();
        } catch (err) {
          new Notice(err?.message || "오늘 일지로 가져오지 못했습니다.");
        }
      };
    }

    const closeBtn = batchBar.createEl("button", {
      cls: "rs-tp-batch-btn",
      attr: { type: "button" },
      text: "닫기"
    });
    closeBtn.onclick = () => {
      lib._taskSelected.clear();
      lib._taskBatchMode = false;
      rerender();
    };
  }

  // Task rows
  if (visibleSlice.length) {
    const list = nowSec.createDiv("rs-tp-list" + (lib._taskBatchMode ? " is-batch" : ""));
    for (const item of visibleSlice) {
      renderTaskRow(list, item, {
        today,
        batchMode: lib._taskBatchMode,
        selected: lib._taskSelected,
        showSource: true,
        onPickTag: tag => {
          filter.tag = filter.tag === tag ? "" : tag;
          lib._taskLimit = 10;
          saveTaskFilter(filter);
          rerender();
        },
        onToggleSelect: (it, checked) => {
          const k = taskKey(it);
          if (checked) lib._taskSelected.add(k);
          else lib._taskSelected.delete(k);
          rerender();
        },
        onToggleDone: async (it, checked, cb) => {
          cb.disabled = true;
          try {
            await applyBatchOps(p, [it], x => ({ index: x.index, checked }));
          } catch (err) {
            cb.checked = !checked;
            new Notice(err?.message || "할 일을 갱신하지 못했습니다.");
          } finally {
            if (cb.isConnected) cb.disabled = false;
          }
        },
        onChangePriority: async (it, priority) => {
          try {
            await applyBatchOps(p, [it], x => ({ index: x.index, priority }));
          } catch (err) {
            new Notice(err?.message || "우선순위를 변경하지 못했습니다.");
          }
        },
        onChangeDue: async (it, nextDue) => {
          try {
            await applyBatchOps(p, [it], x => ({ index: x.index, due: nextDue }));
          } catch (err) {
            new Notice(err?.message || "마감일을 변경하지 못했습니다.");
          }
        },
        onOpenSource: row => { void p.openNote(row.path); }
      });
    }
    if (filtered.length > lib._taskLimit) {
      const moreBtn = nowSec.createEl("button", {
        cls: "rs-tp-more",
        attr: { type: "button" },
        text: `더 보기 (+${filtered.length - lib._taskLimit})`
      });
      moreBtn.onclick = () => {
        lib._taskLimit += 15;
        rerender();
      };
    }
  } else {
    const emptyMsg = activeChips.length === 0
      ? "남은 할 일이 없습니다."
      : "조건에 맞는 할 일이 없습니다.";
    nowSec.createDiv({ cls: "rs-home-quiet", text: emptyMsg });
  }

  // Due reviews strip
  if (dueReviews.length) {
    const revWrap = nowSec.createDiv("rs-home-reviews" + (dueReviews.length === 1 ? " is-single" : ""));
    revWrap.createDiv({ cls: "rs-home-subhead", text: `복습 예정 (${dueReviews.length})` });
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
      const openBtn = actions.createEl("button", { cls: "rs-home-mini", attr: { type: "button" }, text: "열기" });
      openBtn.onclick = () => { void p.openNote(row.path); };
      const snoozeBtn = actions.createEl("button", { cls: "rs-home-mini", attr: { type: "button" }, text: "1주 미루기" });
      snoozeBtn.onclick = async () => {
        try { await p.write({ ...row, review: localDay(7) }, false); }
        catch (err) { new Notice(err?.message || "복습일을 변경하지 못했습니다."); }
      };
      const doneBtn = actions.createEl("button", { cls: "rs-home-mini is-done", attr: { type: "button" }, text: "완료" });
      doneBtn.onclick = async () => {
        try { await p.write({ ...row, review: "" }, false); }
        catch (err) { new Notice(err?.message || "복습을 완료 처리하지 못했습니다."); }
      };
    }
  }
}

function findCarryoverInfo(p, currentRow) {
  if (!currentRow || currentRow.type !== "daily-log") {
    return { source: null, tasks: [], allOpenKeys: [] };
  }
  const curDay = currentRow.fields?.day || (currentRow.title || "").trim() || localDay();
  const earlier = (p.rows || [])
    .filter(r => r && r.type === "daily-log" && r.path !== currentRow.path)
    .map(r => ({ row: r, day: r.fields?.day || (r.title || "").trim() || "" }))
    .filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.day) && x.day < curDay)
    .sort((a, b) =>
      b.day.localeCompare(a.day)
      || String(b.row.updated || "").localeCompare(String(a.row.updated || ""))
      || String(a.row.path || "").localeCompare(String(b.row.path || ""))
    );
  const latest = earlier[0];
  if (!latest) {
    return { source: null, tasks: [], allOpenKeys: [] };
  }
  const rawOpen = extractTasks(latest.row.body || "", { includeDone: false });
  const uniqueOpen = [];
  const openKeySet = new Set();
  for (const t of rawOpen) {
    const k = normalizeKey(t.rawText);
    if (!k || openKeySet.has(k)) continue;
    openKeySet.add(k);
    uniqueOpen.push(t);
  }
  const allOpenKeys = [...openKeySet];
  const map = readCarryoverMap();
  const saved = map[currentRow.path];
  const savedApplies = Boolean(
    saved
    && saved.sourcePath === latest.row.path
    && saved.sourceDay === latest.day
    && Array.isArray(saved.keys)
  );
  let pruned = [];
  if (savedApplies) {
    pruned = saved.keys.filter(k => openKeySet.has(k));
    if (pruned.length !== saved.keys.length) {
      map[currentRow.path] = { ...saved, keys: pruned, at: Date.now() };
      writeCarryoverMap(map);
    }
  }
  if (!uniqueOpen.length) {
    return { source: latest, tasks: [], allOpenKeys: [] };
  }
  const importedSet = new Set(savedApplies ? pruned : []);
  const existingKeys = new Set(
    extractTasks(currentRow.body || "", { includeDone: true })
      .map(t => normalizeKey(t.rawText))
      .filter(Boolean)
  );
  const missing = uniqueOpen.filter(t => {
    const k = normalizeKey(t.rawText);
    return k && !existingKeys.has(k) && !importedSet.has(k);
  });
  return { source: latest, tasks: missing, allOpenKeys };
}

function findCarryoverTasks(p, currentRow) {
  return findCarryoverInfo(p, currentRow).tasks;
}

function carryoverSignature(p, currentRow) {
  const info = findCarryoverInfo(p, currentRow);
  return info.source
    ? `${info.source.row.path}|${info.source.day}|${info.tasks.map(t => normalizeKey(t.rawText)).join("\n")}`
    : "";
}

function createNoteTaskSection(parent, ctx) {
  const { p, type, getRow, mutateFile } = ctx;
  const isDaily = type?.id === "daily-log";
  let isOpen = ctx.defaultOpen !== undefined ? Boolean(ctx.defaultOpen) : false;
  let filterMode = "open"; // "open" | "all" | "done"
  let prioFilter = "all";
  let tagFilter = "";
  let sortMode = "priority"; // "priority" | "original"
  let batchMode = false;
  const selected = new Set();
  const composerState = { draft: "", priority: "none", due: "" };

  const el = parent.createDiv("rs-tp rs-doc-task-panel");

  const render = (rowOverride) => {
    const row = rowOverride || getRow();
    const today = localDay();
    const body = typeof row?.body === "string" ? row.body : "";
    const allTasks = extractTasks(body, { includeDone: true });
    const tagCounts = collectTagCounts(allTasks);
    if (tagFilter && !tagCounts.some(([t]) => t === tagFilter)) tagFilter = "";

    const hasNoise = detectLegacyTemplateNoise(row?.raw || body).hasNoise;
    const shouldShow = isOpen && (isDaily || allTasks.length > 0 || hasNoise);
    el.hidden = !shouldShow;
    if (!shouldShow) return;

    const wasInputFocused = el.contains(el.ownerDocument?.activeElement)
      && el.ownerDocument?.activeElement?.classList?.contains("rs-tp-input");
    el.empty();

    const header = el.createDiv("rs-tp-head");
    const leftTools = header.createDiv("rs-tp-pills");
    for (const [id, label] of [["open", "미완료"], ["all", "전체"], ["priority", "중요만"]]) {
      const isPressed = id === "priority" ? prioFilter === "high+" : (filterMode === id && prioFilter === "all");
      const btn = leftTools.createEl("button", {
        cls: "rs-tp-pill",
        attr: { type: "button", "aria-pressed": String(isPressed) },
        text: label
      });
      btn.onclick = () => {
        if (id === "priority") {
          filterMode = "open";
          prioFilter = prioFilter === "high+" ? "all" : "high+";
        } else {
          filterMode = id;
          prioFilter = "all";
        }
        render();
      };
    }

    const rightTools = header.createDiv("rs-tp-head-right");
    const pOpt = PRIORITY_FILTER_OPTIONS.find(([id]) => id === prioFilter) || PRIORITY_FILTER_OPTIONS[0];
    createMenuButton(
      rightTools,
      pOpt[2],
      prioFilter !== "all",
      anchor => showChoiceMenu(
        anchor,
        PRIORITY_FILTER_OPTIONS.map(([id, title]) => [id, title]),
        prioFilter,
        next => { prioFilter = next; render(); }
      ),
      "우선순위 필터"
    );

    if (tagCounts.length) {
      createMenuButton(
        rightTools,
        tagFilter ? `#${tagFilter}` : "태그",
        Boolean(tagFilter),
        anchor => showChoiceMenu(
          anchor,
          [["", "모든 태그"], ...tagCounts.map(([tag, n]) => [tag, `#${tag} (${n})`])],
          tagFilter,
          next => { tagFilter = next; render(); }
        ),
        "태그 필터"
      );
    }

    createMenuButton(
      rightTools,
      sortMode === "priority" ? "우선순위순" : "원본순",
      false,
      anchor => showChoiceMenu(
        anchor,
        [["priority", "우선순위순"], ["original", "원본순"]],
        sortMode,
        next => { sortMode = next; render(); }
      ),
      "할 일 정렬"
    );

    if ((allTasks.length || batchMode) && !batchMode) {
      const batchBtn = rightTools.createEl("button", {
        cls: "rs-tp-util",
        attr: { type: "button" },
        text: "일괄"
      });
      batchBtn.onclick = () => {
        batchMode = true;
        render();
      };
    }

    const carryInfo = isDaily ? findCarryoverInfo(p, row) : { source: null, tasks: [], allOpenKeys: [] };
    const carryover = carryInfo.tasks;
    if (carryover.length || hasNoise) {
      const ctxBar = el.createDiv("rs-tp-ctx-actions");
      if (carryover.length) {
        const carryBtn = ctxBar.createEl("button", {
          cls: "rs-tp-ctx-btn",
          attr: { type: "button", title: "최근 일지의 미완료 할 일 가져오기" },
          text: `최근 미완료 가져오기 (${carryover.length})`
        });
        carryBtn.onclick = async () => {
          try {
            const payloads = carryover.map(t => ({ text: t.cleanText || t.rawText, priority: t.priority, due: t.due }));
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
              markCarryoverImported(row.path, carryInfo.source.row.path, carryInfo.source.day, carryInfo.allOpenKeys);
            }
            p.docSheet?.refreshCarryover?.();
            new Notice(added ? `최근 일지의 미완료 할 일 ${added}개를 가져왔습니다.` : "이미 모두 반영되어 있습니다.");
          } catch (err) {
            new Notice(err?.message || "할 일을 가져오지 못했습니다.");
          }
        };
      }
      if (hasNoise) {
        const cleanBtn = ctxBar.createEl("button", {
          cls: "rs-tp-ctx-btn is-clean",
          attr: { type: "button" },
          text: "템플릿 코드 정리"
        });
        cleanBtn.onclick = async () => {
          try {
            let cleaned = false;
            await mutateFile(raw => {
              const next = cleanLegacyTemplateNoise(raw);
              if (next === raw) return raw;
              cleaned = true;
              return next;
            });
            new Notice(cleaned ? "오래된 템플릿 코드를 정리했습니다." : "정리할 템플릿 코드가 없습니다.");
          } catch (err) {
            new Notice(err?.message || "템플릿 코드를 정리하지 못했습니다.");
          }
        };
      }
    }

    renderTaskComposer(
      el,
      composerState,
      "할 일 추가 후 Enter",
      async (text, meta) => {
        await mutateFile(raw => {
          const m = /^(\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))/.exec(raw);
          if (m) return m[1] + appendTaskToBody(raw.slice(m[1].length), text, meta);
          return appendTaskToBody(raw, text, meta);
        });
      }
    );

    const filtered = allTasks
      .filter(t => {
        if (filterMode === "open" && t.done) return false;
        if (!matchesPriorityFilter(t, prioFilter)) return false;
        if (tagFilter && !(t.tags || []).includes(tagFilter)) return false;
        return true;
      })
      .map(t => ({ ...t, row }));

    const sorted = sortMode === "priority"
      ? filtered.slice().sort((a, b) => {
          if (b.priorityRank !== a.priorityRank) return b.priorityRank - a.priorityRank;
          const ad = a.due || "9999-99-99";
          const bd = b.due || "9999-99-99";
          if (ad !== bd) return ad.localeCompare(bd);
          return a.index - b.index;
        })
      : filtered;

    const validKeys = new Set(sorted.map(taskKey));
    for (const k of [...selected]) {
      if (!validKeys.has(k)) selected.delete(k);
    }

    if (batchMode) {
      const batchBar = el.createDiv("rs-tp-batch");
      const selectedItems = sorted.filter(it => selected.has(taskKey(it)));
      const allSel = sorted.length > 0 && sorted.every(it => selected.has(taskKey(it)));

      const selAllBtn = batchBar.createEl("button", {
        cls: "rs-tp-batch-btn",
        attr: { type: "button" },
        text: allSel ? "선택 해제" : "전체 선택"
      });
      selAllBtn.onclick = () => {
        if (allSel) selected.clear();
        else for (const it of sorted) selected.add(taskKey(it));
        render();
      };
      batchBar.createSpan({ cls: "rs-tp-batch-count", text: `${selectedItems.length}개 선택` });

      const doneBtn = batchBar.createEl("button", {
        cls: "rs-tp-batch-btn is-primary",
        attr: { type: "button" },
        text: "일괄 완료"
      });
      doneBtn.disabled = !selectedItems.length;
      doneBtn.onclick = async () => {
        const ops = selectedItems.map(it => ({ index: it.index, checked: true }));
        selected.clear();
        batchMode = false;
        await mutateFile(raw => updateTasksInMarkdown(raw, ops) ?? raw);
        new Notice(`${ops.length}개 할 일을 완료 처리했습니다.`);
      };

      if (selectedItems.some(it => it.done)) {
        const undoBtn = batchBar.createEl("button", {
          cls: "rs-tp-batch-btn",
          attr: { type: "button" },
          text: "미완료로"
        });
        undoBtn.onclick = async () => {
          const ops = selectedItems.map(it => ({ index: it.index, checked: false }));
          selected.clear();
          batchMode = false;
          await mutateFile(raw => updateTasksInMarkdown(raw, ops) ?? raw);
        };
      }

      const prioBtn = createMenuButton(batchBar, "우선순위", false, anchor => {
        if (!selectedItems.length) return;
        showPriorityMenu(anchor, "none", async priority => {
          const ops = selectedItems.map(it => ({ index: it.index, priority }));
          selected.clear();
          batchMode = false;
          await mutateFile(raw => updateTasksInMarkdown(raw, ops) ?? raw);
        });
      }, "일괄 우선순위 변경");
      prioBtn.disabled = !selectedItems.length;

      const closeBtn = batchBar.createEl("button", {
        cls: "rs-tp-batch-btn",
        attr: { type: "button" },
        text: "닫기"
      });
      closeBtn.onclick = () => {
        selected.clear();
        batchMode = false;
        render();
      };
    }

    if (sorted.length) {
      const list = el.createDiv("rs-tp-list" + (batchMode ? " is-batch" : ""));
      for (const item of sorted) {
        renderTaskRow(list, item, {
          today,
          batchMode,
          selected,
          showSource: false,
          onPickTag: tag => {
            tagFilter = tagFilter === tag ? "" : tag;
            render();
          },
          onToggleSelect: (it, checked) => {
            const k = taskKey(it);
            if (checked) selected.add(k);
            else selected.delete(k);
            render();
          },
          onToggleDone: async (it, checked, cb) => {
            cb.disabled = true;
            try {
              await mutateFile(raw => updateTasksInMarkdown(raw, [{ index: it.index, checked }]) ?? raw);
            } catch (err) {
              cb.checked = !checked;
              new Notice(err?.message || "할 일을 갱신하지 못했습니다.");
            } finally {
              if (cb.isConnected) cb.disabled = false;
            }
          },
          onChangePriority: async (it, priority) => {
            await mutateFile(raw => updateTasksInMarkdown(raw, [{ index: it.index, priority }]) ?? raw);
          },
          onChangeDue: async (it, nextDue) => {
            await mutateFile(raw => updateTasksInMarkdown(raw, [{ index: it.index, due: nextDue }]) ?? raw);
          }
        });
      }
    } else if (isDaily) {
      el.createDiv({ cls: "rs-tp-empty", text: filterMode === "open" ? "남은 할 일이 없습니다." : "표시할 할 일이 없습니다." });
    }

    if (wasInputFocused) {
      el.querySelector(".rs-tp-input")?.focus({ preventScroll: true });
    }
  };

  render();

  return {
    el,
    update: row => render(row),
    toggleOpen: () => {
      isOpen = !isOpen;
      render();
      return isOpen;
    },
    isOpen: () => isOpen
  };
}

module.exports = {
  renderHomeTaskSection,
  createNoteTaskSection,
  findCarryoverTasks,
  findCarryoverInfo,
  markCarryoverImported,
  carryoverSignature,
  resetCarryoverStore
};
