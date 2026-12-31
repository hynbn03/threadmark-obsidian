import ICAL from "ical.js";
import { TZDateMini } from "@date-fns/tz";
import { formatLocalDate } from "./tasks.mjs";

function localTime(value, property) {
  const tzid = property?.getParameter("tzid");
  // ICAL handles UTC and embedded VTIMEZONE. Some exports only supply an IANA name.
  if (!value.isDate && tzid && value.zone === ICAL.Timezone.localTimezone) {
    return new Date(+new TZDateMini(value.year, value.month - 1, value.day,
      value.hour, value.minute, value.second, tzid));
  }
  return value.toJSDate();
}

const nextDay = day => new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
const minute = d => d.getHours() * 60 + d.getMinutes();
const cancelled = component => component.getFirstPropertyValue("status") === "CANCELLED";
const clean = text => String(text || "").replace(/\s+/g, " ").trim().slice(0, 500);

export function readCalendar(text, months, details = false, untitled = "제목 없는 일정") {
  text = text.trim();
  if (!/^BEGIN:VCALENDAR\b/i.test(text) || !/END:VCALENDAR$/i.test(text)) throw Error("Invalid calendar");
  const calendar = new ICAL.Component(ICAL.parse(text));
  if (calendar.name !== "vcalendar") throw Error("Invalid calendar");
  const windows = months.map(key => {
    const [year, month] = key.split("-").map(Number);
    return [new Date(year, month - 1, 1), new Date(year, month, 1)];
  });
  const first = Math.min(...windows.map(w => +w[0]));
  const limit = Math.max(...windows.map(w => +w[1]));
  const rows = [];
  let skipped = 0;
  const events = new Map();
  for (const component of calendar.getAllSubcomponents("vevent")) {
    const uid = component.getFirstPropertyValue("uid") || Symbol();
    const group = events.get(uid) || new Map();
    events.set(uid, group);
    try {
      const rid = component.getFirstPropertyValue("recurrence-id");
      const key = rid ? rid.toString() : "";
      const seq = item => item.getFirstPropertyValue("sequence") || 0;
      if (!group.has(key) || seq(component) >= seq(group.get(key))) group.set(key, component);
    } catch { skipped++; }
  }
  for (const group of events.values()) {
    const master = group.get("");
    if (master && cancelled(master)) continue;
    const excluded = new Set();
    for (const [key, component] of group) {
      if (!key) continue;
      const prop = component.getFirstProperty("recurrence-id");
      excluded.add(+localTime(prop.getFirstValue(), prop));
    }
    for (const [key, component] of group) {
      if (cancelled(component)) continue;
      const before = rows.length;
      try {
        const event = new ICAL.Event(component, { exceptions: [] });
        const startProp = component.getFirstProperty("dtstart");
        const endProp = component.getFirstProperty("dtend") || startProp;
        const title = clean(event.summary || master?.getFirstPropertyValue("summary")) || untitled;
        const location = clean(event.location || master?.getFirstPropertyValue("location"));
        const geo = component.getFirstProperty("geo") || master?.getFirstProperty("geo");
        const uid = component.getFirstPropertyValue("uid");
        const original = component.getFirstProperty("recurrence-id");
        const put = (start, end) => {
          const from = localTime(start, startProp);
          const to = localTime(end, endProp);
          if (!Number.isFinite(+from) || !Number.isFinite(+to) || to < from) throw Error("Invalid date");
          if (!key && (excluded.has(+from) || group.has(start.toString()))) return;
          if (+from === +to) to.setMinutes(to.getMinutes() + 1);
          if (to <= first || from >= limit) return;
          let identity;
          if (details && uid) {
            // A moved exception belongs to its original wall-clock slot, not its new day.
            const slot = original?.getFirstValue() || (event.isRecurring() ? start : null);
            const zone = (original || startProp).getParameter("tzid") || "";
            identity = JSON.stringify([uid, slot?.toString() || "", slot && !slot.isDate ? zone : ""]);
          }
          for (const [lo, hi] of windows) {
            if (from >= hi || to <= lo) continue;
            const day = new Date(Math.max(+from, +lo));
            day.setHours(0, 0, 0, 0);
            for (let d = day; d < to && d < hi; d = nextDay(d)) {
              const a = from <= d ? 0 : minute(from);
              const b = to >= nextDay(d) ? 1440 : Math.max(a + 1, minute(to));
              const row = { date: formatLocalDate(d), title, location,
                start: start.isDate ? null : a, end: start.isDate ? null : b };
              if (details) Object.assign(row, { identity, geo: geo?.toICALString().split(":").pop().replace(";", ",") });
              rows.push(row);
              if (rows.length > 20000) throw Error("Limit exceeded");
            }
          }
        };
        if (key || !event.isRecurring()) {
          put(event.startDate, event.endDate);
          continue;
        }
        // Expand only as far as requested, including exceptions moved in from outside the window.
        const iterator = event.iterator();
        const duration = event.duration;
        let count = 0;
        for (let occurrence; (occurrence = iterator.next());) {
          if (++count > 50000) throw Error("Recurrence limit");
          const from = +localTime(occurrence, startProp);
          if (from >= limit) break;
          if (from + (duration.toSeconds() + 86400) * 1000 < first) continue;
          const end = occurrence.clone();
          end.addDuration(duration);
          put(occurrence, end);
        }
      } catch {
        rows.length = before;
        skipped++;
      }
    }
  }
  if (skipped && !rows.length) throw Error("Unreadable events");
  return { rows, skipped };
}

// Keep raw feed identifiers (often email addresses) inside the worker.
export async function readOccurrences(text, months, untitled) {
  const result = readCalendar(text, months, true, untitled);
  const encoder = globalThis.crypto?.subtle && typeof TextEncoder !== "undefined" && new TextEncoder();
  const keys = new Map();
  const seen = new Map();
  for (const row of result.rows) {
    const id = row.identity;
    delete row.identity;
    if (!id || !encoder) continue;
    if (!keys.has(id)) {
      const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(id));
      keys.set(id, Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join(""));
    }
    const key = keys.get(id);
    const daily = key + ":" + row.date;
    if (seen.has(daily)) delete seen.get(daily).ref;
    else {
      row.ref = key;
      seen.set(daily, row);
    }
  }
  return result;
}
