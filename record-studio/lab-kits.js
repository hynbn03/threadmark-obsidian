"use strict";
const {blank,fields}=require("./lab-tools");

// Built-ins use exactly the same rules as user tools, so a copy stays editable.
function kit(type,name,show,extra){
  return {...blank(type,name),show:show.split(" "),...extra};
}
const rule=(key,op,value="")=>({key,op,value});
const gaps=(type,name,show)=>kit(type,name,show,{match:"any",rules:show.split(" ").map(k=>rule(k,"empty"))});
const duplicate=(type,name,key)=>kit(type,name,key,{rules:[rule(key,"duplicate")],group:key,order:"asc"});
const soon=(type,name,show,n)=>kit(type,name,show,{rules:[rule(show.split(" ")[0],"soon",String(n))],order:"asc"});
const rollup=(type,name,show,group,metric="count",bucket="value")=>
  kit(type,name,show,{group,metric,bucket,measure:metric==="count"?"@title":show.split(" ")[0]});
const cards=(type,name,prompt,measure)=>kit(type,name,prompt,{metric:"cards",prompt,measure});
const presets=[
  rollup("workout","종목별 운동 시간","minutes day sets reps","exercise","sum"),
  rollup("running","주별 러닝 거리","km day minutes seconds","day","sum","week"),
  rollup("running","코스별 누적 상승","ascent day km","course","sum"),
  soon("medical-history","한 달 내 진료","next provider questions",30),
  gaps("medical-history","진료 근거 점검","day findings detail-file"),
  rollup("medication","복약 상태별 내역","medicine day actual scheduled","state"),
  rollup("injection","주사 상태별 내역","medicine day actual site","state"),
  rollup("injection","제품별 주사 기록","state day actual site","medicine"),
  rollup("meal","일별 입력 열량","kcal day food","day","sum","day"),
  rollup("meal","일별 입력 단백질","protein day slot","day","sum","day"),
  rollup("routine","관리 항목별 시간","minutes day state","habit","sum"),
  soon("skill-goal","30일 이내 목표","due skill detail-next",30),
  gaps("skill-goal","목표 검증 자료 보완","criterion detail-next detail-proof"),
  rollup("skill-session","역량별 집중 시간","minutes day drill","skill","sum"),
  soon("skill-session","이번 주 재시도","detail-retry skill drill detail-feedback",7),
  cards("skill-session","연습 질문으로 복습","expert-prompt","expert-answer"),
  gaps("memo","다음 행동 없는 메모","detail-next"),
  duplicate("bookmark","겹치는 북마크","link"),
  gaps("bookmark","원문 소실 대비","detail-locator expert-fallback"),
  gaps("archive","보존·복원 점검","detail-rights detail-lineage expert-recovery"),
  gaps("course","개념 설명 보완","questions detail-recall detail-transfer"),
  cards("course","강의 질문 복습","questions","detail-recall"),
  cards("paper","연구 질문과 결과","question","results"),
  duplicate("paper","DOI 중복 대조","detail-doi"),
  gaps("paper","재현 근거 점검","method detail-estimate detail-validity expert-robustness"),
  soon("certification","한 달 안에 치르는 시험","exam-date expert-priority practice",30),
  gaps("language","직접 쓸 예문 보완","example detail-collocation expert-production"),
  cards("language","표현에서 뜻 떠올리기","expression","meaning"),
  cards("language","뜻에서 표현 떠올리기","meaning","expression"),
  cards("mistake","오답 다시 풀기","problem","solution"),
  rollup("mistake","오답 원인별 재검증률","detail-check problem solution","cause","filled"),
  gaps("mistake","풀이와 검산이 빠진 오답","solution detail-check"),
  kit("reading","인용 위치 없는 발췌","quote detail-page author",{rules:[rule("quote","filled"),rule("detail-page","empty")]}),
  rollup("reading","월별 완독 기록","finished author","finished","count","month"),
  rollup("book-writing","집필 단계별 원고 분량","draft chapter stage","stage","length"),
  rollup("poetry","화자별 시어 분량","poem image rhythm","detail-speaker","length"),
  gaps("paper-writing","주장과 논증의 빈틈","claim evidence detail-chain expert-limits"),
  soon("paper-writing","투고 마감 2주 전","deadline target feedback",14),
  gaps("dataset","재현 가능한 데이터셋","source schema detail-quality detail-reproduce"),
  rollup("dataset","처리 단계별 데이터 행 수","rows location","stage","sum"),
  gaps("research","조사 결과 교차 검토","source findings detail-crosscheck"),
  gaps("portfolio","성과 증명 보완","detail-baseline impact detail-evidence work"),
  cards("portfolio","면접 연습 · 문제와 행동","problem","action"),
  gaps("cv","경력 검증 준비","period proof expert-attribution"),
  gaps("company","기업 가설 반증 점검","fit detail-source expert-counter"),
  soon("job","7일 이내 지원 마감","deadline posting gaps",7),
  rollup("restaurant","지역별 평균 식비","price menu","area","mean"),
  rollup("activity","월별 활동 예산","cost planned venue","planned","sum","month"),
  rollup("taste","취향별 선호 이유","reason detail-contrast","preference"),
  gaps("place","방문 전 접근성 점검","address detail-access detail-verified"),
  rollup("perfume","브랜드별 평균 지속 시간","hours detail-condition wear","brand","mean"),
  kit("recipe","30분 이내 요리","minutes servings ingredients",{order:"asc",rules:[rule("minutes","gte","1"),rule("minutes","lte","30")]}),
  gaps("destination","예약과 대체 동선","detail-booking detail-alternative expert-exit"),
  rollup("daily-log","활력별 다음 행동 기록률","next day moment","detail-energy","filled"),
  gaps("decision","결정 재검토 기준","trigger detail-threshold detail-owner"),
  kit("project-meeting","담당자가 없는 실행 항목","actions project detail-owners",{rules:[rule("actions","filled"),rule("detail-owners","empty")]}),
  soon("consulting","후속 연락 7일 이내","follow-up request deliverable",7),
  rollup("incident","심각도별 중단 시간","detail-downtime detected cause","detail-severity","sum"),
  gaps("handover","인계 전 확인","detail-access detail-exceptions detail-signoff"),
  gaps("design-critique","수정 전후 검증","revision detail-metric expert-retest"),
  kit("field-observation","관찰 근거 없는 해석","day interpretation facts",{rules:[rule("interpretation","filled"),rule("facts","empty")]}),
  gaps("interview","인용 전 확인","detail-locator usage detail-check"),
  rollup("performance-practice","주별 연습 시간","minutes day section","day","sum","week"),
  rollup("performance-practice","구간별 평균 템포","detail-tempo focus day","section","mean"),
  gaps("shoot","촬영 재현 조건","settings detail-lens detail-light comparison"),
  soon("maintenance","30일 이내 점검","next item work",30),
  soon("trip-plan","출발 전 일주일","departure destination bookings alternative",7),
  kit("home-inventory","최소 재고 미달","quantity detail-minimum location",{rules:[rule("quantity","below","detail-minimum")]}),
  kit("loan","기한 지난 미반납","due item direction",{order:"asc",rules:[rule("due","late"),rule("returned","empty")]}),
  rollup("garden","식물별 생육 관찰","day growth conditions","plant"),
  rollup("body-composition","주별 평균 체중","weight day fatpct muscle","day","mean","week")
];
function recommendations(types){
  const suggestions=presets.slice();
  for(const type of types){
    if(!type.id.startsWith("user-"))continue;
    const list=fields(type).filter(f=>!f.key.startsWith("@"));
    const metric=list.find(f=>f.type==="number");
    const date=list.find(f=>f.type==="date");
    const group=list.find(f=>f.type==="select");
    if(metric)suggestions.push(rollup(type.id,metric.label+" · 합계",metric.key,group?.key||date?.key||"","sum",!group&&date?"month":"value"));
    if(date)suggestions.push(soon(type.id,date.label+" · 7일 이내",date.key,7));
    const prose=list.filter(f=>["text","long"].includes(f.type));
    if(prose.length>=2)suggestions.push(cards(type.id,prose[0].label+" → "+prose[1].label,prose[0].key,prose[1].key));
    if(list.length)suggestions.push(gaps(type.id,"기본 항목 보완",list.slice(0,3).map(f=>f.key).join(" ")));
    else suggestions.push(duplicate(type.id,"같은 제목 찾기","@title"));
  }
  return suggestions;
}
module.exports={presets,recommendations};
