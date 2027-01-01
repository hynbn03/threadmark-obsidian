import { TIME_RANGE_CAPTURE_PATTERN, TASK_LINE_PATTERN } from "./config.mjs";
import { clampMinutes, formatMinutes, parseTimeToMinutes } from "./clock.mjs";
import { taskSurface } from "./task-text.mjs";
export { clampMinutes, formatMinutes, parseTimeToMinutes };

const singleClock = /(?<!\S)(\d{1,2}:\d{2})(?=\s|$)/;

export function parseTimeRangeToMinutes(text) {
  return clockRange(taskSurface(String(text || "")).match(TIME_RANGE_CAPTURE_PATTERN));
}

export function taskClock(raw, surface = taskSurface(raw)) {
  const match = surface.match(TIME_RANGE_CAPTURE_PATTERN);
  const range = clockRange(match);
  if (range) return range;
  const single = !match && surface.match(singleClock)?.[1];
  const minutes = parseTimeToMinutes(single);
  const start = minutes === 1440 ? null : minutes;
  return { single, start, end: start === null ? null : Math.min(start + 30, 1440) };
}

function clockRange(match) {
  if (!match) {
    return null;
  }

  const start = parseTimeToMinutes(match[1]);
  const end = parseTimeToMinutes(match[2]);
  if (start === null || start === 1440 || end === null || start === end) return null;
  if (end > 0 && end < start) return { start, end: 1440, nextEnd: end };
  return { start, end: end <= start ? 1440 : end };
}

export function formatTimeRange(startMinutes, endMinutes) {
  return `${formatMinutes(startMinutes)} - ${formatMinutes(endMinutes)}`;
}

export const clockEnd = minutes => minutes > 1440 ? minutes - 1440 : minutes;
export const taskLength = item => item.end - item.start + (item.sourceDate ? 0 : item.nextEnd || 0);

export const timeLabel = ({ start, end, nextEnd, sourceDate }) => start === null ? "종일" :
  sourceDate ? "전날부터 · " + formatMinutes(end) + "까지" :
  nextEnd ? formatMinutes(start) + " → 다음 날 " + formatMinutes(nextEnd) : formatTimeRange(start, end);

export function replaceOrPrependTimeRange(line, timeRange) {
  const surface = taskSurface(line);
  const match = surface.match(TIME_RANGE_CAPTURE_PATTERN) || surface.match(singleClock);
  return match ? line.slice(0, match.index) + timeRange + line.slice(match.index + match[0].length)
    : timeRange ? prependTaskField(line, timeRange) : line;
}

export function prependTaskField(line, field) {
  const prefix = line.match(TASK_LINE_PATTERN)?.[0];
  if (!prefix) return field + " " + line;
  const body = line.slice(prefix.length).trimStart();
  return prefix.trimEnd() + " " + field + (body ? " " + body : "");
}

export function snapMinutesValue(minutes, snap) {
  return clampMinutes(snapDeltaMinutesValue(minutes, snap));
}

export function snapDeltaMinutesValue(minutes, snapMinutes) {
  const snap = Math.max(1, Number(snapMinutes) || 1);
  return Math.round(minutes / snap) * snap;
}

export const shiftLimitMessage = "표시 범위를 벗어나 이동하지 않았습니다.";

export function resizeLimits(boundary, start, end, minimum, profile) {
  const from = (profile?.start ?? 0) * 60;
  const until = (profile?.end ?? 24) * 60;
  // Keep one visible step (or the original sliver) without changing the other end.
  return boundary === "start"
    ? [Math.min(start, from), Math.max(start, Math.min(end, until) - minimum)]
    : [Math.min(end, Math.max(start, from) + minimum), Math.max(end, until)];
}

// All nudge and drag paths use the source view's hours. A partially visible
// card may move back into view, never farther out of it.
export function shiftBounds(entries, { start = 0, end = 24 } = entries[0]?.view?.profile ?? {}) {
  let min = -Infinity, max = Infinity;
  for (const { item } of entries) {
    if (item.start === null || item.nextEnd) return null;
    min = Math.max(min, start * 60 - item.start);
    max = Math.min(max, end * 60 - item.end);
  }
  return { min: Math.min(0, min), max: Math.max(0, max) };
}

export function shiftTimeRange(startMinutes, endMinutes, deltaMinutes) {
  const duration = Math.max(1, endMinutes - startMinutes);
  let start = startMinutes + deltaMinutes;
  let end = endMinutes + deltaMinutes;
  if (start < 0) {
    start = 0;
    end = duration;
  }
  if (end > 24 * 60) {
    end = 24 * 60;
    start = end - duration;
  }
  return {
    end: clampMinutes(end),
    start: clampMinutes(start),
  };
}

export function minutesToTimelineY(minutes, geometry) {
  return (clampMinutes(minutes) - geometry.startMinutes) * geometry.zoomLevel;
}

export function timelineYToMinutes(y, geometry) {
  return geometry.startMinutes + y / geometry.zoomLevel;
}

export function nextIntervalMinute(startMinutes, interval) {
  const step = Math.max(1, Number(interval) || 1);
  return Math.ceil(startMinutes / step) * step;
}

export function inferTimelineZoomLevel(tasks, startHour) {
  const visibleMinutes = Math.max(60, (24 - startHour) * 60);
  const height = tasks.getBoundingClientRect().height;
  if (!height) {
    return null;
  }
  return height / visibleMinutes;
}
