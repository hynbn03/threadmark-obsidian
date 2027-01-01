'use strict';

const define = (id, name, group, icon, color, fields, { deep, expert, headings, workflow, ...options }) =>
  ({ template: { id, name, group, icon, color, ...options, fields }, deep, expert: practice(expert), headings, workflow });
const field = type => (key, label, placeholder) => ({ key, label, type, placeholder });
const text = field('text'), long = field('long');
const date = (key, label) => ({ key, label, type: 'date' });
const today = (key, label) => ({ ...date(key, label), default: 'today' });
const number = (key, label, placeholder) => (placeholder !== undefined ? { key, label, type: 'number', placeholder } : { key, label, type: 'number' });
const url = (key, label) => ({ key, label, type: 'url' });
const select = (key, label, options) => ({ key, label, type: 'select', options });
const status = (label, options) => ({ ...select('status', label, options), default: options[0] });

const withDetailKey = make => (key, ...args) => make("detail-" + key, ...args);
const detail = withDetailKey(text), note = withDetailKey(long), count = withDetailKey(number);
const choice = (key, label, ...options) => select("detail-" + key, label, options);

// One comparable dimension and two prompts for each practice.
function practice([[key, label, ...options], ...notes]) {
  return [
    { key: "expert-" + key, label, type: "select", options, tier: "expert" },
    ...notes.map(([key, label, placeholder]) =>
      ({ key: "expert-" + key, label, placeholder, type: "long", tier: "expert" }))
  ];
}

