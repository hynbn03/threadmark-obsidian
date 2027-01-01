import { BLOCK_ID_PATTERN } from "./config.mjs";
import { button } from "./controls.mjs";
import { Notice, setIcon } from "obsidian";
import { parsePlannerSummary, shiftDate, visibleTaskText } from "./tasks.mjs";
import { shiftBounds, shiftLimitMessage, timeLabel, formatMinutes, formatTimeRange, parseTimeRangeToMinutes, replaceOrPrependTimeRange } from "./time.mjs";
import { availabilityIssue, gaps } from "./auto-plan.mjs";
import { firstFreeSlot, parseQuickTask, formatQuickTask } from "./quick-task.mjs";
import { explicitArea, rememberArea, timelineArea } from "./area-defaults.mjs";
import { MoveDateModal } from "./dialogs.mjs";
import { canComplete, complete } from "./menus.mjs";
import { labelControl, listen, getAreaFromPlannerBlock, rangesOverlap } from "./dom.mjs";

const normalized = value => value.normalize("NFC").toLocaleLowerCase();
const composing = event => event.isComposing || event.keyCode === 229;

export class TimelineTools {
  constructor(view, layout) {
    this.view = view;
    this.plugin = view.plugin;
    this.layout = layout;
    const root = view.contentEl;
    this.items = [];
    this.drafts = new Map();
    this.commandAreas = new Map();
    this.byShell = new WeakMap();
    this.live = root.createDiv({ cls: "dpc-live", attr: { role: "status", "aria-atomic": "true" } });
    this.actions = root.createDiv({ cls: "dpc-actions", attr: { role: "group", "aria-label": "작업 조작" } });
    this.actions.hidden = true;
    this.caption = this.actions.createSpan();
    this.finish = button(this.actions, "check", "완료 처리", () => {
      if (this.target) complete(this.plugin, this.group(this.target) || [this.target]);
    });
    this.assign = this.actions.createEl("button", { cls: "dpc-assign", attr: { type: "button" } });
    this.assign.addEventListener("click", () => this.schedule());
    this.interval = this.actions.createEl("select", { cls: "dropdown", attr: { "aria-label": "일괄 이동 간격" } });
    this.interval.onchange = () => this.showActions(this.target);
    const buttons = (parent, rows) => {
      for (const [id, icon, title, run] of rows) this[id] = button(parent, icon, title, run);
    };
    buttons(this.actions, [
      ["earlier", "arrow-up", "앞당기기", () => this.move(-1)],
      ["later", "arrow-down", "늦추기", () => this.move(1)],
      ["dateButton", "calendar-days", "날짜 이동", () => this.moveDate(this.target)],
      ["properties", "pencil", "작업 속성", () => this.edit(false)],
      ["source", "file-text", "원문 열기", () => this.edit(true)],
      ["more", "ellipsis", "작업 메뉴", () => this.openMenu(this.target, this.more)],
      ["clearSelection", "x", "선택 해제", () => this.dismiss()],
    ]);
    this.source.addClass("dpc-source-action");
    this.more.setAttribute("aria-haspopup", "menu");

    const bar = root.createDiv({ cls: "dpc-quick" });
    this.historyBar = bar.createDiv({ cls: "dpc-history" });
    buttons(this.historyBar, [
      ["undo", "undo-2", "실행 취소", () => this.plugin.history.replay()],
      ["redo", "redo-2", "다시 실행", () => this.plugin.history.replay(true)],
    ]);
    this.refreshHistory();
    this.mode = button(bar, "search", "이 날짜에서 찾기", () => this.focus(!this.search));
    this.input = bar.createEl("input", { attr: { type: "text", autocomplete: "off" } });
    this.count = bar.createSpan({ cls: "dpc-match-count" });
    buttons(bar, [
      ["prev", "chevron-up", "이전 결과", () => this.step(-1)],
      ["next", "chevron-down", "다음 결과", () => this.step(1)],
      ["add", "corner-down-left", "바로 추가", () => this.submit()],
    ]);
    this.preview = root.createDiv({ cls: "dpc-quick-preview" });
    setIcon(this.preview.createSpan(), "calendar-clock");
    this.previewLabel = this.preview.createSpan({ attr: { role: "status", "aria-atomic": "true" } });
    this.conflict = button(this.preview, "chevron-down", "겹치는 일정", () => this.toggleConflict(this.conflictInfo.hidden));
    this.conflict.addClass("dpc-quick-conflict");
    this.conflictCount = this.conflict.createSpan({ attr: { "aria-live": "polite", "aria-atomic": "true" } });
    this.conflictInfo = root.createDiv({ cls: "dpc-quick-conflict-info" });
    this.toggleConflict(false);
    this.clearArea = button(this.preview, "x", "단축키 분류 해제", () => {
      this.commandAreas.delete(this.view.date);
      this.refreshPreview();
      this.input.focus();
    });
    this.setMode(false);
    this.input.addEventListener("input", () => {
      this.input.removeAttribute("aria-invalid");
      if (this.search) this.find(true);
      else this.add.disabled = !this.input.value.trim();
      this.refreshPreview();
    });
    const focusin = event => {
      this.weekAim = null;
      if (this.actions.contains(event.target) || event.target.closest(".dpc-selected-time-guides")) return;
      const entry = this.byShell.get(event.target);
      if (entry) {
        this.tabStop(entry);
        this.showActions(entry);
      } else this.showActions(null);
    };
    const historyKey = event => {
      if (!root.contains(event.target) || composing(event) || event.altKey || event.defaultPrevented ||
          !(event.ctrlKey || event.metaKey) || event.target.closest("input, textarea, select, [contenteditable=true]")) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const selection = this.plugin.timelineSelection;
      if (selection?.preview.textContent && selection.selection.contains(event.target)) {
        this.plugin.focusTimelineElement(selection.shell);
        return;
      }
      if (!event.repeat) this.plugin.history.replay(key === "y" || event.shiftKey);
    };
    const stopHistory = listen(root.ownerDocument.defaultView, { keydown: historyKey });
    const stopFocus = listen(root, { focusin, keydown: event => this.key(event) }, false);
    this.destroy = () => {
      stopHistory();
      stopFocus();
    };
  }

