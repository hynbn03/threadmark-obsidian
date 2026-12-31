import { Scope, setIcon } from "obsidian";
import { durationMinutes } from "./config.mjs";
import { formatMinutes, parseTimeToMinutes } from "./time.mjs";

export function clockMinutes(value, allowDayEnd = false) {
  const minutes = parseTimeToMinutes(value.trim().replace(/^(\d{1,2})(\d\d)$/, "$1:$2"));
  return minutes === 1440 && !allowDayEnd ? null : minutes;
}

export function durationLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  return [hours && hours + "시간", minutes % 60 && minutes % 60 + "분"].filter(Boolean).join(" ");
}

export function durationField(header, schedule, choices, onChange) {
  const trigger = header.createEl("button", { cls: "dpc-duration-trigger", attr: {
    type: "button", "aria-expanded": "false",
  } });
  const label = trigger.createSpan({ cls: "dpc-duration", attr: { role: "status" } });
  setIcon(trigger.createSpan(), "chevron-down");
  const { row, input, update } = durationChoices(schedule, choices, onChange);
  row.hidden = true;
  trigger.onclick = e => {
    row.hidden = !row.hidden;
    trigger.setAttribute("aria-expanded", String(!row.hidden));
    if (!row.hidden && (!e.detail || !choices.length)) input.focus();
  };
  return (enabled, minutes, typing, invalid) => {
    trigger.hidden = !enabled;
    row.hidden = !enabled || trigger.getAttribute("aria-expanded") !== "true";
    label.textContent = enabled ? durationLabel(minutes) || "소요 시간" : "";
    trigger.setAttribute("aria-label", minutes ? "소요 시간 변경: " + label.textContent : "소요 시간 설정");
    update(minutes, typing, invalid);
  };
}

export function durationChoices(schedule, choices, onChange) {
  const row = schedule.createDiv({ cls: "dpc-duration-row", attr: { role: "group", "aria-label": "소요 시간" } });
  const presets = choices.map(minutes => {
    const button = row.createEl("button", { text: durationLabel(minutes), attr: { type: "button" } });
    button.onclick = () => onChange(minutes);
    return { button, minutes };
  });
  const box = row.createEl("label");
  const input = box.createEl("input", { attr: {
    type: "text", inputmode: "numeric", autocomplete: "off", "aria-label": "소요 시간 직접 입력 (분)",
  } });
  box.createSpan({ text: "분" });
  input.onfocus = () => input.select();
  input.oninput = () => onChange(durationMinutes(input.value), true);
  input.onkeydown = e => {
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    if (input.getAttribute("aria-invalid") !== "true") input.blur();
  };
  function update(minutes, typing, invalid = false) {
    if (!typing) input.value = minutes ?? "";
    input.setAttribute("aria-invalid", String(invalid));
    for (const preset of presets) preset.button.setAttribute("aria-pressed", String(preset.minutes === minutes));
  }
  return { row, input, update };
}

// Keep a real text input for exact minutes, mobile keyboards and form submission.
export function timeField(parent, title, value, modal, { allowDayEnd = false } = {}) {
  const doc = parent.ownerDocument;
  const field = parent.createDiv({ cls: "dpc-time-field" });
  const input = field.createEl("input", { attr: {
    type: "text", inputmode: "numeric", autocomplete: "off", maxlength: "5", "aria-label": title, placeholder: "00:00",
  } });
  input.value = value;
  input.onfocus = () => input.select();
  input.addEventListener("change", () => {
    const minutes = clockMinutes(input.value, allowDayEnd);
    if (minutes !== null) input.value = formatMinutes(minutes);
    input.setAttribute("aria-invalid", String(minutes === null));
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
  function commit(minutes) {
    input.value = formatMinutes(minutes);
    for (const name of ["input", "change"]) input.dispatchEvent(new doc.defaultView.Event(name, { bubbles: true }));
  }
  const groups = [];
  const midnight = allowDayEnd && panel.createEl("button", {
    cls: "dpc-day-end", text: "24:00", attr: { type: "button", "aria-label": "하루 끝 24:00" },
  });
  if (midnight) midnight.onclick = () => { commit(1440); close(); };
  function paint() {
    const value = clockMinutes(input.value);
    if (midnight) midnight.setAttribute("aria-pressed", String(clockMinutes(input.value, true) === 1440));
    groups.forEach((buttons, i) => {
      const selected = value == null ? -1 : i ? value % 60 / 5 : Math.floor(value / 60);
      buttons.forEach((button, index) => {
        button.setAttribute("aria-pressed", String(index === selected));
        button.tabIndex = index === Math.max(0, Math.floor(selected)) ? 0 : -1;
      });
    });
  }
  function close() {
    panel.hidePopover();
    trigger.focus({ preventScroll: true });
  }
  for (const [i, unit] of ["시", "분"].entries()) {
    panel.createSpan({ text: unit });
    const grid = panel.createDiv({ attr: { role: "group", "aria-label": unit } });
    const buttons = [];
    groups.push(buttons);
    for (let n = 0; n < (i ? 60 : 24); n += i ? 5 : 1) {
      const button = grid.createEl("button", { text: String(n).padStart(2, "0"),
        attr: { type: "button", "aria-label": n + unit } });
      const index = buttons.length;
      buttons.push(button);
      button.onclick = () => {
        const current = clockMinutes(input.value) ?? 0;
        commit(i ? current - current % 60 + n : n * 60 + current % 60);
        paint();
        if (i) close();
        else groups[1].find(el => !el.tabIndex).focus({ preventScroll: true });
      };
      button.onkeydown = e => {
        const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6 }[e.key];
        if (!offset) return;
        e.preventDefault();
        e.stopPropagation();
        buttons[(index + offset + buttons.length) % buttons.length].focus();
      };
    }
  }
  function open(keyboard) {
    paint();
    panel.showPopover();
    const rect = field.getBoundingClientRect();
    const { clientHeight: h, clientWidth: w } = doc.documentElement;
    const above = rect.bottom + panel.offsetHeight + 12 > h && rect.top > h - rect.bottom;
    panel.style.left = Math.max(6, Math.min(rect.right - panel.offsetWidth, w - panel.offsetWidth - 6)) + "px";
    panel.style.top = Math.max(6, Math.min(above ? rect.top - panel.offsetHeight - 5 : rect.bottom + 5,
      h - panel.offsetHeight - 6)) + "px";
    if (keyboard) groups[0].find(el => !el.tabIndex).focus();
  }
  // Obsidian handles modal Escape before a DOM keydown reaches the picker.
  const scope = modal && new Scope(modal.scope);
  scope?.register([], "Escape", () => { close(); return false; });
  panel.addEventListener("beforetoggle", e => {
    const opening = e.newState === "open";
    trigger.setAttribute("aria-expanded", String(opening));
    if (!scope) return;
    if (opening) modal.app.keymap.pushScope(scope);
    else modal.app.keymap.popScope(scope);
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
