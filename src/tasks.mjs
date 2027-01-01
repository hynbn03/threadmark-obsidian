import { UNCATEGORIZED_AREA, DATE_PATTERN, TIME_RANGE_CAPTURE_PATTERN, SCHEDULED_PATTERN, BLOCK_ID_PATTERN, DUE_PATTERN, TASK_LINE_PATTERN } from "./config.mjs";
import { formatTagLabel } from "./areas.mjs";
import { normalizeRenderedText, escapeRegExp } from "./text.mjs";
import { formatTimeRange, parseTimeToMinutes, taskClock } from "./time.mjs";
import { mapTaskText, taskComments, taskSurface } from "./task-text.mjs";

export function formatLocalDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function shiftDate(day, delta) {
  const date = new Date(day + "T12:00:00");
  date.setDate(date.getDate() + delta);
  return formatLocalDate(date);
}

export function convertLine(line, date, settings, markerTags) {
  const marked = TASK_LINE_PATTERN.test(line) && markerTags.some(tag => hasTag(line, tag));
  if (!marked) return { changed: false, text: line };
  const scheduled = SCHEDULED_PATTERN.test(taskSurface(line));
  let text = settings.removeMarkerTags ? removeMarkerTags(line, markerTags) : line;
  if (!scheduled || settings.removeMarkerTags) text = normalizeTaskSpaces(text);
  if (!scheduled) text = appendScheduledDate(text, date, settings.scheduledMarker);
  return { changed: text !== line, text };
}

export function normalizeDuplicateTitle(title) {
  return normalizeRenderedText(title)
    .replace(/[.!?。！？]+$/g, "")
    .toLocaleLowerCase();
}

