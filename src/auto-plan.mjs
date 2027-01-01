import { formatLocalDate, isValidPlannerDate, shiftDate } from "./tasks.mjs";
import { TIME_RANGE_CAPTURE_PATTERN } from "./config.mjs";
import { taskSurface } from "./task-text.mjs";
import { parseTimeToMinutes, taskLength } from "./time.mjs";

export const levels = ["최우선", "높음", "중간", "보통", "낮음", "최저"];
const ranks = new Map([["🔺", 0], ["⏫", 1], ["🔼", 2], ["🔽", 4], ["⏬", 5]]);

export function priorityOf(raw) {
  raw = taskSurface(raw);
  const marker = raw.match(/[🔺⏫🔼🔽⏬]/u)?.[0];
  if (marker) return ranks.get(marker);
  const value = raw.match(/[\[(]priority::\s*([a-z가-힣]+)\s*[\])]/i)?.[1]?.toLowerCase();
  const index = ["highest", "high", "medium", "normal", "low", "lowest"].indexOf(value);
  return index >= 0 ? index : levels.includes(value) ? levels.indexOf(value) : 3;
}

function deadline(raw) {
  const date = taskSurface(raw).match(/(?:📅|[\[(]due::)\s*(\d{4}-\d{2}-\d{2})/i)?.[1];
  return date && isValidPlannerDate(date) ? date : "";
}

export function availabilityIssue({ indexReady, index, calendars }, dates) {
  if (!indexReady || index.failed.size || index.pending.size) return "노트 색인이 끝나지 않았거나 읽지 못한 노트가 있습니다.";
  for (const source of calendars.sources) {
    if (!source.enabled) continue;
    const state = calendars.states.get(source.id);
    if (state?.error || state?.skipped) return "읽지 못한 외부 일정이 있습니다. 캘린더 연결을 확인하세요.";
    if (!state || state.pending || dates.some(date => !state.months.has(date.slice(0, 7)))) {
      return "외부 일정을 불러오는 중입니다. 잠시 후 다시 찾으세요.";
    }
  }
  return "";
}

// Merge overlapping commitments by advancing a single cursor. Only starts snap to the grid.
export function gaps(date, events, from, until, snap, buffer = 0) {
  if (events.some(event => event.start == null && (event.external || event.series))) return [];
  const free = [];
  const round = value => Math.ceil(value / snap) * snap;
  let cursor = round(from);
  for (const event of [...events].sort((a, b) => a.start - b.start)) {
    if (event.start == null) continue;
    const before = event.start - buffer;
    if (cursor >= until || before >= until) break;
    if (before > cursor) free.push({ date, start: cursor, end: before });
    cursor = Math.max(cursor, round(event.end + buffer));
  }
  if (cursor < until) free.push({ date, start: cursor, end: until });
  return free;
}

export function freeWindows(days, { from, until, snap, buffer = 0, now = new Date() }) {
  const today = formatLocalDate(now);
  const minute = now.getHours() * 60 + now.getMinutes() + Number(now.getSeconds() > 0 || now.getMilliseconds() > 0);
  return days.filter(day => day.date >= today).flatMap(({ date, events }) =>
    gaps(date, events, date === today ? Math.max(minute, from) : from, until, snap, buffer));
}

// The day index clips overnight ranges at 24:00. Do not write the clipped
// duration back to the source, or guess which of two ranges should move.
function protectedRange(raw, end) {
  raw = taskSurface(raw);
  const range = raw.match(TIME_RANGE_CAPTURE_PATTERN);
  if (!range) return false;
  const until = parseTimeToMinutes(range[2]);
  return until === null || (end === 1440 && until !== 0 && until !== 1440)
    || TIME_RANGE_CAPTURE_PATTERN.test(raw.slice(range.index + range[0].length));
}

// Preserve task order, walking the intervals once. A failed plan
// cannot be partially applied: a leftover task still occupies its old slot.
export function reflow(events, { date, from, until, min = 0, max = 1440, pinned = new Set(),
  compact = false, snap = 5, now = new Date() }) {
  const fixed = [], rows = [];
  for (const item of events) {
    const { start, end, raw } = item;
    if (start == null || end <= min || start >= max) {
      fixed.push(item);
      continue;
    }
    const reason = item.external ? "외부" : item.series ? "반복" : item.nextEnd ? "보호" :
      start < min || end > max ? "범위 밖" :
      !raw || end <= start || !/^\s*[-*+]\s+\[ ?\]/.test(raw) || protectedRange(raw, end) ? "보호" :
      /🔁|\b(?:recurrence|repeat)::/i.test(raw) ? "반복" :
      /(?:^|\s)#(?:고정|fixed)(?=\s|$)/i.test(raw) ? "태그 고정" : "";
    const locked = Boolean(reason || pinned.has(item.id));
    if (locked) fixed.push(item);
    rows.push({ item, reason, locked, start, end });
  }
  rows.sort((a, b) => a.start - b.start);
  const windows = freeWindows([{ date, events: fixed }], { from, until, snap: 1, now });
  let index = 0;
  const changes = [];
  for (const row of rows) {
    if (row.locked) continue;
    const length = row.end - row.start;
    for (; index < windows.length; index++) {
      const gap = windows[index];
      const next = compact ? gap.start : Math.max(gap.start, row.start);
      const start = next === row.start ? next : Math.ceil(next / snap) * snap;
      if (start + length > gap.end) continue;
      gap.start = start + length;
      if (start !== row.start) {
        row.start = start;
        row.end = gap.start;
        changes.push(row);
      }
      break;
    }
    if (index === windows.length) row.missing = true;
  }
  return { rows, changes, blocked: rows.some(row => row.missing) };
}

// Count time once even when cards share a column boundary or overlap.
export function occupied(events, from, until) {
  const spans = [];
  let overlap = false;
  for (const event of [...events].sort((a, b) => a.start - b.start)) {
    if (event.start == null) continue;
    const start = Math.max(from, event.start), end = Math.min(until, event.end);
    if (start >= end) continue;
    const prev = spans.at(-1);
    if (!prev || start > prev.end) spans.push({ start, end });
    else {
      if (start < prev.end) overlap = true;
      prev.end = Math.max(prev.end, end);
    }
  }
  return { spans, overlap, minutes: spans.reduce((n, span) => n + span.end - span.start, 0) };
}

export function autoPlan(items, days, options) {
  const { snap, duration, overrides, lengths, buffer = 0 } = options;
  const free = freeWindows(days, options);
  const jobs = items.map(item => ({
    item, priority: overrides?.get(item.key) ?? priorityOf(item.raw), due: deadline(item.raw),
    length: lengths?.get(item.key) ?? (item.start == null ? duration : taskLength(item)),
  }));
  // Stable sort leaves equal-priority, equal-deadline jobs in the user's selection order.
  jobs.sort((a, b) => a.priority - b.priority || (a.due || "9999").localeCompare(b.due || "9999"));
  const rows = [], left = [];
  for (const job of jobs) {
    const { item, length } = job;
    const slot = length > 0 && free.find(gap => (!item.date || gap.date >= item.date) && gap.end - gap.start >= length);
    if (!slot || job.priority < 0) {
      const reason = job.priority < 0 ? "이번 배정에서 제외" :
        item.date > days.at(-1)?.date ? "예정일이 범위 밖" : "연속된 빈 시간 부족";
      left.push({ ...job, reason });
      continue;
    }
    const start = slot.start, end = start + length;
    rows.push({ ...job, date: slot.date, start, end });
    slot.start = Math.ceil((end + buffer) / snap) * snap;
    if (start < buffer || end + buffer > 1440) {
      const prev = shiftDate(slot.date, -1), next = shiftDate(slot.date, 1);
      for (const gap of free) {
        if (gap.date === prev) gap.end = Math.min(gap.end, 1440 + start - buffer);
        if (gap.date === next) gap.start = Math.max(gap.start, Math.ceil((end + buffer - 1440) / snap) * snap);
      }
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  return { rows, left };
}
