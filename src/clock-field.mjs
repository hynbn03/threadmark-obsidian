import { Scope, setIcon } from "obsidian";
import { clockMinutes } from "./clock.mjs";

const periods = ["오전", "오후"];
export const face = n => {
  if (n === 1440) return "다음 자정";
  const period = periods[Number(n >= 720)];
  const digits = (Math.floor(n / 60) % 12 || 12) + ":" + String(n % 60).padStart(2,"0");
  return /^(AM|PM)$/.test(period) ? digits+" "+period : period+" "+digits;
};

// Keep a real text input for exact minutes, mobile keyboards and form submission.
export function timeField(parent, title, value, modal, { allowDayEnd = false, optional = false, bottomLimit } = {}) {
  const doc = parent.ownerDocument;
  const field = parent.createDiv({ cls: "dpc-time-field" });
  const input = field.createEl("input", { attr: {
    type: "text", autocomplete: "off", maxlength: "12", "aria-label": title, placeholder: "--:--",
  } });
  input.setClock = raw => {
    const n = clockMinutes(raw,allowDayEnd);
    input.value = n == null ? raw ?? "" : face(n);
  };
  input.setClock(value);
  input.onfocus = () => input.select();
  input.addEventListener("change", () => {
    const minutes = clockMinutes(input.value, allowDayEnd);
    if (minutes !== null) input.value = face(minutes);
    input.setAttribute("aria-invalid", String(minutes === null && !(optional && !input.value)));
  });
  input.onkeydown = e => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      input.blur();
    }
  };
  const trigger = field.createEl("button", { cls: "clickable-icon", attr: {
    type: "button", "aria-label": title + " 선택", "aria-expanded": "false", "aria-haspopup": "dialog",
  } });
  setIcon(trigger, "clock-3");
  const panel = field.createDiv({ cls: "dpc-time-panel", attr: {
    popover: "auto", role: "dialog", "aria-label": title + " 선택",
  } });
  // The popover top layer escapes the scrollable sidebar and modal without a global overlay.
  if (!panel.showPopover) {
    panel.remove();
    trigger.remove();
    return input;
  }
  // Do not publish a half-picked time: listeners may immediately reschedule a task.
  let draft = null;
  const max = allowDayEnd ? 1440 : 1439;
  const pad = n => String(n).padStart(2, "0");
  const groups = [];
  const head = panel.createEl("header");
  function control(cls, label, icon, onClick, text = "") {
    const el = head.createEl("button", { cls, attr: { type: "button", title: label, "aria-label": label } });
    if (icon) setIcon(el, icon);
    if (text) el.createSpan({ text });
    el.onclick = onClick;
    return el;
  }
  const minus = control("dpc-t-minus", "1분 앞당기기", "minus", () => paint(draft - 1));
  const display = head.createEl("strong", { attr: { "aria-live": "polite", "aria-atomic": "true" } });
  const plus = control("dpc-t-plus", "1분 늦추기", "plus", () => paint(draft + 1));
  control("dpc-t-now", "지금 시각", "", () => {
    const d = new Date();
    commit(d.getHours() * 60 + d.getMinutes());
  }, "지금");
  const clear = optional && control("dpc-t-clear", "시각 지우기", "eraser", () => commit(null));
  const midnight = allowDayEnd && control("dpc-day-end", "다음 자정", "moon", () => commit(1440));
  const apply = control("dpc-t-apply", "시각 적용", "check", () => commit(draft));
  const switches = panel.createEl("section",{cls:"dpc-period"});
  let pm = 0;
  const tabs = periods.map((text,i)=>{
    const btn = switches.createEl("button",{text,attr:{type:"button"}});
    btn.onclick = () => {
      pm = i;
      paint(draft == null ? null : draft % 720 + pm * 720);
    };
    return btn;
  });
  const storage = modal?.app;
  const key = "threadmark.clock.recent";
  const frequent = panel.createEl("section",{cls:"dpc-frequent"});
  const history = switches.createEl("button",{attr:{type:"button","aria-label":"자주 쓰는 시간 기억",title:"자주 쓰는 시간 기억"}});
  setIcon(history,"history");
  history.hidden = !storage?.loadLocalStorage;
  function recent(extra) {
    if (history.hidden) return;
    const data = storage.loadLocalStorage(key);
    const enabled = Array.isArray(data);
    const list = enabled ? data.filter(n=>Number.isInteger(n)&&n>=0&&n<1440).slice(0,30) : [];
    if (enabled && extra != null && extra < 1440) {
      storage.saveLocalStorage(key,[extra,...list].slice(0,30));
      return;
    }
    history.setAttribute("aria-pressed",String(enabled));
    frequent.empty();
    const counts = new Map();
    list.forEach(n=>counts.set(n,(counts.get(n)||0)+1));
    for(const [n] of [...counts].sort((a,b)=>b[1]-a[1]).slice(0,3)){
      frequent.createEl("button",{text:face(n),attr:{type:"button"}}).onclick=()=>commit(n);
    }
  }
  history.onclick = ()=>{
    storage.saveLocalStorage(key,Array.isArray(storage.loadLocalStorage(key))?null:[]);
    recent();position();
  };
  function close() {
    panel.hidePopover();
    trigger.focus({ preventScroll: true });
  }
  function commit(minutes) {
    input.value = minutes === null ? "" : face(minutes);
    if (minutes !== null) recent(minutes);
    close();
    for (const name of ["input", "change"]) input.dispatchEvent(new doc.defaultView.Event(name, { bubbles: true }));
  }
  function paint(value) {
    draft = value;
    if(value!=null) pm=Number(value>=720&&value<1440);
    tabs.forEach((btn,i)=>btn.setAttribute("aria-pressed",String(pm===i&&value!==1440)));
    display.textContent = value == null ? "--:--" : face(value);
    minus.disabled = !value;
    plus.disabled = value == null || value === max;
    apply.disabled = value == null;
    if (clear) clear.disabled = !input.value;
    if (midnight) midnight.setAttribute("aria-pressed", String(value === 1440));
    groups.forEach((buttons, i) => {
      const selected = value == null || value === 1440 ? -1 : i ? value % 60 / 5 : Math.floor(value / 60)%12;
      buttons.forEach((button, index) => {
        button.disabled = i === 1 && selected < 0;
        button.setAttribute("aria-pressed", String(index === selected));
        button.tabIndex = index === Math.max(0, Math.floor(selected)) ? 0 : -1;
      });
    });
  }
  for (const [i, unit] of ["시", "분"].entries()) {
    const grid = panel.createDiv({ cls: i ? "dpc-t-min" : "dpc-t-hour", attr: {
      role: "group", "aria-label": unit, "data-label": unit.trim(),
    } });
    const buttons = [];
    groups.push(buttons);
    for (let n = 0; n < (i ? 60 : 12); n += i ? 5 : 1) {
      const caption = i ? pad(n) : String(n||12);
      const button = grid.createEl("button", { text: caption,
        attr: { type: "button", "aria-label": caption + unit } });
      const index = buttons.length;
      buttons.push(button);
      button.onclick = e => {
        if (i) return commit(draft - draft % 60 + n);
        paint(pm * 720 + n * 60 + (draft ?? 0) % 60);
        if (!e.detail) groups[1].find(el => !el.tabIndex).focus({ preventScroll: true });
      };
      button.onkeydown = e => {
        const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6,
          Home: -index, End: buttons.length - 1 - index }[e.key];
        if (offset == null) return;
        e.preventDefault();
        e.stopPropagation();
        buttons[(index + offset + buttons.length) % buttons.length].focus();
      };
    }
  }
  function position() {
    const rect = field.getBoundingClientRect();
    const { clientHeight: h, clientWidth: w } = doc.documentElement;
    const bounds = modal?.modalEl?.getBoundingClientRect();
    const top = Math.max(6, (modal?.titleEl?.getBoundingClientRect().bottom || 0) + 6);
    const bottom = Math.min(h, bottomLimit?.() || h) - 6;
    const room = Math.max(rect.top - top, bottom - rect.bottom) - 5;
    panel.classList.toggle("dpc-t-compact", room < 278);
    panel.style.maxHeight = Math.max(0, Math.min(h - 12, Math.max(150, room))) + "px";
    const width = panel.offsetWidth;
    const fits = bounds && bounds.width >= width + 12;
    const left = fits ? Math.max(6, bounds.left + 6) : 6;
    const right = (fits ? Math.min(w, bounds.right) : w) - width - 6;
    const above = rect.bottom + panel.offsetHeight + 5 > bottom && rect.top - top > bottom - rect.bottom;
    panel.style.left = Math.max(left, Math.min(right, rect.left + (rect.width - width) / 2)) + "px";
    const y = above ? rect.top - panel.offsetHeight - 5 : rect.bottom + 5;
    panel.style.top = Math.max(6, Math.min(Math.max(top,y), bottom - panel.offsetHeight)) + "px";
  }
  function open(keyboard) {
    if (panel.matches(":popover-open")) return;
    pm=0;
    recent();
    paint(clockMinutes(input.value, allowDayEnd));
    panel.showPopover();
    panel.scrollTop = 0;
    position();
    if (keyboard) (draft === 1440 ? midnight : groups[0].find(el => !el.tabIndex)).focus();
  }
  // Obsidian handles modal Escape before a DOM keydown reaches the picker.
  const scope = modal && new Scope(modal.scope);
  scope?.register([], "Escape", () => { close(); return false; });
  // Removing an open popover (e.g. switching forms) skips beforetoggle.
  // Watch only the ancestor chain, and only while the picker is visible.
  let watcher;
  const win = doc.defaultView;
  function follow(event) {
    if (event.target !== panel && panel.matches(":popover-open")) position();
  }
  function release() {
    if (!watcher) return;
    watcher.disconnect();
    watcher = null;
    win.removeEventListener("resize", follow);
    doc.removeEventListener("scroll", follow, true);
    if (scope) modal.app.keymap.popScope(scope);
    trigger.setAttribute("aria-expanded", "false");
  }
  panel.addEventListener("beforetoggle", e => {
    const opening = e.newState === "open";
    trigger.setAttribute("aria-expanded", String(opening));
    if (!opening) return release();
    if (watcher) return;
    watcher = new doc.defaultView.MutationObserver(() => {
      if (!panel.isConnected || !panel.matches(":popover-open")) release();
    });
    for (let node = panel.parentElement; node; node = node.parentElement) {
      watcher.observe(node, { childList: true });
    }
    win.addEventListener("resize", follow);
    doc.addEventListener("scroll", follow, true);
    if (scope) modal.app.keymap.pushScope(scope);
  });
  let wasOpen = false;
  trigger.onpointerdown = () => { wasOpen = panel.matches(":popover-open"); };
  trigger.onclick = e => {
    if (e.detail && wasOpen) return;
    if (panel.matches(":popover-open")) close();
    else open(!e.detail);
  };
  field.addEventListener("keydown", e => {
    if (e.key === "Escape" && panel.matches(":popover-open")) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.target === input && e.key === "ArrowDown") {
      e.preventDefault();
      open(true);
    }
  });
  return input;
}
