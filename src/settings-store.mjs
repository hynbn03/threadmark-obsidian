import { validateRepeat } from "./repeats.mjs";
import { isValidPlannerDate } from "./tasks.mjs";
import { DEFAULT_SETTINGS, durationMinutes } from "./config.mjs";

const object = value => value && typeof value === "object" && !Array.isArray(value);
const invalid = "타임라인 설정 일부를 읽지 못해 설정 저장을 중단했습니다. data.json을 확인하고 플러그인을 다시 켜세요.";
const conflict = "다른 곳에서 타임라인 설정이 변경되어 저장을 중단했습니다. 동기화 후 플러그인을 다시 켜세요.";
const failed = "타임라인 설정 저장을 확인하지 못했습니다. 저장 공간과 data.json을 확인하세요.";

function validSeries(row) {
  if (!Array.isArray(row.days) || !object(row.exceptions)) return false;
  validateRepeat(row);
  for (const [day, replacement] of Object.entries(row.exceptions)) {
    if (!isValidPlannerDate(day)) return false;
    if (replacement !== null) validateRepeat(replacement, true);
  }
  return true;
}

function validSource(row) {
  return typeof row.name === "string" && typeof row.enabled === "boolean" &&
    (row.type === "google" || (row.type === "file" && typeof row.path === "string"));
}

function validWeek(row) {
  if (!object(row)) return false;
  const { days, start, end } = row;
  return Number.isInteger(start) && Number.isInteger(end) && 0 <= start && start < end && end <= 24 &&
    Array.isArray(days) && days.length > 0 && days.length <= 7 && new Set(days).size === days.length &&
    days.every(day => Number.isInteger(day) && day >= 0 && day < 7);
}

// Some older dropdowns serialized numbers as strings. Accept those, but
// never interpret "false" as an enabled automation or [] as midnight.
const numericRanges = {
  timelineStartHour: [0, 23], timelineAxisMinorMinutes: [0, 60], layoutColumns: [1, 8],
  timelineZoom: [0.1, 10], timelineMinBlockMinutes: [1, 1440], defaultTaskMinutes: [1, 1440],
  timelineCreateSnapMinutes: [1, 1440], timelineResizeSnapMinutes: [1, 1440],
};

function readPrimitives(data, saved, block) {
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (!Object.hasOwn(data, key) || typeof fallback === "object") continue;
    const value = data[key];
    if (typeof fallback === "number") {
      const [min, max] = numericRanges[key];
      const number = typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
      if (Number.isFinite(number) && number >= min && number <= max &&
          (key === "timelineZoom" || Number.isInteger(number))) {
        saved[key] = number;
        continue;
      }
    } else if (typeof value === typeof fallback) continue;
    saved[key] = fallback;
    block();
  }
  if (Object.hasOwn(data, "durationPresets")) {
    const presets = data.durationPresets;
    saved.durationPresets = Array.isArray(presets)
      ? presets.filter(n => (typeof n === "number" || typeof n === "string") && durationMinutes(n))
      : DEFAULT_SETTINGS.durationPresets;
    if (!Array.isArray(presets) || saved.durationPresets.length !== presets.length) block();
  }
}

// Keep valid entries available for viewing, but never write a filtered list
// over the original data file. Older settings may omit entire sections.
function readableSettings(data, block) {
  if (data == null) return null;
  if (!object(data)) { block(); return null; }
  const saved = { ...data };
  readPrimitives(data, saved, block);
  // A partial sync must not strand the week view with zero or duplicate lanes.
  if (data.weekCustom != null && !validWeek(data.weekCustom)) {
    delete saved.weekCustom;
    if (saved.weekPreset === "custom") saved.weekPreset = "full";
    block();
  }
  for (const [key, valid] of [["calendars", validSource], ["repeatingEvents", validSeries]]) {
    if (!Object.hasOwn(data, key)) continue;
    const ids = new Set();
    const rows = Array.isArray(data[key]) ? data[key] : [];
    saved[key] = rows.filter(row => {
      try {
        if (typeof row?.id !== "string" || !row.id || ids.has(row.id) || !valid(row)) return false;
        ids.add(row.id);
        return true;
      } catch { return false; }
    });
    if (!Array.isArray(data[key]) || saved[key].length !== rows.length) block();
  }
  for (const key of ["columnPins", "areaShortcuts"]) {
    if (!Object.hasOwn(data, key)) continue;
    if (!object(data[key])) { saved[key] = {}; block(); continue; }
    const entries = Object.entries(data[key]);
    const readable = entries.filter(([, v]) => key === "columnPins"
      ? Number.isInteger(v) && v >= 0 && v < 8 : typeof v === "string");
    if (entries.length !== readable.length) {
      saved[key] = Object.fromEntries(readable);
      block();
    }
  }
  return saved;
}

export async function openSettingsStore(plugin, warn) {
  const read = async () => {
    const data = await plugin.loadData();
    // A missing file is a new installation; a present but unreadable file is not.
    if (data == null && plugin.manifest?.dir &&
        await plugin.app.vault.adapter.exists(plugin.manifest.dir + "/data.json")) throw Error("Empty settings");
    return data ?? null;
  };
  let data, blocked = false, pending, lastMessage, lastAt;
  const notify = message => {
    if (message !== lastMessage || Date.now() - lastAt > 6000) warn(message);
    lastMessage = message;
    lastAt = Date.now();
  };
  try { data = await read(); } catch { blocked = true; }
  const initial = readableSettings(data, () => { blocked = true; });
  // Do not silently fall back to writing a note at the root when the
  // destination could not be recovered from the settings.
  const unknownFolder = blocked && (!object(data) || typeof data.dailyFolder !== "string");
  if (blocked) notify(invalid);
  let baseline = JSON.stringify(data);
  const save = settings => {
    // Capture at dispatch, not when a previous slider or history write completes.
    // If that write fails, discard dependent snapshots containing the failed edit.
    const next = JSON.stringify(settings);
    const commit = async () => {
      let reason = failed;
      try {
        if (blocked) { reason = invalid; throw Error(); }
        if (JSON.stringify(await read()) !== baseline) { reason = conflict; throw Error(); }
        if (baseline !== next) {
          await plugin.saveData(JSON.parse(next));
          if (JSON.stringify(await read()) !== next) throw Error();
          baseline = next;
        }
        if (lastMessage) notify("");
      } catch {
        notify(reason);
        throw Object.assign(Error("Planner settings not saved"), { settingsNotSaved: true });
      }
    };
    const task = pending ? pending.then(commit) : commit();
    pending = task;
    const clear = () => { if (pending === task) pending = null; };
    task.then(clear, clear);
    return task;
  };
  return { initial, firstInstall: data == null && !blocked, readOnly: blocked, unknownFolder, save };
}
