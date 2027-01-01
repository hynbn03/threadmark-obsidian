import { parseAll } from "ko-chrono";
import { formatLocalDate, shiftDate } from "./tasks.mjs";
import { clockEnd, formatTimeRange } from "./time.mjs";
import { taskSurface } from "./task-text.mjs";

const calendar = /오늘|내일|모레|글피|어제|그제|요일|주|월|년|[0-9]일|뒤|(?<!오)[후전]|이틀|사흘/;
const minutes = date => date.getHours() * 60 + date.getMinutes();
const approximate = /^(아침|오전|낮|점심|오후|저녁|밤|새벽)$/;
const invalid = () => Error("날짜와 시간을 확인하세요. 예: 내일 오후 3시 회의");

function mask(text, index, title) {
  // Leave clocks with Korean modifiers to ko-chrono, but not plain 24-hour input.
  if (/^\d/.test(text) && (/(?:오전|오후|아침|저녁|밤|새벽|부터)\s*$/.test(title.slice(0, index)) ||
    /^(?:부터|까지|에|쯤)/.test(title.slice(index + text.length)))) return text;
  return text.replace(/\S/g, "·");
}

export function koreanSchedule(title, selectedDate, duration, now) {
  // Keep offsets into the original string, including Markdown and strict HH:mm ranges.
  const source = taskSurface(title).replace(/(?:^|\s)[#;]\S+|\d{1,2}:\d{2}(?:\s*[-–—~]\s*\d{1,2}:\d{2})?/g, mask)
    .replace(/([시분반]\s*|\d:\d\d\s*)[-–—](?=\s*(?:오[전후]\s*)?\d+[:시])/g, "$1~");
  const spans = [];
  let date, timeRange;
  for (const match of parseAll(source, { referenceDate: now, weekStart: "monday" })) {
    const { index, text, date: start, end, hasTime, grain } = match;
    if (!/[가-힣]/.test(text) || text.includes("·") || approximate.test(text)) continue;
    if (index && !/\s/.test(title[index - 1])) continue;
    const after = title.slice(index + text.length);
    // "3시 30분 동안" starts at 3:00, whereas "3시 30분에" starts at 3:30.
    const minuteLength = hasTime && !end && /시\s*\d+분$/.test(text) && after.match(/^(?:\s*동안|간)(?=\s|$)/);
    const particle = minuteLength || after.match(/^(?:에는|에|쯤에?|으로|날|부터(?=\s*\d+시간))?(?=\s|$)/);
    if (!particle) continue;
    if (match.recurrence || (end && !hasTime)) throw Error("반복이나 기간 대신 작업 날짜 하나를 지정하세요.");
    if (end && /까지$/.test(text) && !/부터|~/.test(text)) throw Error("종료 시각과 함께 시작 시각도 지정하세요.");
    if (grain !== "day" && !hasTime) continue;
    // A clock alone must not roll over to tomorrow just because it has passed.
    if (!hasTime || calendar.test(text)) {
      if (date) throw invalid();
      date = formatLocalDate(start);
    }
    let consumed = particle[0].length;
    if (hasTime) {
      if (timeRange) throw invalid();
      const from = minuteLength ? start.getHours() * 60 : minutes(start);
      let to = minuteLength ? minutes(start) : end ? minutes(end) : from + duration;
      // A bare duration after a clock ("세 시 1시간 반") lacks the parser's 동안 suffix.
      const length = !end && after.slice(consumed).match(/^\s+(\d+|한|두|세|네)\s*시간(?:\s*(반|\d+\s*분))?(?:\s*동안|간)?(?=\s|$)/);
      if (length) {
        const hours = { 한: 1, 두: 2, 세: 3, 네: 4 }[length[1]] ?? Number(length[1]);
        const extra = length[2] === "반" ? 30 : parseInt(length[2] || "0", 10);
        to = from + hours * 60 + extra;
        consumed += length[0].length;
      }
      if (end && formatLocalDate(start) !== formatLocalDate(end)) {
        if (formatLocalDate(end) !== shiftDate(formatLocalDate(start), 1)) throw invalid();
        to += 1440;
      }
      if (to <= from || to - from > 1440 || clockEnd(to) === from) throw invalid();
      timeRange = formatTimeRange(from, clockEnd(to));
    }
    spans.push([index, index + text.length + consumed]);
  }
  for (const [start, end] of spans.reverse()) {
    title = title.slice(0, start).trimEnd() + " " + title.slice(end).trimStart();
  }
  title = title.trim();
  if (/(?:^|\s)(?:\d+월\s*\d+일|\d+시(?!간)|\d+분\s*(?:뒤|후))(?=\s|$|에|부터|까지)/.test(taskSurface(title))) throw invalid();
  return { title, date: date || selectedDate, timeRange: timeRange || "", natural: !!spans.length };
}
