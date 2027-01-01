import { Menu, Modal, Notice } from "obsidian";
import { AreaStyleModal } from "./dialogs.mjs";
import { getPlannerBlockShell } from "./dom.mjs";
import { changeOccurrence } from "./repeats.mjs";
import { shiftBounds, formatMinutes, formatTimeRange } from "./time.mjs";
import { formatLocalDate, shiftDate } from "./tasks.mjs";
import { taskSurface } from "./task-text.mjs";
import { ReflowDialog } from "./reflow-dialog.mjs";

// Optional actions and entire groups disappear when they don't apply.
function showMenu(anchor, ...groups) {
  const menu = new Menu();
  let first = true;
  for (const group of groups) {
    const actions = group.filter(Boolean);
    if (!actions.length) continue;
    if (!first) menu.addSeparator();
    first = false;
    for (const [label, icon, action] of actions) {
      menu.addItem(item => {
        item.setTitle(label).setIcon(icon).onClick(action);
        if (icon === "trash-2") item.setWarning?.(true);
      });
    }
  }
  if (anchor.getBoundingClientRect) {
    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 3 });
  } else menu.showAtMouseEvent(anchor);
}

function settings(plugin, tab) {
  plugin.settingsTab.category = tab;
  plugin.app.setting?.open();
  plugin.app.setting?.openTabById?.(plugin.manifest.id);
}

export function plannerMenu(view, anchor, at) {
  const p = view.plugin;
  const date = view.date;
  const time = at == null ? "" : formatTimeRange(at, at + p.settings.defaultTaskMinutes);
  const linked = p.calendars.sources.some(s => s.enabled);
  showMenu(anchor, [
    [time ? formatMinutes(at) + "에 작업 추가" : "작업 추가", "plus", () => view.createTask(null, { timeRange: time })],
    ["반복 일정 추가", "repeat", () => p.openRepeat(date)],
    ["반복 일정 관리", "list-restart", () => p.manageRepeats(date)],
  ], [
    ["오늘로 이동", "calendar-check", () => view.go(formatLocalDate(new Date()))],
    ["작업 찾기", "search", () => view.tools.focus(true)],
    ["미배정 작업함", "inbox", () => view.inbox.open(true)],
    ["일정 자동 재배치", "list-restart", () => new ReflowDialog(view, date).open()],
    view.lanes ? ["시간표 표시 범위", "sliders-horizontal", () => view.customize()] :
      ["주간 타임라인 열기", "columns-3", () => p.openWeek(date)],
  ], [
    linked && ["외부 캘린더 새로고침", "refresh-cw", () => p.calendars.refreshWithNotice()],
    ["캘린더 연결 관리", "calendar-days", () => settings(p, "캘린더")],
    ["플래너 설정", "settings", () => settings(p, "일반")],
  ]);
}

export function eventMenu(plugin, item, card, anchor) {
  const { series, origin, date } = item;
  if (!series) {
    showMenu(anchor, [
      ["일정 상세 보기", "lock", () => card.click()],
    ], [
      ["이 캘린더 새로고침", "refresh-cw", () => plugin.calendars.refreshWithNotice(item.external)],
      ["캘린더 연결 관리", "calendar-days", () => settings(plugin, "캘린더")],
    ]);
    return;
  }
  const change = (next, label) => plugin.history.changeSeries(series, changeOccurrence(series, origin, next), label);
  showMenu(anchor, [
    ["이 회차만 수정", "pencil", () => plugin.openRepeat(date, series, origin)],
    series.exceptions[origin] && ["원래 회차 복원 · " + origin, "rotate-ccw", () => change(undefined, "회차 복원")],
  ], [
    ["반복 전체 수정", "repeat", () => plugin.openRepeat(date, series)],
    ["반복 일정 관리", "list-restart", () => plugin.manageRepeats(date)],
  ], [
    ["이 회차 제외", "calendar-minus", () => change(null, "회차 제외")],
  ]);
}

