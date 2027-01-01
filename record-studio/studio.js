const { Modal, Notice, setIcon } = require("obsidian");
const { strip, action, badge, field, footer, choice, motionModes } = require("./ui");
const { matches } = require("./model");
const { saveType, exportPack, importPack } = require("./schema");
const { savePresetOverride } = require("./preset-overrides");
const { TEMPLATE_VARIABLES, defaultBodyTemplate, effectiveBodyTemplate, renderNoteTemplate } = require("./note-templates");

const kinds = { text:"텍스트",long:"본문",date:"날짜",number:"숫자",url:"링크",select:"선택" };
const tierChoices = { "":"기본", deep:"심화", expert:"전문가" };
const paletteColors = [
  ["청록","#36ac97"],
  ["파랑","#366BC1"],
  ["하늘","#287BA6"],
  ["초록","#31825C"],
  ["황금","#D79220"],
  ["주황","#C05736"],
  ["빨강","#CB5052"],
  ["분홍","#BA4B7B"],
  ["보라","#7A59B2"],
  ["슬레이트","#657483"]
];
const iconChoices = [
  ["notebook-pen","노트"],
  ["sticky-note","메모"],
  ["bookmark","북마크"],
  ["book-open","독서"],
  ["graduation-cap","학습"],
  ["archive","아카이브"],
  ["briefcase","업무"],
  ["clipboard-list","체크리스트"],
  ["file-text","문서"],
  ["feather","글쓰기"],
  ["map-pin","장소"],
  ["utensils","음식"],
  ["heart","취향"],
  ["layers","모음"],
  ["database","데이터"],
  ["search","조사"]
];
const starters = [
  {
    id:"blank",
    label:"빈 양식",
    desc:"기본 항목 1개로 시작",
    icon:"notebook-pen",
    color:"#36ac97",
    defaultName:"",
    review:false,
    fields:[{}]
  },
  {
    id:"journal",
    label:"일지형",
    desc:"날짜·기분·장면·돌아보기",
    icon:"sticky-note",
    color:"#D79220",
    defaultName:"일지",
    review:false,
    fields:[
      {label:"기록일",type:"date",default:"today"},
      {label:"기분",type:"select",options:["좋음","평온","피곤","복잡"],default:"평온"},
      {label:"장면",type:"text",placeholder:"오늘 기억에 남는 순간"},
      {label:"돌아보기",type:"long",placeholder:"생각과 감정을 적어 보세요"}
    ]
  },
  {
    id:"collect",
    label:"수집·정리형",
    desc:"링크·출처·요약·태그",
    icon:"bookmark",
    color:"#287BA6",
    defaultName:"자료 수집",
    review:false,
    fields:[
      {label:"링크",type:"url",placeholder:"https://"},
      {label:"출처",type:"text",placeholder:"사이트·책·발표자"},
      {label:"요약",type:"long",placeholder:"핵심 내용 정리"},
      {label:"분류 태그",type:"text",placeholder:"예: 디자인, 참고"}
    ]
  },
  {
    id:"study",
    label:"학습·복습형",
    desc:"주제·질문·핵심·복습일",
    icon:"graduation-cap",
    color:"#366BC1",
    defaultName:"학습 복습",
    review:true,
    fields:[
      {label:"주제",type:"text",placeholder:"예: 3장 핵심 원리"},
      {label:"질문",type:"long",placeholder:"다시 확인할 질문"},
      {label:"핵심 정리",type:"long",placeholder:"내 말로 요약한 핵심"},
      {label:"복습일",type:"date",default:"today"}
    ]
  }
];
const starterNames = new Set(starters.map(s=>s.defaultName).filter(Boolean));

function getBuiltin(p, id) {
  return p.builtinById?.get?.(id) || p.builtinById?.[id] || p.builtins?.find?.(b=>b.id===id) || null;
}
function hasPresetOverride(p, id) {
  return Object.hasOwn(p.prefs?.overrides || {}, id);
}
function confirmModal(app, title, body, run) {
  const box = new Modal(app);
  box.modalEl.addClass("rs-dialog");
  box.setTitle(title);
  box.contentEl.createEl("p",{text:body});
  const line = strip(box.contentEl,"modal-button-container");
  action(line,"x","취소",()=>box.close(),"취소");
  action(line,"check","확인",()=>{box.close(); void run();},"확인").addClass("mod-warning");
  box.open();
}
function choose(parent,label,items,value) {
  const select = field(parent,{label,type:"select",options:items},value);
  select.firstElementChild.remove();
  return select;
}
function chooseMap(parent,label,items,value) {
  const wrap = parent.createEl("label",{cls:"rs-field"});
  wrap.createSpan({text:label});
  const select = choice(wrap,label,items,value);
  select.removeClass("dropdown");
  return select;
}
function check(parent,caption,checked) {
  const label = parent.createEl("label",{cls:"rs-line rs-check"});
  const input = label.createEl("input",{attr:{type:"checkbox"}});
  input.checked = !!checked;
  label.createSpan({text:caption});
  return input;
}
function guide(parent,title,lines) {
  const box = parent.createEl("details",{cls:"rs-guide"});
  box.createEl("summary",{text:title});
  const list = box.createEl("ul");
  for (const text of lines) list.createEl("li",{text});
  return box;
}
function samplePack(types) {
  const ids = new Set(types.map(t=>t.id));
  const names = new Set(types.map(t=>t.name.trim().normalize("NFC").toLowerCase()));
  const baseName = "예시 기록 양식";
  let n = 1, id = "user-sample-log", name = baseName;
  while (ids.has(id) || names.has(name.toLowerCase())) {
    n++;
    id = "user-sample-log-"+n;
    name = baseName+" "+n;
  }
  return exportPack([{
    id, name, group:"내 양식", icon:"notebook-pen", color:"#36ac97",
    fields:[
      {key:"day",label:"기록일",type:"date",default:"today"},
      {key:"status",label:"상태",type:"select",options:["예정","진행 중","완료"],default:"진행 중"},
      {key:"note",label:"메모",type:"long"}
    ]
  }]);
}
class StudioModal extends Modal {
  constructor(p) {
    super(p.app);
    this.p = p;
    this.modalEl.addClass("rs-dialog","rs-studio");
  }
  submit(foot,label,fn) {
    const save = action(foot,"check",label,async()=>{
      if (save.disabled) return;
      save.disabled = true;
      try { await fn(); }
      catch(e) { new Notice(e.message); }
      finally { save.disabled = false; }
    },label);
    save.addClass("mod-cta");
  }
}

