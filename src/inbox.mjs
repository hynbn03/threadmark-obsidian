import { labelControl, listen } from "./dom.mjs";
import { currentInboxItem, taskFile } from "./source.mjs";
import { button, dropdown } from "./controls.mjs";
import { Notice, setIcon } from "obsidian";
import { formatMinutes, formatTimeRange, replaceOrPrependTimeRange, snapMinutesValue, taskLength } from "./time.mjs";
import { clockMinutes, timeField } from "./time-field.mjs";
import { rescheduleTask, visibleTaskText } from "./tasks.mjs";
import { AutoDialog } from "./auto-dialog.mjs";
import { priorityOf, levels } from "./auto-plan.mjs";

const pageSize = 60;
const label = item => item.title || item.area || "제목 없는 작업";
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
const byPriority = (a, b) => a.rank - b.rank ||
  (a.item.date || "").localeCompare(b.item.date || "") || a.priority - b.priority ||
  a.item.path.localeCompare(b.item.path) || a.item.line - b.item.line;

// Use the same plan for the pointer preview, keyboard assignment and source edits.
function plan(view, items, date, minute) {
  if (!items.length || minute == null || !view.showsDate(date)) return null;
  const from = (view.profile?.start ?? 0) * 60;
  const until = (view.profile?.end ?? 24) * 60;
  const duration = view.plugin.settings.defaultTaskMinutes;
  const rows = [];
  for (const item of items) {
    const end = minute + (item.start == null ? duration : taskLength(item));
    if (minute < from || end > until || end <= minute) return null;
    rows.push({ item, start: minute, end });
    minute = end;
  }
  return { date, rows, range: formatTimeRange(rows[0].start, minute) };
}

