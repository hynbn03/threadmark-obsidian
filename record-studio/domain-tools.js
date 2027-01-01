'use strict';

const {isDate}=require("./facets");
const {group,digits}=require("./metrics");
const fmt=digits(6);
const clean=s=>s.normalize().replace(/\s+/g," ").trim();
const lines=s=>s.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
const listItem=s=>s.replace(/^(?:[-*+]|\d+[.)])\s+/,"");
const number=s=>/^\d+(?:\.\d{1,6})?$/.test(s) && +s<=1e9 ? +s : null;
const days=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
function dateNote(label,value,today) {
  if(!isDate(value)) return `${label} ${value?"형식 검토":"미기록"}`;
  if(!isDate(today)) return `${label} ${value} (기준일 검토)`;
  const d=days(value,today);
  return `${label} ${value} (${d===0?"오늘":d>0?`${d}일 남음`:`${-d}일 경과`})`;
}
function review(add,title,issues) {
  const missing=issues.filter(Boolean);
  if(missing.length) add(`${title}: ${missing.join(", ")} 검토.`);
}

function operations(of,today,add) {
  const tasks=[];
  for(const [type,key] of [["project-meeting","actions"],["handover","pending"]]){
    for(const {title,get} of of(type)){
      const source=get("project") ? `${title} (${clean(get("project"))})` : title;
      const current=[];
      for(const line of lines(get(key))){
        const text=listItem(line), match=text.match(/^\[([^\]])\](?:\s+|$)(.*)$/);
        const task=clean(match?match[2]:text);
        const state=match?.[1]===" "?"open":/^[xX]$/.test(match?.[1]||"")?"done":"review";
        if(task) current.push({task,state,source});
      }
      tasks.push(...current);
      if(type==="project-meeting") review(add,title,[get("actions")&&!get("detail-owners")&&"후속 작업 책임표 미기록",get("detail-blocked")&&"미결 쟁점"]);
      else review(add,title,[!get("detail-access")&&"접근 권한 미기록",!get("detail-signoff")&&"인수 확인 미기록",
        /^(인수 완료|handover complete)$/i.test(get("expert-status")) && current.some(t=>t.state==="open") && "인수 완료와 미완료 체크 항목의 충돌"]);
    }
  }
  for(const [task,entries] of group(tasks,t=>t.task)){
    const states=new Set(entries.map(t=>t.state));
    if(states.size===1 && states.has("done")) continue;
    const label=states.has("done")?"완료 표시 충돌 검토":states.has("open")?"열린 일감":"완료 여부 검토";
    const sources=[...new Set(entries.map(t=>t.source))].join(", ");
    const due=task.match(/(?:^|\s)(?:기한|마감|due|deadline)\s*[:：]\s*(\d{4}-\d{2}-\d{2})(?=$|[\s,)])/i);
    add(`${label}: ${task} (${sources}${entries.length>1?` · 동일 문구 ${entries.length}회`:""})${due?` · ${dateNote("일감 시한",due[1],today)}`:""}.`);
  }
  for(const {title,get} of of("decision")){
    const trigger=get("trigger")||get("detail-threshold");
    if(trigger) add(`${title}: 재검토 조건 「${clean(trigger)}」의 충족 여부를 확인하세요.`);
    review(add,title,[!get("choice")&&"최종 선택 미기록",!trigger&&"재검토 조건 미기록",!get("detail-owner")&&"검토 책임 미기록"]);
  }
  for(const {title,get} of of("consulting")){
    add(`${title}: ${dateNote("다음 미팅",get("follow-up"),today)}.`);
    review(add,title,[!get("deliverable")&&"납품·완료 기준 미기록",!get("detail-acceptance")&&"승인 절차 미기록"]);
  }
  for(const {title,get} of of("incident")){
    const status=get("status"), valid=/^(확인 중|복구 중|경과 관찰|종료|investigating|restoring(?: service)?|monitoring|closed)$/i.test(status);
    add(`${title}: ${valid?`대응 상태 ${status}`:"대응 상태 검토"}${get("verification")?"":" · 복구 확인 미기록"}.`);
  }
  for(const {title,get} of of("design-critique")) review(add,title,[
    !get("check")&&!get("detail-metric")&&"재검사 기준 미기록",!get("expert-retest")&&"수정 전후 검증 미기록"]);
}