class Pack extends StudioModal {
  constructor(p,types) { super(p); this.types = types; }
  onOpen() {
    const {p, contentEl:root,types} = this;
    this.setTitle(types ? "양식 내보내기" : "양식 가져오기");
    if (!types) guide(root,"양식 JSON 문법",[
      '최상위 형식: {"version": 1, "types": [...]}',
      "id는 user- 뒤에 영문 소문자·숫자·하이픈만 사용합니다.",
      "항목 type: text(텍스트), long(본문), date(날짜), number(숫자), url(링크), select(선택)",
      "select는 options 배열 필수, date 기본값은 today 또는 YYYY-MM-DD입니다."
    ]);
    const input = root.createEl("textarea",{cls:"rs-json",attr:{"aria-label":"양식 JSON",placeholder:"양식 JSON 붙여넣기"}});
    const note = root.createDiv({cls:"rs-count",attr:{role:"status"}});
    const foot = footer(root);
    if (types) {
      input.readOnly = true;
      try { input.value = exportPack(types); }
      catch (e) {
        input.hidden = true;
        note.textContent = e.message+" 개별 양식을 내보내세요.";
        return;
      }
      note.textContent = "양식 "+types.length+"개 · 기록 본문 제외";
      this.submit(foot,"JSON 복사",async()=>{
        await navigator.clipboard.writeText(input.value);
        new Notice("양식을 복사했습니다.");
        this.close();
      });
    } else {
      action(foot,"file-code-2","예시 채우기",()=>{
        input.value = samplePack(p.types);
        input.oninput();
        input.focus();
      },"예시 채우기");
      this.submit(foot,"가져오기",async()=>{
        const data = input.value;
        let list;
        await p.update(({custom})=>{
          list = importPack(data,p.types).map(t=>({icon:"notebook-pen",color:"#36ac97",group:"내 양식",...t}));
          return {custom:custom.concat(list)};
        });
        new Notice(list.length+"개 양식을 추가했습니다.");
        this.close();
      });
      const save = foot.lastElementChild;
      save.disabled = true;
      input.oninput=()=>{
        save.disabled = true;
        try {
          const list = importPack(input.value,p.types);
          note.textContent = list.map(t=>t.name+" ("+t.fields.length+")").join(" · ");
          save.disabled = !list.length;
        } catch(e) { note.textContent=e.message; }
      };
    }
    input.focus();
  }
}

const {modes,sectionNames,layout,preference}=require("./depth");

class DepthProfile extends StudioModal {
  constructor(p,type) {
    super(p);
    this.type=type;
  }
  onOpen() {
    const {p,type,contentEl:root}=this;
    this.modalEl.addClass("rs-profile");
    this.setTitle(type ? type.name+" · 표시 설정" : "양식 기본 설정");
    const option=(label,items,value)=>{
      const line=root.createEl("label");
      line.createSpan({text:label});
      return choice(line,label,items,value);
    };
    const levels=type ? {inherit:"기본 · "+(modes[p.prefs.defaultDepth]||"자동"),...modes} : modes;
    const mode=option(type?"표시 깊이":"기본 깊이",levels,type?preference(p.prefs,type.id):p.prefs.defaultDepth);
    const controls=new Map();
    let threshold,motion;
    if(type) {
      const saved=p.prefs.layouts?.[type.id] || {};
      const sections=sectionNames(type,layout(type,saved));
      root.createEl("h4",{text:"항목별 위치"});
      for(const [group,fields] of Object.entries(layout(type))) {
        for(const f of fields) {
          const choices={inherit:"기본 · "+sections[group],...sections};
          controls.set(f.key,option(f.label,choices,saved[f.key]||"inherit"));
        }
      }
    } else {
      threshold=option("최근 5건 중 자동 펼침 기준",{"2":"2건 이상","3":"3건 이상","4":"4건 이상"},String(p.prefs.depthThreshold||3));
      motion=option("애니메이션",motionModes,p.prefs.motion);
    }
    const foot=footer(root);
    action(foot,"rotate-ccw","기본값 복원",()=>{
      mode.value=type?"inherit":"auto";
      for(const el of controls.values()) el.value="inherit";
      if(threshold) threshold.value="3";
      if(motion) motion.value="standard";
    });
    action(foot,"x","취소",()=>this.close(),"취소");
    this.submit(foot,"저장",async()=>{
      await p.update(prefs=>{
        if(!type) return {defaultDepth:mode.value,depthThreshold:Number(threshold.value),motion:motion.value};
        if(p.kind(type.id)!==type) throw Error("양식이 바뀌었습니다. 설정을 다시 열어 주세요.");
        const depths={...prefs.depths},layouts={...prefs.layouts};
        if(mode.value==="inherit") delete depths[type.id];
        else depths[type.id]=mode.value;
        const values=[...controls].filter(([,el])=>el.value!=="inherit").map(([k,el])=>[k,el.value]);
        if(values.length) layouts[type.id]=Object.fromEntries(values);
        else delete layouts[type.id];
        return {depths,layouts};
      });
      this.close();
    });
  }
}

