import { shiftDate, isValidPlannerDate } from "./tasks.mjs";
import { repeatDay } from "./repeats.mjs";

// Read only the existing feed snapshot. A request outside the planner's viewport
// gets its own bounded expansion, without replacing the timeline's month cache.
export function scheduleReader(calendars) {
  const cache = new WeakMap();
  async function listOccurrences({ startDay, endDayExclusive, signal }) {
    if (!isValidPlannerDate(startDay) || !isValidPlannerDate(endDayExclusive) ||
        startDay >= endDayExclusive || (Date.parse(endDayExclusive)-Date.parse(startDay)) > 42 * 86400000)
      throw Error("Invalid calendar range");
    const days = [];
    for (let day = startDay; day < endDayExclusive; day = shiftDate(day, 1)) days.push(day);
    const months = [...new Set(days.map(day => day.slice(0, 7)))];
    const occurrences = [], sources = [];
    const check = () => {
      if (signal?.aborted || calendars.stopped) throw Error("Cancelled");
    };
    check();
    for (const day of days) {
      for (const item of repeatDay(calendars.plugin.settings.repeatingEvents || [], day)) {
        occurrences.push({ kind: "repeat", ref: item.id, date: day, label: "반복", title: item.title,
          start: item.start, end: item.end, location: item.location || "", readOnly: true });
      }
    }
    for (const source of calendars.sources.filter(s => s.enabled)) {
      const state = calendars.states.get(source.id);
      const meta = { label: source.name, status: "loading", updated: state?.updated?.toISOString() };
      sources.push(meta);
      if (!state?.text) {
        if (state?.error) meta.status = "unavailable";
        continue;
      }
      const snapshot = state.days;
      let rows, skipped = state.skipped;
      if (months.every(m => state.months.has(m))) {
        rows = days.flatMap(day => snapshot.get(day) || []);
      } else {
        const key = months.join();
        let entry = cache.get(snapshot);
        if (entry?.key !== key) {
          entry = { key, promise: calendars.parse(state.text, months) };
          cache.set(snapshot, entry);
        }
        try { ({ rows, skipped } = await entry.promise); }
        catch {
          if (cache.get(snapshot) === entry) cache.delete(snapshot);
          meta.status = "unavailable";
          continue;
        }
      }
      check();
      if (calendars.states.get(source.id)?.days !== snapshot || !source.enabled)
        throw Error("Stale");
      meta.status = state.error ? "stale" : skipped ? "partial" : "ready";
      for (const { date, start, end, title, location, geo, ref } of rows) {
        if (date < startDay || date >= endDayExclusive) continue;
        occurrences.push({ kind: "external", date, start, end, title, location, geo,
          label: source.name, readOnly: true, ref: ref && "ical:" + source.id + ":" + ref });
      }
    }
    check();
    return { sources, occurrences };
  }
  return Object.freeze({
    listOccurrences,
    subscribe(fn) {
      calendars.listeners.add(fn);
      return () => calendars.listeners.delete(fn);
    }
  });
}