function supplies(of,today,add) {
  const stock=of("home-inventory");
  for(const {title,get} of stock){
    const item=get("item"), basis=get("expert-basis"), q=number(get("quantity")), m=number(get("detail-minimum"));
    const unit=/^(낱개|each)$/i.test(basis)?"낱개":/^(묶음|pack)$/i.test(basis)?"묶음":/^(세트|set)$/i.test(basis)?"세트":"";
    const countUnit=!!unit;
    if(item && countUnit && Number.isInteger(q) && Number.isInteger(m)){
      add(`${title}: ${clean(item)}의 기록상 보유 ${fmt(q)}${unit} / 최소 ${fmt(m)}${unit}로 ${q<m?`${fmt(m-q)}${unit} 부족`:"최소량 충족"}.`);
    }else review(add,title,[!item&&"품목 미기록",(!countUnit||!Number.isInteger(q)||!Number.isInteger(m))&&"보유량·최소량 또는 구체적 단위"]);
  }
  const named=stock.filter(r=>r.get("item"));
  for(const [item,entries] of group(named,r=>clean(r.get("item")))) if(entries.length>1)
    add(`${item}: 재고 기록 ${entries.length}건의 위치·단위와 중복 여부를 확인하세요 (합산 제외).`);
  for(const {title,get} of of("loan")){
    const start=get("start"), due=get("due"), returned=get("returned"), direction=get("direction");
    const item=get("item")||"품목 미기록";
    const side=/^(빌린 물건|borrowed)$/i.test(direction)?"빌린 물건":/^(빌려준 물건|lent)$/i.test(direction)?"빌려준 물건":"대여 구분 검토";
    const invalid=[start,due,returned].some(d=>d&&!isDate(d));
    if(invalid || (start && [due,returned].some(d=>d&&d<start)) || (returned&&isDate(today)&&returned>today)){
      add(`${title}: ${item} · ${side}, 대여일·반납일 형식 또는 순서를 검토하세요.`);
    }else if(returned){
      const d=due?days(returned,due):null;
      add(`${title}: ${item} · ${side}, ${returned} 반납 (${d===null?"예정일 미기록":d===0?"예정일에 반납":`${Math.abs(d)}일 ${d>0?"늦게":"일찍"} 반납`}).`);
    }else add(`${title}: ${item} · ${side}, ${dateNote("반납 예정일",due,today)} · 실제 반납일 미기록.`);
  }
  for(const {title,get} of of("maintenance")){
    const day=get("day"), next=get("next");
    const note=isDate(day)&&isDate(next)&&next<day ? "다음 점검일이 점검일보다 앞서 순서 검토" : dateNote("다음 점검일",next,today);
    add(`${title}: ${get("item")||"장비 미기록"} · ${note}${get("result")?"":" · 작업 후 상태 미기록"}.`);
  }
}