class Manager extends StudioModal {
  onOpen() {
    const {contentEl:root,p} = this;
    p.managers.add(this);
    this.setTitle("양식 관리");
    const bar = strip(root,"rs-config");
    const advanced = check(bar,"상세 도구 항상 표시",p.prefs.advanced);
    advanced.onchange = async()=>{
      advanced.disabled=true;
      if(!await p.updateFromControl({advanced:advanced.checked})) advanced.checked=p.prefs.advanced;
      advanced.disabled=false;
    };
    action(bar,"sliders-horizontal","양식 기본 설정",()=>new DepthProfile(p).open(),"기본 설정");
    action(bar,"book-open","사용법과 양식 문법 가이드",()=>new Guide(p).open(),"가이드");
    action(bar,"import","양식 가져오기",()=>new Pack(p).open(),"가져오기");
    this.out = action(bar,"download","내 양식 모두 내보내기",()=>new Pack(p,p.prefs.custom).open());
    action(bar,"plus","내 양식 만들기",()=>new Builder(p).open(),"새 양식").addClass("mod-cta");
    const filter = strip(root,"rs-config");
    this.input = filter.createEl("input",{attr:{type:"search",placeholder:"양식, 분야, 항목 검색","aria-label":"양식 검색"}});
    this.input.oninput = ()=>{this.list.scrollTop=0;this.draw();};
    this.group = filter.createEl("select",{attr:{"aria-label":"분야"}});
    this.group.onchange = ()=>{this.list.scrollTop=0;this.draw();};
    this.list = root.createDiv("rs-catalog");
    this.draw();
  }
  onClose() { this.p.managers.delete(this); }
  draw() {
    const {p,group,list} = this;
    const selected = group.value;
    const hasOverrides = Object.keys(p.prefs?.overrides || {}).length > 0;
    group.empty();
    const options = [
      ["","모든 분야"],
      ["*","고정"],
      ["+","내 양식"],
      ...(hasOverrides ? [["~","수정된 프리셋"]] : []),
      ...[...new Set(p.types.map(t=>t.group))].map(g=>["g"+g,g])
    ];
    for (const [key,label] of options)
      group.createEl("option",{value:key,text:label});
    group.value = selected;
    if (group.selectedIndex<0) group.selectedIndex = 0;
    this.out.disabled = !p.prefs.custom.length;
    const top = list.scrollTop;
    list.empty();
    for (const t of p.types) {
      const own = p.prefs.custom.includes(t);
      const modified = !own && hasPresetOverride(p,t.id);
      const pinned = p.prefs.pins.includes(t.id);
      const labels = t.fields.filter(f=>!f.hidden).map(f=>f.label);
      const fields = labels.join(" · ");
      if (group.value && !(group.value==="+" && own) && !(group.value==="*" && pinned) && !(group.value==="~" && modified) && group.value!=="g"+t.group) continue;
      if (!matches(t.name+" "+t.group+" "+fields,this.input.value.trim())) continue;
      const line = strip(list,"rs-entry");
      const info = line.createDiv();
      const head = info.createDiv("rs-entry-head");
      badge(head,t);
      if (modified) head.createSpan({cls:"rs-preset-mod",text:"수정됨"});
      const caption=info.createEl("small",{text:[t.group,"항목 "+labels.length+"개"].filter(Boolean).join(" · "),attr:{title:fields}});
      const query=this.input.value.trim();
      const hits=query ? labels.filter(label=>matches(label,query)) : [];
      const sample=(hits.length ? hits : labels).slice(0,3);
      if(sample.length) caption.createSpan({cls:"rs-sample",text:sample.join(", ")});
      const pin = action(line,"pin",t.name+" 고정",()=>p.updateFromControl(({pins})=>({pins:pins.includes(t.id) ? pins.filter(id=>id!==t.id) : [t.id,...pins]})));
      pin.ariaPressed = String(pinned);
      action(line,"sliders-horizontal",t.name+" 표시 설정",()=>new DepthProfile(p,t).open());
      action(line,"copy-plus","복제해 새 양식 만들기",()=>new Builder(p,t,true,false).open());
      action(line,"pencil","양식 편집",()=>new Builder(p,t,false,!own).open());
      if (own) {
        action(line,"download","양식 내보내기",()=>new Pack(p,[t]).open());
      } else if (modified) {
        action(line,"rotate-ccw","원래대로 초기화",()=>confirmModal(
          this.app,
          "‘"+t.name+"’ 프리셋을 초기화할까요?",
          "수정된 프리셋 설정을 지우고 기본 양식으로 되돌립니다. 기존 기록 파일은 유지됩니다.",
          async()=>{
            const ok = await p.updateFromControl(prefs=>{
              const overrides = {...(prefs.overrides || {})};
              delete overrides[t.id];
              return {overrides};
            });
            if (ok) {
              p.docSheet?.refreshAll?.();
              this.draw();
              new Notice("프리셋을 기본값으로 초기화했습니다.");
            }
          }
        ));
      }
    }
    if (!list.childElementCount) list.createDiv({cls:"rs-count",text:"해당하는 양식이 없습니다."});
    list.scrollTop = top;
  }
}

