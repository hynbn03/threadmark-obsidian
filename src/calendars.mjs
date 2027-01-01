import { Notice, requestUrl } from "obsidian";
import { formatLocalDate } from "./tasks.mjs";
import { scheduleReader } from "./schedule-reader.mjs";

const maxSize = 8 * 1024 * 1024;
const secretKey = id => "dpc-calendar-" + id;
const month = date => date.slice(0, 7);

export function googleFeed(value) {
  const url = new URL(value);
  if (url.origin !== "https://calendar.google.com" || url.username || url.password || url.search || url.hash ||
    !/^\/calendar\/ical\/[^/]+\/(?:private-[a-z0-9_-]+|public)\/basic\.ics$/i.test(url.pathname)) {
    throw Error("Invalid Google Calendar address");
  }
  return url.href;
}

export function localFeed(path) {
  return typeof path === "string" && /\.ics$/i.test(path) &&
    !path.split("/").some(part => !part || part.startsWith(".") || /[\\:\0]/.test(part));
}

function parseInBackground(text, months) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob(["(", dpcCalendar.toString(), ")().listen()"], { type: "text/javascript" }));
    let worker;
    try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
    const finish = data => {
      clearTimeout(timer);
      worker.terminate();
      if (data) resolve(data);
      else reject(Error("Calendar parse failed"));
    };
    const timer = setTimeout(() => finish(null), 12000);
    worker.onerror = () => finish(null);
    worker.onmessage = event => finish(event.data);
    worker.postMessage({ text, months, untitled: "제목 없는 일정" });
  });
}

export class Calendars {
  constructor(plugin, parse = parseInBackground) {
    this.plugin = plugin;
    this.parse = parse;
    this.states = new Map();
    this.sources = plugin.settings.calendars;
    this.listeners = new Set();
  }

  start() {
    const p = this.plugin;
    p.scheduleReaderV1 = scheduleReader(this);
    p.register(() => {
      delete p.scheduleReaderV1;
      this.invalidate(true);
      this.listeners.clear();
    });
    p.addCommand({ id: "refresh-calendars", name: "외부 캘린더 새로고침", callback: () => this.refreshWithNotice() });
    p.register(() => { this.stopped = true; this.states.clear(); });
    p.app.workspace.onLayoutReady?.(() => {
      if (this.stopped) return;
      this.refreshAll();
      p.registerInterval(window.setInterval(() => this.refreshAll(), 30 * 60 * 1000));
    });
    for (const name of ["create", "modify", "delete", "rename"]) {
      p.registerEvent(p.app.vault.on(name, (file, old) => {
        if (!/\.ics$/i.test(file.path) && !/\.ics$/i.test(old)) return;
        for (const source of this.sources) {
          if (source.enabled && (source.path === file.path || source.path === old)) this.refresh(source);
        }
      }));
    }
  }

  async read(source) {
    const { app } = this.plugin;
    if (source.type === "google") {
      const url = googleFeed(app.secretStorage?.getSecret(secretKey(source.id)));
      const response = await requestUrl({ url, method: "GET", throw: false });
      if (response.status !== 200) throw Error("Feed unavailable");
      return response.text;
    }
    if (source.type !== "file" || !localFeed(source.path)) throw Error("Invalid path");
    const adapter = app.vault.adapter;
    const stat = await adapter.stat(source.path);
    if (!stat || stat.size > maxSize) throw Error("File unavailable");
    return adapter.read(source.path);
  }

  visibleMonths() {
    const months = new Set([month(formatLocalDate(new Date()))]);
    for (const view of this.plugin.plannerViews) {
      for (const date of view.lanes?.keys() || [view.date]) months.add(month(date));
    }
    return months;
  }

  refreshAll() {
    return Promise.all(this.sources.filter(s => s.enabled).map(s => this.refresh(s)));
  }

  async refreshWithNotice(source) {
    const targets = this.sources.filter(s => s.enabled && (!source || source === s));
    if (!targets.length) return new Notice("설정 → 캘린더에서 표시할 일정을 추가하세요.");
    await Promise.all(targets.map(s => this.refresh(s)));
    const failed = targets.some(s => this.states.get(s.id)?.error);
    new Notice(failed ? "일부 캘린더를 읽지 못했습니다. 캘린더 설정을 확인하세요." : "캘린더를 새로고침했습니다.");
  }