  refreshHistory() {
    const { past, future } = this.plugin.history;
    for (const [el, stack, label] of [[this.undo, past, "실행 취소"], [this.redo, future, "다시 실행"]]) {
      const step = stack.at(-1);
      if (!step && el === el.ownerDocument.activeElement) this.view.contentEl.focus({ preventScroll: true });
      el.disabled = !step;
      labelControl(el, step ? label + ": " + step.label : label);
    }
  }

  updateLabel(entry) {
    const { item, shell } = entry;
    const { title, area } = item.summary ?? parsePlannerSummary(item.raw);
    entry.label = title?.replace(BLOCK_ID_PATTERN, "") || area || "제목 없음";
    entry.time = timeLabel(item);
    entry.terms = normalized([entry.label, visibleTaskText(item.raw), item.path, area, entry.time].join(" "));
    const day = this.view.lanes ? item.date : "";
    shell.setAttribute("aria-label", [day, entry.time, entry.label, area, item.path].filter(Boolean).join(", "));
  }

  describe(entry) {
    const { item, shell } = entry;
    this.updateLabel(entry);
    shell.tabIndex = -1;
    shell.setAttribute("role", "group");
    shell.setAttribute("aria-keyshortcuts", "Enter Control+Enter ArrowUp ArrowDown" +
      " Shift+Space Control+ArrowUp Control+ArrowDown" +
      (this.view.lanes ? " Control+ArrowLeft Control+ArrowRight" + (item.start === null ? "" : " ArrowLeft ArrowRight") : "") +
      (item.start === null ? "" : " Shift+ArrowUp Shift+ArrowDown Shift+ArrowLeft Shift+ArrowRight"));
    this.byShell.set(shell, entry);
    if (item.start === null && item.children.length) {
      shell.addEventListener("keydown", event => {
        if (event.target === shell && event.key === "ArrowRight" && !event.altKey && !event.ctrlKey && !event.metaKey) {
          const toggle = shell.querySelector(".dpc-subtask-toggle");
          if (toggle) {
            event.preventDefault();
            toggle.click();
            this.live.textContent = toggle.getAttribute("aria-expanded") === "true" ? "하위 작업 펼침" : "하위 작업 접힘";
          }
        }
      });
    }
  }