export class TaskInbox {
  constructor(view, before) {
    this.view = view;
    this.plugin = view.plugin;
    this.win = before.ownerDocument.defaultView;
    this.selected = new Map();
    this.changedPaths = new Set();
    const root = this.root = view.contentEl.createDiv({ cls: "dpc-inbox", attr: { "aria-label": "미배정 작업함", role: "region" } });
    root.hidden = true;
    before.before(root);
    const head = root.createDiv({ cls: "dpc-inbox-head" });
    this.toggle = view.inboxHost.createEl("button", { cls: "dpc-inbox-toggle",
      attr: { "aria-expanded": "false", "aria-label": "미배정 작업함", title: "미배정 작업함" } });
    view.inboxHost.prepend(this.toggle);
    setIcon(this.toggle.createSpan(), "inbox");
    if (view.lanes) this.toggle.createSpan({ text: "작업함" });
    this.total = this.toggle.createSpan({ cls: "dpc-count" });
    head.createEl("strong", { text: "미배정 작업함" });
    this.count = head.createSpan({ cls: "dpc-count" });
    this.toggle.onclick = () => this.open(this.body.hidden);
    this.status = head.createSpan({ attr: { role: "status" } });
    this.body = root.createDiv({ cls: "dpc-inbox-body" });
    this.body.hidden = true;
    const bar = this.body.createDiv({ cls: "dpc-inbox-bar" });
    this.auto = head.createEl("button", { cls: "dpc-auto-open", text: "자동 배정",
      attr: { title: "선택한 작업의 빈 시간 미리보기", "aria-haspopup": "dialog" } });
    this.auto.hidden = true;
    this.auto.onclick = () => {
      if (!this.selected.size || this.saving || this.dialog) return;
      this.dialog = new AutoDialog(this);
      this.dialog.open();
    };
    button(head, "x", "작업함 닫기", () => { this.open(false); this.toggle.focus(); });
    this.all = button(bar, "list-checks", "표시된 작업 모두 선택", () => {
      if (this.selected.size) this.selected.clear();
      else for (const item of this.displayed) this.selected.set(item.key, item);
      this.syncSelection();
    });
    this.query = bar.createEl("input", { attr: { type: "search", placeholder: "작업·분류·노트 검색", "aria-label": "미배정 작업 검색" } });
    this.filter = dropdown(bar, "미배정 조건", [
      ["all", "전체"], ["undated", "날짜 없음"], ["untimed", "날짜만 있음"], ["visible", "현재 화면 날짜"],
    ]);
    this.query.oninput = this.filter.onchange = () => {
      this.limit = pageSize;
      this.selected.clear();
      this.render();
    };
    this.list = this.body.createDiv({ cls: "dpc-inbox-list" });
    this.list.addEventListener("focusin", ({ target }) => {
      if (!target.dataset.inboxKey) return;
      if (this.tabStop !== target) {
        if (this.tabStop) this.tabStop.tabIndex = -1;
        this.tabStop = target;
        target.tabIndex = 0;
      }
    });
    const foot = this.foot = this.body.createDiv({ cls: "dpc-inbox-bar dpc-inbox-foot" });
    this.date = foot.createSpan();
    this.time = timeField(foot, "배정 시작 시각", "09:00");
    this.submit = foot.createEl("button", { text: "직접 배정" });
    this.submit.onclick = () => this.assign(plan(view, [...this.selected.values()], view.date, clockMinutes(this.time.value)));
    root.addEventListener("keydown", event => {
      if (event.key === "Escape" && !this.cancel) {
        event.stopPropagation();
        this.open(false);
        this.toggle.focus();
        return;
      }
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || this.cancel) return;
      const { key, target } = event;
      let next;
      if (target === this.query && key === "ArrowDown") next = this.list.firstElementChild;
      else if (target.dataset.inboxKey || target === this.more) {
        if (key === "ArrowDown") next = target.nextElementSibling;
        if (key === "ArrowUp") next = target.previousElementSibling || this.query;
        if (key === "Home") next = this.list.firstElementChild;
        if (key === "End") next = this.list.lastElementChild;
      }
      if (next?.matches("button, input")) {
        event.preventDefault();
        event.stopPropagation();
        next.focus();
      }
    });
    this.refresh();
  }

  open(show) {
    this.cancel?.();
    this.sorted = null;
    this.changedPaths.clear();
    this.root.hidden = !show;
    this.body.hidden = !show;
    this.toggle.setAttribute("aria-expanded", String(show));
    this.selected.clear();
    this.limit = pageSize;
    if (show) {
      this.time.removeAttribute("aria-invalid");
      this.time.value = formatMinutes(this.view.tools.availableSlot()?.start ??
        (this.view.profile?.start ?? this.plugin.settings.timelineStartHour) * 60);
    }
    this.refresh();
    if (show) this.query.focus({ preventScroll: true });
  }

  invalidate(sourceChanged = false, path) {
    if (!path) this.sorted = null;
    else if (this.sorted) this.changedPaths.add(path);
    // Keep the time grid under the pointer when the inbox or all-day rows shrink.
    if (sourceChanged && !this.body.hidden && this.plugin.history.busy && !this.anchor) {
      const { scroller, tasks, grid } = this.view;
      const track = grid || tasks;
      this.anchor = { track, top: track.getBoundingClientRect().top + scroller.scrollTop };
    }
    if (this.frame != null) return;
    this.frame = this.win.requestAnimationFrame(() => {
      this.frame = null;
      if (this.plugin.history.busy) return this.invalidate();
      this.refresh();
      if (this.anchor) {
        const { track, top } = this.anchor;
        this.anchor = null;
        const { scroller } = this.view;
        if (track.isConnected && !this.body.hidden && !this.view.needsPosition) {
          scroller.scrollTop += track.getBoundingClientRect().top + scroller.scrollTop - top;
        }
      }
    });
  }

  refresh() {
    this.dirty = Boolean(this.cancel);
    if (this.dirty) return;
    setText(this.total, String(this.plugin.index.inboxCount));
    if (!this.body.hidden) this.render();
  }

  orderedRows() {
    const { inbox } = this.plugin.index;
    const paths = this.changedPaths;
    if (this.sorted && !paths.size) return this.sorted;
    const added = [];
    for (const path of this.sorted ? paths : inbox.keys()) {
      for (const item of inbox.get(path) || []) {
        added.push({ item, priority: priorityOf(item.raw),
          rank: this.view.showsDate(item.date) ? 0 : !item.date ? 1 : 2 });
      }
    }
    added.sort(byPriority);
    if (!this.sorted) this.sorted = added;
    else {
      // Merge changed notes only. Unchanged rows keep their searchable text.
      const next = [];
      let i = 0;
      for (const row of this.sorted) {
        if (paths.has(row.item.path)) continue;
        while (i < added.length && byPriority(added[i], row) < 0) next.push(added[i++]);
        next.push(row);
      }
      while (i < added.length) next.push(added[i++]);
      this.sorted = next;
    }
    paths.clear();
    return this.sorted;
  }

  render() {
    const filter = this.filter.value;
    const query = this.query.value.trim().toLocaleLowerCase();
    const shown = [];
    const missing = new Set(this.selected.keys());
    let count = 0;
    for (const row of this.orderedRows()) {
      const { item } = row;
      if (filter === "visible" && row.rank !== 0 ||
          filter === "undated" && item.date || filter === "untimed" && !item.date) continue;
      if (query) {
        row.search ??= (visibleTaskText(item.raw) + " " + item.path + " " + (item.date || "")).toLocaleLowerCase();
        if (!row.search.includes(query)) continue;
      }
      if (count++ < this.limit) shown.push(row);
      if (missing.size && this.selected.get(item.key)?.[taskFile] === item[taskFile] &&
          missing.delete(item.key)) this.selected.set(item.key, item);
    }
    for (const key of missing) this.selected.delete(key);
    setText(this.count, query || filter !== "all" ? count + " / " + this.plugin.index.inboxCount :
      String(this.plugin.index.inboxCount));
    const focused = this.list.ownerDocument.activeElement?.dataset?.inboxKey;
    this.list.querySelector(".dpc-inbox-empty")?.remove();
    const previous = this.buttons;
    this.buttons = new Map();
    this.displayed = shown.map(row => row.item);
    const activeKey = shown.some(({ item }) => item.key === this.tabStop?.dataset.inboxKey)
      ? this.tabStop.dataset.inboxKey : this.displayed[0]?.key;
    this.tabStop = null;
    for (const { item, priority } of shown) {
      const row = previous?.get(item.key) || this.createRow(item, priority);
      const when = item.date && item.date.slice(0, 4) === this.view.date.slice(0, 4)
        ? item.date.slice(5).replace("-", ".") : item.date;
      const stamp = when || (item.start == null ? "" : formatTimeRange(item.start, item.nextEnd || item.end));
      setText(row.children[2], stamp);
      if (activeKey === item.key) this.tabStop = row;
      const tab = activeKey === item.key ? 0 : -1;
      if (row.tabIndex !== tab) row.tabIndex = tab;
      this.buttons.set(item.key, row);
    }
    for (const [key, row] of previous || []) if (!this.buttons.has(key)) row.remove();
    let cursor = this.list.firstElementChild;
    for (const row of this.buttons.values()) {
      if (row !== cursor) this.list.insertBefore(row, cursor);
      cursor = row.nextElementSibling;
    }
    if (!count) this.list.createDiv({ cls: "dpc-inbox-empty", text: !this.plugin.indexReady ?
      "작업을 불러오는 중" : query || filter !== "all" ? "조건에 맞는 작업이 없습니다." : "미배정 작업이 없습니다." });
    if (count > this.limit) {
      this.more ??= this.list.createEl("button", { cls: "dpc-inbox-next" });
      setText(this.more, "더 보기 · " + (count - this.limit));
      this.more.onclick = () => {
        this.limit += pageSize;
        this.render();
        this.buttons.get(this.displayed[this.limit - pageSize]?.key)?.focus();
      };
    } else {
      this.more?.remove();
      this.more = null;
    }
    this.syncSelection();
    if (focused && this.tabStop !== this.list.ownerDocument.activeElement) {
      (this.buttons.get(focused) || this.tabStop || this.query).focus({ preventScroll: true });
    }
  }

  createRow(item, priority) {
    const row = this.list.createEl("button", { cls: "dpc-inbox-row", attr: { title: item.path + ":" + (item.line + 1) + "\n" + visibleTaskText(item.raw) } });
    row.dataset.inboxKey = item.key;
    const grip = row.createSpan({ cls: "dpc-inbox-grip" });
    setIcon(grip, priority === 3 ? "grip-vertical" : priority < 3 ? "arrow-up" : "arrow-down");
    if (priority !== 3) {
      grip.setAttribute("aria-label", levels[priority]);
      grip.title = levels[priority];
      grip.addClass(priority < 3 ? "is-priority" : "is-low");
    }
    const text = row.createSpan();
    text.createSpan({ text: label(item) });
    const note = item.path.replace(/\.md$/i, "");
    text.createEl("small", { text: [item.area, note !== item.date && note].filter(Boolean).join(" · ") });
    row.createSpan({ cls: "dpc-inbox-when" });
    row.createSpan({ cls: "dpc-inbox-order" });
    const current = () => this.displayed.find(entry => entry.key === row.dataset.inboxKey);
    row.onclick = event => {
      if (event.detail && this.suppressClick) return;
      if (this.selected.has(item.key)) this.selected.delete(item.key);
      else this.selected.set(item.key, current());
      this.syncSelection();
    };
    row.onpointerdown = event => this.startDrag(event, current(), row);
    return row;
  }

  syncSelection() {
    const order = new Map([...this.selected.keys()].map((key, i) => [key, i + 1]));
    for (const [key, row] of this.buttons) {
      const rank = String(order.get(key) || "");
      if (row.getAttribute("aria-pressed") !== String(Boolean(rank))) row.setAttribute("aria-pressed", String(Boolean(rank)));
      if (row.lastElementChild.textContent !== rank) row.lastElementChild.textContent = rank;
    }
    setText(this.status, order.size ? order.size + "개 선택" : "");
    labelControl(this.all, order.size ? "선택 해제" : "표시된 작업 모두 선택");
    this.all.setAttribute("aria-pressed", String(Boolean(order.size)));
    this.all.disabled = !this.displayed.length || this.saving;
    this.foot.hidden = !order.size;
    this.auto.hidden = !order.size;
    this.auto.disabled = this.submit.disabled = !order.size || this.saving;
    setText(this.date, this.view.date);
  }

  async assign(target, validate) {
    if (this.saving) return;
    if (!target) return new Notice("선택한 작업이 표시 시간 안에 모두 들어가도록 시작 시각을 정하세요.");
    const { rows } = target;
    const date = target.date ?? rows[0].date;
    const index = this.plugin.index;
    if (rows.some(({ item }) => !currentInboxItem(index, item))) {
      return new Notice("작업이 변경되었습니다. 다시 선택하세요.");
    }
    this.saving = true;
    this.syncSelection();
    try {
      const changes = new Map(rows.map(({ item, start, end, date: day }) => {
        const raw = rescheduleTask(item.raw, day ?? date);
        return [item.key, raw === null ? null : replaceOrPrependTimeRange(raw, formatTimeRange(start, end))];
      }));
      const action = rows.length + "개 작업 배정";
      if (!await this.plugin.changePlannerBlocks(rows, item => changes.get(item.key), action, undefined, validate)) return false;
      for (const { item } of rows) this.selected.delete(item.key);
      const summary = target.range ? action + " · " + date + " " + target.range : action;
      if (!this.view.closed) {
        this.view.focusDate?.(date);
        this.view.tools.live.textContent = summary;
        this.time.value = formatMinutes(rows.filter(row => !row.date || row.date === date).at(-1).end % 1440);
        this.view.contentEl.focus({ preventScroll: true });
      }
      new Notice(summary, 2000);
      return true;
    } finally {
      this.saving = false;
      if (!this.view.closed) this.invalidate();
    }
  }

  startDrag(event, item, row) {
    if (event.button !== 0 || this.saving || this.cancel || this.plugin.timelinePointerState) return;
    const { win, view } = this;
    const { scroller, contentEl } = view;
    const doc = row.ownerDocument;
    const items = this.selected.has(item.key) ? [...this.selected.values()] : [item];
    const origin = view.date;
    let ghost, last, frame, point, dragging = false;
    this.suppressClick = false;
    if (row.hasPointerCapture && event.isTrusted) row.setPointerCapture(event.pointerId);
    const locate = ({ clientX: x, clientY: y }) => {
      const tasks = doc.elementFromPoint(x, y)?.closest(".tasks");
      if (!tasks || !scroller.contains(tasks) || this.plugin.ownTimelines.get(tasks) !== view) return {};
      const date = tasks.dataset.date || view.date;
      const start = snapMinutesValue((y - tasks.getBoundingClientRect().top) / view.zoom,
        this.plugin.settings.timelineCreateSnapMinutes);
      return { tasks, target: plan(view, items, date, start) };
    };
    const draw = () => {
      frame = null;
      const { tasks, target } = locate(point);
      const key = target && target.date + target.range;
      if (key !== last || !target) {
        last = key;
        ghost?.remove();
        this.status.textContent = target ? (view.lanes ? target.date.slice(5) + " · " : "") + target.range :
          tasks ? "표시 시간 초과" : items.length + "개 이동 중";
        if (target) {
          ghost = tasks.createDiv({ cls: "dpc-inbox-ghost", attr: { "aria-hidden": "true" } });
          for (const { item, start, end } of target.rows) {
            const block = ghost.createDiv({ text: formatMinutes(start) + "  " + label(item) });
            block.style.top = start * view.zoom + "px";
            block.style.height = (end - start) * view.zoom + "px";
          }
        }
      }
      if (!tasks) return;
      const rect = scroller.getBoundingClientRect();
      const top = view.days?.parentElement.getBoundingClientRect().bottom ?? rect.top;
      const dy = point.clientY < top + 22 ? -8 : point.clientY > rect.bottom - 22 ? 8 : 0;
      const dx = point.clientX < rect.left + 44 ? -8 : point.clientX > rect.right - 22 ? 8 : 0;
      const x = scroller.scrollLeft, y = scroller.scrollTop;
      scroller.scrollTop += dy;
      scroller.scrollLeft += dx;
      if (x !== scroller.scrollLeft || y !== scroller.scrollTop) frame = win.requestAnimationFrame(draw);
    };
    const move = e => {
      if (event.pointerId !== e.pointerId) return;
      if (!dragging && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 5) return;
      dragging = this.suppressClick = true;
      contentEl.classList.add("dpc-inbox-dragging");
      row.classList.add("is-dragging");
      point = e;
      if (frame == null) frame = win.requestAnimationFrame(draw);
    };
    const cancel = () => {
      this.cancel = null;
      if (frame != null) win.cancelAnimationFrame(frame);
      ghost?.remove();
      row.classList.remove("is-dragging");
      contentEl.classList.remove("dpc-inbox-dragging");
      release();
      win.removeEventListener("blur", cancel);
      if (this.dirty) this.refresh();
      else this.syncSelection();
    };
    const escape = e => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    };
    const up = e => {
      if (e.pointerId !== event.pointerId) return;
      move(e);
      const { tasks, target } = dragging && origin === view.date ? locate(e) : {};
      cancel();
      if (tasks) this.assign(target);
    };
    this.cancel = cancel;
    const release = listen(win, { pointermove: move, pointerup: up, pointercancel: cancel, keydown: escape });
    win.addEventListener("blur", cancel);
  }

  destroy() {
    this.dialog?.close();
    this.cancel?.();
    if (this.frame != null) this.win.cancelAnimationFrame(this.frame);
  }
}
