import { button, dropdown } from "./controls.mjs";
import { ItemView, Modal, Notice, setIcon } from "obsidian";
import { TIME_RANGE_CAPTURE_PATTERN } from "./config.mjs";
import { TaskIndex, sameTree } from "./task-index.mjs";
import { layoutDay, placeCard } from "./layout.mjs";
import { shiftDate, formatLocalDate, isValidPlannerDate, visibleTaskText } from "./tasks.mjs";
import { timeLabel, formatMinutes, formatTimeRange } from "./time.mjs";
import { blockedInsertion, isMarkdownFile, taskFile } from "./source.mjs";
import { PlannedTaskModal } from "./dialogs.mjs";
import { insertTaskLines } from "./lists.mjs";
import { TimelineTools } from "./timeline-tools.mjs";
import { PlannerHistory } from "./history.mjs";
import { dailyFolder, dailyDate, registerEntry } from "./entry.mjs";
import { timelineArea } from "./area-defaults.mjs";
import { repeatDay, weekday, weekdays } from "./repeats.mjs";
import { eventMenu, plannerMenu } from "./menus.mjs";
import { TaskInbox } from "./inbox.mjs";
import { addFinder, paintLoad } from "./availability.mjs";

export const VIEW = "daily-planner-custom-timeline";

export function registerPlanner(plugin, firstInstall) {
  plugin.plannerViews = new Set();
  plugin.history = new PlannerHistory(plugin);
  plugin.ownBlocks = new WeakMap();
  plugin.ownTimelines = new WeakMap();
  const indexListeners = new Set();
  plugin.subscribeTaskStats = fn => {
    indexListeners.add(fn);
    return () => indexListeners.delete(fn);
  };
  const notifyStats = () => {
    for (const fn of indexListeners) {
      try { fn(); } catch (e) { console.warn("Statistics refresh failed", e); }
    }
  };
  plugin.index = new TaskIndex(dates => {
    if (plugin.indexReady) notifyStats();
    if (plugin.indexReady && (!dates || dates.has(formatLocalDate(new Date())))) plugin.updateTimelineStatus?.();
    for (const view of plugin.plannerViews) {
      if (!dates || [...dates].some(date => view.showsDate(date))) view.requestRender();
      else if (dates.has(view.tools?.previewTime?.date) || dates.has(view.tools?.previewTime?.tomorrow)) view.tools.refreshConflict();
    }
  });
  plugin.index.onInboxChange = path => {
    if (plugin.indexReady) for (const view of plugin.plannerViews) view.inbox?.invalidate(true, path);
  };
  plugin.index.onCompletedChange = () => { if (plugin.indexReady) notifyStats(); };
  const { vault, workspace } = plugin.app;
  const index = plugin.index;
  let stopped = false;
  let started = false;
  const refresh = (file, initial = false) => {
    if (!isMarkdownFile(file)) return;
    const read = index.refresh(file, current => plugin.readPlannerText(current, initial));
    if (initial) return read;
    // An unchanged note finishes indexing without scheduling a timeline render.
    return read.then(() => {
      if (stopped || index.pending.size) return;
      notifyStats();
      for (const view of plugin.plannerViews) {
        const tools = view.tools;
        if (!view.pendingRender && tools?.previewTime && tools.incomplete) tools.refreshConflict();
        if (!view.pendingRender && tools?.target?.item.start === null && !tools.assign.hidden && tools.assign.disabled) {
          tools.updateSlot();
        }
      }
    });
  };
  plugin.startIndex = async () => {
    if (started || stopped) return;
    started = true;
    const files = vault.getMarkdownFiles();
    for (let i = 0; !stopped && i < files.length; i += 8) {
      await Promise.all(files.slice(i, i + 8)
        .filter(file => !index.byPath.has(file.path) && vault.getAbstractFileByPath(file.path) === file)
        .map(file => refresh(file, true)));
    }
    if (stopped) return;
    plugin.indexReady = true;
    notifyStats();
    plugin.updateTimelineStatus?.();
    for (const view of plugin.plannerViews) {
      view.requestRender();
      view.inbox?.invalidate();
    }
  };
  plugin.register(() => {
    stopped = true;
    indexListeners.clear();
    index.pending.clear();
  });
  for (const event of ["create", "modify"]) {
    plugin.registerEvent(vault.on(event, file => {
      if (started) refresh(file);
      if (event === "modify" && isMarkdownFile(file)) plugin.schedulePlannerTimelineRefresh();
    }));
  }
  plugin.registerEvent(vault.on("delete", file => index.remove(file.path)));
  plugin.registerEvent(vault.on("rename", (file, oldPath) => {
    index.remove(oldPath);
    if (started) refresh(file);
  }));
  plugin.registerEvent(workspace.on("editor-change", (editor, info) => {
    if (started && isMarkdownFile(info?.file)) index.update(info.file, editor.getValue());
    plugin.handleAutoConvert(editor);
    plugin.schedulePlannerTimelineRefresh({ skipCommand: true });
  }));
  workspace.onLayoutReady?.(plugin.startIndex);
  plugin.registerView(VIEW, leaf => new PlannerView(leaf, plugin));
  registerEntry(plugin, VIEW, firstInstall);
}

