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

// An export can name an IANA zone without embedding VTIMEZONE. In that case
// ical.js expands floating wall times; compare UTC boundaries on that same clock.
function seriesTime(value, prop, base) {
  if (!base || !value || value.isDate) return value;
  const start = base.getFirstValue(), zone = base.getParameter("tzid");
  if (start.isDate || (start.zone === value.zone && zone === prop?.getParameter("tzid"))) return value;
  if (value.zone === ICAL.Timezone.localTimezone && !prop?.getParameter("tzid")) return value;
  const instant = localTime(value, prop);
  if (start.zone !== ICAL.Timezone.localTimezone)
    return ICAL.Time.fromJSDate(instant, true).convertToZone(start.zone);
  if (!zone) return value;
  const local = new TZDateMini(+instant, zone);
  if (!Number.isFinite(+local)) throw Error("Invalid series date");
  return new ICAL.Time({ year: local.getFullYear(), month: local.getMonth()+1, day: local.getDate(),
    hour: local.getHours(), minute: local.getMinutes(), second: local.getSeconds(), isDate: false });
}

function alignBounds(component, base) {
  if (!base?.getParameter("tzid") || base.getFirstValue().zone !== ICAL.Timezone.localTimezone) return;
  for (const prop of component.getAllProperties("exdate"))
    prop.setValues(prop.getValues().map(value => seriesTime(value, prop, base)));
  for (const prop of component.getAllProperties("rrule")) {
    const rule = prop.getFirstValue();
    if (rule.until) rule.until = seriesTime(rule.until, null, base);
  }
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
      const original = component.getFirstProperty("recurrence-id");
      const rid = original?.getFirstValue();
      const absolute = rid && !rid.isDate && (original.getParameter("tzid") || rid.zone !== ICAL.Timezone.localTimezone);
      const key = absolute ? +localTime(rid, original) : rid?.toString() || "";
      if (Number.isNaN(key)) throw Error("Invalid exception date");
      const seq = item => item.getFirstPropertyValue("sequence") || 0;
      if (!group.has(key) || seq(component) >= seq(group.get(key))) group.set(key, component);
    } catch { skipped++; }
  }
  for (const group of events.values()) {
    const master = group.get("");
    if (master && cancelled(master)) continue;
    const excluded = new Set();
    for (const [key, component] of group) {
      if (key === "") continue;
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
        const base = master?.getFirstProperty("dtstart");
        const put = (start, end) => {
          const from = localTime(start, startProp);
          const to = localTime(end, endProp);
          if (!Number.isFinite(+from) || !Number.isFinite(+to) || to < from) throw Error("Invalid date");
          if (key === "" && (excluded.has(+from) || group.has(start.toString()))) return;
          if (+from === +to) to.setMinutes(to.getMinutes() + 1);
          if (to <= first || from >= limit) return;
          let identity, legacyIdentity;
          if (details && uid) {
            // A moved exception belongs to its original wall-clock slot, not its new day.
            const slot = original?.getFirstValue() || (event.isRecurring() ? start : null);
            const zone = (original || startProp).getParameter("tzid") || "";
            identity = JSON.stringify([uid, slot?.toString() || "", slot && !slot.isDate ? zone : ""]);
            if (original && base && !slot.isDate) {
              const series = seriesTime(slot, original, base);
              const canonical = JSON.stringify([uid, series.toString(), base.getParameter("tzid") || ""]);
              if (canonical !== identity) {
                legacyIdentity = identity;
                identity = canonical;
              }
            }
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
              if (legacyIdentity) row.legacyIdentity = legacyIdentity;
              rows.push(row);
              if (rows.length > 20000) throw Error("Limit exceeded");
            }
          }
        };
        if (key !== "" || !event.isRecurring()) {
          put(event.startDate, event.endDate);
          continue;
        }
        // Expand only as far as requested, including exceptions moved in from outside the window.
        alignBounds(component, startProp);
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
  const reference = async id => {
    const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(id));
    const ref = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
    keys.set(id, ref);
    return ref;
  };
  for (const row of result.rows) {
    const { identity, legacyIdentity } = row;
    delete row.identity;
    delete row.legacyIdentity;
    if (!identity || !encoder) continue;
    const key = keys.get(identity) || await reference(identity);
    const daily = key + ":" + row.date;
    if (seen.has(daily)) {
      delete seen.get(daily).ref;
      delete seen.get(daily).legacyRef;
    } else {
      row.ref = key;
      if (legacyIdentity) row.legacyRef = keys.get(legacyIdentity) || await reference(legacyIdentity);
      seen.set(daily, row);
    }
  }
  return result;
}