// The original and extension groups also determine the public lookup order.
const original = [
  define("memo", "빠른 메모", "기본", "sticky-note", "#D79220", [], {
    deep: [
      choice("kind","메모 성격","관찰","질문","발상","결정","할 일"),
      detail("cue","떠올린 계기","어디서 무엇을 하던 중이었나요?"),
      detail("next","다음 행동","바로 할 수 있는 가장 작은 행동")
    ],
    expert: [
      ["route","다음 쓰임","보관","확인","실행","글감","누군가와 논의"],
      ["question","풀어야 할 질문","이 생각이 맞다면 무엇을 관찰할 수 있을까?"],
      ["handoff","다시 꺼낼 단서","다음 작업·사람·상황과 가져갈 한 문장"]
    ],
    headings: { deep: "메모 배경", expert: "활용 계획" },
    workflow: [
      "아이디어 정리", "detail-cue expert-question detail-next expert-handoff",
      "지금 확인할 수 있는 가장 작은 질문은 무엇인가요?",
      "research expert-question:gaps detail-cue:findings"
    ]
  }),

  define("bookmark", "북마크", "기본", "bookmark", "#287BA6", [
    url("link", "링크"),
    text("reason", "저장한 이유", "어떤 작업에 다시 쓸 수 있나요?"),
    select("status", "읽기 상태", ["나중에 읽기","읽는 중","읽음","다시 참고"])
  ], {
    deep: [
      choice("format","자료 유형","공식 문서","원자료","해설","도구","영상"),
      detail("locator","바로 찾을 위치","절 제목, 타임코드, 예제 번호"),
      note("use","다시 쓸 맥락","어떤 질문이나 작업에 어떤 부분을 쓸지")
    ],
    expert: [
      ["trust","자료 검증","미확인","원출처 대조","직접 재현","내용 변경","접근 불가"],
      ["excerpt","재사용할 대목","원문 인용과 내 요약, 적용되는 버전 구분"],
      ["fallback","링크 소실 대비","보관본 경로, 원문 확인일, 대체 출처"]
    ],
    headings: { deep: "자료 활용", expert: "검증과 보관" },
    workflow: [
      "출처 카드", "link reason detail-locator expert-excerpt expert-fallback",
      "원본이 사라져도 인용 위치와 맥락을 확인할 수 있나요?",
      "archive link:source detail-locator:index"
    ]
  }),

  define("archive", "자료 아카이빙", "기본", "archive", "#657483", [
    text("location", "보관 위치", "폴더 경로, 상자 번호, 서가 위치"),
    url("source", "원본 링크"),
    text("origin", "출처와 버전", "제작자, 발행 기관, 판본"),
    date("saved", "보관일"),
    long("index", "검색 단서", "나중에 찾을 때 쓸 키워드와 주요 내용")
  ], {
    deep: [
      detail("accession","관리 번호","컬렉션 / 상자 / 자료 번호"),
      detail("rights","이용 범위와 권리자","인용·공개·복제 허용 범위"),
      note("lineage","이관 이력","입수일, 제공처, 원본과 사본의 차이")
    ],
    expert: [
      ["format","보존 형태","원본","보존용 사본","열람용 변환본","복원본"],
      ["chain","입수 경위","생산자, 이전 소장자, 입수 조건, 원래 배열"],
      ["recovery","복원 시험","원본과 사본의 비교 결과, 필요한 프로그램과 마지막 열람일"]
    ],
    headings: { more: "검색 단서", deep: "권리와 이력", expert: "보존과 복원" },
    workflow: [
      "복원 점검표", "location origin detail-rights detail-lineage expert-recovery",
      "다른 기기에서 이 버전을 복원하고 이용 권한을 확인할 수 있나요?",
      "handover location:location expert-recovery:process"
    ]
  }),

  define("course", "대학 강의 공부", "학습", "graduation-cap", "#366BC1", [
    text("course", "과목과 차시", "경제학원론 4주차"),
    long("concepts", "핵심 개념", "강의 내용을 내 말로 설명해 보세요."),
    long("questions", "남은 질문", "이해가 안 된 부분과 질문할 내용"),
    text("exam", "시험 포인트", "강조한 예제, 교재 쪽수"),
    select("stage", "학습 단계", ["예습","수강","복습","문제 풀이","정리 완료"])
  ], {
    promptKey: "questions",
    review: true,
    deep: [
      detail("objective","학습 목표","개념을 어떤 문제에 적용할 수 있어야 하나요?"),
      note("recall","자료 없이 설명하기","핵심 전제부터 결론까지 기억으로 재구성"),
      note("transfer","응용과 반례","조건을 하나 바꾼 문제와 예상 답")
    ],
    expert: [
      ["recall","인출 수준","단서 필요","독립 설명","새 문제 적용","타인에게 설명"],
      ["derivation","개념의 전제와 유도","먼저 필요한 정의 → 단계별 논리 → 결론이 성립하지 않는 경우"],
      ["transfer","변형 문제와 채점 기준","조건 하나를 바꾼 문제, 필수 풀이 단계와 감점 지점"]
    ],
    headings: { more: "시험 준비", deep: "개념 이해", expert: "응용 문제" },
    workflow: [
      "개념 인출 카드", "concepts detail-recall questions detail-transfer expert-transfer",
      "자료 없이 원리를 설명하고 조건을 바꾼 문제도 풀 수 있나요?",
      "mistake questions:problem course:source"
    ]
  }),

  define("paper", "논문 공부", "학습", "book-open", "#187D81", [
    url("link", "논문 링크"),
    text("citation", "서지 정보", "저자, 연도, 학술지, DOI"),
    long("question", "연구 질문", "기존 연구에서 무엇이 해결되지 않았나요?"),
    long("method", "연구 방법", "자료, 실험 설계, 분석 방법"),
    long("results", "주요 결과", "핵심 수치와 근거가 되는 그림이나 표"),
    long("critique", "한계와 응용", "아쉬운 점과 내 연구에 적용할 아이디어"),
    select("stage", "읽기 단계", ["읽기 전","초록 검토","정독 중","분석 중","정리 완료"])
  ], {
    promptKey: "question",
    review: true,
    deep: [
      detail("doi","DOI·식별자","논문 식별자와 읽은 판본"),
      detail("design","연구 설계와 표본","분석 단위, 표본 수, 대조군 또는 자료 선정 기준"),
      note("estimate","근거 추적","그림·표·쪽수, 효과 크기와 불확실성 또는 직접 인용"),
      note("validity","타당도 검토","대안 설명, 교란 요인, 재현에 필요한 자료")
    ],
    expert: [
      ["evidence","근거의 성격","이론·모형","실험","관찰","질적 연구","종합·리뷰","혼합"],
      ["estimand","비교 대상과 해석 범위","비교 단위·대조 조건·관찰 기간 또는 사례 선정 논리"],
      ["robustness","결론의 강건성","대안 분석·반대 사례·누락 자료가 결론을 바꾸는지, 후속 연구와의 차이"]
    ],
    headings: { more: "연구 결과", deep: "연구 설계", expert: "근거 평가" },
    workflow: [
      "근거 카드", "question method results detail-estimate critique expert-robustness",
      "표본이나 분석 가정을 바꿔도 결론의 방향이 유지되나요?",
      "paper-writing results:evidence critique:feedback"
    ]
  }),

  define("certification", "자격증 공부", "학습", "award", "#A16624", [
    text("exam", "자격증과 과목", "정보처리기사 필기 · 데이터베이스 구축"),
    date("exam-date", "시험일"),
    long("points", "출제 포인트", "빈출 개념과 헷갈리는 조건"),
    text("practice", "기출 풀이 기록", "회차, 문제 번호, 정답 수"),
    select("stage", "준비 단계", ["개념 학습","기출 풀이","오답 복습","모의고사","최종 점검"])
  ], {
    review: true,
    deep: [
      detail("scope","출제 기준 버전","시행 연도·회차·과목 코드"),
      count("weight","배점 비중(%)"),
      note("strategy","시간 배분 전략","제한 시간, 건너뛸 조건, 검토 순서")
    ],
    expert: [
      ["risk","득점 병목","개념 공백","계산 시간","지문 해석","법규·기준 변경","실수"],
      ["mock","회차별 득점 분석","회차, 영역별 원점수·목표점수, 틀린 문항군과 재시험 결과"],
      ["priority","남은 시간 배분","취약 단원별 예상 회복 점수와 소요 시간, 중단 기준"]
    ],
    headings: { more: "기출 풀이", deep: "시험 전략", expert: "득점 분석" },
    workflow: [
      "시험 대비표", "exam-date points practice detail-weight expert-priority",
      "남은 시간에 배점 대비 개선 폭이 가장 큰 단원은 어디인가요?",
      "mistake exam:source practice:problem"
    ]
  }),

  define("language", "어학 공부", "학습", "languages", "#7A59B2", [
    text("expression", "단어 또는 표현", "원문 그대로"),
    text("language", "언어", "영어, 일본어 등"),
    long("meaning", "뜻과 쓰임", "어울리는 상황과 비슷한 표현의 차이"),
    long("example", "직접 만든 예문", "오늘 있었던 일에 표현을 써 보세요."),
    select("mastery", "숙련도", ["처음 봄","알아들음","힌트로 사용","자유롭게 사용"])
  ], {
    promptKey: "expression",
    review: true,
    deep: [
      detail("pronunciation","발음·강세","발음 기호, 강세 또는 억양"),
      detail("collocation","자주 붙는 표현","연어·조사·전치사와 실제 용례"),
      note("register","상황별 표현 차이","격식과 친밀도, 유사 표현과 바꿀 수 없는 경우")
    ],
    expert: [
      ["register","사용 격식","친밀체","일상 중립","격식체","문어·학술","지역 표현"],
      ["contrast","최소 대조와 오용","혼동 표현과 바꿔 쓸 수 없는 문맥, 어색한 예문 → 자연스러운 수정"],
      ["production","즉흥 산출 기록","모국어 단서, 도움 없이 말한 문장, 피드백과 교정 후 재시도"]
    ],
    headings: { more: "예문 연습", deep: "발음과 용법", expert: "실전 표현" },
    workflow: [
      "표현 인출 카드", "meaning expression example detail-collocation expert-contrast",
      "상대나 격식이 달라져도 같은 뜻의 문장을 만들 수 있나요?",
      "mistake meaning:problem example:solution"
    ]
  }),

  define("mistake", "오답 기록", "학습", "circle-x", "#CB5052", [
    text("source", "문제 출처", "과목, 교재, 쪽수, 문항 번호"),
    long("problem", "문제와 조건", "다시 풀 때 필요한 조건"),
    text("attempt", "내 답", "처음 고른 답이나 풀이"),
    select("cause", "오답 원인", ["개념 부족","조건 누락","계산 실수","문제 오독","시간 부족","기타"]),
    long("solution", "정답과 해설", "풀이가 갈린 지점과 올바른 접근"),
    text("check", "다음에 확인할 점", "풀이 전에 단위부터 맞추기"),
    select("stage", "재풀이 결과", ["미시도","다시 틀림","힌트로 해결","혼자 해결"])
  ], {
    promptKey: "problem",
    review: true,
    deep: [
      choice("cause","오류 유형","개념","조건 누락","풀이 전략","계산","시간 부족"),
      note("branch","처음 어긋난 단계","잘못 적용한 규칙과 올바른 판단 근거"),
      detail("check","재발 방지 신호","어떤 조건이 보이면 무엇부터 점검할까?")
    ],
    expert: [
      ["retry","재시험 조건","동일 문항","수치 변경","역문제","복합 유형","제한 시간"],
      ["boundary","오답이 맞아지는 조건","잘못 쓴 원리를 적용할 수 있는 경우와 원문 조건의 차이"],
      ["test","교정 검증","재시도 날짜·소요 시간, 새 풀이에서 오류를 막은 확인 단계"]
    ],
    headings: { more: "풀이 복기", deep: "오류 분석", expert: "교정 확인" },
    workflow: [
      "재풀이 카드", "problem attempt detail-branch solution expert-test",
      "처음 틀린 분기점을 설명하고 새 조건에서도 답을 검산했나요?",
      "course problem:questions solution:concepts"
    ]
  }),

  define("reading", "독서 기록", "학습", "library", "#43845E", [
    text("author", "저자와 번역자", "지은이, 옮긴이"),
    select("status", "독서 상태", ["읽을 예정","읽는 중","잠시 중단","완독","재독"]),
    number("page", "마지막으로 읽은 쪽", "120"),
    long("quote", "기억할 문장", "인용문과 쪽수"),
    long("reflection", "감상과 질문", "읽기 전과 달라진 생각은 무엇인가요?"),
    date("finished", "완독일")
  ], {
    review: true,
    deep: [
      detail("edition","판본·ISBN","출판사, 발행 연도, 번역판 구분"),
      detail("page","인용 위치","쪽수·장·전자책 위치"),
      note("dialogue","저자와의 대화","핵심 주장, 반대 근거, 다른 책과의 연결")
    ],
    expert: [
      ["lens","읽기 관점","논증","인물·서사","문체","시대적 맥락","실천"],
      ["structure","구조와 반복 장치","앞뒤 장을 잇는 논거·모티프, 의미가 바뀌는 지점과 쪽수"],
      ["dialogue","다른 작품과 대조","같은 주제를 다르게 다룬 대목, 두 책을 읽고 바뀐 내 해석"]
    ],
    headings: { more: "문장과 감상", deep: "인용과 질문", expert: "작품 분석" },
    workflow: [
      "인용과 논평", "quote detail-page reflection expert-dialogue",
      "인용과 내 해석을 분리하고 반대 근거도 짚었나요?",
      "book-writing reflection:outline quote:revision"
    ]
  }),

  define("book-writing", "책 집필", "집필·연구", "notebook-pen", "#995B38", [
    text("chapter", "원고 위치", "책 제목, 부, 장, 절"),
    text("focus", "이 장의 핵심", "독자에게 남기고 싶은 한 문장"),
    long("outline", "구성", "도입, 주요 장면이나 논거, 마무리"),
    long("draft", "원고", "첫 문장부터 자유롭게"),
    long("revision", "퇴고 메모", "덜어낼 부분과 보강할 대목"),
    select("stage", "집필 단계", ["구상","목차 설계","초고","퇴고","교정","탈고"])
  ], {
    writing: true,
    deep: [
      detail("voice","독자와 시점","예상 독자, 화자, 시제"),
      note("arc","장면의 변화","시작 상태 → 갈등·논점 → 달라진 상태"),
      detail("continuity","앞뒤 장 연결","회수할 단서, 용어 통일, 다음 장의 질문")
    ],
    expert: [
      ["function","장면의 역할","도입","정보 공개","갈등 심화","반전","회수","여운"],
      ["continuity","연속성 장부","인물별 지식·시간·공간 변화, 앞에서 심어 둔 단서와 회수할 장"],
      ["cut","삭제 실험","이 부분을 덜어내면 잃는 정보와 리듬, 대체 장면 또는 압축안"]
    ],
    headings: { more: "원고와 퇴고", deep: "서사 구성", expert: "장면 점검" },
    workflow: [
      "장면 편집표", "focus outline detail-arc revision expert-cut",
      "이 장면을 빼면 독자가 이해할 수 없는 다음 사건은 무엇인가요?",
      "design-critique focus:intent revision:feedback"
    ]
  }),

  define("poetry", "시 집필", "집필·연구", "feather", "#AD537D", [
    long("poem", "시 원고", "행과 연을 나누어 적어 보세요."),
    text("image", "출발한 이미지", "장면, 감각, 우연히 들은 말"),
    long("variants", "다른 표현", "바꿔 볼 시어와 남겨 둘 이전 행"),
    long("rhythm", "낭독 메모", "호흡이 걸리는 곳과 행갈이 후보"),
    select("stage", "작업 단계", ["시상","초고","퇴고","완성","투고","발표"])
  ], {
    writing: true,
    deep: [
      detail("speaker","화자와 거리","말하는 이와 듣는 이의 위치"),
      note("lineation","행갈이 실험","같은 문장을 두 가지 호흡으로 분행해 비교"),
      note("turn","전환과 잔상","이미지가 바뀌는 지점과 마지막 행에서 남길 감각")
    ],
    expert: [
      ["rhythm","운율의 축","호흡","음성 반복","통사 반복","시각적 배열","불규칙한 단절"],
      ["sound","소리와 침묵","강조 음절·반복음·쉼을 표시한 낭독본, 소리와 의미가 어긋나는 곳"],
      ["variant","이본 대조","두 결말 또는 한 연의 이본을 나란히 두고 남는 감각과 사라진 긴장 비교"]
    ],
    headings: { more: "낭독과 퇴고", deep: "화자와 행갈이", expert: "운율과 이본" },
    workflow: [
      "낭독 대조표", "image poem variants detail-turn rhythm expert-sound",
      "각 이본을 소리 내어 읽을 때 호흡과 마지막 이미지가 어떻게 달라지나요?",
      "performance-practice variants:takes rhythm:detail-criterion"
    ]
  }),

  define("paper-writing", "논문 작성", "집필·연구", "file-pen", "#386D9D", [
    text("target", "투고처", "학술지 또는 학회"),
    date("deadline", "투고 마감일"),
    long("claim", "연구 가설과 기여", "무엇을 새롭게 밝히나요?"),
    long("evidence", "근거와 인용", "분석 결과, 표 번호, 참고문헌"),
    long("draft", "본문 초안", "작성 중인 절의 제목과 내용"),
    long("feedback", "수정 사항", "심사 의견별 답변과 본문 수정 위치"),
    select("stage", "진행 단계", ["연구 설계","분석","초고","교정","투고","심사 대응","게재"])
  ], {
    writing: true,
    deep: [
      detail("standard","작성·보고 기준","저널 지침, 인용 방식, 분량"),
      note("chain","주장과 근거 대응","주장별 표·그림·인용 키와 반대 근거"),
      note("response","심사 대응표","의견 번호, 답변, 수정한 절·행, 미반영 사유")
    ],
    expert: [
      ["claim","핵심 기여 유형","이론","방법","자료","실증","재현","종합"],
      ["replication","재현 자료 대응표","표·그림별 원자료, 처리 단계와 버전, 공개 가능 범위"],
      ["limits","주장의 경계","가장 강한 반론, 현재 결과로 배제할 수 없는 대안, 본문 표현 수정안"]
    ],
    headings: { more: "초안과 수정", deep: "심사 대응", expert: "기여와 한계" },
    workflow: [
      "투고 전 검토", "deadline claim evidence detail-chain feedback expert-limits",
      "모든 핵심 주장에 인용이나 재현 자료가 있고 한계가 밝혀져 있나요?",
      "research evidence:findings feedback:gaps"
    ]
  }),

  define("dataset", "데이터 정리", "집필·연구", "database", "#227F72", [
    text("location", "파일 위치와 버전", "경로, 파일명, 버전"),
    url("source", "데이터 출처"),
    number("rows", "행 수", "1000"),
    long("schema", "변수 설명", "열 이름, 자료형, 단위, 코드값"),
    long("cleaning", "전처리 기록", "결측치, 중복, 이상치 처리 기준과 변경 내역"),
    select("stage", "처리 단계", ["수집","병합","정제","검증","분석 준비 완료"])
  ], {
    deep: [
      detail("grain","관측 단위와 기본키","한 행의 의미, 고유 키와 중복 허용 조건"),
      note("quality","품질 검사","결측 코드, 단위, 범위, 중복 건수와 예외"),
      detail("reproduce","재현 경로","원본 버전, 변환 스크립트, 산출물 위치")
    ],
    expert: [
      ["grain","자료 구조","횡단면","시계열","패널","사건 로그","계층형","비정형"],
      ["join","결합과 누락 감사","키별 대응 수, 병합 전후 행 수, 불일치 원인과 결측 코드"],
      ["lineage","변수 계보","원본 열 → 단위 변환·파생식 → 출력 열, 검증용 예시 행"]
    ],
    headings: { more: "전처리", deep: "품질 검사", expert: "구조와 계보" },
    workflow: [
      "자료 검수표", "location rows schema detail-grain detail-quality expert-join",
      "결합 전후 행 수 차이를 중복 키와 누락 키로 설명할 수 있나요?",
      "paper-writing schema:evidence cleaning:feedback"
    ]
  }),

  define("research", "자료 조사", "집필·연구", "search", "#596BA7", [
    text("question", "조사 질문", "확인하려는 사실이나 쟁점"),
    url("source", "출처 링크"),
    text("publisher", "발행 정보", "작성자, 기관, 발행일"),
    long("findings", "근거 자료", "인용할 문장, 통계, 쪽수"),
    long("gaps", "추가 확인 사항", "다른 출처와 일치하지 않는 부분"),
    select("status", "검증 상태", ["수집","원문 확인","교차 검증","채택","제외"])
  ], {
    deep: [
      detail("query","검색식과 검색일","데이터베이스, 검색어, 필터, 기준일"),
      choice("level","자료 성격","원자료","종합 분석","해설","주장·의견"),
      note("crosscheck","교차 검증","독립 출처의 일치·불일치와 남은 불확실성")
    ],
    expert: [
      ["weight","결론에 미친 영향","뒷받침","반박","조건부 지지","배경 정보","판단 보류"],
      ["screen","선정·제외 기록","포함 기준, 제외 자료와 이유, 검색에서 놓치기 쉬운 범위"],
      ["trace","주장별 출처 사슬","최초 자료와 재인용을 구분하고, 결론을 바꿀 미확인 근거 표시"]
    ],
    headings: { more: "근거 확인", deep: "검색과 검증", expert: "출처 추적" },
    workflow: [
      "근거 대조표", "question source findings detail-crosscheck gaps expert-trace",
      "같은 원자료를 인용한 두 출처를 독립 근거로 세지 않았나요?",
      "paper-writing findings:evidence gaps:feedback"
    ]
  }),

  define("portfolio", "취업 포트폴리오", "취업·경력", "briefcase", "#336BA0", [
    text("role", "프로젝트 역할", "기간, 팀 규모, 담당 범위"),
    long("problem", "해결한 문제", "사용자 요구와 제약 조건"),
    long("action", "내 기여", "직접 내린 결정, 사용 기술, 실행 과정"),
    long("impact", "성과", "전후 지표와 배운 점"),
    url("work", "결과물 링크"),
    select("stage", "준비 단계", ["사례 선정","자료 수집","초안","피드백 반영","제출 준비 완료"])
  ], {
    deep: [
      detail("baseline","비교 기준","개선 전 지표, 기간, 비교 대상"),
      note("tradeoff","핵심 의사결정","선택지와 제약, 포기한 것, 내가 결정한 범위"),
      detail("evidence","성과 검증 위치","결과 화면, 보고서 쪽수, 측정 방법")
    ],
    expert: [
      ["artifact","성과물 유형","시제품","운영 결과","분석 보고서","콘텐츠","프로세스 개선"],
      ["tradeoff","제약과 대안 비용","인력·기간·예산 내에서 포기한 대안과 그 결정의 실제 결과"],
      ["interview","면접 재현","90초 설명, 예상 반문, 직접 시연할 장면과 공개 가능한 근거"]
    ],
    headings: { more: "성과와 결과물", deep: "판단 근거", expert: "면접 준비" },
    workflow: [
      "면접 답변 구조", "problem role action impact detail-baseline expert-tradeoff",
      "팀 전체 성과 중 내 결정으로 달라진 수치를 증명할 수 있나요?",
      "cv impact:summary work:proof"
    ]
  }),

  define("cv", "이력서·경력 기록", "취업·경력", "file-text", "#536290", [
    select("category", "이력 구분", ["학력","경력","연구","논문","발표","수상","자격","대외활동"]),
    text("organization", "소속과 직책", "기관명, 부서, 역할"),
    text("period", "기간", "2024.03부터 현재까지"),
    long("summary", "이력서 기재 문구", "주요 업무와 성과를 한두 줄로"),
    long("english", "영문 이력서 문구", "영문 직함과 성과 요약"),
    url("proof", "증빙 링크")
  ], {
    deep: [
      detail("target","대상 직무와 키워드","공고의 역량 표현과 일치하는 경험"),
      detail("scale","성과 수치와 범위","기간, 팀 규모, 변화량과 단위"),
      choice("verified","증빙 상태","확인 전","확인 완료","공개 제한")
    ],
    expert: [
      ["scope","기여 범위","단독","공동 실무","리드","지원·자문"],
      ["attribution","성과 귀속","조직 전체 수치와 내가 책임진 범위, 측정 기간과 산정식"],
      ["variants","지원처별 문구","공고의 요구 표현, 이에 맞춘 한 줄과 상세 버전, 삭제한 민감 정보"]
    ],
    headings: { more: "이력서 문구", deep: "성과와 증빙", expert: "직무별 기여" },
    workflow: [
      "지원용 경력 카드", "organization period summary detail-scale proof expert-attribution",
      "지원 직무와 맞닿는 결과와 내가 담당한 범위가 한 문장에 보이나요?",
      "portfolio summary:impact proof:work"
    ]
  }),

  define("company", "기업 포트폴리오 정리", "취업·경력", "building-2", "#31796B", [
    url("site", "기업 홈페이지"),
    text("industry", "산업과 고객", "주요 시장과 고객층"),
    long("products", "사업과 제품 구성", "주력 제품, 서비스, 매출 비중"),
    long("projects", "대표 프로젝트", "고객사, 수행 내용, 성과"),
    long("fit", "지원 관점", "경쟁사와의 차이와 내 경험의 접점"),
    select("status", "지원 상태", ["관심","조사 중","지원 준비","지원 완료","면접","보류","종료"])
  ], {
    deep: [
      detail("segment","수익 구조","사업 부문별 고객과 수익원"),
      note("peers","경쟁사 비교","같은 시점과 지표로 본 상대적 강점·약점"),
      detail("source","판단 근거와 기준일","공시 제목, 쪽수, 회계연도")
    ],
    expert: [
      ["position","가치사슬 위치","원천 기술","공급","생산","유통","서비스","플랫폼","복합"],
      ["driver","사업 동인과 민감도","가격·물량·비용의 변동이 어느 사업부 지표로 이어지는지"],
      ["counter","가설 반박 자료","회사 설명과 다른 외부 지표, 다음 공시나 인터뷰에서 확인할 점"]
    ],
    headings: { more: "지원 계획", deep: "경쟁력 분석", expert: "사업 가설" },
    workflow: [
      "기업 가설 검증", "industry products detail-peers fit expert-counter",
      "경쟁사 대비 우위를 뒤집을 자료는 무엇이고 언제 확인했나요?",
      "job projects:tasks fit:match"
    ]
  }),

  define("job", "취업 직무 조사", "취업·경력", "clipboard-list", "#92538C", [
    url("posting", "채용 공고"),
    date("deadline", "지원 마감일"),
    long("tasks", "주요 업무", "하는 일과 평가 지표"),
    long("requirements", "필수·우대 역량", "기술, 경험, 자격 요건"),
    long("match", "연결할 경험", "역량별로 제시할 프로젝트와 성과"),
    long("gaps", "준비 과제", "부족한 역량과 면접 예상 질문")
  ], {
    deep: [
      detail("output","기대 산출물","공고에서 실제로 책임지는 결과물"),
      note("match","역량 대응표","요건 → 경험 → 증빙 → 부족한 점"),
      detail("screen","전형별 준비","면접·과제 형식과 확인할 질문")
    ],
    expert: [
      ["gap","가장 큰 격차","도메인 이해","실무 경험","기술","협업·소통","증빙","없음"],
      ["trial","모의 실무 과제","실제 입력 자료, 제한 시간, 제출물과 평가 기준"],
      ["questions","현직자 검증 질문","공고에서 추정한 일과 실제 책임 범위·성과 지표의 차이"]
    ],
    headings: { more: "지원 준비", deep: "역량 비교", expert: "실무 검증" },
    workflow: [
      "지원 준비표", "deadline tasks requirements match detail-match gaps expert-trial",
      "가장 중요한 역량마다 결과물과 면접 사례가 하나씩 있나요?",
      "portfolio tasks:problem match:action"
    ]
  }),

  define("restaurant", "맛집 기록", "취향·생활", "utensils", "#C05736", [
    text("area", "위치", "동네, 가까운 역"),
    url("map", "지도 링크"),
    text("menu", "추천 메뉴", "메뉴 이름과 주문 조합"),
    number("price", "인당 가격(원)"),
    long("tips", "방문 메모", "맛, 대기 시간, 예약 팁"),
    select("status", "방문 상태", ["가 보고 싶음","예약함","방문함","재방문 예정","재방문 의사 없음"])
  ], {
    deep: [
      detail("queue","대기·예약 조건","요일, 입장 시각, 대기 시간"),
      detail("order","주문 조합","인원, 메뉴별 양과 추천 조합"),
      note("limits","방문 제약","휴무, 좌석, 접근성, 매장에 확인할 재료")
    ],
    expert: [
      ["occasion","어울리는 자리","혼밥","둘이서","모임","가족 식사","업무 식사"],
      ["order","인원별 주문 설계","인원·양·추가 주문 시점, 실제 총액과 남긴 메뉴"],
      ["quality","재방문 비교","방문 시간·혼잡도·메뉴별 편차, 다시 주문할 조건"]
    ],
    headings: { more: "방문 기록", deep: "예약과 주문", expert: "모임과 재방문" },
    workflow: [
      "방문·주문표", "area menu price detail-queue detail-limits expert-order",
      "인원에 맞는 주문량과 대기 마감, 식사 제약을 확인했나요?",
      "destination area:highlight tips:notes map:map"
    ]
  }),

  define("activity", "놀거리 리스트", "취향·생활", "ticket", "#BA4B7B", [
    text("venue", "장소와 일정", "공연장, 운영 기간, 소요 시간"),
    url("booking", "예매 링크"),
    number("cost", "인당 비용(원)", "20000"),
    date("planned", "예정일"),
    long("notes", "준비물과 후기", "동행인, 준비할 것, 기억에 남은 순간"),
    select("status", "진행 상태", ["관심","일정 조율","예약 완료","다녀옴","보류"])
  ], {
    deep: [
      count("duration","예상 체류(분)"),
      detail("party","참여 조건","최소 인원, 연령·장비 조건"),
      detail("fallback","취소와 대안","취소 마감, 날씨에 따른 대체 활동")
    ],
    expert: [
      ["pace","활동 강도","휴식형","가벼움","보통","집중형","체력 소모 큼"],
      ["sequence","이동 포함 시간표","집결 → 준비 → 활동 → 정리 → 귀가, 지연 시 생략할 구간"],
      ["fit","일행별 적합성","접근성·장비·체력 차이, 중간 합류나 대기 장소"]
    ],
    headings: { more: "일정과 후기", deep: "참여 조건", expert: "시간과 동행" },
    workflow: [
      "예매·참여표", "planned venue cost detail-duration detail-party expert-sequence",
      "입장 마감과 이동 시간을 포함해 모두 참여할 수 있나요?",
      "trip-plan venue:destination notes:alternative booking:bookings"
    ]
  }),

  define("taste", "취향 리스트", "취향·생활", "heart", "#C54865", [
    text("category", "분야", "음악, 영화, 디자인, 음식"),
    select("preference", "선호도", ["아주 좋아함","좋아함","보통","아쉬움","맞지 않음"]),
    long("reason", "취향을 가른 요소", "특히 좋았거나 피하고 싶은 부분"),
    text("similar", "비슷한 대상", "다음에 찾아볼 작품이나 제품")
  ], {
    deep: [
      detail("axis","취향의 축","예: 산미, 밀도, 재질감"),
      detail("contrast","비교 기준점","좋았던 사례와 아쉬웠던 사례"),
      note("exception","취향이 뒤집힌 조건","계절, 장소, 조합에 따라 달라진 판단")
    ],
    expert: [
      ["repeat","선호의 일관성","첫인상","반복 확인","환경 의존","선호 변화"],
      ["isolate","요소 분리 비교","한 요소만 달라지는 두 대상을 비교한 결과, 예상과 달랐던 점"],
      ["predict","다음 선택 규칙","다음 후보의 예상 선호와 실제 경험, 예외를 반영해 수정한 조건"]
    ],
    headings: { more: "비슷한 취향", deep: "비교 기준", expert: "선택 규칙" },
    workflow: [
      "선호 비교표", "reason similar detail-contrast detail-exception expert-predict",
      "하나의 조건만 바꿔도 선호가 유지될까요?",
      "decision similar:options reason:reason"
    ]
  }),

  define("place", "장소 리스트", "취향·생활", "map-pin", "#31825C", [
    text("address", "지역과 주소", "동네, 도로명, 건물명"),
    url("map", "지도 링크"),
    text("purpose", "방문 목적", "산책, 작업, 사진 촬영"),
    text("timing", "가기 좋은 때", "계절, 시간대, 휴무일"),
    long("tips", "현장 메모", "교통편, 혼잡도, 편의 시설"),
    select("status", "방문 상태", ["관심","방문 예정","방문함","다시 갈 곳"])
  ], {
    deep: [
      detail("access","도착 경로","가까운 출구, 실제 입구, 도보 시간"),
      detail("facility","이용 환경","좌석, 전원, 소음, 접근성"),
      detail("verified","최근 확인 근거","방문일 또는 운영 공지 기준일")
    ],
    expert: [
      ["access","접근 조건","자유 출입","예약 필요","시간 제한","동행 필요","확인 필요"],
      ["arrival","마지막 구간 안내","실제 출입구, 층·계단·경사, 길을 잘못 들기 쉬운 분기점"],
      ["window","시간대별 환경","요일과 시각별 빛·소음·좌석, 목적에 가장 적합했던 자리"]
    ],
    headings: { more: "방문 기록", deep: "경로와 시설", expert: "접근과 환경" },
    workflow: [
      "현장 접근표", "address timing detail-access detail-facility expert-arrival",
      "마지막 정류장부터 실제 입구까지 접근 경로를 확인했나요?",
      "destination address:highlight map:map tips:notes"
    ]
  }),

  define("perfume", "향수 기록", "취향·생활", "spray-can", "#9061A8", [
    text("brand", "브랜드와 농도", "브랜드명, 오 드 퍼퓸 등"),
    text("opening", "첫 향", "뿌린 직후의 인상"),
    text("heart", "중간 향", "피부에서 펼쳐지는 향"),
    text("base", "잔향", "시간이 지난 뒤 남는 향"),
    number("hours", "지속 시간(시간)"),
    long("wear", "착향 메모", "확산력, 어울리는 계절과 분위기"),
    select("status", "경험 단계", ["관심","시향","착향","구매 후보","소장","다 사용함"])
  ], {
    deep: [
      detail("condition","시향 조건","기온·습도, 피부 또는 시향지, 분사 횟수"),
      detail("projection","확산과 밀착","주변에 퍼지는 거리와 가까워지는 시점"),
      note("accord","향조 비교","주된 어코드와 비슷한 향의 차이")
    ],
    expert: [
      ["medium","시향 매체","시향지","피부","옷감","공간"],
      ["timeline","경과 시간별 변화","분사량과 부위, 직후·30분·3시간의 지배 향과 전환 시점"],
      ["blind","가림 비교","이름을 가린 두 향의 구분 단서, 착향 후 선호가 바뀐 이유"]
    ],
    headings: { more: "착향 후기", deep: "발향과 향조", expert: "시향 비교" },
    workflow: [
      "시향 비교표", "opening heart base hours detail-condition expert-blind",
      "착향량과 시향 환경을 맞추고 이름을 가려도 구별할 수 있나요?",
      "taste wear:reason detail-accord:detail-exception"
    ]
  }),

  define("recipe", "요리 레시피", "취향·생활", "chef-hat", "#BD7426", [
    number("servings", "분량(인분)", "2"),
    number("minutes", "조리 시간(분)", "25"),
    long("ingredients", "재료와 계량", "주재료와 양념을 분량과 함께"),
    long("steps", "조리 순서", "손질부터 완성까지 불 세기와 시간을 적어 두세요."),
    long("changes", "다음에 바꿀 점", "간 조절, 대체 재료, 실패 원인"),
    url("source", "원본 레시피"),
    select("stage", "조리 단계", ["만들어 볼 요리","첫 시도","조정 중","레시피 확정"])
  ], {
    deep: [
      detail("yield","완성 수율","완성 중량과 1회 제공량"),
      detail("equipment","도구와 열원","팬 크기, 오븐 모드, 사용한 화력"),
      note("endpoint","공정별 판정 기준","단계별 시간, 농도, 색과 질감 변화")
    ],
    expert: [
      ["batch","조리 목적","즉시 제공","미리 준비","대량 조리","배합 실험"],
      ["ratio","배합비와 환산","기준 재료 중량 대비 비율, 분량을 바꿔도 비례하지 않은 재료와 공정"],
      ["trial","회차별 보정","변수 한 가지와 실제 투입량, 질감·향·수율의 변화, 다음 목표값"]
    ],
    headings: { more: "조리 순서", deep: "조리 기준", expert: "배합과 보정" },
    workflow: [
      "분량 환산표", "servings minutes ingredients steps detail-endpoint expert-trial",
      "양을 바꿀 때 계량과 별개로 익힘 기준과 팬 크기도 확인했나요?",
      "home-inventory detail-equipment:item"
    ]
  }),
];

