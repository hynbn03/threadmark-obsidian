const {diffLines}=require("diff");
const {localDay}=require("./model");
const {briefing}=require("./workbench");
const {domainSummary}=require("./domain-tools");
const {current,linkFor}=require("./links");
const {recordFile}=require("./store");

// A form can participate in several activities. User forms always support comparison.
const groups={
  compare:["기록 비교",[]],
  fitness:["운동량과 페이스",["running","workout","body-composition"]],
  care:["진료와 사용 이력",["medical-history","medication","injection"]],
  nutrition:["하루 영양 기록",["meal"]],
  growth:["습관과 성장",["skill-goal","skill-session","routine"]],
  study:["인출 연습",["course","certification","language","mistake"]],
  evidence:["연구 근거 대조",["paper","research","dataset","paper-writing","reading","interview","field-observation"]],
  writing:["원고 변경 대조",["poetry","book-writing","paper-writing"]],
  career:["공고와 경험 연결",["job","company","portfolio","cv"]],
  operations:["후속 업무 점검",["decision","project-meeting","consulting","incident","handover","design-critique"]],
  supplies:["재고와 기한",["home-inventory","maintenance","loan"]],
  practice:["관찰·연습 추이",["field-observation","performance-practice","shoot","garden","daily-log"]],
  tasting:["취향과 식탁",["perfume","taste","recipe","restaurant","activity"]],
  travel:["방문 계획",["destination","place","trip-plan","restaurant","activity"]],
  archive:["자료 정리",["memo","bookmark","archive","reading"]]
};
const modes=Object.keys(groups);
const accepts=(mode,type)=>mode==="compare" || groups[mode][1].includes(type);
function defaultMode(type) {
  if(type==="paper-writing")return "writing";
  if(type==="field-observation")return "practice";
  if(type==="restaurant" || type==="activity")return "travel";
  return modes.slice(1).find(k=>accepts(k,type))||"compare";
}
const limits={writing:2};
const limit=mode=>limits[mode]||24;
const lines=text=>String(text||"").split(/\r?\n/).map(x=>x.replace(/^\s*(?:[-*•]|\d+[.)])\s+/,"").trim()).filter(Boolean);
const compact=s=>s.normalize("NFC").trim().replace(/\s+/g," ").toLocaleLowerCase("ko");
const unique=list=>[...new Set(list)];
// Project on demand. The raw note body, hidden fields and internal metadata are not analysis inputs.
function project(row,byId,mode="compare") {
  const type=byId.get(row.type);
  if(!type)throw Error("양식을 찾을 수 없습니다. 서재를 다시 열어 주세요.");
  const {items,values}=briefing(type,row,byId);
  const denied=row.type==="interview"?["quotes","speaker","detail-identity","expert-redaction"]:[];
  for(const key of denied)delete values[key];
  if(mode==="evidence"){
    const keys=trace[type.id]?.[0].split(" ")||[];
    const sources=type.fields.filter(f=>keys.includes(f.key) && values[f.key]?.trim() && !items.some(v=>v.key===f.key));
    items.unshift(...sources.map(({label,key})=>({label,key,value:values[key]})));
  }
  return {title:row.title,type:row.type,name:type.name,fields:values,
    items:items.filter(x=>!denied.includes(x.key) && x.value.trim()),tags:row.tags,review:row.review};
}
function groupValues(rows,value) {
  const map=new Map();
  rows.forEach((r,i)=>{
    const key=value(r);
    if(!key)return;
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(i+1);
  });
  return map;
}
function repeated(rows,fn,label) {
  return [...groupValues(rows,fn)].filter(([,n])=>n.length>1).map(([,n])=>label+" · "+n.join(", ")+"번 기록");
}
function identity(fields) {
  const value=(fields["detail-doi"]||fields.link||fields.source||"").trim();
  const doi=value.replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,"");
  if(/^10\.\d{4,9}\/\S+$/i.test(doi))return "doi:"+doi.toLowerCase();
  if(!/^https?:\/\//i.test(value))return "";
  try {return new URL(value).href;} catch {return "";}
}
const trace={
  paper:["citation detail-doi link","results","critique detail-validity expert-robustness"],
  research:["source publisher","findings","gaps detail-crosscheck"],
  dataset:["source location","schema","detail-quality expert-join"],
  reading:["detail-edition author","quote","detail-page"],
  interview:["detail-locator","usage","expert-consent"],
  "field-observation":["day setting","facts","interpretation detail-bias"],
  "paper-writing":["evidence","claim","expert-limits feedback"]
};
function evidence(rows) {
  const gaps=[];
  rows.forEach(({type,fields},i)=>{
    const missing=trace[type].flatMap((keys,j)=>keys.split(" ").some(k=>fields[k]?.trim())?[]:
      [type==="interview"?["녹취 위치","인용 합의","공개 검토"][j]:["출처","근거","한계·확인 위치"][j]]);
    if(missing.length)gaps.push((i+1)+"번 · "+missing.join(", ")+" 확인 필요");
  });
  return ["근거 점검 · "+gaps.length+"건 보완 / "+rows.length+"건",
    ...repeated(rows,r=>identity(r.fields),"같은 DOI 또는 URL"),...gaps,
    ...(rows.some(r=>r.type==="interview")?["인터뷰 원문·신원은 제외했습니다. 인용 허용 여부는 별도 확인하세요."]:[])];
}
const cards={
  course:["questions concepts","detail-recall concepts detail-transfer exam"],
  certification:["exam","points practice detail-strategy"],
  language:["expression","meaning example detail-collocation"],
  mistake:["problem","solution cause detail-check"]
};
function questions(rows) {
  return rows.map(({type,title,fields},index)=>{
    const [prompt,answer]=cards[type];
    const question=prompt.split(" ").map(k=>fields[k]).find(x=>x?.trim())||title;
    const solution=unique(answer.split(" ").map(k=>fields[k]).filter(x=>x?.trim() && x!==question)).join("\n\n");
    return {index,question,solution};
  });
}
function revision(rows) {
  if(rows.length!==2)return {issue:"원고 두 편을 선택하세요."};
  const [a,b]=rows.map(r=>(r.fields.poem||r.fields.draft||"").replace(/\r\n/g,"\n"));
  if(!a.trim() || !b.trim())return {issue:"시 원고 또는 원고·본문 초안 항목이 비어 있습니다."};
  if(a.length+b.length>200000)return {issue:"두 원고를 합쳐 20만 자 이하로 나눠 대조하세요."};
  const changes=diffLines(a,b,{maxEditLength:1200,timeout:120});
  if(!changes)return {issue:"변경이 너무 많습니다. 장이나 절 단위로 대조하세요."};
  let left=1,right=1,added=0,removed=0;
  const blocks=[];
  for(const c of changes){
    if(c.added || c.removed)blocks.push({added:!!c.added,line:c.added?right:left,text:c.value});
    if(c.added)added+=c.count;
    if(c.removed)removed+=c.count;
    if(!c.added)left+=c.count;
    if(!c.removed)right+=c.count;
  }
  const chars=s=>Array.from(s.normalize().replace(/\n/g,"")).length;
  return {blocks,summary:chars(a)+"자 → "+chars(b)+"자 · 삭제 "+removed+"행 · 추가 "+added+"행"};
}
function matchesForJobs(rows) {
  const examples=rows.flatMap((r,i)=>["cv","portfolio"].includes(r.type)?[{index:i,text:compact([r.title,...Object.values(r.fields)].join(" "))}]:[]);
  return rows.flatMap(({type,fields},job)=>type!=="job"?[]:
    unique(lines(fields.requirements)).map(text=>{
      const tokens=unique(compact(text).match(/[\p{L}\p{N}+#]{2,}/gu)||[]);
      const options=examples.map(({index,text})=>({index,terms:tokens.filter(t=>text.includes(t))}))
        .sort((a,b)=>b.terms.length-a.terms.length);
      return {job,text,options};
    }));
}
const verdicts=["미분류","지지 근거","반례","보류","제외"];
function synthesis(rows,decisions){
  const out=[];
  for(const [i,label] of verdicts.entries()){
    const ids=rows.flatMap((_,n)=>(decisions[n]||"0")===String(i)?[n+1]:[]);
    if(ids.length)out.push(label+" · "+ids.join(", ")+"번 기록");
  }
  return out;
}
function archive(rows){
  const out=repeated(rows,r=>identity(r.fields),"같은 자료 링크");
  out.push(...repeated(rows,r=>compact(r.fields["detail-accession"]||""),"같은 관리 번호"));
  rows.forEach(({type,fields:f},i)=>{
    const missing={memo:["detail-next","다음 행동"],archive:["expert-recovery","복원 시험"],
      bookmark:["expert-fallback","링크 소실 대비"],reading:["detail-page","인용 위치"]}[type];
    if(!f[missing[0]]?.trim())out.push((i+1)+"번 · "+missing[1]+" 미기록");
  });
  return out.length?out:["중복 식별자 또는 누락된 점검 항목 없음"];
}
function compare(rows) {
  const tags=new Map();
  for(const row of rows)for(const tag of new Set(row.tags))tags.set(tag,(tags.get(tag)||0)+1);
  const common=[...tags].filter(([,n])=>n>1).map(([t,n])=>"#"+t+" ("+n+")");
  const out=common.length?["함께 쓰인 태그 · "+common.join(", ")]:[];
  if(rows.length>1 && rows.every(r=>r.type===rows[0].type)){
    for(const {key,label} of rows[0].items){
      if(rows.every(r=>r.fields[key]===rows[0].fields[key]))out.push("공통 · "+label);
    }
  }
  return out;
}
function summary(mode,rows,today=localDay()) {
  if(mode==="compare")return compare(rows);
  if(mode==="archive")return archive(rows);
  if(mode==="evidence")return evidence(rows);
  if(mode==="career")return rows.flatMap(({type,fields:f},i)=>{
    const proof={cv:"proof",portfolio:"work",company:"detail-source",job:"posting"}[type];
    return f[proof]?.trim()?[]:[(i+1)+"번 · "+({cv:"증빙",portfolio:"결과물",company:"판단 근거",job:"채용 공고"}[type])+" 확인 필요"];
  });
  if(mode==="travel"){
    const costs=rows.map(r=>r.type==="restaurant"?r.fields.price:r.type==="activity"?r.fields.cost:null);
    const known=costs.filter(s=>/^\d+$/.test(s) && Number.isSafeInteger(+s));
    const total=known.reduce((sum,x)=>sum+Number(x),0);
    return [known.length && Number.isSafeInteger(total)?"인당 소계 "+total.toLocaleString("ko-KR")+"원 · 가격 입력 "+known.length+"건":"",
      ...rows.flatMap(({type,fields:f},i)=>({destination:f["detail-booking"],activity:f["detail-party"],place:f["detail-access"],
        restaurant:f["detail-queue"],"trip-plan":f.bookings}[type]?.trim()?[]:[(i+1)+"번 · 입장·접근 또는 예약 조건 확인"]))].filter(Boolean);
  }
  if(["fitness","care","nutrition","growth"].includes(mode))return require("./wellness").overview(mode,rows,today);
  return domainSummary(mode,rows,today);
}

// Turn derived text into prose, never executable Markdown or automatic embeds.
function quoted(text) {
  return String(text).split(/\r?\n/).map(line=>"> "+line.replace(/[\\\x60*_[\]<>#~!|$]/g,"\\$&")).join("\n");
}
async function verifyRows(p,rows) {
  if(!rows.length || rows.length>24 || new Set(rows.map(r=>r.path)).size!==rows.length)throw Error("선택한 기록을 확인하세요.");
  const files=rows.map(r=>current(p.app.vault,r.path));
  const same=(file,i)=>file && file===rows[i][recordFile] && current(p.app.vault,rows[i].path)===file;
  if(!files.every(same))throw Error("선택한 파일이 이동되거나 교체됐습니다. 다시 선택하세요.");
  const actual=await Promise.all(files.map(f=>p.store.read(f)));
  if(!files.every(same) || actual.some((r,i)=>!r || r.raw!==rows[i].raw))throw Error("선택한 기록이 변경됐습니다. 최신 기록으로 다시 선택하세요.");
  return files;
}
async function makeDraft(p,mode,rows,sections,review="") {
  const files=await verifyRows(p,rows);
  const draft=p.capture("","memo"),refs=new Map();
  const sources=files.map((file,i)=>{
    const link=linkFor(p.app,file);
    refs.set(link,{file,path:file.path});
    return (i+1)+". "+link;
  });
  draft.title=groups[mode][0]+" · "+localDay();
  draft.body=[...sections.map(quoted),"## 원본 기록\n"+sources.join("\n")].join("\n\n");
  draft.refs=refs;
  draft.review=review;
  return draft;
}
module.exports={groups,modes,accepts,defaultMode,limit,project,questions,revision,matchesForJobs,summary,verifyRows,makeDraft,verdicts,synthesis};