function updateChildLines(children, elements) {
  for (const child of children) {
    const el = elements.next().value;
    if (el.dataset.line !== String(child.line)) el.dataset.line = String(child.line);
    updateChildLines(child.children, elements);
  }
}

export class PlannerView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.date = dailyDate(plugin) || formatLocalDate(new Date());
    this.expanded = new Set();
  }

  getViewType() { return VIEW; }
  getDisplayText() { return "독립 타임라인"; }
  getIcon() { return "calendar-clock"; }

  showsDate(date) { return this.date === date; }

  prepare() {
    this.closed = false;
    this.pendingRender = null;
    this.clock = null;
    this.cards = new Map();
    this.drawnZoom = null;
    const root = this.contentEl;
    root.empty();
    root.addClass("dpc-standalone");
    if (typeof THREADMARK_EN !== "undefined") root.dataset.tmLang = THREADMARK_EN ? "en" : "ko";
    root.tabIndex = -1;
    this.plugin.plannerViews.add(this);
    return root;
  }

  addNavigation(parent, weekly = false) {
    const nav = parent.createDiv({ cls: weekly ? "dpc-nav dpc-week-nav" : "dpc-nav" });
    const step = weekly ? 7 : 1;
    const today = () => this.go(formatLocalDate(new Date()));
    const dateInput = () => {
      this.input = nav.createEl("input", { attr: { type: "date", "aria-label": weekly ? "선택 날짜" : "날짜" } });
      this.input.addEventListener("change", () => this.go(this.input.value));
    };
    button(nav, "chevron-left", weekly ? "이전 주" : "전날", () => this.shift(-step));
    if (weekly) this.range = nav.createEl("strong");
    else dateInput();
    button(nav, "chevron-right", weekly ? "다음 주" : "다음 날", () => this.shift(step));
    if (weekly) {
      nav.createEl("button", { text: "오늘", cls: "dpc-week-today" }).onclick = today;
      dateInput();
      button(nav, "panel-right", "선택한 날짜의 일간 타임라인 열기", () => this.plugin.openTimeline(this.date));
    } else {
      button(nav, "calendar-check", "오늘", today).addClass("dpc-day-today");
      button(nav, "columns-3", "주간 타임라인 열기", () => this.plugin.openWeek(this.date));
    }
    button(nav, "plus", weekly ? "선택한 날짜에 작업 추가" : "작업 추가", () => this.createTask()).addClass("dpc-add");
  }

  attachTools(toolbar, host, ...tail) {
    this.tools = new TimelineTools(this, host);
    toolbar.append(this.tools.actions, this.tools.input.parentElement, ...tail);
  }

  async onOpen() {
    const root = this.prepare();
    this.addNavigation(root);
    const toolbar = root.createDiv({ cls: "dpc-day-tools" });
    const controls = this.inboxHost = toolbar.createDiv({ cls: "dpc-layout-controls" });
    this.columns = dropdown(controls, "열 배치", [["auto", "자동"], ...[2, 3, 4, 5, 6].map(n => [n, n + "열"])]);
    this.columns.title = "자동 배치 또는 수동 열 수";
    this.columns.onchange = () => this.configure(this.columns.value === "auto" ? { layoutMode: "auto" } :
      { layoutMode: "manual", layoutColumns: Number(this.columns.value) });
    this.reset = button(controls, "rotate-ccw", "이 날짜의 열 고정 해제", () => {
      const pins = this.pinChanges(this.timed, () => undefined);
      this.plugin.history.commit([], "열 변경", { pins });
    });
    this.addQuickMenu(controls);
    this.attachTools(toolbar, controls, controls);
    const details = root.createEl("details", { cls: "dpc-unscheduled" });
    details.open = true;
    this.summary = details.createEl("summary");
    setIcon(this.summary.createSpan({ cls: "dpc-disclosure" }), "chevron-right");
    this.summary.createSpan({ text: "종일" });
    this.allDayCount = this.summary.createSpan({ cls: "dpc-count" });
    const overview = root.createDiv({ cls: "dpc-overview" });
    this.dayName = overview.createEl("strong");
    this.status = overview.createSpan({ cls: "dpc-status" });
    this.load = overview.createSpan({ cls: "dpc-load" });
    addFinder(this, overview);
    this.meter = overview.createDiv({ cls: "dpc-meter" });
    this.allDay = details.createDiv({ cls: "unscheduled-task-container" });
    this.scroller = root.createDiv({ cls: "planner-timeline-scroller" });
    this.tasks = this.scroller.createDiv({ cls: "tasks" });
    this.plugin.ownTimelines.set(this.tasks, this);
    this.start();
  }

  addQuickMenu(parent) {
    const menu = button(parent, "ellipsis", "플래너 빠른 메뉴", () => plannerMenu(this, menu));
    menu.setAttribute("aria-haspopup", "menu");
    menu.addClass("dpc-planner-menu");
  }

  start() {
    const board = this.contentEl.createDiv({ cls: "dpc-workbench" });
    if (this.summary) board.append(this.summary.parentElement);
    board.append(this.scroller);
    this.inbox = new TaskInbox(this, board.firstElementChild);
    const win = this.contentEl.ownerDocument.defaultView;
    const viewport = () => {
      if (this.lanes) return;
      const { scrollTop, clientHeight } = this.scroller;
      this.viewport = clientHeight ? [scrollTop - 200, scrollTop + clientHeight + 200] : null;
      this.updateVisibility();
    };
    if (!this.lanes) this.scroller.addEventListener("scroll", viewport, { passive: true });
    if (win.ResizeObserver) {
      const sticky = this.head?.parentElement;
      this.sizeObserver = new win.ResizeObserver(entries => {
        // A folded or populated all-day row changes the usable keyboard viewport.
        const header = sticky && entries.find(entry => entry.target === sticky);
        if (header) this.scroller.style.scrollPaddingTop = Math.ceil(header.contentRect.height) + "px";
        this.positionWhenVisible();
        viewport();
      });
      this.sizeObserver.observe(this.scroller);
      if (sticky) this.sizeObserver.observe(sticky);
    }
    const cancelPosition = () => { this.needsPosition = false; };
    for (const name of ["pointerdown", "wheel", "keydown"]) {
      this.scroller.addEventListener(name, cancelPosition, { passive: true });
    }
    this.registerInterval(window.setInterval(() => this.updateClock(), 30000));
    this.plugin.startIndex();
    this.go(this.date);
  }

  // Drop references before a date change detaches the old grid and its handles.
  releaseInteractions() {
    const p = this.plugin;
    const drag = p.timelinePointerState;
    const host = drag?.tasks ?? drag?.selection?.tasks ?? drag?.draft?.tasks ?? drag?.shell;
    if (drag && (drag.view === this || this.contentEl.contains(host))) p.clearTimelinePointerState();
    if (this.contentEl.contains(p.allDaySelectedShell) ||
        [...p.timelineSelectedBlocks].some(shell => this.contentEl.contains(shell))) p.clearPlannerSelection();
    if (this.contentEl.contains(p.lastTimelineBackgroundClick?.tasks)) p.lastTimelineBackgroundClick = null;
    this.tools.showActions(null);
  }

  async onClose() {
    this.closed = true;
    this.releaseInteractions();
    this.inbox?.destroy();
    this.sizeObserver?.disconnect();
    if (this.positionFrame != null) this.contentEl.ownerDocument.defaultView.cancelAnimationFrame(this.positionFrame);
    this.positionFrame = null;
    this.plugin.plannerViews.delete(this);
    this.plugin.ownTimelines.delete(this.tasks);
    this.tools.destroy();
    this.cards.clear();
    this.cancelRender();
    this.contentEl.empty();
  }

  cancelRender() {
    if (this.pendingRender?.timer != null) this.contentEl.ownerDocument.defaultView.clearTimeout(this.pendingRender.timer);
    this.pendingRender = null;
  }

  configure(values) {
    Object.assign(this.plugin.settings, values);
    return this.plugin.saveSettings();
  }

  dailyPath(date = this.date, quiet = false) {
    const p = this.plugin;
    const vault = p.app.vault;
    const folder = dailyFolder(p);
    const matches = !folder && vault.getMarkdownFiles().filter(file => file.basename === date);
    const path = folder ? folder + "/" + date + ".md" : matches[0]?.path || date + ".md";
    if (p.settingsStore?.unknownFolder || (!folder && matches.length > 1) || (folder && (!vault.getAbstractFileByPath(folder)?.children ||
        folder.split("/").some(segment => !segment || segment.startsWith("."))))) {
      if (!quiet) new Notice("설정에서 사용할 데일리 노트 폴더를 확인하세요.");
      return null;
    }
    return path;
  }

  async saveTask(path, taskLine, afterInsert) {
    const p = this.plugin;
    const target = await p.plannerDestination(path);
    if (!target) {
      new Notice("대상 데일리 노트를 읽을 수 없어 작업을 추가하지 않았습니다.");
      return false;
    }
    const areas = p.settings.areaFromHeading ? p.getAreas() : null;
    return p.history.commit([{ ...target, transform: lines => {
      const next = insertTaskLines(lines, taskLine, p.settings.todoHeading, areas);
      if (!next) {
        new Notice(blockedInsertion);
        this.tools.live.textContent = blockedInsertion;
        return null;
      }
      if (!target.file) next.push("");
      return next;
    } }], "작업 추가", { afterInsert });
  }

  createTask(draft = null, values = {}) {
    const p = this.plugin;
    const date = this.date;
    const path = this.dailyPath();
    if (!path) {
      if (draft) p.clearTimelineDraftPreview(draft);
      return;
    }
    if (draft) p.timelineDraftPreview = draft;
    new PlannedTaskModal(p.app, p, null, date, {
      modeTitle: "작업 추가",
      destination: path,
      ...values,
      area: values.area || draft?.area || timelineArea(p, path),
      timeRange: draft ? formatTimeRange(draft.startMinutes, draft.endMinutes) : values.timeRange || "",
      onPreviewChange: values => { if (draft) p.updateTimelineDraftFromModal(draft, values); },
      onClose: () => { if (draft) p.clearTimelineDraftPreview(draft); },
      onSubmit: async ({ taskLine }) => {
        const afterInsert = () => {
          if (!draft || this.lanes || !Number.isFinite(draft.pointerX)) return;
          const entries = p.index.day(date).filter(row =>
            row.path === path && row.raw === taskLine && row.start !== null);
          if (entries.length !== 1) return;
          const item = entries[0];
          const drop = this.preview(item, item.start, item.end, draft.pointerX);
          if (drop?.anchor) this.anchor = drop.anchor;
          return this.laneChanges(item, drop);
        };
        if (!await this.saveTask(path, taskLine, afterInsert)) return false;
        // Only select once the modal is closing, not during the settings write.
        this.pending = { path, raw: taskLine };
        this.requestRender();
        return true;
      },
    }).open();
  }

  shift(delta) {
    this.go(shiftDate(this.date, delta));
  }

  showDateMove({ from, to, origin, sources, targets }, forward = true) {
    if (this.closed || (!this.showsDate(forward ? from : to) && !(forward && origin && this.showsDate(origin)))) return;
    this.go(forward ? to : from);
    const locations = forward && targets ? targets : sources;
    const moved = this.tools.items.filter(item => !item.sourceDate && locations.get(item.path)?.has(item.line))
      .map(item => this.cards.get(item.id));
    if (!moved.length) return;
    if (moved.length > 1) this.plugin.setTimelineMultiSelection(moved.map(row => row.block));
    else this.tools.select(moved[0]);
    if (moved.some(row => row.item.start === null)) this.revealAllDay();
    this.tools.reveal(moved.find(row => row.item.start !== null) || moved[0], "center");
    this.tools.live.textContent = this.date + ", " + moved.length + "개 작업 선택";
  }

  revealAllDay() { this.allDay.parentElement.open = true; }
  get allDayVisible() { return this.allDay.parentElement.open; }

  go(date) {
    if (date !== this.date && isValidPlannerDate(date)) {
      this.releaseInteractions();
      this.anchor = null;
      this.tools.changeDate(this.date, date);
      this.date = date;
    }
    this.input.value = this.date;
    this.inbox?.invalidate();
    this.needsPosition = true;
    this.render();
  }

  // onOpen can run while a sidebar is collapsed or before the day's index exists.
  positionWhenVisible() {
    if (!this.needsPosition || !this.plugin.indexReady || this.closed || this.positionFrame != null) return;
    this.positionFrame = this.contentEl.ownerDocument.defaultView.requestAnimationFrame(() => {
      this.positionFrame = null;
      if (!this.needsPosition || this.closed || !this.scroller.clientHeight) return;
      const now = new Date();
      const today = this.date === formatLocalDate(now);
      const start = today && this.plugin.settings.limitNowAutoScrollToActivation
        ? now.getHours() * 60 + now.getMinutes() - Math.min(90, this.scroller.clientHeight / this.zoom / 3)
        : (this.timed[0]?.start ?? this.plugin.settings.timelineStartHour * 60) - 10;
      this.scroller.scrollTop = Math.max(0, start * this.zoom);
      this.needsPosition = false;
    });
  }

  requestRender() {
    if (this.pendingRender || this.closed) return;
    const job = this.pendingRender = {};
    job.flush = () => {
      if (this.pendingRender !== job || this.closed) return;
      if (this.plugin.timelinePointerState || this.plugin.history.busy) return;
      this.pendingRender = null;
      this.render();
    };
    if (this.plugin.indexReady) this.resumeRender();
    else job.timer = this.contentEl.ownerDocument.defaultView.setTimeout(job.flush, 16);
  }

  // Resume a coalesced update before the next command, even in a background window.
  resumeRender() {
    const job = this.pendingRender;
    if (!job || this.closed || this.plugin.timelinePointerState || this.plugin.history.busy) return;
    if (job.timer != null) this.contentEl.ownerDocument.defaultView.clearTimeout(job.timer);
    Promise.resolve().then(job.flush);
  }

  get zoom() { return Number(this.plugin.settings.timelineZoom) || 1.6; }

  geometry(items, { previewId, targetColumn, anchor = this.anchor } = {}) {
    const { layoutMode: mode, layoutColumns: columns, columnPins: pins } = this.plugin.settings;
    const moving = targetColumn === undefined ? undefined : previewId;
    return layoutDay(items, { mode, columns, pins, moving, targetColumn, anchor, previewId });
  }

  preview(item, start, end, pointerX) {
    const { layoutMode, layoutColumns } = this.plugin.settings;
    const lane = this.lanes?.get(item.date || this.date);
    if (this.lanes && !lane) return null;
    const rect = (lane?.tasks ?? this.tasks).getBoundingClientRect();
    const ratio = Number.isFinite(pointerX) && rect.width > 0
      ? Math.min(1, Math.max(0, (pointerX - rect.left) / rect.width)) : undefined;
    const manual = !lane && layoutMode === "manual" && ratio !== undefined;
    const column = manual ? Math.min(layoutColumns - 1, Math.floor(ratio * layoutColumns)) : undefined;
    const anchor = !lane && !manual && ratio !== undefined ? { id: item.id, ratio } : undefined;
    const items = this.timed.filter(row => (!lane || row.date === lane.date) && row.id !== item.id);
    items.push({ ...item, start, end });
    const rows = lane ? layoutDay(items, { previewId: item.id })
      : this.geometry(items, { previewId: item.id, targetColumn: column, anchor });
    const placement = rows.find(row => row.id === item.id);
    if (!placement) return null;
    return {
      rows, lane: column, anchor,
      left: placement.column * rect.width / placement.columns,
      width: placement.span * rect.width / placement.columns,
    };
  }

  pinChanges(rows, placement) {
    const { columnPins } = this.plugin.settings;
    const changes = [];
    for (const row of rows) {
      const before = columnPins[row.id];
      const after = placement(row, before);
      if (before !== after) changes.push({ id: row.id, before, after });
    }
    return changes;
  }

  laneChanges(item, drop) {
    if (drop?.lane === undefined) return [];
    const limit = this.plugin.settings.layoutColumns;
    return this.pinChanges(drop.rows, (row, before) => {
      if (row.id === item.id) return drop.lane;
      if (before === undefined || row.column === Math.min(limit - 1, before)) return before;
      return row.column < limit ? row.column : undefined;
    });
  }

  render() {
    this.cancelRender();
    const { settings, index, indexReady } = this.plugin;
    const { zoom, profile } = this;
    const from = (profile?.start ?? 0) * 60, until = (profile?.end ?? 24) * 60;
    const changed = this.drawnZoom !== zoom;
    const interval = Number(settings.timelineAxisMinorMinutes);
    if (changed || this.drawnInterval !== interval) {
      this.drawnZoom = zoom;
      this.drawnInterval = interval;
      this.drawAxis(from, until, zoom, interval);
    }

    const allDay = [], tracks = [];
    this.timed = [];
    let hidden = 0;
    for (const lane of this.lanes?.values() ?? [this]) {
      const rows = this.dayRows(lane, from, until);
      paintLoad(lane, from, until);
      allDay.push(...rows.allDay);
      this.timed.push(...rows.timed);
      hidden += rows.hidden;
      if (lane.header) tracks.push(this.track(lane, rows));
    }
    const status = this.updateSummary(allDay.length, index.failed.size, hidden, tracks);
    const label = indexReady ? status : "불러오는 중";
    if (this.status.textContent !== label) this.status.textContent = label;
    this.syncSchedule(allDay, changed);
    if (this.lanes || changed || this.drawnDate !== this.date) this.updateClock();
    this.drawnDate = this.date;
    this.positionWhenVisible();
  }

  drawAxis(from, until, zoom, interval) {
    const grid = this.grid ?? this.tasks;
    grid.style.height = 1440 * zoom + "px";
    if (this.axis) {
      this.windowEl.style.height = (until - from) * zoom + "px";
      grid.style.top = -from * zoom + "px";
      grid.style.setProperty("--dpc-hour", 60 * zoom + "px");
      grid.style.setProperty("--dpc-minor", (interval || 60) * zoom + "px");
      this.axis.querySelectorAll(":scope > span").forEach(el => el.remove());
    }
    const ticks = this.axis ? [] : grid.querySelectorAll(":scope > .dpc-hour");
    for (let minute = from; minute < until; minute += 60) {
      const text = formatMinutes(minute);
      const tick = ticks[minute / 60] ?? (this.axis ? this.axis.createSpan({ text }) : grid.createDiv({ cls: "dpc-hour", text }));
      tick.style.top = minute * zoom + "px";
    }
    if (!this.axis) this.plugin.renderTimelineAxisOverlays([grid]);
  }

  updateSummary(count, failed) {
    if (this.drawnDate !== this.date) this.dayName.textContent = weekdays[weekday(this.date)] + "요일";
    const { layoutMode, layoutColumns } = this.plugin.settings;
    this.reset.hidden = layoutMode !== "manual";
    this.columns.value = this.reset.hidden ? "auto" : String(layoutColumns);
    if (this.allDayCount.textContent !== String(count)) this.allDayCount.textContent = String(count);
    this.summary.parentElement.hidden = !count && this.plugin.indexReady && !failed;
    return failed ? "읽기 실패 " + failed + "건" : "일정 " + this.timed.length + "개";
  }

  schedule(date, load = true) {
    return [...this.plugin.index.day(date), ...this.plugin.calendars.day(date, load),
      ...repeatDay(this.plugin.settings.repeatingEvents, date)];
  }

  dayRows(lane, from, until) {
    const allDay = [], timed = [];
    let hidden = 0;
    for (const item of this.schedule(lane.date)) {
      if (item.start === null) allDay.push(item);
      else if (!this.lanes || (item.start < until && item.end > from)) timed.push(item);
      else hidden++;
    }
    // Geometry depends on identity and time, not the title, children or source line.
    const { layoutMode, layoutColumns, columnPins } = this.plugin.settings;
    const keys = this.lanes ? [] : [layoutMode, layoutColumns, columnPins, this.anchor];
    const prev = lane.layout;
    if (!prev || prev.items.length !== timed.length || keys.some((k, i) => prev.keys[i] !== k) ||
        timed.some(({ id, start, end }, i) => {
          const old = prev.items[i];
          return id !== old.id || start !== old.start || end !== old.end;
        })) {
      lane.layout = { keys, items: timed, rows: this.lanes ? layoutDay(timed) : this.geometry(timed) };
    } else if (timed.some((item, i) => prev.items[i] !== item)) {
      const updated = new Map(timed.filter((item, i) => prev.items[i] !== item).map(item => [item.id, item]));
      prev.rows = prev.rows.map(row => {
        if (!updated.has(row.id)) return row;
        const { column, columns, span } = row;
        return { ...updated.get(row.id), column, columns, span };
      });
      prev.items = timed;
    }
    return { allDay, timed: lane.layout.rows, hidden };
  }

  cardHost(item) {
    const lane = this.lanes?.get(item.date) ?? this;
    return item.start === null ? lane.allDay : lane.tasks;
  }

  // Leave shells, accessible names, search targets and nested lists intact.
  // Only skip the inner layout of distant, simple cards on dense daily views.
  updateVisibility() {
    if (this.lanes || !this.timed) return;
    const dense = this.viewport && this.timed.length >= 48;
    if (!dense && !this.dense) return;
    this.dense = dense;
    const zoom = this.zoom;
    for (const item of this.timed) {
      const entry = this.cards.get(item.id);
      if (!entry) continue;
      const skip = !!dense && !item.children.length &&
        (item.end * zoom < this.viewport[0] || item.start * zoom > this.viewport[1]);
      if (skip !== !!entry.offscreen) {
        entry.offscreen = skip;
        entry.shell.classList.toggle("dpc-offscreen", skip);
      }
    }
  }

  syncSchedule(allDay, zoomChanged) {
    // Keep calendar events out of task editing, source lookups and drag handles.
    const events = [];
    const editable = item => {
      if (!item.external && !item.series) return true;
      events.push(item);
      return false;
    };
    const tasks = allDay.filter(editable);
    const timed = this.timed.filter(editable);
    const items = tasks.concat(timed);
    this.syncCards(items, zoomChanged);
    this.updateVisibility();
    this.tools.refresh(tasks, timed, items);
    this.externalCards ??= new Map();
    const seen = new Set();
    for (const item of events) {
      const parent = this.cardHost(item);
      const { name, color } = item.external || item.series;
      const time = timeLabel(item);
      const modified = item.series?.exceptions[item.origin];
      const kind = item.external ? "읽기 전용" : modified ? "변경된 회차 · 원래 " + item.origin : "반복 일정";
      const info = [item.date, time, item.title, item.location, name, kind].filter(Boolean).join(" · ");
      seen.add(item.id);
      let card = this.externalCards.get(item.id);
      if (card?.parentNode !== parent || card.title !== info) {
        card?.remove();
        card = parent.createEl("button", { cls: "dpc-calendar-event", attr: {
          type: "button", title: info, "aria-label": info, "aria-haspopup": "dialog",
        } });
        const meta = card.createSpan({ cls: "dpc-event-meta" });
        setIcon(meta.createSpan(), item.external ? "lock" : modified ? "pencil" : "repeat");
        meta.createSpan({ text: this.lanes ? time.replace(" - ", "–") : time });
        card.createSpan({ cls: "dpc-event-name", text: item.title });
        if (item.location) card.createSpan({ cls: "dpc-event-location", text: item.location });
        if (!item.series) card.onclick = () => {
          const modal = new Modal(this.plugin.app);
          modal.setTitle(item.title);
          modal.contentEl.createEl("p", { text: item.date + " · " + time });
          if (item.location) modal.contentEl.createEl("p", { text: item.location });
          modal.contentEl.createEl("small", { text: name + " · 읽기 전용" });
          const actions = modal.contentEl.createDiv({ cls: "modal-button-container" });
          actions.createEl("button", { text: "닫기", cls: "dpc-event-close" }).onclick = () => modal.close();
          modal.open();
        };
        this.externalCards.set(item.id, card);
      }
      if (item.series) {
        card.addClass("dpc-repeat-event");
        card.onclick = () => this.plugin.openRepeat(item.date, item.series, item.origin);
      }
      card.oncontextmenu = event => {
        event.preventDefault();
        event.stopPropagation();
        eventMenu(this.plugin, item, card, event.clientX || event.clientY ? event : card);
      };
      card.style.setProperty("--event-color", color);
      if (item.start !== null) placeCard(card, item, this.zoom, this.profile);
    }
    for (const [id, card] of this.externalCards) {
      if (seen.has(id)) continue;
      card.remove();
      this.externalCards.delete(id);
    }
    const failed = [...this.plugin.calendars.states.values()].some(state => state.error || state.skipped);
    if (failed) {
      this.calendarWarning ??= this.contentEl.createDiv({ cls: "dpc-calendar-warning", attr: { role: "status" },
        text: "외부 일정 일부를 읽지 못했습니다. 캘린더 설정을 확인하세요." });
    } else {
      this.calendarWarning?.remove();
      this.calendarWarning = null;
    }
  }

  syncCards(items, zoomChanged) {
    const p = this.plugin;
    const s = p.settings;
    const appearance = JSON.stringify([s.polishTimeline, s.addAllDaySubtaskToggle, s.timelineShowTimeInBlock,
      s.timelineTimePosition, s.areaStyles, s.areaAppearance, s.areaAppearances, s.areaEmphases]);
    const stableOrder = !zoomChanged && !this.pending && this.appearance === appearance &&
      this.cards.size === items.length && items.every((item, i) =>
        this.tools.items?.[i]?.id === item.id && this.cards.get(item.id)?.shell.parentNode === this.cardHost(item));
    if (stableOrder && items.every((item, i) => this.tools.items[i] === item)) return;
    const doc = this.contentEl.ownerDocument;
    const active = doc.activeElement;
    const hadFocus = this.contentEl.contains(active);
    // Selection can outlive card focus. Do not interrupt typing or inbox navigation.
    const restoreFocus = hadFocus && (active === this.contentEl ||
      active.closest(".padding, .dpc-selected-time-guides, .dpc-actions, .dpc-history"));
    const selected = new Map();
    for (const block of p.getSelectedTimelineBlocks()) {
      const item = p.ownBlocks.get(block)?.item;
      if (item && this.contentEl.contains(block)) selected.set(item.id, item[taskFile]);
    }
    const next = new Map(items.map(item => [item.id, item]));
    let refreshSelection = Boolean(this.pending);
    // Remove stale cards first so inserting one row never moves all following siblings.
    for (const [id, entry] of this.cards) {
      const item = next.get(id);
      if (item && entry.shell.parentNode && appearance === this.appearance &&
          sameTree(entry.item, item, false)) continue;
      // A time-only edit in the same slot need not detach the focused shell.
      const old = entry.item;
      if (stableOrder && item.start !== null && old[taskFile] === item[taskFile] &&
          old.line === item.line && Boolean(old.nextEnd) === Boolean(item.nextEnd) &&
          (old.start !== item.start || old.end !== item.end) &&
          old.raw.replace(TIME_RANGE_CAPTURE_PATTERN, "") === item.raw.replace(TIME_RANGE_CAPTURE_PATTERN, "") &&
          old.children.length === item.children.length &&
          old.children.every((child, i) => sameTree(child, item.children[i]))) continue;
      if (selected.has(id)) refreshSelection = true;
      entry.shell.remove();
      this.cards.delete(id);
    }
    this.appearance = appearance;
    const dirty = [];
    const cursors = new Map();
    let updateGuides = false;
    for (const item of items) {
      let entry = this.cards.get(item.id);
      const prev = entry?.item;
      if (!entry) {
        entry = this.card(item);
        this.cards.set(item.id, entry);
        dirty.push(entry.block);
      } else {
        if (prev.line !== item.line) entry.block.dataset.line = String(item.line);
        if (item.children.length && prev.children !== item.children) {
          updateChildLines(item.children, entry.block.querySelectorAll("li").values());
        }
        // Editing must resolve against the latest source even when only line numbers moved.
        entry.item = item;
        if (prev.raw !== item.raw) {
          const text = visibleTaskText(item.raw);
          entry.block.title = text + "\n" + item.path;
          entry.block.firstElementChild.firstElementChild.textContent = text;
          this.tools.updateLabel(entry);
          dirty.push(entry.block);
        }
      }
      const timed = item.start !== null;
      const container = this.cardHost(item);
      if (!cursors.has(container)) cursors.set(container, container.querySelector(":scope > .padding"));
      const cursor = cursors.get(container);
      if (cursor !== entry.shell) {
        container.insertBefore(entry.shell, cursor);
        if (selected.has(item.id)) refreshSelection = true;
      }
      let sibling = entry.shell.nextElementSibling;
      while (sibling && !sibling.classList.contains("padding")) sibling = sibling.nextElementSibling;
      cursors.set(container, sibling);
      if (!timed && !prev && s.addAllDaySubtaskToggle) p.addAllDaySubtaskToggle(entry.block);
      if (timed && (!prev || zoomChanged || prev.start !== item.start || prev.end !== item.end ||
          prev.column !== item.column ||
          prev.columns !== item.columns || prev.span !== item.span)) {
        placeCard(entry.shell, item, this.zoom, this.profile);
        if (selected.has(item.id)) {
          if (stableOrder && prev && restoreFocus) updateGuides = true;
          else refreshSelection = true;
        }
      }
    }
    if (s.polishTimeline && dirty.length) p.enhanceCleanSummaries(dirty);
    // Removing the focused card otherwise sends the next Ctrl+Z/Y to the editor.
    if (hadFocus && doc.activeElement === doc.body) this.contentEl.focus({ preventScroll: true });
    if (!refreshSelection) {
      if (updateGuides) {
        const selection = p.timelineSelection;
        if (selection && this.contentEl.contains(selection.block)) {
          const { start, end } = p.ownBlocks.get(selection.block).item;
          selection.startMinutes = start;
          selection.endMinutes = end;
          p.renderTimelineSelection();
        }
        if (this.tools.target) this.tools.showActions(this.tools.target);
      }
      return;
    }
    if (selected.size) p.clearPlannerSelection();
    const restore = items.filter(item => this.pending
      ? !item.sourceDate && this.pending.path === item.path && this.pending.raw === item.raw
      : restoreFocus && selected.has(item.id) && selected.get(item.id) === item[taskFile]).map(item => this.cards.get(item.id).block);
    if (this.pending && restore.length === 1) restore[0].scrollIntoView?.({ block: "nearest" });
    this.pending = null;
    if (restore.length > 1) p.setTimelineMultiSelection(restore);
    else if (restore.length) p.selectPlannerCard(restore[0]);
  }

  clockHost(today) {
    return this.date === today ? this.tasks : null;
  }

  updateClock() {
    const now = new Date();
    const host = this.clockHost(formatLocalDate(now));
    if (this.clock?.parentNode !== host) {
      this.clock?.remove();
      this.clock = host?.createDiv({ cls: "dpc-clock" });
    }
    if (this.clock) this.clock.style.top = (now.getHours() * 60 + now.getMinutes()) * this.zoom + "px";
  }

  card(item) {
    const shell = this.contentEl.ownerDocument.createElement("div");
    shell.className = "padding";
    const content = shell.createDiv({ cls: "content" });
    const block = content.createDiv({ cls: "rendered-markdown" });
    const entry = { item, view: this, block, shell };
    this.tools.describe(entry);
    this.plugin.ownBlocks.set(block, entry);
    block.dataset.path = item.path;
    block.dataset.line = String(item.line);
    const text = visibleTaskText(item.raw);
    block.title = text + "\n" + item.path;
    block.createDiv({ cls: "first-line-wrapper" }).createSpan({ text });
    if (item.children.length) {
      const nested = block.createEl("ul", { cls: "lines-after-first-wrapper" });
      const add = (child, parent) => {
        const li = parent.createEl("li", { text: child.title, attr: { "data-line": String(child.line) } });
        if (child.done) li.addClass("is-done");
        if (child.children.length) {
          const list = li.createEl("ul");
          child.children.forEach(next => add(next, list));
        }
      };
      item.children.forEach(child => add(child, nested));
      if (this.expanded.has(item.id)) block.addClass("dpc-subtasks-expanded");
    }
    return entry;
  }
}