const extended = [
  define("destination", "여행지", "여행", "map-pin", "#2B9B88", [
    status("방문 상태", ["가고 싶음","계획 중","예약 완료","다녀옴","재방문"]),
    text("highlight", "기억할 점", "이곳에 가고 싶은 이유"),
    text("route", "이동 방법", "가까운 역, 도보 경로"),
    text("hours", "운영·휴무", "마지막 입장 시각, 휴무일"),
    url("map", "지도 링크"),
    long("notes", "방문 팁", "예약, 비용, 짐 보관, 접근성")
  ], {
    deep: [
      detail("access","동선의 기준점","실제 입구, 숙소부터 편도 시간, 환승"),
      detail("booking","예약과 입장 조건","예약 개시일, 시간대, 취소 기한"),
      note("alternative","현지 대안","혼잡·악천후·휴무 시 대체 장소와 이동 시간")
    ],
    expert: [
      ["base","일정에서의 역할","숙박 거점","당일 방문","환승 경유","예비 후보"],
      ["radius","거점별 이동권","출발 거점, 편도 이동과 배차 간격, 함께 묶을 인접 장소"],
      ["exit","철수 기준","마지막 귀환편, 입장 마감 역산, 지연 시 포기할 지점"]
    ],
    headings: { more: "이용 안내", deep: "방문 준비", expert: "동선 점검" },
    workflow: [
      "방문 계획표", "highlight hours route detail-booking detail-alternative expert-exit",
      "마지막 입장과 돌아오는 교통편 중 어느 쪽이 더 이른 제약인가요?",
      "trip-plan route:route detail-booking:bookings detail-alternative:alternative"
    ]
  }),

  define("daily-log", "하루 한 줄 일지", "기본", "sticky-note", "#D79220", [
    today("day", "기록일"),
    text("moment", "오늘의 한 장면", "퇴근길에 처음으로 강을 따라 걸었다"),
    text("next", "내일 이어갈 일", "다시 시작할 지점이나 남은 한 가지")
  ], {
    deep: [
      choice("energy","체감 에너지","낮음","보통","높음"),
      detail("factor","영향을 준 조건","집중을 돕거나 깨뜨린 사건"),
      detail("experiment","내일의 작은 실험","한 가지만 바꿔 본다면?")
    ],
    expert: [
      ["pattern","하루의 흐름","몰입","회복","전환","반복","예상 밖 변수"],
      ["budget","시간과 에너지 대조","계획 대비 실제 소요, 집중이 돌아온 조건과 소모가 컸던 순간"],
      ["feedback","어제의 실험 결과","예상했던 변화와 실제 관찰, 유지·중단할 습관 하나"]
    ],
    headings: { deep: "오늘의 컨디션", expert: "하루 돌아보기" },
    workflow: [
      "하루 회고", "moment detail-factor expert-feedback next detail-experiment",
      "내일 한 가지 조건을 바꾼다면 결과를 무엇으로 판단할까요?",
      "decision next:question detail-experiment:options"
    ]
  }),

  define("decision", "의사결정 기록", "업무", "file-pen", "#386D9D", [
    text("question", "결정할 문제", "첫 공개 범위를 어디까지로 할까?"),
    today("decided", "결정일"),
    long("options", "대안과 비교 기준", "각 선택지의 비용, 일정, 포기하는 점"),
    text("choice", "최종 선택", "이번에는 기존 회원에게만 공개"),
    long("reason", "선택 근거", "결정에 가장 큰 영향을 준 사실과 가정"),
    text("trigger", "다시 검토할 조건", "어떤 가정이 달라지면 결정을 바꿀까요?")
  ], {
    review: true,
    promptKey: "question",
    deep: [
      detail("threshold","선택 문턱","양보할 수 없는 제약이나 최소 기준"),
      note("assumption","핵심 가정과 반증","틀리면 결정을 바꿀 가정과 확인 방법"),
      detail("owner","검토 책임","담당자와 재검토 시점")
    ],
    expert: [
      ["reversibility","되돌릴 수 있는 정도","즉시 복원","비용 발생","부분 복원","사실상 불가"],
      ["forecast","사전 예측","결정 시점의 예상 결과·확신 정도, 관찰 기간과 비교안"],
      ["postmortem","결과와 판단 분리","결과를 알고 난 뒤에도 유효한 근거, 운이나 외부 요인의 영향"]
    ],
    headings: { more: "결정과 근거", deep: "가정 검토", expert: "결과 평가" },
    workflow: [
      "판단 검증표", "question options choice reason detail-assumption trigger expert-forecast",
      "결정을 번복할 수치나 사건을 결과가 나오기 전에 정했나요?",
      "research question:question detail-assumption:gaps"
    ]
  }),

  define("project-meeting", "프로젝트 회의록", "업무", "clipboard-list", "#31796B", [
    today("held", "회의일"),
    text("project", "프로젝트와 회차", "전시 개편 3차 실무 회의"),
    text("participants", "참석자", "참석한 팀과 담당자"),
    long("agenda", "안건과 쟁점", "의견이 갈린 부분과 각 의견의 근거"),
    long("decisions", "합의 사항", "확정한 범위와 보류한 안건"),
    long("actions", "후속 작업", "작업별 담당자, 기한, 전달할 결과물")
  ], {
    deep: [
      detail("authority","의사결정권자","승인자와 협의가 필요한 사람"),
      note("owners","실행 책임표","작업별 담당자, 기한, 완료 증거"),
      detail("blocked","미결 쟁점","다음 회의 전 필요한 결론이나 의존성")
    ],
    expert: [
      ["outcome","회의 결론","결정","조건부 승인","추가 조사","이견 유지","공유 완료"],
      ["dependencies","선행 조건과 인계","담당자별 입력물 → 산출물 → 다음 수신자, 막힌 의존 관계"],
      ["acceptance","종결 확인","완료로 인정할 증거, 확인 담당자, 재논의할 기준과 기한"]
    ],
    headings: { more: "논의와 합의", deep: "역할과 쟁점", expert: "후속 점검" },
    workflow: [
      "결정·인계표", "agenda decisions actions detail-owners detail-blocked expert-acceptance",
      "각 합의에 책임자와 기한, 완료 확인자가 있나요?",
      "handover decisions:process actions:pending"
    ]
  }),

  define("consulting", "컨설팅 미팅 기록", "업무", "briefcase", "#536290", [
    text("client", "의뢰 기관과 부서", "시립미술관 교육팀"),
    long("request", "의뢰 배경과 목표", "현재 겪는 문제와 기대하는 변화"),
    long("scope", "합의한 업무 범위", "이번 과업에 포함하는 일과 제외하는 일"),
    long("materials", "요청 자료", "자료명, 제공 담당자, 전달 예정일"),
    text("deliverable", "납품물과 완료 기준", "인터뷰 요약본 1부, 담당 부서 검토 완료"),
    date("follow-up", "다음 미팅일")
  ], {
    deep: [
      detail("baseline","현황 기준선","핵심 지표와 현재 수준"),
      note("exclusions","제외 범위와 전제","이번 범위 밖의 요청과 고객 측 선행 조건"),
      detail("acceptance","승인 절차","검수 담당자, 기준, 재검수 방법")
    ],
    expert: [
      ["stage","의뢰 단계","진단","가설 검증","제안","실행 지원","성과 검토"],
      ["stakeholder","이해관계자 지도","결정자·실행자·영향받는 집단별 목표, 충돌 지점과 합의 방식"],
      ["impact","효과 추적","납품 후 비교할 지표와 측정 시점, 외부 영향과 기여분 구분"]
    ],
    headings: { more: "납품과 일정", deep: "범위와 승인", expert: "효과 추적" },
    workflow: [
      "범위 합의서", "request scope detail-exclusions deliverable follow-up expert-impact",
      "납품 이후 효과를 어느 기준선과 비교하고 누가 승인하나요?",
      "project-meeting scope:agenda deliverable:actions follow-up:held"
    ]
  }),

  define("incident", "서비스 장애 기록", "업무", "circle-x", "#C45052", [
    today("detected", "발견일"),
    status("대응 상태", ["확인 중","복구 중","경과 관찰","종료"]),
    long("impact", "영향 범위", "어떤 기능에서 누가 어떤 불편을 겪었나요?"),
    long("timeline", "시간대별 경과", "최초 징후, 신고, 조치, 정상화 시각"),
    long("cause", "원인과 근거", "확인된 사실과 아직 검증하지 못한 가설"),
    long("verification", "복구 확인", "다시 수행한 작업과 정상으로 돌아온 지표")
  ], {
    deep: [
      choice("severity","영향 수준","전체 중단","일부 중단","성능 저하","영향 없음"),
      count("downtime","영향 지속(분)"),
      note("prevention","재발 방지 계획","탐지 공백, 조치 담당자, 완료 기한과 검증 시나리오")
    ],
    expert: [
      ["detection","최초 탐지 경로","자동 경보","사용자 제보","내부 발견","외부 사업자"],
      ["timeline","대응 시간 분해","발생 → 탐지 → 인지 → 완화 → 복구 시각과 근거 로그"],
      ["guard","재발 방지 검증","동일 조건의 재현 결과, 새 경보가 잡아낸 신호와 잔여 위험"]
    ],
    headings: { more: "경과와 복구", deep: "영향과 예방", expert: "대응 평가" },
    workflow: [
      "장애 회고", "impact timeline detail-downtime cause verification expert-guard",
      "동일 장애를 재현했을 때 예방 장치가 탐지하거나 차단하나요?",
      "handover verification:process detail-prevention:pending"
    ]
  }),

  define("handover", "업무 인수인계", "업무", "archive", "#657483", [
    text("role", "담당 업무와 인수자", "월간 소식지 발행 · 편집팀"),
    text("schedule", "반복 일정", "매월 마지막 수요일 원고 마감"),
    long("process", "작업 순서", "시작 조건, 검토 요청처, 완료 확인 방법"),
    text("location", "공용 자료 위치", "공유 폴더 경로와 최신 파일명"),
    long("pending", "진행 중인 일", "마지막으로 처리한 부분과 남은 기한")
  ], {
    deep: [
      detail("access","접근 권한 신청","필요한 역할과 승인 경로, 비밀번호 제외"),
      note("exceptions","예외 처리","중단 기준, 복구 경로, 문의할 담당자"),
      detail("signoff","인수 확인","인수자가 직접 재현할 작업과 확인자")
    ],
    expert: [
      ["status","독립 수행 상태","참관","공동 수행","단독 시연","인수 완료"],
      ["fallback","부재 시 대체 절차","대체 담당자와 위임 범위, 중단 기준과 연락 순서"],
      ["drill","인수 리허설","정상·예외 상황별 독립 수행 결과, 인계자가 개입한 지점과 문서 수정"]
    ],
    headings: { more: "자료와 현황", deep: "인수 절차", expert: "실무 점검" },
    workflow: [
      "독립 수행 점검", "role location process detail-exceptions pending expert-drill",
      "인수자가 문서만으로 예외 상황까지 처리할 수 있었나요?",
      "project-meeting pending:agenda detail-exceptions:actions"
    ]
  }),

  define("design-critique", "디자인 크리틱", "창작", "search", "#92538C", [
    text("version", "시안과 버전", "모바일 예매 화면 2안"),
    url("link", "시안 링크"),
    text("intent", "디자인 의도", "날짜와 잔여 좌석을 한눈에 비교"),
    long("feedback", "구체적인 피드백", "화면의 어느 요소가 어떻게 읽혔나요?"),
    long("revision", "수정 방향과 이유", "반영할 의견과 기존 구성을 유지할 부분"),
    text("check", "다음 검토 기준", "변경 전후에 비교할 사용자 행동")
  ], {
    deep: [
      detail("scenario","검토 과업","사용자·기기·달성하려는 목표"),
      note("evidence","관찰과 가설","관찰한 행동과 원인 추정을 구분"),
      detail("metric","검증 지표","과업 성공률, 오류 수, 비교 기준")
    ],
    expert: [
      ["priority","개선 우선도","진행 불가","오류 유발","비효율","미세 조정"],
      ["accessibility","접근성 검토","키보드 순서, 확대·좁은 화면·색상 비의존 상태에서 관찰한 문제"],
      ["retest","수정 전후 비교","같은 과업의 성공 여부·시간·오류, 새로 생긴 불편과 남은 의문"]
    ],
    headings: { more: "수정 방향", deep: "검증 기준", expert: "개선 평가" },
    workflow: [
      "사용성 재검사", "intent detail-scenario feedback revision check expert-retest",
      "같은 과업을 같은 조건으로 다시 수행해 개선 여부를 비교했나요?",
      "field-observation intent:focus feedback:facts check:question"
    ]
  }),

  define("field-observation", "현장 관찰 일지", "집필·연구", "map-pin", "#187D81", [
    today("day", "관찰일"),
    text("setting", "장소와 시간대", "도서관 정문 앞, 오후 2시부터 30분간"),
    text("focus", "관찰 대상", "처음 방문한 이용자의 이동 경로"),
    long("facts", "보고 들은 사실", "행동 순서, 실제 발화, 반복 횟수"),
    long("interpretation", "해석과 다른 가능성", "같은 행동을 달리 설명할 수 있는 맥락"),
    text("question", "다음 관찰 질문", "안내판 위치가 다른 입구에서는 어떤가요?")
  ], {
    deep: [
      detail("sampling","표집 방식","관찰 구간, 간격, 횟수"),
      detail("conditions","관찰 조건","환경, 도구, 관찰자의 위치"),
      note("bias","관찰자 효과","기록에서 빠진 상황과 대조 관찰 방법")
    ],
    expert: [
      ["position","관찰자 위치","비참여","부분 참여","참여","간접 관찰"],
      ["coding","부호화 기준","관찰 단위별 코드 정의, 포함·제외 사례와 애매한 경계"],
      ["agreement","해석 일치도","다른 관찰자의 판정과 일치하지 않은 구간, 합의 과정과 예외 사례"]
    ],
    headings: { more: "관찰과 해석", deep: "관찰 방법", expert: "해석 검증" },
    workflow: [
      "관찰 근거표", "setting focus facts interpretation detail-bias question expert-agreement",
      "다른 관찰자가 같은 장면을 보면 무엇에 동의하지 않을까요?",
      "research facts:findings interpretation:gaps question:question"
    ]
  }),

  define("interview", "구술 인터뷰 기록", "집필·연구", "notebook-pen", "#995B38", [
    today("day", "인터뷰일"),
    text("speaker", "구술자와 배경", "참여자 코드, 당시 맡았던 역할"),
    text("topic", "핵심 질문", "시장이 이전하던 날을 어떻게 기억하시나요?"),
    long("quotes", "주요 발언", "녹음 시각과 구술자의 표현 그대로"),
    text("usage", "합의한 인용 범위", "공개 가능한 부분과 익명 표기 방식"),
    long("gaps", "추가 확인할 내용", "다른 증언과 엇갈리는 시기나 장소")
  ], {
    deep: [
      detail("locator","녹취 위치","녹음 파일과 타임코드"),
      choice("identity","표기 합의","미확인","실명","가명","익명","인용 불가"),
      note("check","전사 검토","불명확한 발화와 당사자 확인 사항")
    ],
    expert: [
      ["consent","공개 검토 단계","검토 전","검토 요청","수정 요청","확인 완료","사용 철회"],
      ["prompt","질문의 영향","유도 가능성이 있던 질문과 전후 맥락, 대안 질문"],
      ["redaction","비식별 검토","간접 식별 단서, 삭제·대체한 구간과 인용 승인본 위치"]
    ],
    headings: { more: "발언과 인용", deep: "녹취와 전사", expert: "공개 검토" },
    workflow: [
      "인용 전 점검", "topic quotes detail-locator usage detail-identity expert-redaction",
      "직접 인용과 식별 정보 각각에 대해 공개 동의를 확인했나요?",
      "research topic:question gaps:gaps"
    ]
  }),

  define("performance-practice", "공연 연습 일지", "창작", "ticket", "#BA4B7B", [
    today("day", "연습일"),
    text("section", "작품과 구간", "2막 첫 장면 또는 32~48마디"),
    text("focus", "연습 과제", "반주가 멈춘 뒤 첫 대사의 타이밍"),
    number("minutes", "연습 시간(분)"),
    long("takes", "시도별 차이", "속도나 호흡을 바꿨을 때 달라진 부분"),
    text("cue", "다시 시작할 단서", "상대 배우가 창문을 닫는 소리")
  ], {
    review: true,
    promptKey: "focus",
    deep: [
      detail("section","구간 좌표","마디, 대사, 동작 번호"),
      count("tempo","연습 템포(BPM)"),
      note("criterion","통과 기준","성공 횟수, 녹음 비교, 다음 난도로 넘어갈 조건")
    ],
    expert: [
      ["focus","훈련 초점","정확도","표현","지구력","합주","무대 적응"],
      ["ladder","난도별 성공 기록","시작 조건, 시도 수 대비 성공 횟수, 난도를 올리거나 낮춘 기준"],
      ["retention","지연 재현","다음 날 준비 없이 시도한 결과, 다른 구간에 적용했을 때의 변화"]
    ],
    headings: { more: "연습 기록", deep: "구간 연습", expert: "숙련도 점검" },
    workflow: [
      "구간 훈련표", "section focus minutes detail-tempo takes detail-criterion expert-retention",
      "다음 날 준비 연습 없이도 같은 구간을 재현할 수 있나요?",
      "daily-log focus:moment cue:next"
    ]
  }),

  define("shoot", "사진 촬영 기록", "창작", "map-pin", "#596BA7", [
    today("day", "촬영일"),
    text("scene", "장소와 빛", "오후 네 시, 서향 창가의 역광"),
    text("settings", "장비와 촬영 설정", "렌즈, 조리개, 셔터 속도, 감도"),
    text("frames", "선별한 컷", "원본 폴더와 파일 번호"),
    long("comparison", "컷별 비교", "구도나 노출에 따라 달라진 분위기")
  ], {
    deep: [
      detail("lens","렌즈와 초점","초점 거리, 조리개, 초점 위치"),
      detail("light","광원 배치","광원 방향과 거리, 색온도"),
      note("post","보정 기록","원본 컷 번호, 현상 설정과 출력본 차이")
    ],
    expert: [
      ["purpose","납품 용도","개인 작업","인쇄","전시","온라인","의뢰 납품"],
      ["exposure","노출 선택의 근거","지키려 한 밝기 영역, 흔들림·노이즈·심도 사이의 선택"],
      ["output","출력물 검수","색 공간·해상도·크롭 비율, 매체별 교정과 최종 파일 위치"]
    ],
    headings: { more: "사진 선별", deep: "촬영과 보정", expert: "출력 검수" },
    workflow: [
      "셀렉트 기준표", "scene settings frames comparison detail-light expert-output",
      "최종 출력 크기에서도 선택한 컷의 초점과 색이 의도와 맞나요?",
      "design-critique comparison:feedback frames:version"
    ]
  }),

  define("maintenance", "장비 점검·수리 이력", "취향·생활", "clipboard-list", "#227F72", [
    text("item", "장비와 모델명", "작업실 프린터 2호기, 모델 번호"),
    today("day", "점검일"),
    long("symptoms", "증상과 발생 조건", "양면 인쇄 때만 두 번째 용지가 걸림"),
    long("work", "작업 내역", "점검한 부분, 교체 부품과 규격"),
    text("result", "작업 후 상태", "같은 조건에서 다시 확인한 결과"),
    date("next", "다음 점검일")
  ], {
    deep: [
      detail("serial","자산 식별자","장비 번호와 부품 규격"),
      detail("measurement","전후 측정값","동일한 조건과 단위로 기록"),
      note("parts","부품·비용 이력","교체 부품 번호, 비용과 보증 범위")
    ],
    expert: [
      ["action","정비 구분","예방","진단","수리","교체","경과 관찰"],
      ["diagnosis","고장 원인 분리","가설별 확인 방법과 관측값, 배제한 부품과 남은 의심 지점"],
      ["acceptance","인수 시험","동일 조건의 반복 횟수·허용 범위, 재발 여부와 추적 기록"]
    ],
    headings: { more: "정비 내역", deep: "부품과 비용", expert: "원인과 검증" },
    workflow: [
      "정비 인수표", "item symptoms work detail-measurement result next expert-acceptance",
      "고장이 발생했던 조건으로 다시 시험하고 전후 측정값을 비교했나요?",
      "home-inventory item:item day:checked"
    ]
  }),

  define("trip-plan", "여행 일정 계획", "취향·생활", "map-pin", "#31825C", [
    text("destination", "여행지와 일행", "강릉과 속초, 친구 세 명"),
    date("departure", "출발일"),
    date("return", "귀가일"),
    long("route", "날짜별 동선", "출발지, 이동 수단과 소요 시간, 숙박지"),
    long("bookings", "예약 내역", "교통편과 숙소별 확정 여부, 취소 기한"),
    long("alternative", "대체 일정", "비가 오거나 이동이 늦어질 때 가능한 코스")
  ], {
    deep: [
      detail("zone","현지 시각 기준","출발지·도착지 시간대와 날짜 변경"),
      note("transit","이동 구간표","출발 → 도착, 환승 여유, 마지막 교통편"),
      detail("budget","예산과 정산","통화별 예상액·실제액, 환율 기준일")
    ],
    expert: [
      ["buffer","환승 여유","충분","빠듯함","대체편 필요","미확인"],
      ["deadline","예약 마감 역산","현지 기준 취소·변경 시한, 이동 준비 시간, 책임자와 증빙 위치"],
      ["balance","통화별 정산 근거","결제자·참여자, 원화 환산 기준과 수수료, 남은 송금액"]
    ],
    headings: { more: "동선과 예약", deep: "이동과 예산", expert: "출발 점검" },
    workflow: [
      "일정 검토표", "destination departure return detail-transit bookings alternative expert-deadline",
      "마지막 환승과 예약 마감 중 하나를 놓치면 어느 구간을 바꿔야 하나요?",
      "destination route:notes alternative:detail-alternative"
    ]
  }),

  define("home-inventory", "집안 물품 목록", "취향·생활", "archive", "#A16624", [
    text("item", "품목과 규격", "여름 이불, 퀸 사이즈"),
    text("location", "보관 위치", "안방 붙박이장 왼쪽 위 두 번째 상자"),
    number("quantity", "보유 수량", "3"),
    text("condition", "상태와 구성품", "파우치 포함, 지퍼 손잡이 분실"),
    today("checked", "수량 확인일")
  ], {
    deep: [
      detail("sku","제품 식별자","모델 번호와 구매처"),
      count("minimum","최소 보유량"),
      detail("expiry","재고 순환","사용 기한과 먼저 쓸 재고")
    ],
    expert: [
      ["basis","재고 관리 단위","낱개","묶음","중량","용량","세트"],
      ["rate","소진 속도","최근 두 실사 사이의 입고·사용량, 예상 소진일과 조달 기간"],
      ["substitute","대체와 호환","대체 가능한 규격, 함께 필요한 부속품과 호환 확인 결과"]
    ],
    headings: { more: "물품 상태", deep: "재고 관리", expert: "소진과 대체" },
    workflow: [
      "재고 보충표", "item location quantity detail-minimum detail-expiry expert-rate",
      "다음 보충일 전까지 쓸 양과 대체 가능한 물품을 확인했나요?",
      "maintenance item:item condition:symptoms"
    ]
  }),

  define("loan", "물건 대여·반납 기록", "취향·생활", "bookmark", "#287BA6", [
    select("direction", "대여 구분", ["빌린 물건","빌려준 물건"]),
    text("item", "물건과 구성품", "빔 프로젝터 본체, 리모컨, 전원선"),
    text("party", "상대방 또는 대여처", "동네 공유센터"),
    today("start", "대여일"),
    date("due", "반납 예정일"),
    date("returned", "실제 반납일")
  ], {
    deep: [
      detail("condition","인도 시 상태","구성품별 수량, 기존 손상, 사진 위치"),
      detail("terms","반납 조건","장소·방식·연장 합의"),
      note("check","회수 점검","반납 후 누락·손상 여부와 확인 기록")
    ],
    expert: [
      ["settled","정산 상태","해당 없음","보증금 보관","일부 정산","정산 완료","확인 필요"],
      ["proof","인수인계 증빙","전달 시각과 방식, 구성품별 확인 기록 및 수령 증빙 위치"],
      ["difference","반납 차이 처리","대여 전후 상태 차이, 합의한 조치와 완료 확인"]
    ],
    headings: { more: "대여 기간", deep: "반납 조건", expert: "회수와 정산" },
    workflow: [
      "반납 대조표", "item start due returned detail-condition detail-check expert-difference",
      "반납 시 구성품과 상태 차이를 양쪽 모두 확인했나요?",
      "home-inventory item:item returned:checked"
    ]
  }),

  define("garden", "식물 재배 일지", "취향·생활", "heart", "#43845E", [
    text("plant", "식물과 화분", "바질, 창가 3번 화분"),
    today("day", "관찰일"),
    text("conditions", "재배 환경", "햇빛이 드는 시간과 흙 표면 상태"),
    long("growth", "지난 기록과 달라진 점", "새잎 수, 줄기 길이, 잎 색깔의 변화"),
    long("care", "돌본 내용", "물을 준 양, 분갈이 날짜, 옮긴 위치")
  ], {
    deep: [
      detail("medium","배지와 배수","배합, 화분 크기, 배수 상태"),
      detail("watering","관수 기록","직전 흙 상태와 급수량"),
      note("compare","생장 비교","같은 기준점의 높이, 잎 수, 사진 위치")
    ],
    expert: [
      ["stage","생육 단계","발아","활착","영양 생장","개화","결실","휴면"],
      ["trend","환경 변화 추적","일조 시간·온습도·물 주기 중 바꾼 조건과 관찰 기간"],
      ["response","반응의 시차","새잎·절간·색 변화 시점, 비교 화분과 차이 및 다음 관찰 기준"]
    ],
    headings: { more: "돌봄 기록", deep: "물주기와 생장", expert: "환경과 반응" },
    workflow: [
      "생육 관찰표", "plant conditions growth care detail-compare expert-response",
      "환경과 돌봄을 동시에 바꾸지 않고 반응할 시간을 충분히 뒀나요?",
      "field-observation plant:focus growth:facts conditions:setting"
    ]
  }),
];

