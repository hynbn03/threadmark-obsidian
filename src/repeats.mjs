import ICAL from "ical.js";
import { isValidPlannerDate } from "./tasks.mjs";

export const weekdays = ["월", "화", "수", "목", "금", "토", "일"];
const codes = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const cache = new WeakMap();
export const weekday = date => (new Date(date + "T12:00:00").getDay() + 6) % 7;

export function validateRepeat(row, single = false) {
  if (!row.title.trim()) throw Error("일정 이름을 입력하세요.");
  if (!isValidPlannerDate(row.date)) throw Error("날짜를 확인하세요.");
  if (!(row.start === null && row.end === null) &&
      !(Number.isInteger(row.start) && Number.isInteger(row.end) && row.start >= 0 && row.end <= 1440 && row.start < row.end)) {
    throw Error("종료 시각은 시작 시각보다 늦어야 합니다.");
  }
  if (single) return;
  if (!["DAILY", "WEEKLY", "MONTHLY"].includes(row.freq) ||
      !Number.isInteger(row.interval) || row.interval < 1 || row.interval > 99) throw Error("반복 간격은 1~99 사이의 정수로 입력하세요.");
  if (row.until && (!isValidPlannerDate(row.until) || row.until < row.date)) throw Error("종료일은 시작일보다 빠를 수 없습니다.");
  if (row.freq === "WEEKLY" && (!row.days.length || row.days.some(i => !codes[i]))) throw Error("요일을 하나 이상 선택하세요.");
}

function iteratorFor(row, date) {
  validateRepeat(row);
  let rule = "FREQ=" + row.freq + ";INTERVAL=" + row.interval;
  if (row.freq === "WEEKLY") rule += ";WKST=MO;BYDAY=" + row.days.map(i => codes[i]).join(",");
  if (row.freq === "MONTHLY") rule += ";BYMONTHDAY=" + Number(row.date.slice(-2));
  // Skip whole cycles before the requested month, preserving the original interval phase.
  const start = new Date(row.date + "T00:00:00Z");
  const month = new Date(date.slice(0, 7) + "-01T00:00:00Z");
  if (start < month && row.freq === "MONTHLY") {
    const diff = (month.getUTCFullYear() - start.getUTCFullYear()) * 12 + month.getUTCMonth() - start.getUTCMonth();
    start.setUTCMonth(start.getUTCMonth() + diff - diff % row.interval, 1);
  } else if (start < month) {
    const step = row.interval * (row.freq === "WEEKLY" ? 7 : 1) * 86400000;
    start.setTime(+start + Math.floor((month - start) / step) * step);
  }
  return ICAL.Recur.fromString(rule).iterator(ICAL.Time.fromDateString(start.toISOString().slice(0, 10)));
}

// Expand date-only values, not UTC instants. Immutable series share a bounded month cache.
export function occurs(row, date) {
  if (date < row.date || (row.until && date > row.until)) return false;
  let state = cache.get(row);
  if (!state || !state.months.has(date.slice(0, 7))) {
    if (!state || state.months.size >= 24) state = { dates: new Set(), months: new Set() };
    const iterator = iteratorFor(row, date);
    const key = date.slice(0, 7);
    for (let next; (next = iterator.next()) && next.year <= 9999; ) {
      const value = next.toString();
      if (value.slice(0, 7) > key) break;
      if (value.startsWith(key)) state.dates.add(value);
    }
    state.months.add(key);
    cache.set(row, state);
  }
  return state.dates.has(date);
}

export function changeOccurrence(series, origin, replacement) {
  if (!occurs(series, origin)) throw Error("반복 범위 밖의 날짜입니다.");
  const exceptions = { ...series.exceptions };
  if (replacement === undefined) delete exceptions[origin];
  else {
    if (replacement !== null) validateRepeat(replacement, true);
    exceptions[origin] = replacement;
  }
  return { ...series, exceptions };
}

export function repeatDay(series, date) {
  const rows = [];
  for (const row of series) {
    const add = (origin, event) => rows.push({
      id: "repeat:" + row.id + ":" + origin, series: row, origin, date,
      title: event.title, location: event.location, start: event.start, end: event.end,
    });
    if (!Object.hasOwn(row.exceptions, date) && occurs(row, date)) add(date, row);
    // An occurrence can move outside the series bounds or onto another occurrence.
    for (const [origin, event] of Object.entries(row.exceptions)) {
      if (event?.date === date && occurs(row, origin)) add(origin, event);
    }
  }
  return rows;
}
