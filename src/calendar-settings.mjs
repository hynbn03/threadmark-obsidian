import { Modal, Notice, Setting } from "obsidian";

export function calendarSettings(plugin, root) {
  const calendars = plugin.calendars;
  const list = root.createDiv();
  const status = new Map();
  calendars.onStatus = () => {
    for (const [source, row] of status) {
      const state = calendars.states.get(source.id);
      const details = [source.type === "google" ? "Google" : source.path];
      if (!source.enabled) details.push("숨김");
      else if (state?.pending) details.push("불러오는 중");
      else {
        if (state?.error) details.push("갱신 실패 · 주소나 파일 확인");
        if (state?.skipped) details.push("일부 일정 제외 " + state.skipped + "건");
        if (state?.updated) details.push("마지막 성공 " + state.updated.toLocaleString("ko-KR"));
      }
      row.setDesc(details.join(" · "));
    }
  };
  const draw = () => {
    list.empty();
    status.clear();
    for (const source of calendars.sources) {
      const row = new Setting(list).setName(source.name)
        .addColorPicker(picker => picker.setValue(source.color).onChange(color => {
          source.color = color;
          return plugin.saveSettings();
        }))
        .addToggle(toggle => toggle.setValue(source.enabled).onChange(async enabled => {
          toggle.setDisabled(true);
          source.enabled = enabled;
          if (!await calendars.update(source)) toggle.setValue(source.enabled);
          toggle.setDisabled(false);
        }))
        .addExtraButton(button => button.setIcon("refresh-cw").setTooltip("새로고침")
          .onClick(() => calendars.refresh(source)))
        .addExtraButton(button => button.setIcon("unlink").setTooltip("연결 해제")
          .onClick(() => {
            const modal = new Modal(plugin.app);
            modal.setTitle(source.name + " 연결 해제");
            modal.contentEl.createEl("p", { text: "원본 일정은 삭제되지 않습니다." });
            new Setting(modal.contentEl)
              .addButton(b => b.setButtonText("취소").onClick(() => modal.close()))
              .addButton(b => b.setButtonText("연결 해제").setWarning().onClick(async () => {
                modal.close();
                await calendars.update(source, true);
                draw();
              }));
            modal.open();
          }));
      status.set(source, row);
    }
    calendars.onStatus?.();
  };
  draw();
  const form = root.createEl("form", { cls: "dpc-calendar-form" });
  const field = (label, type) => {
    const el = form.createEl("label", { text: label });
    return el.createEl(type, { attr: { "aria-label": label } });
  };
  const type = field("일정 출처", "select");
  type.addClass("dropdown");
  type.createEl("option", { text: "Google 캘린더 · iCal 구독", value: "google" });
  type.createEl("option", { text: "삼성 캘린더 · 볼트의 ICS 파일", value: "file" });
  const name = field("표시 이름", "input");
  name.maxLength = 60;
  name.placeholder = "예: 1학기 수업";
  name.required = true;
  const address = field("비공개 iCal 주소", "input");
  address.type = "password";
  address.autocomplete = "off";
  address.placeholder = "https://calendar.google.com/calendar/ical/…";
  const path = field("볼트 내 파일 경로", "input");
  path.placeholder = "Calendars/수업.ics";
  const help = form.createEl("small");
  const submit = form.createEl("button", { cls: "mod-cta", text: "캘린더 추가", attr: { type: "submit" } });
  type.onchange = () => {
    const google = type.value === "google";
    address.parentElement.hidden = !google;
    path.parentElement.hidden = google;
    path.required = !google;
    address.required = google;
    submit.disabled = google && !plugin.app.secretStorage;
    help.textContent = !google ? "ICS 파일을 교체하면 다시 읽습니다. 삼성 계정에 직접 연결하지 않습니다." :
      submit.disabled ? "비공개 주소 저장에는 Obsidian 1.11.4 이상이 필요합니다." :
        "Google 캘린더 설정 → 캘린더 통합에서 주소를 복사하세요. Obsidian 비밀 저장소에 보관합니다.";
  };
  type.onchange();
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const colors = ["#419B91", "#568BD7", "#CA8047", "#AC75B9"];
      const saved = await calendars.add(type.value, name.value.trim(), (type.value === "google" ? address : path).value.trim(),
        colors[calendars.sources.length % colors.length]);
      if (!saved) return;
      name.value = address.value = path.value = "";
      draw();
    } catch {
      new Notice("표시 이름과 주소·경로, 중복 등록 여부를 확인하세요.");
    } finally { type.onchange(); }
  };
}