export function taskMenu(plugin, anchor, block, area) {
  const entry = plugin.ownBlocks.get(block);
  const tools = entry?.view.tools;
  const group = tools?.group(entry);
  const selected = plugin.getSelectedTimelineBlocks();
  const targets = entry ? (group || [entry]).map(row => row.block) :
    selected.some(card => getPlannerBlockShell(card) === getPlannerBlockShell(block)) ? selected : [block];
  const label = targets.length > 1 ? "선택한 작업 " + targets.length + "개 " : "";
  const edit = [], schedule = [];
  if (entry) {
    const entries = group || [entry];
    if (canComplete(entries)) edit.push([label + "완료 처리", "check-circle", () => complete(plugin, entries)]);
    if (!group) {
      edit.push(["작업 속성", "pencil", () => plugin.openPlannerBlockEditModal(block)],
        ["원문 열기", "file-text", () => plugin.revealPlannerBlockSource(block)]);
      const studio = plugin.app?.plugins?.getPlugin?.("record-studio") ?? plugin.app?.plugins?.plugins?.["record-studio"];
      if (studio?.openTimer) edit.push(["활동 타이머", "timer", () => studio.openTimer(entry.item)]);
    }
    if (!group && entry.item.nextEnd) {
      const { item, view } = entry;
      const back = item.sourceDate;
      edit.push([back ? "전날 시작 보기" : "다음 날 이어보기", back ? "arrow-left" : "arrow-right", () => {
        view.go(back || shiftDate(item.date, 1));
        const other = view.cards.get(item.sourceId || item.id + ":next");
        if (other) tools.select(other);
        else new Notice("현재 보기에서 이어지는 시간대가 숨겨져 있습니다.");
      }]);
    }
    if (!group && entry.item.start === null) {
      const slot = tools.availableSlot(entry);
      if (slot) schedule.push([formatMinutes(slot.start) + " 빈 시간에 배정", "clock", () => tools.schedule(entry, slot)]);
    }
    schedule.push([label + "날짜 이동", "calendar-days", () => tools.moveDate(entry)]);
    const bounds = shiftBounds(entries);
    if (bounds) {
      const step = Number(group && tools.interval.value || plugin.settings.timelineResizeSnapMinutes);
      for (const delta of [-step, step]) {
        if (delta < bounds.min || delta > bounds.max) continue;
        schedule.push([label + step + (delta < 0 ? "분 앞당기기" : "분 늦추기"),
          delta < 0 ? "arrow-up" : "arrow-down", () => plugin.shiftPlannerBlocks(entries, delta)]);
      }
    }
  }
  showMenu(anchor, edit, schedule, [
    !group && [area + " 색상/외형 변경", "palette", () => new AreaStyleModal(plugin.app, plugin, area).open()],
    !entry && ["플래너 설정", "settings", () => settings(plugin, "일반")],
  ], [
    [(label || "이 작업 ") + "삭제", "trash-2", () => plugin.deletePlannerBlocks(targets, true)],
  ]);
}

export function canComplete(entries) {
  // Preserve custom checkbox workflows and Tasks' own recurrence handling.
  const unfinished = child => !child.done || child.children.some(unfinished);
  return entries.every(({ item }) => /^\s*[-*+]\s+\[ ?\]/.test(item.raw) &&
    !/🔁|\b(?:recurrence|repeat)::/i.test(taskSurface(item.raw)) && !item.children.some(unfinished));
}

export async function complete(plugin, entries) {
  if (!canComplete(entries) || entries.some(row => !row.shell.isConnected)) return;
  const label = entries.length + "개 작업 완료";
  const ok = await plugin.changePlannerBlocks(entries, item => item.raw.replace(/^(\s*[-*+]\s+)\[ ?\]/, "$1[x]"), label);
  if (!ok) return;
  plugin.clearPlannerSelection();
  new Notice(label, 1800);
}

export function confirmRemoval(plugin, count, lines) {
  return new Promise(resolve => {
    const modal = new Modal(plugin.app);
    modal.setTitle("작업 " + count + "개를 삭제할까요?");
    modal.contentEl.createEl("p", { text: lines > count ?
      "하위 목록과 들여쓴 내용을 포함해 원문 " + lines + "줄이 삭제됩니다." : "선택한 원문 " + lines + "줄이 삭제됩니다." });
    const actions = modal.contentEl.createDiv({ cls: "modal-button-container" });
    const cancel = actions.createEl("button", { text: "취소" });
    cancel.onclick = () => modal.close();
    actions.createEl("button", { text: "삭제", cls: "mod-warning" }).onclick = () => {
      resolve(true);
      modal.close();
    };
    modal.onClose = () => resolve(false);
    modal.open();
    cancel.focus();
  });
}
