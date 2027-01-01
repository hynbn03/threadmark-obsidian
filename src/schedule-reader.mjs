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
    const rules = calendars.plugin.settings.repeatingEvents;
    const enabled = () => calendars.sources.filter(s => s.enabled);
    const snapshots = enabled().map(source => {
      const state = calendars.states.get(source.id);
      return { source, state, days: state?.days, error: state?.error, name: source.name };
    });
    const check = () => {
      if (signal?.aborted || calendars.stopped) throw Error("Cancelled");
    };
    check();
    for (const day of days) {
      for (const item of repeatDay(rules || [], day)) {
        occurrences.push({ kind: "repeat", ref: item.id, date: day, label: "반복", title: item.title,
          start: item.start, end: item.end, location: item.location || "", readOnly: true });
      }
    }
    for (const { source, state } of snapshots) {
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
          check();
          meta.status = "unavailable";
          continue;
        }
      }
      check();
      if (calendars.states.get(source.id)?.days !== snapshot || !source.enabled)
        throw Error("Stale");
      meta.status = state.error ? "stale" : skipped ? "partial" : "ready";
      const scoped = ref => ref && "ical:" + source.id + ":" + ref;
      for (const { date, start, end, title, location, geo, ref, legacyRef } of rows) {
        if (date < startDay || date >= endDayExclusive) continue;
        occurrences.push({ kind: "external", date, start, end, title, location, geo,
          label: source.name, readOnly: true, ref: scoped(ref), legacyRef: scoped(legacyRef) });
      }
    }
    check();
    // A later expansion can outlive an earlier feed, even when that earlier feed
    // was already cached. Validate the whole result, including failed reads.
    const current = enabled();
    if (calendars.plugin.settings.repeatingEvents !== rules || current.length !== snapshots.length ||
        snapshots.some(({ source, state, days, error, name }, i) =>
          current[i] !== source || source.name !== name || calendars.states.get(source.id) !== state ||
          state?.days !== days || state?.error !== error)) throw Error("Stale");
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
