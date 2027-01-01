const {workflows}=require("./workflows");
const {isDate}=require("./facets");
const {localDay}=require("./model");

function briefing(type,row,byId) {
  const fields=type.fields.filter(f=>!f.hidden);
  const values=Object.fromEntries(fields.map(f=>[f.key,row.fields[f.key]||""]));
  const spec=Object.hasOwn(workflows,type.id)?workflows[type.id]:null;
  const [name,order,question,transfer]=spec||[type.name+" 검토",null,"다음에 확인할 내용은 무엇인가요?","memo"];
  const keys=order?order.split(" "):fields.map(f=>f.key);
  const items=keys.flatMap(key=>{
    const def=fields.find(f=>f.key===key);
    return def?[{key,label:def.label,value:values[key]}]:[];
  });
  const [next,...pairs]=transfer.split(" ");
  const target=byId.get(next);
  const handoff=[];
  for(const pair of pairs){
    const [from,to]=pair.split(":");
    const field=target?.fields.find(f=>f.key===to && !f.hidden);
    const value=values[from];
    if(!field || !value?.trim() || (field.type!=="long" && /[\r\n]/.test(value)))continue;
    handoff.push({key:to,label:field.label,from:fields.find(f=>f.key===from).label,value});
  }
  return {name,items,question,target,handoff,values};
}
function reportText(title,brief,result) {
  const lines=brief.items.filter(item=>item.value.trim()).map(f=>f.label+": "+f.value);
  return [[title,brief.name].filter(Boolean).join(" · "),result,...lines,brief.question].filter(Boolean).join("\n\n");
}
const parameters={
  recipe:["목표 인분",4],restaurant:["방문 인원",2],activity:["참여 인원",2],
  reading:["전체 쪽수",null],dataset:["처리 전 행 수",null],"performance-practice":["목표 BPM",null]
};
const deadlines={"medical-history":"next","skill-goal":"due","skill-session":"detail-retry",certification:"exam-date","paper-writing":"deadline",job:"deadline",maintenance:"next",
  consulting:"follow-up",activity:"planned",loan:"due","trip-plan":"departure"};
const number=value=>value!=="" && value!=null && Number.isFinite(+value) && +value>=0 && +value<=1e12?+value:null;
const fmt=require("./metrics").digits(3);
const diff=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
function scale(ingredients,ratio) {
  // Only scale one unambiguous mass/volume/count per line. Never scale temperatures or time.
  return ingredients.split(/\r?\n/).map(s=>{
    const m=s.match(/^([^\d~±/¼½¾⅓⅔]*?)(\d+(?:\.\d+)?)\s*(kg|mg|g|ml|l|개|장|컵|큰술|작은술|티스푼|쪽|꼬집|그램|리터)(?=\s|$)([^\d~±/¼½¾⅓⅔]*)$/i);
    if(!m || /[-+.,]$/.test(m[1].trim()) || !number(m[2]))return s.trim()?s+" (원문)":s;
    const scaled=+m[2]*ratio;
    return scaled>=.001 && scaled<=1e12?m[1]+fmt(scaled)+m[3]+m[4]:s+" (원문)";
  }).join("\n");
}
function insights(id,f,param,today=localDay()) {
  const out=[];
  const summary=require("./wellness").insight(id,f);
  if(summary)out.push(summary);
  const n=number(param),whole=Number.isInteger(n) && n>0;
  const due=Object.hasOwn(deadlines,id) && f[deadlines[id]];
  const returned=id==="loan" && isDate(f.returned);
  if(isDate(due)){
    const d=diff(due,returned?f.returned:today);
    out.push(returned?(d===0?"기한 내 당일 반납":d<0?-d+"일 늦게 반납":d+"일 일찍 반납"):
      due+" · "+(d===0?"오늘":d>0?d+"일 남음":-d+"일 경과"));
  }
  if(id==="trip-plan" && isDate(f.departure) && isDate(f.return)){
    const d=diff(f.return,f.departure);
    out.push(d<0?"귀가일이 출발일보다 빠릅니다.":d===0?"당일 일정":d+"박 "+(d+1)+"일");
  }
  if(id==="loan" && isDate(f.start) && [f.due,f.returned].some(day=>isDate(day) && day<f.start))
    out.push("반납 날짜가 대여일보다 빠릅니다.");
  if(id==="home-inventory" && number(f.quantity)!=null && number(f["detail-minimum"])!=null){
    const shortage=f["detail-minimum"]-f.quantity;
    out.push(shortage>0?"최소 보충량 "+fmt(shortage):"최소 재고 충족 · 여분 "+fmt(-shortage));
  }
  if(id==="poetry" && f.poem?.trim()){
    const stanzas=f.poem.trim().split(/\n\s*\n/);
    out.push(stanzas.length+"연 · "+f.poem.split("\n").filter(s=>s.trim()).length+"행");
  }
  if(id==="book-writing" && f.draft?.trim()){
    const chars=Array.from(f.draft.normalize().replace(/[\r\n]/g,"")).length;
    out.push("공백 포함 "+fmt(chars)+"자 · 200자 환산 "+Math.ceil(chars/200)+"매");
  }
  if(id==="incident" && number(f["detail-downtime"])!=null) {
    const m=+f["detail-downtime"];
    out.push("영향 지속 "+Math.floor(m/60)+"시간 "+fmt(m%60)+"분");
  }
  if(param!=null && param!=="" && Object.hasOwn(parameters,id) && (!whole || n>1000000000))
    out.push("1~1,000,000,000 사이의 정수를 입력하세요.");
  else if(whole){
    if(id==="recipe" && number(f.servings) && f.ingredients?.trim()){
      const ratio=n/f.servings;
      if(Number.isFinite(ratio) && ratio<=1e6)out.push(n+"인분 · "+fmt(ratio)+"배\n"+scale(f.ingredients,ratio));
    }
    if(id==="activity" || id==="restaurant"){
      const cost=number(id==="restaurant"?f.price:f.cost);
      if(cost!=null && Number.isSafeInteger(cost*n))out.push(n+"명 합계 "+fmt(cost*n)+"원");
    }
    if(id==="reading" && Number.isInteger(number(f.page)))out.push(+f.page>n?"읽은 쪽이 전체 쪽수보다 큽니다.":
      fmt(f.page*100/n)+"% · "+fmt(n-f.page)+"쪽 남음");
    if(id==="dataset" && Number.isInteger(number(f.rows))){
      const delta=f.rows-n;
      out.push("처리 전 대비 "+(delta>0?"+":"")+fmt(delta)+"행 ("+fmt(delta*100/n)+"%)");
    }
    if(id==="performance-practice" && number(f["detail-tempo"]))
      out.push("목표 속도의 "+fmt(f["detail-tempo"]*100/n)+"%");
  }
  return out.join("\n");
}
module.exports={briefing,reportText,insights,parameters};
