import { setIcon } from "obsidian";
import { durationMinutes } from "./config.mjs";
export { clockMinutes } from "./clock.mjs";
export { timeField } from "./clock-field.mjs";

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