function total(rows,key,label,unit,add) {
  if(!rows.length) return;
  const values=rows.map(r=>number(r.get(key))).filter(n=>n!==null);
  if(!values.length) add(`${label}: 합산할 수치가 없어 검토가 필요합니다.`);
  else add(`${label}: ${fmt(values.reduce((sum,n)=>sum+n,0))}${unit} (수치 확인 ${values.length}/${rows.length}건).`);
}
function practice(of,today,add) {
  const usable=day=>isDate(day)&&(!isDate(today)||day<=today);
  const sessions=of("performance-practice").filter(r=>!r.get("day")||usable(r.get("day")));
  total(sessions,"minutes","기록된 연습 시간 합계","분",add);
  const specs=[
    ["field-observation","focus","facts",["setting","detail-conditions"],"현장 관찰"],
    ["performance-practice","section","detail-tempo",["focus","detail-section"],"연습"],
    ["shoot","scene","comparison",["settings","detail-light"],"촬영"],
    ["garden","plant","growth",["conditions","care"],"생육 관찰"]
  ];
  for(const [type,subject,metric,conditions,label] of specs){
    const valid=[], records=of(type);
    for(const row of records){
      const {title,get}=row, day=get("day"), measured=type==="performance-practice"?number(get(metric))>0:!!get(metric);
      review(add,title,[!usable(day)&&`${label} 날짜`,!get(subject)&&"비교 대상 미기록",
        !measured&&(metric==="facts"?"사실 미기록 (해석은 사실과 분리)":`${label} 비교값 미기록 또는 형식`)]);
      if(usable(day)&&get(subject)&&measured) valid.push(row);
    }
    const subjects=group(valid,r=>clean(r.get(subject)));
    if(records.length && type!=="performance-practice")
      add(`${label}: 날짜·대상·비교 기록을 확인한 ${valid.length}/${records.length}건, 대상 ${subjects.size}개.`);
    for(const [name,entries] of subjects){
      const ordered=[...group(entries,r=>r.get("day"))].sort(([a],[b])=>a.localeCompare(b));
      if(ordered.length<2 && type!=="performance-practice") continue;
      const [first,a]=ordered[0], [last,b]=ordered.at(-1);
      if(a.length!==1 || b.length!==1){add(`${name}: ${label}의 첫날 또는 마지막 날 기록이 여러 건이라 비교 대상을 검토하세요.`);continue;}
      const av=a[0].get, bv=b[0].get, range=`${first} → ${last}`;
      const changed=conditions.some(k=>clean(av(k))!==clean(bv(k)));
      const uncertain=changed || conditions.every(k=>!av(k));
      if(type==="performance-practice"){
        const tempo=get=>fmt(number(get(metric)));
        add(`${name}: ${first===last?`${first}의 기록 템포 ${tempo(av)}`:`${range}의 기록 템포 ${tempo(av)} → ${tempo(bv)}`} BPM (${first!==last&&uncertain?"조건 확인 전 직접 비교 보류":"숙련도 판정 아님"}).`);
      }else if(uncertain) add(`${name}: ${label} ${range}의 조건이 다르거나 비어 있어 직접 비교를 보류합니다.`);
      else add(`${name}: ${label} ${range}의 비교 기록 문구가 ${clean(av(metric))===clean(bv(metric))?"같습니다":"다릅니다 (실제 변화 여부는 검토)"}.`);
    }
  }
  const daily=of("daily-log");
  if(daily.length){
    const events=daily.filter(r=>usable(r.get("day"))&&r.get("moment"));
    add(`일지 사건 ${events.length}/${daily.length}건은 관찰 집계와 분리합니다${events.length<daily.length?" (나머지는 날짜·사건 미기록 또는 날짜 검토)":""}.`);
  }
}