  refresh(allDay, timed, items) {
    const { cards } = this.view;
    this.items = items;
    for (const list of [allDay, timed]) {
      if (!list.length) continue;
      const key = list === timed ? "timedTab" : "dayTab";
      const current = cards.get(this[key]?.item.id);
      this.tabStop(current && (current.item.start === null) === (list === allDay) ? current : cards.get(list[0].id));
    }
    if (this.target && !this.target.shell.isConnected) this.showActions(null);
    else if (this.target?.item.start === null) this.updateSlot();
    else if (this.target?.item.nextEnd && !this.group(this.target)) this.caption.textContent = this.target.time;
    if (this.search) this.find(false);
    else if (this.previewTime) this.refreshConflict();
  }

  tabStop(entry) {
    const key = entry.item.start === null ? "dayTab" : "timedTab";
    if (this[key] === entry) return;
    if (this[key]) {
      this[key].shell.tabIndex = -1;
      const oldToggle = this[key].shell.querySelector(".dpc-subtask-toggle");
      if (oldToggle) oldToggle.tabIndex = -1;
    }
    entry.shell.tabIndex = 0;
    const toggle = entry.shell.querySelector(".dpc-subtask-toggle");
    if (toggle) toggle.tabIndex = 0;
    this[key] = entry;
  }

  setMode(search) {
    this.search = search;
    this.historyBar.hidden = this.undo.hidden = this.redo.hidden = search;
    setIcon(this.mode, search ? "x" : "search");
    labelControl(this.mode, search ? "찾기 닫기" : this.view.lanes ? "이번 주에서 찾기" : "이 날짜에서 찾기");
    this.input.placeholder = search ? "제목, 분류, 파일 검색" : "빠른 추가";
    const searchLabel = this.view.lanes ? "주간 작업 검색" : "이 날짜의 작업 검색";
    this.input.setAttribute("aria-label", search ? searchLabel : "빠른 추가, 제목 또는 시간과 제목");
    if (!search) this.view.focusDate?.(this.view.date);
    this.prev.hidden = this.next.hidden = this.count.hidden = !search;
    this.add.hidden = search;
    this.add.disabled = !this.input.value.trim();
    this.input.removeAttribute("aria-invalid");
    this.refreshPreview();
  }

  focusArea(area) {
    if (this.saving) return;
    this.commandAreas.set(this.view.date, area);
    this.focus(false);
    this.refreshPreview();
  }

  refreshPreview(date = this.view.date) {
    const pinned = this.commandAreas.get(date);
    let label = pinned || "";
    this.previewTime = null;
    if (!this.search && this.input.value.trim()) {
      try {
        const parsed = parseQuickTask(this.input.value, date, this.plugin.settings);
        if (parsed.timeRange) this.previewTime = { date: parsed.date, ...parseTimeRangeToMinutes(parsed.timeRange) };
        if (parsed.natural || parsed.area || pinned || parsed.timeRange) {
          if (this.previewTime?.nextEnd) this.previewTime.tomorrow = shiftDate(parsed.date, 1);
          label = [parsed.date, this.previewTime ? timeLabel(this.previewTime) : "종일", parsed.area || pinned].filter(Boolean).join(" · ");
        }
      } catch {
        // While composing a Korean syllable, the shortcut or clock can be incomplete.
      }
    }
    this.preview.hidden = this.search || !label;
    this.clearArea.hidden = !pinned;
    if (this.previewLabel.title !== label) this.previewLabel.textContent = this.previewLabel.title = label;
    this.refreshConflict();
  }

  toggleConflict(open) {
    this.conflictInfo.hidden = !open;
    this.conflict.setAttribute("aria-expanded", String(open));
  }