export function parsePlannerSummary(rawText, surface = taskSurface(rawText)) {
  const text = normalizeRenderedText(surface);
  const timeMatch = text.match(TIME_RANGE_CAPTURE_PATTERN);
  const dueMatch = text.match(/📅\s*(\d{4}[-–—]\d{2}[-–—]\d{2})/);
  const areaMatch = text.match(/#area\/[^\s#\uFFFC]+/);

  const time = timeMatch ? timeMatch[0].replace(/\s*[-–—]\s*/, " - ") : "";
  const area = areaMatch ? formatTagLabel(areaMatch[0].replace(/^#area\//, "")) : "";
  const dueDate = dueMatch ? dueMatch[1].replace(/[–—]/g, "-") : "";

  const title = mapTaskText(rawText, part => part
    .replace(/^\s*[-*+]\s+\[[^\]]?\]\s*/, "")
    .replace(/\b\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}\b/g, "")
    .replace(/#(?:task|today|timeline)\b/g, "")
    .replace(/#(?:area|topic)\/[^\s#]+/g, "")
    .replace(/(?:⏳|📅)\s*\d{4}[-–—]\d{2}[-–—]\d{2}/g, "")
    .replace(/\[(?:scheduled|start|due)::\s*\d{4}-\d{2}-\d{2}\]/gi, "")
    .replace(/\((?:scheduled|start|due)::\s*\d{4}-\d{2}-\d{2}\)/gi, "")
    .replace(/\b\d{4}[-–—]\d{2}[-–—]\d{2}\b/g, "")
    .replace(/[🔼🔺⏫⬆️🔽⏬]/gu, ""), surface);

  return { area, dueDate, time, title: normalizeRenderedText(visibleTaskText(title)) };
}

export function visibleTaskText(line) {
  return /%%|<!--/.test(line) ? visibleParts(line).map(part => part.text).join(" ") : line;
}

// Keep hidden annotations out of both previews and editable title ranges.
function visibleParts(line) {
  const result = [];
  let from = 0;
  for (const { start, end } of taskComments(line)) {
    result.push({ from, text: line.slice(from, start) });
    from = end;
  }
  result.push({ from, text: line.slice(from) });
  return result;
}

// Record editable spans in the source, not in the lossy display summary.
export function parseEditableTask(line, settings) {
  const prefix = line.match(TASK_LINE_PATTERN)?.[0] || "";
  const surface = taskSurface(line);
  const clock = taskClock(line, surface);
  const implicitEnd = clock.single && clock.start !== null;
  const spans = [];
  const values = { area: UNCATEGORIZED_AREA, dueDate: "", timeRange: "", title: "", topic: "" };
  const due = escapeRegExp(settings.dueMarker || "📅");
  const scheduled = escapeRegExp(settings.scheduledMarker || "⏳");
  const tokens = new RegExp([
    "(?<area>#area/[^\\s#\\uFFFC]+)", "(?<topic>#topic/[^\\s#\\uFFFC]+)",
    implicitEnd ? "(?<timeRange>\\d{1,2}:\\d{2})(?=\\s|$)" : "(?<timeRange>\\d{1,2}[:.]\\d{2}\\s*[-–—]\\s*\\d{1,2}[:.]\\d{2})",
    `(?<dueDate>(?:${due}|📅)\\s*\\d{4}-\\d{2}-\\d{2})`,
    `(?:${scheduled}|⏳|🛫|➕|✅|❌)\\s*\\d{4}-\\d{2}-\\d{2}`,
    "#[^\\s\\uFFFC]+|\\^[\\w-]+|[🔺⏫🔼🔽⏬⬆⬇]\\uFE0F?",
    "🔁\\s*[^#^🔺⏫🔼🔽⏬⏳📅🛫➕✅❌🆔⛔📆\\[\\(\\uFFFC]+",
    "(?:🆔|⛔)\\s*[\\w,-]+|\\[[^\\]]+::[^\\]]*\\]|\\([^)]+::[^)]*\\)",
  ].map((part) => `(?:${part})`).join("|"), "gu");
  const titles = [];
  function addTitle(start, end) {
    for (const part of visibleParts(line.slice(start, end))) {
      const text = part.text.trim();
      if (!text) continue;
      const from = start + part.from + part.text.indexOf(text);
      spans.push({ key: "title", from, to: from + text.length });
      titles.push(text);
    }
  }
  let cursor = prefix.length;
  tokens.lastIndex = cursor;
  for (const match of surface.matchAll(tokens)) {
    // A field like [project:: [[Work]]] owns its masked value. Only the
    // surrounding text is an editable title.
    if (implicitEnd && match.groups.timeRange && values.timeRange) continue;
    if (match.index > cursor && !/\s/.test(line[match.index - 1])) continue;
    addTitle(cursor, match.index);
    const key = Object.keys(match.groups).find((name) => match.groups[name]);
    const text = match[0].trimEnd();
    cursor = match.index + text.length;
    if (!key || spans.some((span) => span.key === key)) continue;
    spans.push({ key, from: match.index, to: cursor });
    if (key === "timeRange") values[key] = implicitEnd ? formatTimeRange(clock.start, clock.end) : text;
    else if (key === "dueDate") values[key] = text.slice(-10);
    else values[key] = text.slice(text.indexOf("/") + 1);
  }
  addTitle(cursor, line.length);
  values.title = titles.join(" ");
  return { spans, values, prefix };
}

export function getDateFromTaskLine(line) {
  const match = taskSurface(String(line || "")).match(DATE_PATTERN);
  return match ? match[0] : "";
}

function taskFields({ title, area, topic, timeRange, dueDate }, { dueMarker }) {
  return {
    title,
    area: area && area !== UNCATEGORIZED_AREA ? toAreaTag(area) : "",
    topic: toTopicTag(topic),
    timeRange,
    dueDate: dueDate ? dueMarker + " " + dueDate : "",
  };
}

export function editTaskFields(line, { spans, values, prefix }, next, settings) {
  const trailing = line.slice(Math.max(prefix.length, line.trimEnd().length));
  const replacements = taskFields(next, settings);
  const edits = [];
  const additions = [];
  for (const [key, text] of Object.entries(replacements)) {
    if (values[key] === next[key]) continue;
    const matches = spans.filter((span) => span.key === key);
    if (!matches.length && text) additions.push(text);
    matches.forEach((span, index) => edits.push({ ...span, text: index ? "" : text }));
  }
  for (const { from, to, text } of edits.sort((a, b) => b.from - a.from)) {
    const end = !text && line[to] === " " ? to + 1 : to;
    line = line.slice(0, from) + text + line.slice(end);
  }
  if (additions.length) {
    const body = line.slice(prefix.length);
    const offset = prefix.length + (body.match(/^#task\s+/)?.[0].length || 0);
    line = line.slice(0, offset).trimEnd() + " " + additions.join(" ") + " " + line.slice(offset);
  }
  return line.trimEnd() + trailing;
}

const tagPattern = (tag, flags) => new RegExp("(^|\\s)" + escapeRegExp(tag) + "(?=\\s|$)", flags);

export function hasTag(line, tag) {
  return tagPattern(tag).test(taskSurface(line));
}

export const hasPlannerTag = (line, surface = taskSurface(line)) => /(?:^|\s)#(?:task|today|timeline)(?=\s|$)/.test(surface);

export function removeMarkerTags(line, markerTags) {
  return mapTaskText(line, part => markerTags.reduce((text, tag) => text.replace(tagPattern(tag, "g"), "$1"), part));
}

export function normalizeTaskSpaces(line) {
  const leading = line.match(/^\s*/)?.[0] || "";
  const rest = line.slice(leading.length);
  return leading + mapTaskText(rest, part => part.replace(/[ \t]{2,}/g, " ")).trimEnd();
}

// A start date is a fallback for display, not a scheduled date to overwrite.
export const scheduledField = /(?:⏳\s*|[\[(]scheduled::\s*)(\d{4}-\d{2}-\d{2})/i;

export function rescheduleTask(line, date) {
  const surface = taskSurface(line);
  const field = surface.match(scheduledField);
  if (!field) {
    const trailing = line.match(/[ \t]*$/)[0];
    return appendScheduledDate(line.trimEnd(), date, "⏳") + trailing;
  }
  const end = field.index + field[0].length;
  if (scheduledField.test(surface.slice(end))) return null;
  return line.slice(0, end - field[1].length) + date + line.slice(end);
}

export function appendScheduledDate(line, date, marker) {
  const blockMatch = line.match(BLOCK_ID_PATTERN);
  const blockId = blockMatch ? blockMatch[0] : "";
  let body = blockMatch ? line.slice(0, blockMatch.index) : line;

  const dueMatch = taskSurface(body).match(DUE_PATTERN);
  if (dueMatch) {
    return `${body.slice(0, dueMatch.index).trimEnd()} ${marker} ${date}${body.slice(dueMatch.index)}${blockId}`;
  }

  return `${body.trimEnd()} ${marker} ${date}${blockId}`;
}

export function buildTaskLine(task) {
  const { area, topic, timeRange, title, dueDate } = taskFields(task, task);
  const tags = [area, topic, timeRange].filter(Boolean);
  const line = ["- [ ]", "#task", ...tags, title, task.scheduledMarker, task.scheduledDate];
  if (dueDate) line.push(dueDate);
  return line.join(" ");
}

export function toAreaTag(area) {
  return area.startsWith("#area/") ? area : `#area/${sanitizeTagSegment(area)}`;
}

export function toTopicTag(topic) {
  if (!topic) {
    return "";
  }

  if (topic.startsWith("#topic/")) {
    return topic;
  }

  const cleaned = topic.replace(/^#/, "");
  return `#topic/${sanitizeTagSegment(cleaned)}`;
}

export function sanitizeTagSegment(value) {
  return value.trim().replace(/\s+/g, "_");
}

export function isValidTimeRange(value) {
  const match = value.trim().match(TIME_RANGE_CAPTURE_PATTERN);
  if (!match || match[0] !== value.trim()) return false;
  const start = parseTimeToMinutes(match[1]);
  const end = parseTimeToMinutes(match[2]);
  return start !== null && start < 1440 && end !== null && start !== end;
}

export function isValidPlannerDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