// Only a single explicit amount and unit, with an ingredient on either side.
// Ingredient syntax belongs to the note, not the current interface language.
const amount=/(\d+(?:\.\d{1,6})?)\s*(kg|mg|g|ml|l|개|장|컵|큰술|작은술|티스푼|쪽|꼬집|그램|리터|pieces?|sheets?|cups?|tbsp|tsp|teaspoons?|cloves?|pinch(?:es)?|grams?|liters?)/.source;
const unitKey=unit=>unit.toLowerCase().replace(/^(piece|sheet|cup|teaspoon|clove|gram|liter)s$/,"$1").replace(/^pinches$/,"pinch");
const ingredient=String.raw`([\p{L}\p{M}]+(?:[ -][\p{L}\p{M}]+)*)`;
const nameFirst=new RegExp(`^${ingredient}(?:\\s+|\\s*:\\s*)${amount}$`,"iu");
const amountFirst=new RegExp(`^${amount}\\s+${ingredient}$`,"iu");
function tasting(of,today,add) {
  const perfumes=of("perfume");
  const condition=r=>[r.title,...["brand","expert-medium","detail-condition"].map(k=>clean(r.get(k)))];
  for(const entries of group(perfumes,r=>JSON.stringify(condition(r))).values()){
    const [title,brand,medium,setting]=condition(entries[0]);
    if(title==="제목 없음"||!brand||!medium||!setting){review(add,title,["향수 식별 또는 시향 조건 누락으로 비교 보류"]);continue;}
    const phases=[["opening","첫 향"],["heart","중간 향"],["base","잔향"]].map(([key,label])=>{
      const values=entries.map(r=>clean(r.get(key))).filter(Boolean);
      return `${label} ${values.length}/${entries.length}건${new Set(values).size>1?"(기록 차이)":""}`;
    });
    const hours=entries.map(r=>number(r.get("hours"))).filter(n=>n!==null).sort((a,b)=>a-b);
    const span=hours[0]===hours.at(-1)?fmt(hours[0]||0):`${fmt(hours[0])}~${fmt(hours.at(-1))}`;
    add(`${title} (${brand} · ${medium} · ${setting}): ${phases.join(", ")}${hours.length?` · 지속 ${span}시간 (${hours.length}/${entries.length}건)`:" · 지속 시간 검토"}.`);
  }
  for(const entries of group(of("taste"),r=>JSON.stringify([clean(r.get("category")),clean(r.get("preference"))])).values()){
    const {get}=entries[0], category=clean(get("category")), preference=clean(get("preference"));
    const exceptions=entries.filter(r=>r.get("detail-exception")).length;
    add(`${category||"분야 미기록"} · ${preference||"선호도 검토"}: 취향 기록 ${entries.length}건${exceptions?` 중 조건에 따른 예외 ${exceptions}건 검토`:""}.`);
  }
  const recipes=of("recipe"), ingredients=[];
  let unclear=0;
  for(const {get} of recipes) for(const line of lines(get("ingredients"))){
    const text=clean(listItem(line)), a=text.match(nameFirst), b=text.match(amountFirst);
    const [name,n,unit]=a?a.slice(1):b?[b[3],b[1],b[2]]:[];
    if(!name || !(number(n)>0) || /(?:^|\s)(?:약|대략|정도|반|또는|혹은|이상|이하|내외|about|or)(?:\s|$)/i.test(clean(name))){unclear++;continue;}
    ingredients.push({name:clean(name),unit:unitKey(unit),n:number(n)});
  }
  for(const [name,entries] of group(ingredients,r=>r.name)){
    const units=group(entries,r=>r.unit);
    const sums=[...units].map(([unit,values])=>fmt(values.reduce((sum,r)=>sum+r.n,0))+unit);
    add(`${name}: 선택 레시피 원분량 기준 ${sums.join(" / ")}${units.size>1?" (단위 혼용 검토, 환산 없음)":""}.`);
  }
  const empty=recipes.filter(r=>!r.get("ingredients")).length;
  if(unclear||empty) add(`재료 합계에서 모호한 계량 ${unclear}줄과 재료 미기록 ${empty}건을 제외하여 검토가 필요합니다.`);
  total(recipes,"minutes","기록된 조리 시간 합계","분",add);
  total(of("restaurant"),"price","맛집 기록의 인당 가격 합계","원",add);
  total(of("activity"),"cost","놀거리 기록의 인당 비용 합계","원",add);
  total(of("activity"),"detail-duration","놀거리 예상 체류 시간 합계","분",add);
  for(const {title,get} of of("activity")) if(!/^(다녀옴|보류|been there|attended|on hold)$/i.test(get("status")))
    add(`${title}: ${dateNote("활동 예정일",get("planned"),today)} · ${get("status")||"진행 상태 미기록"}.`);
}

const modes={operations,supplies,practice,tasting};
function domainSummary(mode,rows,today) {
  if(!Object.hasOwn(modes,mode)) return [];
  const types=group(rows.filter(Boolean),r=>r.type), result=[];
  const of=type=>(types.get(type)||[]).map(({title,fields={}})=>({
    title:typeof title==="string"&&title.trim()?clean(title):"제목 없음",
    get:key=>{
      const value=fields&&Object.hasOwn(fields,key)?fields[key]:null;
      return typeof value==="string"?value.trim():typeof value==="number"?String(value):"";
    }
  }));
  modes[mode](of,today,line=>result.push(line));
  return result;
}
module.exports={domainSummary};