  refreshConflict() {
    const { conflict, previewTime: time, view } = this;
    let summary = "", details = "";
    this.incomplete = false;
    if (time) {
      const { date, start, end, tomorrow, nextEnd } = time;
      // A typed date can be outside the displayed months. Never load a feed on a keystroke.
      const events = view.schedule(date, false);
      const issue = availabilityIssue(this.plugin, tomorrow ? [date, tomorrow] : [date]);
      this.incomplete = Boolean(issue);
      const busy = events.filter(row => row.start == null ? row.external || row.series :
        rangesOverlap(start, end, row.start, row.end));
      if (tomorrow) {
        const existing = new Set(busy.map(row => row.id));
        for (const row of view.schedule(tomorrow, false)) {
          if (row.sourceId && existing.has(row.sourceId)) continue;
          if (row.start == null ? row.external || row.series : row.start < nextEnd) busy.push(row);
        }
      }
      if (busy.length) {
        summary = "겹침 " + busy.length + "건" + (issue ? "+" : "");
        const labels = busy.slice(0, 3).map(row => timeLabel(row) + " " + (row.title?.replace(BLOCK_ID_PATTERN, "") || "제목 없음"));
        if (busy.length > 3) labels.push("외 " + (busy.length - 3) + "건");
        if (!issue && !tomorrow) {
          const from = Math.max(start, (view.profile?.start ?? 0) * 60);
          const until = (view.profile?.end ?? 24) * 60;
          const snap = Number(this.plugin.settings.timelineCreateSnapMinutes) || 10;
          const free = gaps(date, events, from, until, snap).find(gap => gap.end - gap.start >= end - start);
          if (free) labels.push("이후 빈 시간: " + formatTimeRange(free.start, free.start + end - start));
        }
        details = labels.join("\n");
      } else if (issue) summary = "확인 필요";
      if (issue) details = [details, view.showsDate(date) ? issue :
        "모든 일정을 확인하지 못했습니다. 해당 날짜를 열어 확인하세요."].filter(Boolean).join("\n");
    }
    if (this.conflictCount.textContent === summary && conflict.title === details && conflict.hidden === !summary) return;
    if (!summary) {
      if (conflict === conflict.ownerDocument.activeElement) this.input.focus({ preventScroll: true });
      this.toggleConflict(false);
    }
    conflict.hidden = !summary;
    this.conflictCount.textContent = summary;
    conflict.setAttribute("aria-label", summary + " 상세");
    conflict.title = this.conflictInfo.textContent = details;
    if (summary) this.input.setAttribute("aria-description", summary + ". " + details);
    else this.input.removeAttribute("aria-description");
  }

  hasDraft() {
    return this.drafts.size > 0 || Boolean((this.search ? this.draft : this.input.value)?.trim());
  }

  changeDate(previous, next) {
    const value = this.search ? this.draft : this.input.value;
    if (value?.trim()) this.drafts.set(previous, value);
    const saved = this.drafts.get(next) || "";
    this.drafts.delete(next);
    if (this.search) this.draft = saved;
    else {
      this.input.value = saved;
      this.input.removeAttribute("aria-invalid");
      this.add.disabled = this.saving || !saved;
    }
    this.refreshPreview(next);
  }

  focus(search) {
    if (this.saving) return;
    if (this.search !== search) {
      if (search) this.draft = this.input.value;
      this.input.value = search ? "" : this.draft || "";
      this.clearMatch();
      this.setMode(search);
      if (search) this.find(true);
    }
    this.input.focus();
    if (search) this.input.select();
  }

  async submit() {
    if (this.saving || this.search || !this.input.value.trim()) return;
    const { view } = this;
    const date = view.date;
    let line, path, parsed;
    try {
      parsed = parseQuickTask(this.input.value, date, this.plugin.settings);
      path = view.dailyPath(parsed.date);
      if (!path) return;
      line = formatQuickTask(parsed, this.plugin.settings, this.commandAreas.get(date) || timelineArea(this.plugin, path));
    } catch (error) {
      this.input.setAttribute("aria-invalid", "true");
      this.live.textContent = error.message;
      new Notice(error.message);
      return;
    }
    this.input.focus();
    this.saving = this.input.readOnly = this.add.disabled = true;
    try {
      if (!await view.saveTask(path, line)) return;
      rememberArea(this.plugin, explicitArea(line));
      this.commandAreas.delete(date);
      if (date === view.date) this.input.value = "";
      else this.drafts.delete(date);
      const message = "추가됨: " + (parsed.date !== date ? parsed.date + " · " : "") + parsePlannerSummary(line).title;
      this.live.textContent = message;
      new Notice(message, 1600);
    } catch (error) {
      console.error("Daily Planner Custom: quick add failed", error);
      new Notice("저장을 확인하지 못했습니다. 입력은 유지했습니다.");
    } finally {
      this.saving = this.input.readOnly = false;
      this.add.disabled = !this.input.value.trim();
      this.refreshPreview();
    }
    if (date === view.date && !this.input.value && date !== parsed.date) view.go(parsed.date);
  }