// Plan times belong to reminders. A care entry never assumes a dose was taken.
function dose(injection) {
  return define(injection?"injection":"medication",injection?"주사 기록":"복약 기록","건강",
    injection?"syringe":"pill","#AB608B",[
      text("medicine","제품명",injection?"예: 마운자로":"처방전·포장에 적힌 이름"),
      select("state","기록 구분",["실시","건너뜀","확인 필요"]),
      text("actual","실제 시각","HH:mm"),
      today("day","기록일"),text("dose","실제 사용량과 단위","직접 확인한 값만"),
      injection?text("site","주사 부위","위치와 좌우"):text("route","복용 방법","제형과 복용 상황"),
      text("scheduled","예정 시각","HH:mm")
    ],{
      deep:[detail("order","처방 출처","처방일 또는 문서 링크"),
        detail("lot","제조번호","포장에 표시된 번호"),
        note("response","이후 관찰","시작 시각, 지속 시간, 변화")],
      expert:[["source","확인 근거","직접 기록","보호자 기록","문서 확인","불확실"],
        ["context","함께 기록할 상황","같은 날의 식사·활동·다른 약"],
        ["question","상담 질문","다음 진료에서 확인할 점"]],
      headings:{more:"실시 내역",deep:"출처와 관찰",expert:"상담 준비"},
      workflow:["사용 이력 확인","medicine day state actual dose "+(injection?"site":"route")+" detail-response expert-question",
        "알림과 실제 사용 기록을 구분했나요?",
        "medical-history detail-response:symptoms expert-question:questions"]
    });
}
extended.push(
  define("workout","운동 기록","운동","dumbbell","#218772",[
    text("exercise","운동 종목","한 동작 또는 활동"),number("minutes","운동 시간(분)","45"),today("day","운동일"),
    number("sets","세트 수"),number("reps","세트당 반복"),number("kg","중량(kg)")
  ],{
    deep:[detail("split","세트별 변화","무게·횟수가 다르면 따로 기록"),count("rest","휴식(초)"),detail("effort","체감 강도","세트 전후 느낌")],
    expert:[["focus","운동 초점","근력","지구력","유연성","회복"],
      ["form","자세 점검","가동 범위와 흔들림"],["next","다음 시도","다시 확인할 동작과 조건"]],
    headings:{more:"세트 구성",deep:"부하와 휴식",expert:"동작 점검"},
    workflow:["운동량 확인","exercise day minutes sets reps kg detail-split expert-form","세트마다 같은 무게와 횟수였나요?","routine exercise:habit expert-next:note"]
  }),
  define("running","러닝 기록","운동","footprints","#16857C",[
    number("km","거리(km)","5.2"),number("minutes","이동 시간(분)","30"),number("seconds","추가 초","0~59"),
    today("day","러닝 날짜"),text("course","코스","장소 또는 코스 이름"),number("ascent","누적 상승(m)")
  ],{
    deep:[count("pulse","평균 심박수(bpm)"),count("cadence","평균 케이던스(spm)"),note("laps","구간 기록","구간별 거리와 시간")],
    expert:[["kind","러닝 유형","가벼운 달리기","장거리","인터벌","대회"],
      ["terrain","노면과 날씨","경사, 바람, 기온"],["next","다음 비교","같은 코스에서 비교할 기준"]],
    headings:{more:"날짜와 코스",deep:"구간 분석",expert:"주행 조건"},
    workflow:["러닝 페이스","day course km minutes seconds detail-laps expert-terrain","정지 시간을 제외한 이동 시간인가요?","workout course:exercise expert-next:expert-next"]
  }),
  define("medical-history","병력과 진료","건강","stethoscope","#9871AE",[
    text("event","진료·사건명","진료, 수술, 검사, 알레르기 등"),date("day","발생·진료일"),
    long("symptoms","증상과 경과","관찰한 사실과 시간순 변화"),
    text("provider","기관·진료과","진료 기관"),long("findings","진료 결과","문서에 기재된 진단과 소견"),
    date("next","다음 진료일"),long("questions","다음 질문","의료진과 확인할 내용")
  ],{
    deep:[note("tests","검사와 단위","검사일, 결과, 단위, 보고서 기준 범위"),note("allergy","알레르기·반응","대상, 시점, 반응, 확인 여부"),detail("file","근거 문서","검사 결과 또는 진료 기록 링크")],
    expert:[["source","기록 근거","본인 관찰","진료 문서","검사 보고서","가족력"],
      ["change","치료 변경","기존 기록과 달라진 점 및 날짜"],["plan","추적 계획","전달받은 일정과 확인할 사항"]],
    headings:{more:"진료 내역",deep:"검사와 근거",expert:"경과 추적"},
    workflow:["진료 준비표","event day symptoms findings next questions detail-allergy detail-tests expert-plan","관찰한 내용과 문서상의 소견을 구분했나요?","medical-history questions:questions expert-plan:symptoms"]
  }),
  dose(false),dose(true),
  define("meal","식단 기록","건강","utensils","#BC8039",[
    select("slot","식사 구분",["아침","점심","저녁","간식","기타"]),
    long("food","음식과 분량","먹은 양과 재료"),today("day","식사일"),
    number("kcal","열량(kcal)"),number("carbs","탄수화물(g)"),number("protein","단백질(g)"),number("fat","지방(g)")
  ],{
    deep:[count("fiber","식이섬유(g)"),count("sodium","나트륨(mg)"),count("water","물(ml)")],
    expert:[["basis","영양 정보 출처","제품 표시","직접 계산","추정","미확인"],
      ["context","식사 맥락","식사 시각, 허기, 포만감"],["response","식후 관찰","관찰 시각과 느낌"]],
    headings:{more:"주요 영양소",deep:"영양과 수분",expert:"섭취 맥락"},
    workflow:["식사 대조","day slot food kcal protein detail-fiber detail-sodium expert-basis","한 끼 섭취량과 포장 전체 분량을 구분했나요?","recipe food:ingredients"]
  }),
  define("routine","생활 관리","자기계발","list-checks","#44869D",[
    text("habit","관리 항목","스트레칭, 정리, 휴식"),today("day","관리일"),number("minutes","관리 시간(분)","20"),
    select("state","실행 상태",["실행 완료","일부 실행","건너뜀"]),long("note","관리 메모","실행한 내용")
  ],{
    deep:[detail("cue","시작 신호","언제, 어디서"),detail("barrier","방해 요인","실행이 어려웠던 이유"),detail("small","최소 행동","바쁜 날에도 가능한 한 단계")],
    expert:[["stage","습관 단계","시도","정착","유지","재시작"],
      ["effect","체감 변화","전후 차이"],["adjust","환경 조정","다음에 바꿔 볼 한 가지"]],
    headings:{more:"실행 결과",deep:"습관 설계",expert:"지속 전략"},
    workflow:["루틴 점검","habit day minutes state detail-barrier expert-adjust","다음에도 반복할 수 있는 최소 행동은 무엇인가요?","routine habit:habit detail-small:detail-small"]
  }),
  define("skill-goal","성장 목표","자기계발","target","#547DAD",[
    text("skill","역량","발표, 작문, 프로그래밍"),text("criterion","완료 기준","직접 보여 줄 수 있는 결과"),date("due","목표일"),
    number("baseline","시작값"),number("target","목표값"),number("current","현재값"),text("unit","지표 단위","점, 초, 편")
  ],{
    deep:[note("milestones","중간 목표","단계별 확인일과 결과물"),detail("next","다음 연습","가장 작은 연습 단위"),detail("proof","증거 링크","포트폴리오 또는 측정 자료")],
    expert:[["stage","진행 단계","탐색","훈련","적용","검증"],
      ["test","실전 검증","새 환경에서 시험할 과제"],["pivot","전략 전환","정체 기준과 대안"]],
    headings:{more:"진척 지표",deep:"연습 설계",expert:"실전 적용"},
    workflow:["목표 진척률","skill criterion due current target detail-next expert-test","같은 단위와 조건으로 측정했나요?","skill-session skill:skill detail-next:drill criterion:detail-standard"]
  }),
  define("skill-session","집중 연습","자기계발","brain","#626BAA",[
    text("skill","역량","연결할 성장 목표와 같은 이름"),text("drill","연습 과제","오늘의 한 과제"),number("minutes","집중 시간(분)","45"),
    today("day","연습일"),number("tries","시도 수"),number("hits","성공 수")
  ],{
    deep:[detail("standard","성공 기준","판정 조건"),note("feedback","교정 피드백","실패 원인과 교정한 부분"),date("detail-retry","재시도 날짜")],
    expert:[["phase","연습 방식","인출","모방","응용","실전"],
      ["prompt","복습 질문","힌트 없이 재현할 문제"],["answer","모범 풀이","핵심 단계와 판정 기준"]],
    headings:{more:"실행 지표",deep:"교정과 반복",expert:"인출 훈련"},
    workflow:["연습 성공률","skill day drill tries hits detail-feedback expert-prompt","틀린 부분을 다시 설명할 수 있나요?","skill-session skill:skill detail-feedback:detail-feedback"]
  })
);