class Builder extends StudioModal {
  constructor(p,source,copy=false,isPreset=false) {
    super(p);
    this.source = source;
    this.copy = Boolean(copy);
    this.isPreset = Boolean(isPreset && !copy && source);
  }
  onOpen() {
    const {p,contentEl:root,source:t,copy,isPreset} = this;
    this.modalEl.addClass("rs-builder-modal");
    const builtin = isPreset ? getBuiltin(p,t.id) : null;
    const builtinKeys = new Set(builtin?.fields.map(f=>f.key) || []);
    const presetTiers = new Map();
    if (isPreset) {
      if (builtin) {
        for (const [sec, list] of Object.entries(layout(builtin, {}))) {
          for (const f of list) presetTiers.set(f.key, sec);
        }
      }
      for (const [sec, list] of Object.entries(layout(t, {}))) {
        for (const f of list) presetTiers.set(f.key, sec);
      }
    }
    const builderTierChoices = isPreset
      ? { core:"첫 화면", more:"추가 정보", deep:"심화", expert:"전문가" }
      : tierChoices;
    const previous = (copy || isPreset) ? null : t;
    this.setTitle(isPreset ? "프리셋 편집" : previous ? "양식 편집" : "내 양식 만들기");

    let selectedColor = t?.color || "#36ac97";
    let selectedIcon = t?.icon || "notebook-pen";
    let activeStarter = !t ? "blank" : "";

    let starterButtons = new Map();
    if (!t) {
      const starterWrap = root.createDiv("rs-starter-wrap");
      starterWrap.createSpan({cls:"rs-section-label",text:"빠른 시작 템플릿"});
      const starterGrid = starterWrap.createDiv("rs-starters");
      for (const s of starters) {
        const card = starterGrid.createEl("button",{cls:"rs-starter-card",attr:{type:"button"}});
        card.style.setProperty("--ink",s.color);
        const iconEl = card.createSpan({cls:"rs-starter-icon"});
        setIcon(iconEl,s.icon);
        const textWrap = card.createDiv("rs-starter-copy");
        textWrap.createEl("strong",{text:s.label});
        textWrap.createSpan({text:s.desc});
        card.ariaPressed = String(s.id===activeStarter);
        card.onclick = () => applyStarter(s);
        starterButtons.set(s.id,card);
      }
    }

    const head = root.createDiv("rs-grid");
    const name = field(head,{label:"양식 이름",placeholder:"예: 전시 기록"},t ? t.name+(copy?" 사본":"") : "");
    const group = field(head,{label:"분야",placeholder:"내 양식"},t?.group || "내 양식");

    const appearance = root.createDiv("rs-appearance");
    const previewBar = strip(appearance,"rs-appearance-head");
    previewBar.createSpan({cls:"rs-section-label",text:"모양"});
    const preview = previewBar.createDiv("rs-badge-preview");
    const swatchRow = appearance.createDiv("rs-swatches");
    const swatchButtons = new Map();
    for (const [label,hex] of paletteColors) {
      const btn = swatchRow.createEl("button",{
        cls:"rs-swatch",
        attr:{type:"button",title:label,"aria-label":"색상 · "+label}
      });
      btn.style.setProperty("--swatch",hex);
      btn.onclick = () => { selectedColor = hex; paintAppearance(); };
      swatchButtons.set(hex.toLowerCase(),btn);
    }
    const iconGrid = appearance.createDiv("rs-icons-grid");
    const iconButtons = new Map();
    for (const [iconId,label] of iconChoices) {
      const btn = iconGrid.createEl("button",{
        cls:"rs-icon-choice",
        attr:{type:"button",title:label,"aria-label":"아이콘 · "+label}
      });
      setIcon(btn,iconId);
      btn.onclick = () => { selectedIcon = iconId; paintAppearance(); };
      iconButtons.set(iconId,btn);
    }
    const paintAppearance = () => {
      preview.empty();
      preview.style.setProperty("--ink",selectedColor);
      const glyphEl = preview.createSpan({cls:"rs-badge-preview-icon"});
      setIcon(glyphEl,selectedIcon);
      preview.createSpan({text:name.value.trim() || builtin?.name || "새 양식"});
      const normalizedColor = selectedColor.toLowerCase();
      for (const [hex,btn] of swatchButtons) btn.ariaPressed = String(hex===normalizedColor);
      for (const [iconId,btn] of iconButtons) btn.ariaPressed = String(iconId===selectedIcon);
    };
    name.oninput = paintAppearance;
    paintAppearance();

    guide(root,"항목 작성법과 문법",[
      "선택 항목은 선택지 칸에 쉼표(,)로 구분해 입력하고, 기본값은 선택지 중 하나와 일치해야 합니다.",
      "날짜 기본값은 today(작성일 자동 입력) 또는 YYYY-MM-DD, 숫자는 숫자만 입력합니다.",
      "저장한 항목의 입력 방식은 기존 기록 보호를 위해 고정됩니다. 유형을 바꾸려면 숨기고 새 항목을 추가하세요."
    ]);
    const rows = root.createDiv("rs-fields");
    const prompt = root.createEl("select",{attr:{"aria-label":"복습에서 먼저 볼 항목"}});
    const review = check(root,"복습 단축 버튼",t?.review);
    prompt.hidden = !review.checked;
    review.onchange = ()=>{ prompt.hidden = !review.checked; };
    const controls = new Map();
    const items = ()=>Array.from(rows.children,box=>controls.get(box));
    const refresh = () => {
      const old = prompt.value;
      prompt.empty();
      prompt.createEl("option",{value:"",text:"제목 먼저 보기"});
      for(const item of items()) {
        if (!item.hidden) prompt.createEl("option",{value:item.id,text:item.title.value||"새 항목"});
        item.up.disabled = !item.box.previousElementSibling;
        item.down.disabled = !item.box.nextElementSibling;
      }
      prompt.value = old;
      if (prompt.selectedIndex<0) prompt.selectedIndex=0;
    };
    let next = 0;
    const add = (def={})=>{
      const box = rows.createDiv("rs-builder-row");
      const isBuiltinField = Boolean(isPreset && def.key && builtinKeys.has(def.key));
      const lockType = Boolean(def.key && (isPreset ? true : Boolean(previous)));
      const canOnlyHide = Boolean(def.key && (isPreset ? builtinKeys.has(def.key) : Boolean(previous)));

      const topBar = strip(box,"rs-builder-row-top");
      const flags = topBar.createDiv("rs-builder-flags");
      if (isBuiltinField) flags.createSpan({cls:"rs-field-tag",text:"기본 항목"});
      if (lockType) flags.createSpan({cls:"rs-field-tag",text:"유형 고정"});
      const hiddenTag = flags.createSpan({cls:"rs-field-tag is-hidden",text:"숨김"});
      const buttons = strip(topBar,"rs-builder-actions");

      const title = field(box,{label:"항목",placeholder:"예: 전시관"},def.label);
      const kind = choose(box,"입력 방식",Object.values(kinds),kinds[def.type] || "텍스트");
      kind.disabled = lockType;
      if (lockType) kind.title = "기존 기록 보호를 위해 입력 방식은 고정됩니다.";
      const initialTier = isPreset
        ? (def.tier || (def.key && presetTiers.get(def.key)) || "core")
        : (def.tier || "");
      const tier = chooseMap(box,"표시 단계",builderTierChoices,initialTier);
      const placeholder = field(box,{label:"안내문",placeholder:"입력 칸에 표시할 안내 문구"},def.placeholder || "");
      placeholder.parentElement.addClass("rs-field-placeholder");
      const options = field(box,{label:"선택지",placeholder:"예정, 관람, 재방문"},def.options?.join(", "));
      options.parentElement.addClass("rs-field-options");
      const initial = field(box,{label:"기본값"},def.default);

      const item = {box,title,kind,tier,placeholder,def,options,initial,id:"row"+(++next),hidden:!!def.hidden};
      controls.set(box,item);

      action(buttons,"copy","항목 복제",()=>{
        const copyType = Object.keys(kinds).find(k=>kinds[k]===kind.value) || "text";
        const copyDef = {
          label:(title.value.trim() || "새 항목")+" 사본",
          type:copyType,
          placeholder:placeholder.value || undefined,
          default:initial.value || undefined,
          tier:tier.value || undefined,
          hidden:false
        };
        if (copyType==="select") {
          copyDef.options = options.value.split(",").map(s=>s.trim()).filter(Boolean);
        }
        const dupTitle = add(copyDef);
        const dupBox = dupTitle.closest(".rs-builder-row");
        if (dupBox && box.nextElementSibling!==dupBox) rows.insertBefore(dupBox,box.nextElementSibling);
        refresh();
        dupTitle.focus();
        dupTitle.select?.();
      });
      item.up = action(buttons,"arrow-up","위로",()=>{rows.insertBefore(box,box.previousElementSibling);refresh();});
      item.down = action(buttons,"arrow-down","아래로",()=>{rows.insertBefore(box.nextElementSibling,box);refresh();});
      const toggle = action(buttons,canOnlyHide?(item.hidden?"eye-off":"eye"):"trash-2",canOnlyHide?"항목 숨김 전환":"항목 삭제",()=>{
        if (canOnlyHide) { item.hidden=!item.hidden; paint(); }
        else { box.remove(); controls.delete(box); refresh(); }
      });
      const paint = ()=>{
        toggle.ariaPressed = String(item.hidden);
        if (canOnlyHide) {
          const iconSpan = toggle.firstElementChild;
          if (iconSpan) {
            iconSpan.empty();
            setIcon(iconSpan,item.hidden ? "eye-off" : "eye");
          }
          toggle.title = toggle.ariaLabel = item.hidden ? "숨긴 항목 다시 표시" : "항목 숨김 전환";
        }
        hiddenTag.hidden = !item.hidden;
        box.classList.toggle("rs-hidden-field",item.hidden);
        options.parentElement.hidden = kind.value !== "선택" || item.hidden;
        initial.parentElement.hidden = item.hidden;
        placeholder.parentElement.hidden = item.hidden;
        tier.parentElement.hidden = item.hidden;
        initial.placeholder = kind.value==="날짜"?"today 또는 YYYY-MM-DD":"비워 두기";
        refresh();
      };
      kind.onchange = paint;
      title.oninput = refresh;
      paint();
      if (t?.promptKey && t.promptKey===def.key) prompt.value=item.id;
      return title;
    };

    const applyStarter = starter => {
      activeStarter = starter.id;
      for (const [id,btn] of starterButtons) btn.ariaPressed = String(id===activeStarter);
      selectedColor = starter.color;
      selectedIcon = starter.icon;
      const currentName = name.value.trim();
      if (!currentName || starterNames.has(currentName)) name.value = starter.defaultName;
      review.checked = Boolean(starter.review);
      prompt.hidden = !review.checked;
      rows.empty();
      controls.clear();
      starter.fields.forEach(add);
      paintAppearance();
      refresh();
      if (tplArea && starter.bodyTemplate !== undefined) {
        tplArea.value = starter.bodyTemplate;
        updateTplPreview?.();
      }
      name.focus();
    };

    if (t?.fields.length) t.fields.forEach(add);
    else add();

    // Standalone Form Note Body Template Editor (Zero Templater required)
    const tplSec = root.createDiv("rs-tpl-editor");
    const tplHead = strip(tplSec, "rs-tpl-head");
    tplHead.createSpan({ cls: "rs-section-label", text: "노트 본문 템플릿" });
    const resetTplBtn = action(tplHead, "rotate-ccw", "기본 템플릿 복원", () => {
      tplArea.value = isPreset && builtin ? defaultBodyTemplate(builtin.id) : "";
      updateTplPreview();
    }, "기본 템플릿 복원");
    resetTplBtn.addClass("rs-tpl-reset");
    tplSec.createDiv({ cls: "rs-tpl-hint", text: "새 노트를 만들 때 자동으로 들어가는 Markdown 본문입니다. 비워 두면 빈 노트로 시작합니다." });

    const tplVars = tplSec.createDiv("rs-tpl-vars");
    const tplArea = tplSec.createEl("textarea", {
      cls: "rs-tpl-area",
      attr: {
        rows: "5",
        placeholder: "## 핵심 정리\n\n## 메모\n",
        "aria-label": "노트 본문 템플릿"
      }
    });
    tplArea.value = t ? effectiveBodyTemplate(t) : "";

    const insertVar = token => {
      const start = tplArea.selectionStart ?? tplArea.value.length;
      const end = tplArea.selectionEnd ?? start;
      tplArea.value = tplArea.value.slice(0, start) + token + tplArea.value.slice(end);
      const nextPos = start + token.length;
      tplArea.focus();
      try { tplArea.setSelectionRange(nextPos, nextPos); } catch {}
      updateTplPreview();
    };

    const renderTplVars = () => {
      tplVars.empty();
      for (const v of TEMPLATE_VARIABLES) {
        if (v.dailyOnly && t?.id !== "daily-log") continue;
        const chip = tplVars.createEl("button", {
          cls: "rs-tpl-var-chip",
          attr: { type: "button", title: v.token },
          text: v.label
        });
        chip.onclick = () => insertVar(v.token);
      }
      for (const item of items()) {
        if (item.hidden || !item.def?.key) continue;
        const label = (item.title.value || "").trim() || item.def.label;
        const token = `{{field:${item.def.key}}}`;
        const chip = tplVars.createEl("button", {
          cls: "rs-tpl-var-chip is-field",
          attr: { type: "button", title: token },
          text: label
        });
        chip.onclick = () => insertVar(token);
      }
    };

    const tplPreview = tplSec.createEl("details", { cls: "rs-tpl-preview" });
    tplPreview.createEl("summary", { text: "치환 미리보기" });
    const tplPreviewPre = tplPreview.createEl("pre", { cls: "rs-code" });
    const updateTplPreview = () => {
      const sampleFields = {};
      for (const item of items()) {
        if (item.def?.key) sampleFields[item.def.key] = item.initial.value || item.placeholder.value || item.title.value || "";
      }
      const rendered = renderNoteTemplate(tplArea.value, {
        title: name.value.trim() || builtin?.name || "예시 노트",
        folder: group.value.trim() || "내 폴더",
        form: name.value.trim() || builtin?.name || "새 양식",
        fields: sampleFields,
        yesterdayTasks: t?.id === "daily-log" ? ["어제 남은 할 일"] : []
      });
      tplPreviewPre.textContent = rendered || "(빈 노트로 시작)";
    };
    tplArea.oninput = updateTplPreview;
    tplPreview.ontoggle = () => { if (tplPreview.open) updateTplPreview(); };
    renderTplVars();
    updateTplPreview();

    const foot = footer(root);
    action(foot,"plus","항목 추가",()=>add().focus(),"항목 추가");
    if (isPreset && builtin && hasPresetOverride(p,builtin.id)) {
      action(foot,"rotate-ccw","원래대로 초기화",()=>confirmModal(
        this.app,
        "‘"+builtin.name+"’ 프리셋을 초기화할까요?",
        "수정된 프리셋 설정을 지우고 기본 양식으로 되돌립니다. 기존 기록 파일은 유지됩니다.",
        async()=>{
          const ok = await p.updateFromControl(prefs=>{
            const overrides = {...(prefs.overrides || {})};
            delete overrides[builtin.id];
            return {overrides};
          });
          if (ok) {
            p.docSheet?.refreshAll?.();
            new Notice("프리셋을 기본값으로 초기화했습니다.");
            this.close();
          }
        }
      ),"원래대로 초기화");
    }
    this.submit(foot,isPreset||previous?"변경 저장":"만들기",async()=>{
      if (previous && !p.prefs.custom.includes(previous)) throw Error("양식이 변경됐습니다. 다시 열어 주세요.");
      if (isPreset && !builtin) throw Error("원본 프리셋을 찾을 수 없습니다.");
      const fields = items().map(item=>{
        const {def,title,kind,tier,placeholder,options,initial,hidden} = item;
        const type = Object.keys(kinds).find(k=>kinds[k]===kind.value);
        const next = {label:title.value.trim(),type};
        if (def.key) next.key=def.key;
        if (tier.value) next.tier=tier.value;
        if (placeholder.value || def.placeholder!==undefined) next.placeholder=placeholder.value;
        next.hidden=hidden;
        if (type==="select") next.options=def.options && options.value===def.options.join(", ")
          ? def.options : options.value.split(",").map(s=>s.trim());
        next.default=initial.value;
        return next;
      });
      const draft = {
        name:name.value,
        group:group.value || builtin?.group || "내 양식",
        fields,
        review:review.checked,
        color:selectedColor,
        icon:selectedIcon
      };
      const rawTpl = tplArea.value.replace(/\r\n/g, "\n");
      if (isPreset && builtin) {
        if (rawTpl !== defaultBodyTemplate(builtin.id)) draft.bodyTemplate = rawTpl;
      } else if (rawTpl || previous?.bodyTemplate !== undefined) {
        draft.bodyTemplate = rawTpl;
      }
      let result;
      const index = items().findIndex(item=>item.id===prompt.value);
      const usePrompt = review.checked && index>=0;
      if (isPreset) {
        await p.update(prefs=>{
          result = savePresetOverride(draft,builtin,p.types);
          if (usePrompt && result.fields[index]) result.promptKey=result.fields[index].key;
          else delete result.promptKey;
          const overrides = {...(prefs.overrides || {})};
          overrides[builtin.id] = result;
          return {overrides};
        });
        p.docSheet?.refreshAll?.();
        new Notice("프리셋 변경을 저장했습니다.");
        this.close();
        return;
      }
      await p.update(({custom})=>{
        if (previous && !custom.includes(previous)) throw Error("양식이 변경됐습니다. 다시 열어 주세요.");
        result = saveType(draft,p.types,previous);
        if (usePrompt) result.promptKey=result.fields[index].key;
        else delete result.promptKey;
        return {custom:previous ? custom.map(x=>x===previous ? result : x) : [...custom,result]};
      });
      this.close();
      if (!previous) p.edit(p.capture("",result.id));
    });
    name.focus();
  }
}
const guideMarkdownExample = [
  "---",
  "record-studio: 1",
  'type: "course"',
  'title: "MOSFET 동작 원리 · 대학 강의 공부"',
  'created: "2026-06-17T09:00:00.000Z"',
  'updated: "2026-06-17T09:00:00.000Z"',
  "starred: false",
  'source: "Notes/예시.md"',
  'review: ""',
  'tags: ["학습","반도체"]',
  "fields:",
  '  "course": "물리전자"',
  '  "stage": "정리 완료"',
  "---",
  "[[Notes/예시]]",
  "",
  "--- 아래 본문은 일반 Markdown으로 자유롭게 편집할 수 있습니다."
].join("\n");

