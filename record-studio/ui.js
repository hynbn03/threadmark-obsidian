const { setIcon, Notice } = require("obsidian");
const motionModes={standard:"기본",minimal:"최소",off:"끄기"};

// One animation per viewport, only on navigation, never on index refresh.
const entries=new WeakMap();
function revealList(el,direction=0,fade=false) {
  const doc=el.ownerDocument;
  entries.get(el)?.cancel();
  const media=doc.defaultView.matchMedia("(prefers-reduced-motion: no-preference)");
  if(doc.body.dataset.rsMotion!=="standard" || !media.matches)return;
  const from=direction ? "translateX("+direction*5+"px)" : "translateY(3px)";
  const frames=fade?[{opacity:.78},{opacity:1}]:[{opacity:.72,transform:from},{opacity:1,transform:"none"}];
  const motion=el.animate(frames,{id:"rs-navigate",duration:fade?120:150,easing:"cubic-bezier(.2,.8,.25,1)"});
  const stop=()=>motion.cancel();
  media.addEventListener("change",stop,{once:true});
  motion.onfinish=motion.oncancel=()=>media.removeEventListener("change",stop);
  entries.set(el,motion);
}

function savedNotice(text,host) {
  const doc=host?.ownerDocument;
  if(!doc?.defaultView || doc.defaultView.closed) return new Notice(text);
  const fragment=doc.createDocumentFragment();
  const message=fragment.appendChild(doc.createElement("span"));
  message.className="rs-saved";
  glyph(message,"check");
  message.createSpan({text});
  new Notice(fragment);
}
// Cache inert glyphs only. Never retain a live control, callback or note text.
const glyphs=new WeakMap();
function glyph(parent,name,button=false) {
  const doc=parent.ownerDocument;
  if(!glyphs.has(doc)) glyphs.set(doc,new Map());
  const icons=glyphs.get(doc);
  const key=(button?"button:":"span:")+name;
  return parent.appendChild(cached(icons,key,()=>{
    const span=doc.createElement("span");
    setIcon(span,name);
    if(!button)return span;
    const btn=doc.createElement("button");
    btn.className="rs-action";
    btn.type="button";
    btn.append(span);
    return btn;
  },64).cloneNode(true));
}

function action(parent, icon, text, run, caption = "") {
  const btn=glyph(parent,icon,true);
  btn.ariaLabel=btn.title=text;
  if (caption) btn.createSpan({ text:caption });
  btn.onclick = run;
  return btn;
}
function badge(parent, type) {
  const el = parent.createSpan({ cls:"rs-kind" });
  el.style.setProperty("--ink", type.color);
  glyph(el,type.icon);
  el.createSpan({ text:type.name });
}
// Textareas expose LF even for CRLF input. Preserve the original when another
// control (such as the favorite star) is the only thing the user changed.
const originalText = new WeakMap();
function fillText(el, value) {
  el.value = value;
  if (el.tagName === "TEXTAREA" && el.value !== value)
    originalText.set(el, { displayed:el.value, value });
  else originalText.delete(el);
}
function controlText(el) {
  const initial = originalText.get(el);
  const value = el.value;
  return initial && initial.displayed === value ? initial.value : value;
}
function syncPillSelect(el) {
  if (!el || el.tagName !== "SELECT") return;
  el.classList.toggle("rs-select-empty", !el.value);
  const group = el.parentElement?.querySelector?.(".rs-pill-group");
  if (!group) return;
  for (const btn of group.querySelectorAll(".rs-pill-btn")) {
    btn.ariaPressed = String(btn.dataset.value === el.value);
  }
}
function field(parent, def, value = "") {
  const label = parent.createEl("label", { cls:"rs-field" });
  label.createSpan({ text:def.label });
  const long = def.type === "long" || (def.type !== "select" && /[\r\n]/.test(value));
  if (long) label.addClass("rs-full");
  const el = label.createEl(long ? "textarea" : def.type === "select" ? "select" : "input");
  const options = def.type === "select" ? [...(def.options || [])] : [];
  if (el.tagName === "SELECT") {
    el.createEl("option",{ text:"선택 안 함", value:"" });
    if (value && !options.includes(value)) options.push(value);
    options.forEach(text => el.createEl("option", { text, value:text }));
  } else {
    if (!long) el.type = def.type || "text";
    if (el.type === "number") el.step = "any";
    el.placeholder = def.placeholder || (def.type === "url" ? "https://..." : "");
  }
  if (long) fillText(el,value);
  else {
    el.value = value;
    if (el.tagName === "INPUT" && el.value !== value && value) { el.type = "text"; el.value = value; }
  }
  if (el.tagName === "SELECT") {
    if (def.pills && options.length > 0 && options.length <= 6) {
      label.addClass("rs-field-pills");
      el.addClass("rs-sr-select");
      const group = label.createDiv({ cls: "rs-pill-group", attr: { role: "radiogroup", "aria-label": def.label } });
      for (const text of options) {
        const btn = group.createEl("button", {
          cls: "rs-pill-btn",
          text,
          attr: { type: "button", "aria-pressed": String(el.value === text) }
        });
        btn.dataset.value = text;
        btn.onclick = e => {
          e.preventDefault();
          e.stopPropagation();
          el.value = el.value === text ? "" : text;
          syncPillSelect(el);
          el.dispatchEvent(new Event("change", { bubbles: true }));
        };
      }
    }
    syncPillSelect(el);
    el.addEventListener("change", () => syncPillSelect(el));
  } else if (!long && def.type === "url") {
    label.addClass("rs-field-url");
    const btn = label.createEl("button", {
      cls: "rs-url-open",
      attr: { type: "button", "aria-label": "링크 열기", title: "링크 열기" }
    });
    glyph(btn, "external-link");
    const isHttpUrl = () => /^https?:\/\//i.test((el.value || "").trim());
    const syncUrl = () => { btn.disabled = !isHttpUrl(); };
    syncUrl();
    el.addEventListener("input", syncUrl);
    el.addEventListener("change", syncUrl);
    btn.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      const url = (el.value || "").trim();
      if (/^https?:\/\//i.test(url)) window.open(url, "_blank", "noopener,noreferrer");
    };
  }
  return el;
}
const strip = (parent, cls="") => parent.createDiv(("rs-line "+cls).trim());
// Scope each cache to a snapshot; never retain an unbounded search history.
function cached(cache,key,create,limit=12) {
  if(cache.has(key))return cache.get(key);
  const result=create();
  if(cache.size>=limit)cache.delete(cache.keys().next().value);
  cache.set(key,result);
  return result;
}
function choice(root,label,items,current) {
  const el=root.createEl("select",{cls:"dropdown",attr:{"aria-label":label,title:label}});
  for(const [value,text] of Object.entries(items))el.createEl("option",{value,text});
  el.value=current;
  if(el.selectedIndex<0)el.selectedIndex=0;
  return el;
}
function footer(root) {
  const scroll=root.createDiv("rs-scroll");
  while(root.firstChild!==scroll) scroll.appendChild(root.firstChild);
  return strip(root,"rs-foot");
}
module.exports = { strip, action, badge, field, syncPillSelect, fillText, controlText, footer, motionModes, revealList, savedNotice, cached, choice };
