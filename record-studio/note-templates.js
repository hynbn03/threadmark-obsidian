'use strict';

const { localDay } = require('./model');

const TEMPLATE_VARIABLES = Object.freeze([
  Object.freeze({ token: '{{date}}', label: '오늘 날짜' }),
  Object.freeze({ token: '{{prev_date}}', label: '어제 날짜' }),
  Object.freeze({ token: '{{next_date}}', label: '내일 날짜' }),
  Object.freeze({ token: '{{prev_link}}', label: '이전 날짜 링크', dailyOnly: true }),
  Object.freeze({ token: '{{next_link}}', label: '다음 날짜 링크', dailyOnly: true }),
  Object.freeze({ token: '{{weekday}}', label: '요일' }),
  Object.freeze({ token: '{{time}}', label: '현재 시각' }),
  Object.freeze({ token: '{{title}}', label: '노트 제목' }),
  Object.freeze({ token: '{{folder}}', label: '폴더명' }),
  Object.freeze({ token: '{{form}}', label: '양식 이름' }),
  Object.freeze({ token: '{{yesterday_tasks}}', label: '어제 미완료', dailyOnly: true })
]);

function parseIsoDay(str) {
  if (typeof str !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  if (!Number.isFinite(d.getTime())) return null;
  return d;
}

function shiftIsoDay(isoDay, delta) {
  const base = parseIsoDay(isoDay) || new Date();
  const offset = Math.max(-3650, Math.min(3650, Math.trunc(Number(delta) || 0)));
  return localDay(offset, base);
}

function h(title, ...lines) {
  return `## ${title}\n` + (lines.length ? lines.join('\n') + '\n' : '');
}

function b(label) {
  return `- **${label}**: `;
}

function chk(text) {
  return `- [ ] ${text}`;
}

function table(headers, ...rows) {
  const head = `| ${headers.join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map(r => `| ${r.join(' | ')} |`);
  return [head, sep, ...body].join('\n');
}

function join(...blocks) {
  return blocks.filter(Boolean).join('\n');
}

const BUILTIN_TEMPLATES = Object.freeze({
  // Blank canvases for quick scratch & creative writing
  memo: '',
  poetry: '',
  'book-writing': '',
  'paper-writing': '',

  // Daily log — cursor-proof, date navigation, carryover, zero legacy codeblocks!
  'daily-log': join(
    '{{prev_link}} · **{{date}} ({{weekday}})** · {{next_link}}\n',
    h('오늘 꼭 끝낼 일', '{{yesterday_tasks}}'),
    h('시간 흐름 · 메모', b('오전'), b('오후'), b('저녁')),
    h('오늘 회고', b('잘한 점'), b('내일 바꿀 점'))
  ),

  // 기본
  bookmark: join(
    h('핵심 요약', b('한 줄 요약'), b('중요한 이유')),
    h('적용 · 아이디어', b('바로 써볼 점'), b('연결할 노트'))
  ),
  archive: join(
    h('보관 내용', b('핵심 발췌'), b('배경 맥락')),
    h('분류 · 활용 메모', b('활용 시점'), b('관련 자료'))
  ),

  // 학습
  course: join(
    h('핵심 개념 정리', b('핵심 정의'), b('원리 · 수식'), b('예시 · 반례')),
    h('헷갈리는 점 · 질문', '- '),
    h('복습 체크', chk('핵심 개념 안 보고 설명하기'), chk('과제 · 연습문제 확인하기'))
  ),
  paper: join(
    h('3줄 요약', b('문제'), b('핵심 방법'), b('주요 결과')),
    table(['항목', '내용'], ['핵심 아이디어', ''], ['비교 대상 · 데이터', ''], ['성능 · 수치', '']) + '\n',
    h('한계 · 내 연구 연결', b('한계점'), b('적용 아이디어'))
  ),
  certification: join(
    h('출제 포인트', b('자주 나오는 개념'), b('함정 · 주의점')),
    h('오답 · 약점 정리', b('헷갈린 문제'), b('핵심 키워드')),
    h('복습 체크', chk('핵심 공식 · 용어 암기'), chk('유형 문제 다시 풀기'))
  ),
  language: join(
    h('표현 · 뉘앙스', b('뜻 · 쓰임'), b('비슷한 표현 차이')),
    h('예문 변형', b('기본 예문'), b('직접 만든 문장')),
    h('복습 체크', chk('소리 내어 3번 말하기'))
  ),
  mistake: join(
    h('틀린 이유 분석', b('실수 유형'), b('내 접근에서 놓친 점')),
    h('올바른 풀이', '- '),
    h('다시 볼 조건', b('핵심 체크 포인트'), chk('며칠 뒤 다시 풀기'))
  ),
  reading: join(
    h('인상 깊은 문장', '> '),
    h('내 생각', b('공감 · 반론'), b('기억할 핵심')),
    h('연결할 행동', chk('실생활에 적용할 한 가지'))
  ),

  // 업무
  decision: join(
    h('배경 · 쟁점', b('결정할 문제'), b('제약 조건')),
    table(['대안', '장점', '단점'], ['A', '', ''], ['B', '', '']) + '\n',
    h('결정 근거 · 후속', b('선택 이유'), b('재검토 조건'))
  ),
  'project-meeting': join(
    h('논의 내용', '- '),
    h('결정 사항', '- '),
    table(['할 일', '담당', '기한'], ['', '', ''])
  ),
  consulting: join(
    h('요청 배경', b('고객 목표'), b('핵심 이슈')),
    h('핵심 논의', '- '),
    h('전달물 · 후속 조치', b('산출물'), chk('다음 일정 확정'))
  ),
  incident: join(
    h('장애 경과', table(['시각', '상황'], ['', ''])),
    h('원인 분석', b('직접 원인'), b('근본 원인')),
    h('조치 · 재발 방지', b('임시 조치'), chk('재발 방지 대책 반영'))
  ),
  handover: join(
    h('진행 현황', b('현재 단계'), b('관련 파일 · 링크')),
    h('주의할 점', b('자주 막히는 부분'), b('연락처 · 권한')),
    h('남은 할 일', chk('인수인계 확인 미팅'))
  ),

  // 창작 · 집필·연구
  'design-critique': join(
    h('의도 · 목표', b('문제 정의'), b('강조할 경험')),
    h('피드백 정리', b('잘 된 점'), b('개선 필요')),
    h('수정 방향', chk('핵심 피드백 반영'))
  ),
  'field-observation': join(
    h('관찰 사실', b('장면 · 행동'), b('특이 패턴')),
    h('맥락 · 해석', b('드러난 의미'), b('가설')),
    h('남은 질문', '- ')
  ),
  interview: join(
    h('핵심 발언', '> '),
    h('인사이트', b('반복된 키워드'), b('예상 밖 발견')),
    h('추가 확인', chk('확인 질문 정리'))
  ),
  'performance-practice': join(
    h('연습 구간 · 목표', b('집중 구간'), b('목표 기준')),
    h('잘 된 점 · 보완점', b('안정된 부분'), b('흔들린 부분')),
    h('다음 연습 포인트', chk('느린 속도로 구간 반복'))
  ),
  shoot: join(
    h('촬영 콘셉트 · 환경', b('빛 · 날씨'), b('구도 · 의도')),
    h('베스트 컷 메모', b('선별 번호'), b('좋았던 이유')),
    h('보정 · 후속', b('톤 방향'), chk('원본 백업 확인'))
  ),
  dataset: join(
    h('데이터 개요', b('출처 · 버전'), b('크기 · 형식')),
    h('전처리 · 이슈', b('결측 · 이상치'), b('정제 규칙')),
    h('검증 메모', chk('샘플 행 검증 완료'))
  ),
  research: join(
    h('핵심 조사 내용', b('요점'), b('발견한 패턴')),
    h('근거 · 출처', '- '),
    h('추가 탐색', b('아직 모르는 점'), chk('교차 검증하기'))
  ),

  // 취업·경력
  portfolio: join(
    h('문제 · 역할', b('해결할 문제'), b('내 역할')),
    h('실행 과정', b('핵심 선택'), b('기술 · 도구')),
    h('성과 · 배운 점', b('수치 · 결과'), b('회고'))
  ),
  cv: join(
    h('주요 성과', b('한 줄 요약'), b('핵심 기여')),
    h('증빙 · 수치', b('지표 변화'), b('참고 링크')),
    h('영문 표현 메모', '- ')
  ),
  company: join(
    h('사업 · 제품 정리', b('핵심 비즈니스'), b('주요 제품 · 경쟁사')),
    h('강점 · 리스크', b('강점'), b('리스크 · 이슈')),
    h('지원 포인트', b('내 경험과 맞는 지점'))
  ),
  job: join(
    h('주요 업무 · 요건', b('필수 역량'), b('우대 사항')),
    table(['요건', '내 강점', '보완점'], ['', '', '']) + '\n',
    h('지원 준비', chk('자소서 · 포트폴리오 연결'))
  ),

  // 여행 · 취향·생활
  destination: join(
    h('가고 싶은 곳', '- '),
    h('동선 · 교통', b('이동 방법'), b('소요 시간')),
    h('준비 · 주의', b('예약 · 영업시간'), chk('필수 준비물 체크'))
  ),
  'trip-plan': join(
    h('일정 개요', table(['일차', '핵심 일정', '이동 · 숙소'], ['1일차', '', ''])),
    h('세부 동선', '- '),
    h('예약 · 대안', b('예약 확인'), b('우천 · 휴무 대안'))
  ),
  restaurant: join(
    h('주문 메뉴 · 맛', b('추천 메뉴'), b('아쉬운 메뉴')),
    h('분위기 · 팁', b('웨이팅 · 좌석'), b('가격대')),
    h('재방문 메모', b('다시 갈 이유'))
  ),
  activity: join(
    h('즐긴 내용', b('하이라이트'), b('만족 포인트')),
    h('동선 · 비용 팁', b('예약 팁'), b('총 비용')),
    h('함께 남길 메모', '- ')
  ),
  taste: join(
    h('좋았던 점', b('매력 포인트'), b('기억할 감각')),
    h('기억할 장면', '- '),
    h('비슷한 추천', '- ')
  ),
  place: join(
    h('장소 특징', b('분위기'), b('잘 맞는 시간대')),
    h('방문 팁', b('좌석 · 콘센트'), b('주차 · 교통')),
    h('주변 연계', '- ')
  ),
  perfume: join(
    h('첫인상 · 잔향', b('초반 향'), b('시간 지난 향')),
    h('어울리는 상황', b('계절 · 복장'), b('지속력 · 확산력')),
    h('재시향 메모', '- ')
  ),
  recipe: join(
    h('재료 · 분량', table(['재료', '분량', '비고'], ['', '', ''])),
    h('조리 순서', '1. \n2. '),
    h('변주 · 팁', b('간 · 불 조절'), b('다음에 바꿀 점'))
  ),
  maintenance: join(
    h('증상 · 상태', b('발생 상황'), b('확인된 문제')),
    h('점검 · 수리 내역', b('교체 · 조치'), b('비용 · 업체')),
    h('다음 점검', chk('점검 주기 기록'))
  ),
  'home-inventory': join(
    h('보관 위치 · 구성', b('상세 위치'), b('구성품 · 부속')),
    h('사용 · 교체 메모', b('유효기간 · 보증'), b('재구매 기준'))
  ),
  loan: join(
    h('상태 · 조건', b('물건 상태'), b('약속 조건')),
    h('반납 · 확인 메모', chk('반납 시 상태 확인'))
  ),
  garden: join(
    h('관찰 변화', b('새 잎 · 상태'), b('병해충 · 특이점')),
    h('관리 내역', b('물주기 · 비료'), b('일조 · 환경')),
    h('다음 돌봄', chk('다음 물주기 확인'))
  ),

  // 운동 · 건강 · 자기계발
  workout: join(
    h('세트 · 컨디션', table(['종목', '세트 × 횟수', '중량'], ['', '', ''])),
    h('자세 · 피드백', b('느낌 · 자극'), b('컨디션')),
    h('다음 목표', b('증량 · 보완점'))
  ),
  running: join(
    h('구간 · 페이스', table(['구간', '페이스', '메모'], ['', '', ''])),
    h('몸 상태', b('호흡 · 다리 피로'), b('날씨 · 복장')),
    h('다음 러닝 메모', '- ')
  ),
  'medical-history': join(
    h('증상 · 진료 내용', b('증상 시작'), b('의사 소견')),
    h('검사 · 처방', b('검사 결과'), b('처방 · 복용법')),
    h('다음 질문', chk('다음 진료 시 물을 점'))
  ),
  medication: join(
    h('복용 반응 · 컨디션', b('복용 후 변화'), b('이상 반응 여부')),
    h('메모', '- ')
  ),
  injection: join(
    h('부위 · 컨디션', b('주사 부위'), b('통증 · 반응')),
    h('메모', '- ')
  ),
  meal: join(
    h('식사 내용', b('메뉴 · 양'), b('조리 · 외식')),
    h('포만감 · 컨디션', b('식후 상태'), b('개선 메모'))
  ),
  'body-composition': join(
    h('측정 메모', b('측정 조건'), b('변화 요인')),
    h('변화 추이', '- ')
  ),
  routine: join(
    h('실천 메모', b('오늘 실천 정도'), b('도움이 된 점')),
    h('방해 · 조정 포인트', b('걸림돌'), b('내일 조정할 한 가지'))
  ),
  'skill-goal': join(
    h('목표 기준', b('달성 기준'), b('마감 일정')),
    h('현재 위치 · 계획', b('현재 수준'), b('이번 주 핵심 연습')),
    h('점검 메모', chk('중간 점검 일정 잡기'))
  ),
  'skill-session': join(
    h('연습 내용', b('집중 주제'), b('반복 조건')),
    h('성공 · 실패 패턴', b('잘 된 이유'), b('실수 패턴')),
    h('다음 세션 초점', b('바꿔 볼 한 가지'))
  )
});

const builtinTemplateIds = Object.freeze(Object.keys(BUILTIN_TEMPLATES));

function defaultBodyTemplate(typeId) {
  if (!typeId || !Object.hasOwn(BUILTIN_TEMPLATES, typeId)) return '';
  return BUILTIN_TEMPLATES[typeId];
}

function effectiveBodyTemplate(type) {
  if (!type) return '';
  if (typeof type.bodyTemplate === 'string') return type.bodyTemplate;
  return defaultBodyTemplate(type.id);
}

function formatYesterdayTasks(tasks) {
  if (!Array.isArray(tasks) || !tasks.length) return '';
  const lines = [];
  for (const item of tasks) {
    const raw = typeof item === 'string' ? item : (item?.rawText || item?.text || '');
    const cleaned = String(raw).trim();
    if (!cleaned) continue;
    lines.push(cleaned.startsWith('- [') ? cleaned : `- [ ] ${cleaned}`);
  }
  return lines.join('\n');
}

function renderNoteTemplate(templateText, ctx = {}) {
  const source = typeof templateText === 'string' ? templateText : '';
  if (!source.trim()) return '';
  const now = ctx.now instanceof Date ? ctx.now : new Date();
  const baseDateObj = parseIsoDay(ctx.baseDay) || now;
  const baseDay = localDay(0, baseDateObj);
  const prevDate = shiftIsoDay(baseDay, -1);
  const nextDate = shiftIsoDay(baseDay, 1);
  const dirClean = typeof ctx.dirPath === 'string' ? ctx.dirPath.trim().replace(/^\/+|\/+$/g, '') : '';
  const dirPrefix = dirClean && dirClean !== '/' ? dirClean + '/' : '';
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const timeStr = `${hh}:${mm}`;
  const weekday = new Intl.DateTimeFormat('ko-KR', { weekday: 'short' }).format(baseDateObj);
  const title = typeof ctx.title === 'string' ? ctx.title : '';
  const folder = typeof ctx.folder === 'string' ? ctx.folder : '';
  const formName = typeof ctx.form === 'string' ? ctx.form : (ctx.type?.name || '');
  const fields = ctx.fields && typeof ctx.fields === 'object' ? ctx.fields : {};
  const yesterdayStr = formatYesterdayTasks(ctx.yesterdayTasks);

  let out = source.replace(/\{\{\s*([a-zA-Z0-9_:+.-]+)\s*\}\}/g, (match, expr) => {
    if (expr === 'date') return baseDay;
    if (expr === 'prev_date') return prevDate;
    if (expr === 'next_date') return nextDate;
    if (expr === 'prev_link') return `[[${dirPrefix}${prevDate}|← ${prevDate}]]`;
    if (expr === 'next_link') return `[[${dirPrefix}${nextDate}|${nextDate} →]]`;
    const dateOffset = /^date([+-]\d+)$/.exec(expr);
    if (dateOffset) {
      const n = Math.max(-3650, Math.min(3650, Number(dateOffset[1])));
      return Number.isFinite(n) ? localDay(n, baseDateObj) : match;
    }
    if (expr === 'weekday') return weekday;
    if (expr === 'time') return timeStr;
    if (expr === 'title') return title;
    if (expr === 'folder') return folder;
    if (expr === 'form') return formName;
    if (expr === 'yesterday_tasks') return yesterdayStr;
    if (expr.startsWith('field:')) {
      const key = expr.slice(6);
      const val = fields[key];
      return val == null ? '' : String(val).trim();
    }
    return match;
  });

  out = out.replace(/\r\n/g, '\n');
  out = out.replace(/\n{3,}/g, '\n\n');
  out = out.replace(/^\n+/, '').replace(/\n+$/, '');
  return out ? out + '\n' : '';
}

module.exports = {
  TEMPLATE_VARIABLES,
  shiftIsoDay,
  defaultBodyTemplate,
  effectiveBodyTemplate,
  renderNoteTemplate,
  builtinTemplateIds
};