  refresh(source, fetch = true) {
    if (this.stopped || !source.enabled) return;
    const state = this.states.get(source.id) || { days: new Map(), months: new Set() };
    this.states.set(source.id, state);
    if (state.pending) {
      if (fetch) state.reload = true;
      return state.pending;
    }
    const current = () => this.states.get(source.id) === state;
    state.pending = Promise.resolve().then(async () => {
      const text = fetch ? await this.read(source) : state.text;
      if (!current()) return;
      if (!text || text.length > maxSize) throw Error("Invalid feed");
      const months = this.visibleMonths();
      if (!fetch && state.months.size < 16) for (const key of state.months) months.add(key);
      const { rows, skipped } = await this.parse(text, [...months]);
      if (!current()) return;
      const days = new Map();
      for (const item of rows) {
        if (!days.has(item.date)) days.set(item.date, []);
        const list = days.get(item.date);
        list.push({ ...item, external: source, id: "ical:" + source.id + ":" + item.date + ":" + (item.ref || list.length) });
      }
      Object.assign(state, { text, days, months, skipped, blocked: null });
      if (fetch) Object.assign(state, { updated: new Date(), error: false });
    }).catch(() => {
      state.error = true;
      state.blocked = this.visibleMonths();
    }).finally(() => {
      state.pending = null;
      if (!current()) return;
      this.changed();
      if (state.reload) {
        state.reload = false;
        return this.refresh(source);
      }
    });
    this.onStatus?.();
    return state.pending;
  }

  day(date, load = true) {
    const rows = [];
    for (const source of this.sources) {
      if (!source.enabled) continue;
      const state = this.states.get(source.id);
      if (!state) continue;
      if (load && state.text && !state.months.has(month(date)) && !state.blocked?.has(month(date))) this.refresh(source, false);
      rows.push(...state.days.get(date) || []);
    }
    return rows;
  }

  invalidate(clear = false) {
    for (const fn of this.listeners) {
      try { fn(clear); } catch { /* An optional reader must not block the planner. */ }
    }
  }

  changed(clear = false) {
    this.invalidate(clear);
    this.onStatus?.();
    for (const view of this.plugin.plannerViews) view.requestRender();
  }

  async add(type, name, value, color) {
    if (!name || name.length > 60) throw Error("Invalid name");
    const id = crypto.randomUUID();
    const source = { id, type, name, color, enabled: true };
    if (type === "google") {
      const storage = this.plugin.app.secretStorage;
      const url = googleFeed(value);
      if (this.sources.some(s => s.type === type && storage.getSecret(secretKey(s.id)) === url)) throw Error("Duplicate");
      storage.setSecret(secretKey(id), url);
    } else {
      if (type !== "file" || !localFeed(value) || this.sources.some(s => s.path === value)) throw Error("Invalid file");
      source.path = value;
    }
    this.sources.push(source);
    if (!await this.plugin.saveSettings()) {
      const index = this.sources.indexOf(source);
      if (index >= 0) this.sources.splice(index, 1);
      if (type === "google") this.plugin.app.secretStorage.setSecret(secretKey(id), "");
      this.states.delete(id);
      this.changed();
      return false;
    }
    this.refresh(source);
    return true;
  }

  async update(source, remove = false) {
    const index = this.sources.indexOf(source);
    if (index < 0) return false;
    if (remove) this.sources.splice(index, 1);
    if (!await this.plugin.saveSettings()) {
      if (remove) this.sources.splice(index, 0, source);
      else source.enabled = !source.enabled;
      this.changed();
      return false;
    }
    // A failed unlink must leave both the existing feed and its local secret intact.
    if (remove && source.type === "google") this.plugin.app.secretStorage?.setSecret(secretKey(source.id), "");
    if (!source.enabled || remove) this.states.delete(source.id);
    else this.refresh(source);
    this.changed(!source.enabled || remove);
    return true;
  }
}