  clearMatch() {
    this.match?.shell.classList.remove("dpc-found");
    this.match = null;
  }

  find(reset) {
    const query = normalized(this.input.value.trim()).split(/\s+/);
    this.matches = query[0] ? this.items.map(item => this.view.cards.get(item.id))
      .filter(entry => query.every(word => entry.terms.includes(word))) : [];
    const index = reset ? 0 : Math.max(0, this.matches.findIndex(entry => entry.item.id === this.match?.item.id));
    this.prev.disabled = this.next.disabled = this.matches.length < 2;
    this.highlight(index, reset);
  }

  step(delta) {
    if (!this.matches.length) return;
    this.highlight((this.matches.indexOf(this.match) + delta + this.matches.length) % this.matches.length, true);
  }

  highlight(index, scroll) {
    const entry = this.matches[index];
    if (entry !== this.match) {
      this.clearMatch();
      this.match = entry;
      entry?.shell.classList.add("dpc-found");
    }
    this.count.textContent = entry ? `${index + 1}/${this.matches.length}` : this.input.value ? "0건" : "";
    if (scroll) {
      this.live.textContent = entry ? `${this.count.textContent}, ${entry.time}, ${entry.label}` : "검색 결과 없음";
      if (entry) this.reveal(entry, "center");
    }
  }

  reveal(entry, block = "nearest") {
    this.view.needsPosition = false;
    if (entry.item.start === null) this.view.revealAllDay();
    entry.shell.scrollIntoView?.({ block, inline: "nearest" });
  }

  select(entry, focusOnly = false) {
    if (!entry) return;
    this.reveal(entry);
    if (focusOnly) this.plugin.focusTimelineElement(entry.shell);
    else this.plugin.selectPlannerCard(entry.block);
  }

  acrossWeek(entry, direction, focusOnly) {
    const { date, start } = entry.item;
    // Keep aiming at the original time when crossing a sparsely populated day.
    const aim = this.weekAim?.id === entry.item.id && this.weekAim.start === start
      ? this.weekAim.minute : start;
    const days = Array.from(this.view.lanes.keys());
    const current = days.indexOf(date);
    let column = Infinity, distance = Infinity, target;
    for (const item of this.items) {
      if ((item.start === null) !== (start === null)) continue;
      const offset = direction * (days.indexOf(item.date) - current);
      if (offset <= 0 || offset > column) continue;
      const difference = start === null ? 0 : Math.abs(item.start - aim);
      if (offset === column && difference >= distance) continue;
      column = offset;
      distance = difference;
      target = item;
    }
    if (!target) {
      this.live.textContent = direction < 0 ? "이전 열에 같은 유형의 작업이 없습니다." : "다음 열에 같은 유형의 작업이 없습니다.";
      return;
    }
    this.select(this.view.cards.get(target.id), focusOnly);
    this.weekAim = { id: target.id, start: target.start, minute: aim };
  }

  group(entry) {
    const selected = this.plugin.timelineSelectedBlocks;
    if (!entry || selected.size < 2 || !selected.has(entry.shell)) return null;
    const entries = Array.from(selected, shell => this.byShell.get(shell));
    if (!entries.every(row => row?.shell.isConnected)) return null;
    const unique = entries.filter(row => !row.item.sourceId || !selected.has(this.view.cards.get(row.item.sourceId)?.shell));
    return unique.length > 1 ? unique : null;
  }

  moveDate(entry, targetDate) {
    if (!entry?.shell.isConnected || this.plugin.timelinePointerState) return;
    new MoveDateModal(this.group(entry) || [entry], targetDate).open();
  }

  openMenu(entry, anchor) {
    if (!entry?.shell.isConnected) return;
    this.plugin.openAreaContextMenu(anchor, entry.block, getAreaFromPlannerBlock(entry.block));
  }

