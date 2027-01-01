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
const DEFAULT_FILTER = { scope: "all", showDone: false, sort: "priority", tag: "" };

function isTodayDaily(row, today) {
  if (!row || row.type !== "daily-log") return false;
  return row.fields?.day === today || (row.title || "").trim() === today;
}

function loadTaskFilter() {
  try {
    const raw = window.localStorage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FILTER };
    const parsed = JSON.parse(raw);
    return {
      scope: ["all", "today", "daily", "priority"].includes(parsed?.scope) ? parsed.scope : "all",
      showDone: Boolean(parsed?.showDone),
      sort: ["priority", "updated", "due"].includes(parsed?.sort) ? parsed.sort : "priority",
      tag: typeof parsed?.tag === "string" ? parsed.tag : ""
    };
  } catch {
    return { ...DEFAULT_FILTER };
  }
}

function saveTaskFilter(filter) {
  try {
    window.localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify({
      scope: filter.scope,
      showDone: Boolean(filter.showDone),
      sort: filter.sort,
      tag: filter.tag || ""
    }));
  } catch { /* Device storage optional. */ }
}

function normalizeKey(text) {
  return parseTaskLineMeta(text).cleanText.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

function priorityLabel(id) {
  return PRIORITY_MAP.get(id)?.label || "일반";
}

function showPriorityMenu(anchor, currentId, onPick) {
  const menu = new Menu();
  for (const level of PRIORITY_LEVELS) {
    const title = level.emoji ? `${level.emoji} ${level.label}` : level.label;
    menu.addItem(item => {
      item.setTitle(title);
      if (level.id === currentId) item.setIcon("check");
      item.onClick(() => onPick(level.id));
    });
  }
  const rect = anchor?.getBoundingClientRect?.();
  if (rect) menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  else menu.showAtMouseEvent(anchor);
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
      if (currentDue === day) item.setIcon("check");
      item.onClick(() => onPick(day));
    });
  }
  if (currentDue) {
    menu.addSeparator();
    menu.addItem(item => {
      item.setIcon("x").setTitle("마감일 해제").onClick(() => onPick(""));
    });
  }
  const rect = anchor?.getBoundingClientRect?.();
  if (rect) menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  else menu.showAtMouseEvent(anchor);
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
  const { today, batchMode, selected, onToggleSelect, onToggleDone, onChangePriority, onChangeDue, onOpenSource, showSource } = opts;
  const key = taskKey(item);
  const rowEl = list.createDiv("rs-tp-row" + (item.done ? " is-done" : "") + (batchMode && selected.has(key) ? " is-selected" : ""));
  rowEl.dataset.taskPath = item.row?.path || "";
  rowEl.dataset.taskIndex = String(item.index);

  const cb = rowEl.createEl("input", {
    cls: "rs-tp-check",
    attr: {
      type: "checkbox",
      "aria-label": batchMode ? `${item.cleanText} 선택` : item.cleanText
    }
  });
  cb.checked = batchMode ? selected.has(key) : item.done;
  cb.onchange = () => {
    if (batchMode) onToggleSelect(item, cb.checked);
    else void onToggleDone(item, cb.checked, cb);
  };

  const prioBtn = rowEl.createEl("button", {
    cls: "rs-tp-prio" + (item.priority !== "none" ? ` is-${item.priority}` : " is-none"),
    attr: { type: "button", title: "우선순위 변경", "aria-label": `우선순위: ${priorityLabel(item.priority)}` }
  });
  if (item.priority !== "none") {
    prioBtn.textContent = priorityLabel(item.priority);
  } else {
    const flagEl = prioBtn.createSpan({ attr: { "aria-hidden": "true" } });
    setIcon(flagEl, "flag");
  }
  prioBtn.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    showPriorityMenu(prioBtn, item.priority, next => {
      if (next !== item.priority) void onChangePriority(item, next);
    });
  };

  const textBtn = rowEl.createEl("button", {
    cls: "rs-tp-text",
    attr: { type: "button" },
    text: item.cleanText || item.rawText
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

  const meta = rowEl.createDiv("rs-tp-meta");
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

function renderHomeTaskSection(lib, parent, p) {
  const rows = p.rows || [];
  const today = localDay();
  if (!lib._taskFilter) lib._taskFilter = loadTaskFilter();
  if (lib._taskBatchMode === undefined) lib._taskBatchMode = false;
  if (!lib._taskSelected) lib._taskSelected = new Set();
  if (!lib._taskLimit) lib._taskLimit = 10;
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

  const allCollected = collectHomeTasks(rows, today, filter.showDone, 60);
  const allTags = [...new Set(allCollected.flatMap(t => t.tags || []))].sort((a, b) => a.localeCompare(b, "ko"));
  if (filter.tag && !allTags.includes(filter.tag)) filter.tag = "";

  const filtered = sortTasks(
    allCollected.filter(item => {
      if (filter.scope === "today") {
        if (!isTodayDaily(item.row, today) && item.due !== today) return false;
      } else if (filter.scope === "daily") {
        if (item.row?.type !== "daily-log") return false;
      } else if (filter.scope === "priority") {
        if (item.priorityRank <= 2) return false;
      }
      if (filter.tag && !(item.tags || []).includes(filter.tag)) return false;
      return true;
    }),
    filter.sort,
    today
  );

  // Drop stale selection keys that are no longer visible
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

  if (allCollected.length || lib._taskBatchMode) {
    const batchBtn = nowLinks.createEl("button", {
      cls: "rs-home-link" + (lib._taskBatchMode ? " is-active" : ""),
      attr: { type: "button", "aria-pressed": String(Boolean(lib._taskBatchMode)) },
      text: lib._taskBatchMode ? "선택 닫기" : "일괄 선택"
    });
    batchBtn.onclick = () => {
      lib._taskBatchMode = !lib._taskBatchMode;
      if (!lib._taskBatchMode) lib._taskSelected.clear();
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

  // Filter strip
  const filterStrip = nowSec.createDiv("rs-tp-filters");
  const scopes = [
    ["all", "전체"],
    ["today", "오늘"],
    ["daily", "일일 노트"],
    ["priority", "중요만"]
  ];
  for (const [id, label] of scopes) {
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
  const donePill = filterStrip.createEl("button", {
    cls: "rs-tp-pill",
    attr: { type: "button", "aria-pressed": String(Boolean(filter.showDone)) },
    text: "완료 포함"
  });
  donePill.onclick = () => {
    filter.showDone = !filter.showDone;
    saveTaskFilter(filter);
    rerender();
  };

  const rightFilters = filterStrip.createDiv("rs-tp-filters-right");
  if (allTags.length) {
    const tagSel = rightFilters.createEl("select", {
      cls: "rs-tp-select",
      attr: { "aria-label": "태그 필터" }
    });
    tagSel.createEl("option", { value: "", text: "모든 태그" });
    for (const t of allTags) tagSel.createEl("option", { value: t, text: `#${t}` });
    tagSel.value = filter.tag;
    tagSel.onchange = () => {
      filter.tag = tagSel.value;
      saveTaskFilter(filter);
      rerender();
    };
  }
  const sortSel = rightFilters.createEl("select", {
    cls: "rs-tp-select",
    attr: { "aria-label": "할 일 정렬" }
  });
  for (const [val, label] of [["priority", "우선순위순"], ["updated", "최신순"], ["due", "마감일순"]]) {
    sortSel.createEl("option", { value: val, text: label });
  }
  sortSel.value = filter.sort;
  sortSel.onchange = () => {
    filter.sort = sortSel.value;
    saveTaskFilter(filter);
    rerender();
  };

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

    const prioAllBtn = batchBar.createEl("button", {
      cls: "rs-tp-batch-btn",
      attr: { type: "button" },
      text: "우선순위 ▾"
    });
    prioAllBtn.disabled = !selectedItems.length;
    prioAllBtn.onclick = () => {
      showPriorityMenu(prioAllBtn, "none", async prio => {
        const res = await applyBatchOps(p, selectedItems, it => ({ index: it.index, priority: prio }));
        lib._taskSelected.clear();
        lib._taskBatchMode = false;
        new Notice(`${res.tasks}개 할 일 우선순위를 변경했습니다.`);
        rerender();
      });
    };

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
    const list = nowSec.createDiv("rs-tp-list");
    for (const item of visibleSlice) {
      renderTaskRow(list, item, {
        today,
        batchMode: lib._taskBatchMode,
        selected: lib._taskSelected,
        showSource: true,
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
    const emptyMsg = filter.scope === "all" && !filter.tag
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

function findCarryoverTasks(p, currentRow) {
  if (!currentRow || currentRow.type !== "daily-log") return [];
  const curDay = currentRow.fields?.day || (currentRow.title || "").trim() || localDay();
  const existingKeys = new Set(
    extractTasks(currentRow.body || "", { includeDone: true }).map(t => normalizeKey(t.rawText))
  );
  const earlier = (p.rows || [])
    .filter(r => r && r.type === "daily-log" && r.path !== currentRow.path)
    .map(r => ({ row: r, day: r.fields?.day || (r.title || "").trim() || "" }))
    .filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.day) && x.day < curDay)
    .sort((a, b) => b.day.localeCompare(a.day));
  for (const cand of earlier) {
    const open = extractTasks(cand.row.body || "", { includeDone: false });
    const missing = open.filter(t => {
      const k = normalizeKey(t.rawText);
      return k && !existingKeys.has(k);
    });
    if (missing.length) return missing;
  }
  return [];
}

function createNoteTaskSection(parent, ctx) {
  const { p, type, getRow, mutateFile } = ctx;
  const isDaily = type?.id === "daily-log";
  let isOpen = isDaily;
  let filterMode = "open"; // "open" | "all" | "priority"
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
      const btn = leftTools.createEl("button", {
        cls: "rs-tp-pill",
        attr: { type: "button", "aria-pressed": String(filterMode === id) },
        text: label
      });
      btn.onclick = () => {
        filterMode = id;
        render();
      };
    }

    const rightTools = header.createDiv("rs-tp-head-right");
    const sortBtn = rightTools.createEl("button", {
      cls: "rs-tp-util",
      attr: { type: "button" },
      text: sortMode === "priority" ? "우선순위순" : "원본순"
    });
    sortBtn.onclick = () => {
      sortMode = sortMode === "priority" ? "original" : "priority";
      render();
    };
    if (allTasks.length || batchMode) {
      const batchBtn = rightTools.createEl("button", {
        cls: "rs-tp-util" + (batchMode ? " is-active" : ""),
        attr: { type: "button", "aria-pressed": String(batchMode) },
        text: batchMode ? "선택 닫기" : "일괄"
      });
      batchBtn.onclick = () => {
        batchMode = !batchMode;
        if (!batchMode) selected.clear();
        render();
      };
    }

    const carryover = isDaily ? findCarryoverTasks(p, row) : [];
    if (carryover.length || hasNoise) {
      const ctxBar = el.createDiv("rs-tp-ctx-actions");
      if (carryover.length) {
        const carryBtn = ctxBar.createEl("button", {
          cls: "rs-tp-ctx-btn",
          attr: { type: "button" },
          text: `어제 미완료 가져오기 (${carryover.length})`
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
            new Notice(added ? `이전 일지의 미완료 할 일 ${added}개를 가져왔습니다.` : "이미 모두 반영되어 있습니다.");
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
        if (filterMode === "open") return !t.done;
        if (filterMode === "priority") return !t.done && t.priorityRank > 2;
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

      const prioBtn = batchBar.createEl("button", {
        cls: "rs-tp-batch-btn",
        attr: { type: "button" },
        text: "우선순위 ▾"
      });
      prioBtn.disabled = !selectedItems.length;
      prioBtn.onclick = () => {
        showPriorityMenu(prioBtn, "none", async priority => {
          const ops = selectedItems.map(it => ({ index: it.index, priority }));
          selected.clear();
          batchMode = false;
          await mutateFile(raw => updateTasksInMarkdown(raw, ops) ?? raw);
        });
      };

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
      const list = el.createDiv("rs-tp-list");
      for (const item of sorted) {
        renderTaskRow(list, item, {
          today,
          batchMode,
          selected,
          showSource: false,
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

module.exports = { renderHomeTaskSection, createNoteTaskSection };