class Guide extends StudioModal {
  constructor(p,tab="basics") {
    super(p);
    this.tab = tab;
  }
  onOpen() {
    const {p,contentEl:root} = this;
    this.modalEl.addClass("rs-guide-modal");
    this.setTitle("사용법과 양식 문법 가이드");
    const tabs = [
      ["basics","기본·검색"],
      ["builder","양식 만들기"],
      ["json","JSON 문법"],
      ["markdown","Markdown 저장"]
    ];
    const bar = strip(root,"rs-tabs rs-guide-tabs");
    const buttons = new Map();
    const body = root.createDiv("rs-scroll rs-guide-body");
    const section = (heading,items) => {
      const box = body.createDiv("rs-guide-sec");
      box.createEl("h4",{text:heading});
      const ul = box.createEl("ul");
      for (const [lead,desc] of items) {
        const li = ul.createEl("li");
        li.createEl("strong",{text:lead});
        li.appendText(" — "+desc);
      }
      return box;
    };
    const render = () => {
      for (const [id,btn] of buttons) btn.ariaPressed = String(id===this.tab);
      body.empty();
      body.scrollTop = 0;
      if (this.tab==="basics") {
        section("한 줄 입력과 검색 문법",[
          ["Enter / Ctrl+Enter","Enter로 바로 저장, Ctrl+Enter(Mac은 Cmd+Enter)로 상세 양식을 엽니다."],
          ["자동 북마크","양식을 지정하지 않고 https:// 주소만 적으면 자동으로 북마크 양식으로 저장됩니다."],
          ["계층 태그 (#상위/하위)","태그를 슬래시로 나누면 주제 필터에서 계층별로 묶어 볼 수 있습니다. 링크나 인라인 코드 안의 태그는 집계에서 제외됩니다."],
          ["검색과 초성","띄어쓰기는 모두 일치(AND), #태그는 정확한 태그, ㄱㄹ·ㄴㅁ처럼 한글 초성 검색을 지원합니다."],
          ["시간·장소 형식","날짜는 YYYY-MM-DD, 시각은 24시간 HH:MM, 장소는 한국/서울/종로처럼 슬래시 계층으로 적습니다."]
        ]);
        section("기존 노트와 연결하기",[
          ["제자리에서 양식 적용","파일 탐색기에서 Markdown 파일 우클릭 → 이 노트에 기록실 양식 적용(또는 명령 팔레트). 기존 폴더 위치와 본문·속성을 그대로 둔 채 기록실에서 관리합니다."],
          ["별도 기록으로 연결","PDF·이미지 등 첨부파일이거나 별도 요약 카드가 필요하면 우클릭 → 기록실 양식으로 연결을 사용하세요."],
          ["편집기에서 쓰기","시·산문·강의 노트처럼 긴 글은 카드나 편집창의 편집기에서 쓰기 버튼으로 Obsidian 기본 마크다운 편집기에서 바로 작성하세요."],
          ["선택문·링크·출처 점검","텍스트 선택 → 기록실에 선택문 저장, 일반 노트에서 기록 링크 삽입, 이동한 파일은 출처 점검으로 확인합니다."]
        ]);
      } else if (this.tab==="builder") {
        const box = body.createDiv("rs-guide-sec");
        box.createEl("h4",{text:"항목 유형별 입력·기본값 문법"});
        const wrap = box.createDiv("rs-guide-table-wrap");
        const table = wrap.createEl("table",{cls:"rs-guide-table"});
        const headRow = table.createEl("thead").createEl("tr");
        for (const h of ["입력 방식","유형 코드","기본값·옵션 문법"]) headRow.createEl("th",{text:h});
        const tb = table.createEl("tbody");
        for (const [label,code,rule] of [
          ["텍스트","text","짧은 한 줄 문자열. 기본값은 자유롭게 입력합니다."],
          ["본문","long","여러 줄 메모·원고·풀이. 줄바꿈을 그대로 보관합니다."],
          ["날짜","date","YYYY-MM-DD 형식. 기본값에 today를 적으면 작성일이 자동 입력됩니다."],
          ["숫자","number","숫자만 허용(예: 12, 3.5). 기본값도 유효한 숫자여야 합니다."],
          ["링크","url","http:// 또는 https:// 주소. 지도·논문·참고 링크에 사용합니다."],
          ["선택","select","선택지 칸에 쉼표(,)로 구분해 입력. 기본값은 선택지 중 하나와 정확히 일치해야 합니다."]
        ]) {
          const tr = tb.createEl("tr");
          tr.createEl("td",{text:label});
          tr.createEl("td").createEl("code",{text:code});
          tr.createEl("td",{text:rule});
        }
        section("편집·복습·표시 규칙",[
          ["항목 이름 중복 금지","같은 양식 안에서 보이는 항목 이름은 서로 달라야 합니다."],
          ["유형 고정과 숨김","저장한 항목의 입력 방식은 기존 기록 보호를 위해 고정됩니다. 유형을 바꾸려면 눈 아이콘으로 숨기고 새 항목을 추가하세요."],
          ["복습 단축 버튼","체크하면 복습 탭에서 플래시카드처럼 활용할 수 있고, 먼저 볼 질문 항목을 고를 수 있습니다."],
          ["표시 설정","양식 관리의 슬라이더 버튼으로 항목별 위치(기본·심화·전문가)와 자동 펼침 깊이를 조정합니다."]
        ]);
      } else if (this.tab==="json") {
        section("양식 JSON 가져오기 스키마",[
          ["최상위 구조",'{"version": 1, "types": [...]} 형식만 허용합니다. 팩당 최대 1 MiB·100종, 양식당 최대 100항목입니다.'],
          ["양식 ID와 이름","id는 반드시 user- 뒤에 영문 소문자·숫자·하이픈만 사용합니다. 기존 양식과 중복된 ID·이름은 거부됩니다."],
          ["필수 항목 속성","각 항목은 key(영문·숫자·_·-), label(표시 이름), type(text|long|date|number|url|select)이 필요합니다."],
          ["선택·표시 옵션","select는 중복 없는 options 배열이 필수이며, tier는 deep 또는 expert, review/promptKey로 복습 기준을 지정할 수 있습니다."]
        ]);
        const box = body.createDiv("rs-guide-sec");
        const head = strip(box,"rs-guide-code-head");
        head.createEl("h4",{text:"복사해서 바로 쓸 수 있는 JSON 예시"});
        const sample = samplePack(p.types);
        action(head,"copy","예시 JSON 복사",async()=>{
          await navigator.clipboard.writeText(sample);
          new Notice("예시 JSON을 복사했습니다.");
        },"복사");
        box.createEl("pre",{cls:"rs-code"}).createEl("code",{text:sample});
      } else {
        section("기록실 파일 저장 규칙 (*.md)",[
          ["저장 위치","볼트 어느 폴더에 있는 Markdown 노트든 record-studio: 1 속성이 있으면 기록실이 그대로 인식합니다. 새 빠른 기록은 기본적으로 기록실/에 저장됩니다."],
          ["본문 자유 편집","--- 구분선 아래의 본문은 일반 Markdown이므로 시·산문·강의 노트도 Obsidian 편집기에서 자유롭게 작성하면 됩니다."],
          ["기존 속성 보존","기존 노트에 있던 date, author, address 같은 사용자 YAML 속성도 저장할 때 그대로 유지됩니다."],
          ["속성 보호","record-studio: 1과 fields: 아래 항목은 기록실 편집창에서 수정하는 것이 가장 안전합니다. 지원하지 않는 버전(record-studio: 2 등)은 보호를 위해 목록에서 제외됩니다."]
        ]);
        const box = body.createDiv("rs-guide-sec");
        box.createEl("h4",{text:"저장 파일 형식 예시"});
        box.createEl("pre",{cls:"rs-code"}).createEl("code",{text:guideMarkdownExample});
      }
    };
    for (const [id,label] of tabs) {
      const btn = action(bar,"",label,()=>{ this.tab = id; render(); },label);
      buttons.set(id,btn);
    }
    const foot = footer(root);
    action(foot,"plus","내 양식 만들기",()=>{ this.close(); new Builder(p).open(); },"내 양식 만들기");
    action(foot,"import","양식 가져오기",()=>{ this.close(); new Pack(p).open(); },"양식 가져오기");
    action(foot,"x","닫기",()=>this.close(),"닫기").addClass("mod-cta");
    render();
  }
}
module.exports = { Manager, Builder, Guide };