  showActions(entry) {
    this.target = entry;
    this.actions.hidden = !entry;
    this.layout.hidden = Boolean(entry);
    if (!entry) return;
    this.view.focusDate?.(entry.item.date);
    const group = this.group(entry);
    const entries = group || [entry];
    const bounds = shiftBounds(entries);
    this.caption.textContent = group ? group.length + "개 선택" : entry.item.start !== null ? entry.time : entry.label;
    this.caption.title = entry.label;
    labelControl(this.dateButton, group ? group.length + "개 작업 날짜 이동" : "날짜 이동");
    this.assign.hidden = Boolean(group) || entry.item.start !== null;
    if (!this.assign.hidden) this.updateSlot();
    const snap = Number(this.plugin.settings.timelineResizeSnapMinutes);
    this.finish.hidden = !canComplete(entries);
    labelControl(this.finish, group ? "선택한 작업 " + group.length + "개 완료 처리" : "완료 처리");
    this.properties.hidden = this.source.hidden = Boolean(group);
    this.interval.hidden = !group || !bounds;
    if (group && bounds && this.lastSnap !== snap) {
      this.lastSnap = snap;
      this.interval.empty();
      for (const n of [...new Set([snap, 5, 10, 15, 30, 60])].sort((a, b) => a - b)) {
        this.interval.createEl("option", { text: n + "분", value: String(n) });
      }
      this.interval.value = String(snap);
    }
    const step = group ? Number(this.interval.value) : snap;
    for (const [el, label] of [[this.earlier, "앞당기기"], [this.later, "늦추기"]]) {
      el.hidden = !bounds;
      labelControl(el, step + "분 " + label);
    }
    this.earlier.disabled = !bounds || -step < bounds.min;
    this.later.disabled = !bounds || step > bounds.max;
  }

  availableSlot(entry = this.target) {
    const { settings } = this.plugin;
    const date = entry?.item.date ?? this.view.date;
    if (this.view.pendingRender || availabilityIssue(this.plugin, [date])) return null;
    const profile = this.view.profile;
    const options = profile ? { ...settings, timelineStartHour: Math.max(profile.start, settings.timelineStartHour) } : settings;
    const slot = firstFreeSlot(this.view.schedule(date), date, options);
    return profile && slot?.end > profile.end * 60 ? null : slot;
  }

  updateSlot() {
    this.slot = this.availableSlot();
    const issue = !this.slot && availabilityIssue(this.plugin, [this.target.item.date]);
    this.assign.disabled = !this.slot;
    this.assign.textContent = this.slot ? formatMinutes(this.slot.start) + " 배정" : issue ? "일정 확인 필요" : "빈 시간 없음";
    labelControl(this.assign, this.slot ? formatTimeRange(this.slot.start, this.slot.end) + " 빈 시간에 배정" :
      issue || "일정 로딩 상태와 남은 시간을 확인하세요.");
  }

  async schedule(entry = this.target, proposed = this.slot) {
    if (this.moving || !entry?.shell.isConnected || entry.item.start !== null) return;
    const { item } = entry;
    const valid = () => {
      const slot = this.availableSlot(entry);
      if (entry.shell.isConnected && entry.item === item && slot &&
          proposed?.start === slot.start && proposed.end === slot.end) return true;
      if (entry === this.target) this.updateSlot();
      new Notice("빈 시간이 바뀌었습니다. 다시 확인하세요.");
      return false;
    };
    if (valid()) await this.changeTime(entry, proposed.start, proposed.end, valid);
  }

  edit(source, entry = this.target) {
    if (!entry?.shell.isConnected) return;
    if (source) this.plugin.revealPlannerBlockSource(entry.block);
    else this.plugin.openPlannerBlockEditModal(entry.block);
  }

  async move(direction, entry = this.target) {
    if (!entry?.shell.isConnected || this.moving || this.plugin.timelinePointerState) return;
    const { start, end } = entry.item;
    const group = this.group(entry);
    const delta = direction * Number(group ? this.interval.value : this.plugin.settings.timelineResizeSnapMinutes);
    const bounds = shiftBounds(group || [entry]);
    if (!bounds || !Number.isInteger(delta) || !delta) return;
    if (delta < bounds.min || delta > bounds.max) {
      this.live.textContent = shiftLimitMessage;
      return;
    }
    if (group) {
      this.moving = true;
      try {
        await this.plugin.shiftPlannerBlocks(group, delta);
      } finally {
        this.moving = false;
      }
      return;
    }
    await this.changeTime(entry, start + delta, end + delta);
  }