extended.push(define("body-composition","체성분 측정","건강","scale","#167F83",[
  today("day","측정일"),number("weight","체중(kg)","68.5"),number("fatpct","체지방률(%)","18.5"),
  number("muscle","골격근량(kg)"),number("waist","허리둘레(cm)"),text("device","측정 기기","기기 이름 또는 측정 장소")
],{
  deep:[count("fat","체지방량(kg)"),count("water","체수분량(L)"),detail("conditions","측정 조건","시각, 식사 전후, 복장")],
  expert:[["basis","측정 방식","가정용 체중계","체성분 분석기","줄자","기타"],
    ["change","조건 차이","기기나 측정 조건이 달라졌나요?"],["next","다음 측정","같은 조건에서 비교할 항목"]],
  headings:{more:"신체 지표",deep:"측정 환경",expert:"비교 기준"},
  workflow:["측정 기록 비교","day weight fatpct muscle waist device detail-conditions expert-change","같은 기기와 조건에서 측정했나요?","body-composition device:device detail-conditions:detail-conditions"]
}));
const forms = [...original, ...extended];
const byId = part => Object.fromEntries(forms.map(form => [form.template.id, form[part]]));

module.exports = {
  templates: original.map(form => form.template),
  extensions: extended.map(form => form.template),
  specialties: byId("deep"),
  expert: byId("expert"),
  headings: byId("headings"),
  workflows: byId("workflow")
};
