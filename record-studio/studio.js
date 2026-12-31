const { Modal, Notice } = require("obsidian");
const { strip, action, badge, field, footer, choice, motionModes } = require("./ui");
const { matches } = require("./model");
const { saveType, exportPack, importPack } = require("./schema");

const kinds = { text:"텍스트",long:"본문",date:"날짜",number:"숫자",url:"링크",select:"선택" };
function choose(parent,label,items,value) {
  const select = field(parent,{label,type:"select",options:items},value);
  select.firstElementChild.remove();
  return select;
}
function check(parent,caption,checked) {
  const label = parent.createEl("label",{cls:"rs-line rs-check"});
  const input = label.createEl("input",{attr:{type:"checkbox"}});
  input.checked = !!checked;
  label.createSpan({text:caption});
  return input;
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
    group.empty();
    for (const [key,label] of [["","모든 분야"],["*","고정"],["+","내 양식"],...[...new Set(p.types.map(t=>t.group))].map(g=>["g"+g,g])])
      group.createEl("option",{value:key,text:label});
    group.value = selected;
    if (group.selectedIndex<0) group.selectedIndex = 0;
    this.out.disabled = !p.prefs.custom.length;
    const top = list.scrollTop;
    list.empty();
    for (const t of p.types) {
      const own = p.prefs.custom.includes(t);
      const pinned = p.prefs.pins.includes(t.id);
      const labels = t.fields.filter(f=>!f.hidden).map(f=>f.label);
      const fields = labels.join(" · ");
      if (group.value && !(group.value==="+" && own) && !(group.value==="*" && pinned) && group.value!=="g"+t.group) continue;
      if (!matches(t.name+" "+t.group+" "+fields,this.input.value.trim())) continue;
      const line = strip(list,"rs-entry");
      const info = line.createDiv();
      badge(info,t);
      const caption=info.createEl("small",{text:[t.group,"항목 "+labels.length+"개"].filter(Boolean).join(" · "),attr:{title:fields}});
      const query=this.input.value.trim();
      const hits=query ? labels.filter(label=>matches(label,query)) : [];
      const sample=(hits.length ? hits : labels).slice(0,3);
      if(sample.length) caption.createSpan({cls:"rs-sample",text:sample.join(", ")});
      const pin = action(line,"pin",t.name+" 고정",()=>p.updateFromControl(({pins})=>({pins:pins.includes(t.id) ? pins.filter(id=>id!==t.id) : [t.id,...pins]})));
      pin.ariaPressed = String(pinned);
      action(line,"sliders-horizontal",t.name+" 표시 설정",()=>new DepthProfile(p,t).open());
      action(line,"copy-plus","복제해 새 양식 만들기",()=>new Builder(p,t,true).open());
      if (own) {
        action(line,"pencil","양식 편집",()=>new Builder(p,t).open());
        action(line,"download","양식 내보내기",()=>new Pack(p,[t]).open());
      }
    }
    if (!list.childElementCount) list.createDiv({cls:"rs-count",text:"해당하는 양식이 없습니다."});
    list.scrollTop = top;
  }
}

class Builder extends StudioModal {
  constructor(p,source,copy=false) {
    super(p);
    this.source = source;
    this.copy = copy;
  }
  onOpen() {
    const {p,contentEl:root,source:t,copy} = this;
    const previous = copy ? null : t;
    this.setTitle(previous ? "양식 편집" : "내 양식 만들기");
    const head = root.createDiv("rs-grid");
    const name = field(head,{label:"양식 이름",placeholder:"예: 전시 기록"},t ? t.name+(copy?" 사본":"") : "");
    const group = field(head,{label:"분야",placeholder:"내 양식"},t?.group || "내 양식");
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
      const title = field(box,{label:"항목",placeholder:"예: 전시관"},def.label);
      const kind = choose(box,"입력 방식",Object.values(kinds),kinds[def.type] || "텍스트");
      kind.disabled = Boolean(previous && def.key);
      const buttons = strip(box);
      const options = field(box,{label:"선택지",placeholder:"예정, 관람, 재방문"},def.options?.join(", "));
      const initial = field(box,{label:"기본값"},def.default);
      const item = {box,title,kind,def,options,initial,id:"row"+(++next),hidden:!!def.hidden};
      controls.set(box,item);
      item.up = action(buttons,"arrow-up","위로",()=>{rows.insertBefore(box,box.previousElementSibling);refresh();});
      item.down = action(buttons,"arrow-down","아래로",()=>{rows.insertBefore(box.nextElementSibling,box);refresh();});
      const hide = previous && def.key;
      const toggle = action(buttons,hide?"eye-off":"trash-2",hide?"항목 숨김 전환":"항목 삭제",()=>{
        if (hide) { item.hidden=!item.hidden; paint(); }
        else { box.remove(); controls.delete(box); refresh(); }
      });
      const paint = ()=>{
        toggle.ariaPressed = String(item.hidden);
        box.classList.toggle("rs-hidden-field",item.hidden);
        options.parentElement.hidden = kind.value !== "선택" || item.hidden;
        initial.parentElement.hidden = item.hidden;
        initial.placeholder = kind.value==="날짜"?"today 또는 YYYY-MM-DD":"비워 두기";
        refresh();
      };
      kind.onchange = paint;
      title.oninput = refresh;
      paint();
      if (t?.promptKey && t.promptKey===def.key) prompt.value=item.id;
      return title;
    };
    if (t?.fields.length) t.fields.forEach(add);
    else add();
    const foot = footer(root);
    action(foot,"plus","항목 추가",()=>add().focus(),"항목 추가");
    this.submit(foot,previous?"변경 저장":"만들기",async()=>{
      if (previous && !p.prefs.custom.includes(previous)) throw Error("양식이 변경됐습니다. 다시 열어 주세요.");
      const fields = items().map(item=>{
        const {def,title,kind,options,initial,hidden} = item;
        const type = Object.keys(kinds).find(k=>kinds[k]===kind.value);
        const next = {label:title.value.trim(),type};
        if (def.key) next.key=def.key;
        if (def.tier) next.tier=def.tier;
        if (def.placeholder) next.placeholder=def.placeholder;
        next.hidden=hidden;
        if (type==="select") next.options=def.options && options.value===def.options.join(", ")
          ? def.options : options.value.split(",").map(s=>s.trim());
        next.default=initial.value;
        return next;
      });
      const draft = {name:name.value,group:group.value||"내 양식",fields,review:review.checked};
      if (t) Object.assign(draft,{color:t.color,icon:t.icon});
      let result;
      const index = items().findIndex(item=>item.id===prompt.value);
      const usePrompt = review.checked && index>=0;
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
module.exports = { Manager, Builder };