  async changeTime(entry, start, end, validate) {
    this.moving = true;
    try {
      this.select(entry);
      const range = formatTimeRange(start, end);
      const changed = validate
        ? await this.plugin.changePlannerBlocks([entry], item => replaceOrPrependTimeRange(item.raw, range),
          "빈 시간에 배정", undefined, validate)
        : await this.plugin.updatePlannerBlockTime(entry.block, start, end);
      if (changed) {
        this.live.textContent = entry.label + ", " + formatTimeRange(start, end);
        const updated = this.view.cards.get(entry.item.id);
        if (updated?.shell === this.view.contentEl.ownerDocument.activeElement) this.reveal(updated);
      }
    } catch (error) {
      console.error("Daily Planner Custom: nudge failed", error);
      new Notice("시간을 변경하지 못했습니다.");
    } finally {
      this.moving = false;
    }
  }

  dismiss() {
    this.plugin.clearPlannerSelection();
    this.showActions(null);
    this.input.focus({ preventScroll: true });
  }

  key(event) {
    if (composing(event) || event.defaultPrevented || event.altKey || this.plugin.timelinePointerState) return;
    const { key, target, shiftKey } = event;
    const mod = event.ctrlKey || event.metaKey;
    const entry = this.byShell.get(target);
    let action;
    if (key === "Escape" && !this.conflictInfo.hidden && (target === this.conflict || target === this.input)) action = () => {
      this.toggleConflict(false);
      this.input.focus();
    };
    else if (entry && (key === "ContextMenu" || (key === "F10" && shiftKey))) action = () => this.openMenu(entry, entry.shell);
    else if (entry && !mod && key === "/") action = () => this.focus(true);
    else if (target === this.input && !mod) {
      if (key === "Escape" && this.search) action = () => this.focus(false);
      else if (key === "Escape" && this.commandAreas.has(this.view.date)) action = () => this.clearArea.click();
      if (key === "Enter" && !this.search) action = () => this.submit();
      if (key === "Enter" && this.search && this.match) action = () => {
        const result = this.match;
        this.focus(false);
        this.select(result);
      };
      if (this.search && (key === "ArrowDown" || key === "ArrowUp")) action = () => this.step(key === "ArrowUp" ? -1 : 1);
    } else if (key === "Escape" && (this.target || entry)) action = () => this.dismiss();
    else if (entry) {
      if (key === "Enter") action = () => this.edit(mod, entry);
      else if (!mod && key === "o") action = () => this.edit(true, entry);
      else if (!mod && key === " ") action = () => {
        if (!shiftKey) return this.select(entry);
        this.plugin.toggleTimelineBlockSelection(entry.block, true);
        const count = this.plugin.timelineSelectedBlocks.size + Number(!!this.plugin.allDaySelectedShell);
        this.live.textContent = count ? count + "개 작업 선택" : "선택 해제";
      };
      else {
        const arrow = key === "ArrowUp" || key === "ArrowDown";
        const delta = key === "ArrowUp" ? -1 : 1;
        const horizontal = key === "ArrowLeft" || key === "ArrowRight";
        if (horizontal && !shiftKey && this.view.lanes && (mod || entry.item.start !== null)) {
          action = () => this.acrossWeek(entry, key === "ArrowLeft" ? -1 : 1, mod);
        } else if (horizontal && shiftKey && !mod && entry.item.start !== null && !this.group(entry)) action = () => {
          this.select(entry);
          const selection = this.plugin.timelineSelection;
          const guide = key === "ArrowLeft" ? selection?.startGuide : selection?.endGuide;
          guide?.querySelector(".dpc-time-guide-handle").focus();
        };
        else if (arrow && shiftKey && !mod) action = () => this.move(delta, entry);
        else if ((arrow && !shiftKey) || (!mod && (key === "Home" || key === "End"))) action = () => {
          const items = this.items.filter(item => item.start !== null || this.view.allDayVisible);
          const current = items.findIndex(item => item.id === entry.item.id);
          const index = key === "Home" ? 0 : key === "End" ? items.length - 1 : current + delta;
          if (!items[index] || (mod && current < 0)) return;
          this.select(this.view.cards.get(items[index].id), mod);
        };
      }
    }
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat || key.startsWith("Arrow") && !shiftKey) action();
  }
}
