import { buildTaskLine, formatLocalDate, parsePlannerSummary, removeMarkerTags } from "./tasks.mjs";
import { taskSurface } from "./task-text.mjs";
import { clockEnd, parseTimeToMinutes, formatTimeRange } from "./time.mjs";
import { quickShortcut } from "./shortcuts.mjs";
import { explicitArea, withoutArea } from "./area-defaults.mjs";
import { koreanSchedule } from "./korean-input.mjs";
import { gaps } from "./auto-plan.mjs";

export function firstFreeSlot(events, date, settings, now = new Date()) {
  const snap = Math.max(1, Number(settings.timelineCreateSnapMinutes) || 10);
  const length = settings.defaultTaskMinutes;
  let from = Number(settings.timelineStartHour) * 60;
  if (date === formatLocalDate(now)) {
    from = Math.max(from, now.getHours() * 60 + now.getMinutes() + (now.getSeconds() || now.getMilliseconds() ? 1 : 0));
  }
  const slot = gaps(date, events, from, 1440, snap).find(gap => gap.end - gap.start >= length);
  return slot ? { start: slot.start, end: slot.start + length } : null;
}

export function parseQuickTask(value, date, settings, now = new Date()) {
  let title = value.trim();
  let timeRange = "";
  let natural = false;
  const duration = settings.defaultTaskMinutes;
  if (/[\r\n]/.test(title) || /⏳|\b(?:scheduled|start)::/i.test(taskSurface(title))) {
    throw Error("예약 날짜는 타임라인에서 선택하세요.");
  }
  let shortcut = quickShortcut(title, settings);
  if (shortcut) title = shortcut.rest;
  if (settings.naturalQuickInput) {
    if (title.startsWith("\\")) title = title.slice(1).trimStart();
    else {
      ({ title, date, timeRange, natural } = koreanSchedule(title, date, duration, now));
      if (!shortcut && natural) {
        shortcut = quickShortcut(title, settings);
        if (shortcut) title = shortcut.rest;
      }
    }
  }
  if (/^\d{1,2}:/.test(title)) {
    if (timeRange) throw Error("시작 시간을 하나만 지정하세요.");
    const clock = title.match(/^(\d{1,2}:\d{2})(?:\s*[-–—~]\s*(\d{1,2}:\d{2}))?(?:\s+|$)/);
    const start = parseTimeToMinutes(clock?.[1]);
    const end = clock?.[2] ? parseTimeToMinutes(clock[2]) : clockEnd(start + duration);
    title = title.slice(clock?.[0].length || 0);
    if (start === null || start === 1440 || end === null || end === start || /^[-–—~]/.test(title)) {
      throw Error("시간을 확인하세요. 예: 09:00-10:00 회의");
    }
    timeRange = formatTimeRange(start, end);
  }
  if (!shortcut && timeRange) {
    shortcut = quickShortcut(title, settings);
    if (shortcut) title = shortcut.rest;
  }
  const explicit = explicitArea(title);
  if ((taskSurface(title).match(/(?:^|\s)#area\/[^\s#]+/g) || []).length > 1) throw Error("분류는 하나만 지정하세요.");
  if (shortcut && (explicit || /^;\S/.test(title))) throw Error("분류는 하나만 지정하세요.");
  const area = shortcut?.area || explicit;
  if (explicit) title = withoutArea(title);
  title = removeMarkerTags(title, ["#task"]).trim();
  if (/\b\d{1,2}:\d{2}\b|\b\d{1,2}\.\d{2}\s*[-–—]\s*\d{1,2}\.\d{2}\b/.test(taskSurface(title))) {
    throw Error("시간은 제목 앞에 입력하세요.");
  }
  if (!parsePlannerSummary(title).title) throw Error("작업 제목을 입력하세요.");
  return { title, area, timeRange, date, natural };
}

export function formatQuickTask(parsed, settings, fallback = "") {
  const { title, area, timeRange, date } = parsed;
  return buildTaskLine({ title, area: area || fallback, timeRange, scheduledDate: date, scheduledMarker: settings.scheduledMarker });
}

export function quickTask(value, date, settings, fallback = "") {
  return formatQuickTask(parseQuickTask(value, date, settings), settings, fallback);
}
