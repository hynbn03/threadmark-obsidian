'use strict';

const { localDay } = require('./model');

const TEMPLATE_VARIABLES = Object.freeze([
  Object.freeze({ token: '{{date}}', label: '오늘 날짜' }),
  Object.freeze({ token: '{{date+1}}', label: '내일 날짜' }),
  Object.freeze({ token: '{{date-1}}', label: '어제 날짜' }),
  Object.freeze({ token: '{{weekday}}', label: '요일' }),
  Object.freeze({ token: '{{time}}', label: '현재 시각' }),
  Object.freeze({ token: '{{title}}', label: '노트 제목' }),
  Object.freeze({ token: '{{folder}}', label: '폴더명' }),
  Object.freeze({ token: '{{form}}', label: '양식 이름' }),
  Object.freeze({ token: '{{yesterday_tasks}}', label: '어제 미완료', dailyOnly: true })
]);

function sections(...headings) {
  return headings.map(h => `## ${h}\n`).join('\n');
}

const BUILTIN_TEMPLATES = Object.freeze({
  // Blank canvases for quick scratch & creative writing
  memo: '',
  poetry: '',
  'book-writing': '',
  'paper-writing': '',

  // Daily log (zero legacy Templater/Tasks codeblocks, cursor-proof!)
  'daily-log': `## ${'오늘 할 일'}\n{{yesterday_tasks}}\n\n## ${'메모 · 회고'}\n`,

  // 기본
  bookmark: sections('핵심 요약', '적용 · 아이디어'),
  archive: sections('보관 내용', '분류 · 활용 메모'),

  // 학습
  course: sections('핵심 개념', '질문 · 헷갈리는 점', '복습 포인트'),
  paper: sections('핵심 질문 · 기여', '방법론 · 결과', '한계 · 내 생각'),
  certification: sections('출제 포인트', '오답 · 약점 정리', '암기 체크'),
  language: sections('표현 · 뉘앙스', '예문 변형', '복습 메모'),
  mistake: sections('틀린 이유 분석', '올바른 풀이', '다시 볼 조건'),
  reading: sections('인상 깊은 문장', '내 생각', '연결할 행동'),

  // 업무
  decision: sections('배경 · 쟁점', '대안 비교', '결정 근거 · 후속'),
  'project-meeting': sections('논의 내용', '결정 사항', '다음 할 일'),
  consulting: sections('요청 배경', '핵심 논의', '전달물 · 후속 조치'),
  incident: sections('장애 경과', '원인 분석', '조치 · 재발 방지'),
  handover: sections('진행 현황', '주의할 점', '남은 할 일'),

  // 창작 · 집필·연구
  'design-critique': sections('의도 · 목표', '피드백 정리', '수정 방향'),
  'field-observation': sections('관찰 사실', '맥락 · 해석', '남은 질문'),
  interview: sections('핵심 발언', '인사이트', '추가 확인'),
  'performance-practice': sections('연습 구간 · 목표', '잘 된 점 · 보완점', '다음 연습 포인트'),
  shoot: sections('촬영 콘셉트 · 환경', '베스트 컷 메모', '보정 · 후속'),
  dataset: sections('데이터 개요', '전처리 · 이슈', '검증 메모'),
  research: sections('핵심 조사 내용', '근거 · 출처', '추가 탐색'),

  // 취업·경력
  portfolio: sections('문제 · 역할', '실행 과정', '성과 · 배운 점'),
  cv: sections('주요 성과', '증빙 · 수치', '영문 표현 메모'),
  company: sections('사업 · 제품 정리', '강점 · 리스크', '지원 포인트'),
  job: sections('주요 업무 · 요건', '내 강점 매칭', '보완할 점'),

  // 여행 · 취향·생활
  destination: sections('가고 싶은 곳', '동선 · 교통', '준비 · 주의'),
  'trip-plan': sections('일정 개요', '세부 동선', '예약 · 대안'),
  restaurant: sections('주문 메뉴 · 맛', '분위기 · 팁', '재방문 메모'),
  activity: sections('즐긴 내용', '동선 · 비용 팁', '함께 남길 메모'),
  taste: sections('좋았던 점', '기억할 장면', '비슷한 추천'),
  place: sections('장소 특징', '방문 팁', '주변 연계'),
  perfume: sections('첫인상 · 잔향', '어울리는 상황', '재시향 메모'),
  recipe: sections('재료 · 분량', '조리 순서', '변주 · 팁'),
  maintenance: sections('증상 · 상태', '점검 · 수리 내역', '다음 점검'),
  'home-inventory': sections('보관 위치 · 구성', '사용 · 교체 메모'),
  loan: sections('상태 · 조건', '반납 · 확인 메모'),
  garden: sections('관찰 변화', '관리 내역', '다음 돌봄'),

  // 운동 · 건강 · 자기계발
  workout: sections('세트 · 컨디션', '자세 · 피드백', '다음 목표'),
  running: sections('구간 · 페이스', '몸 상태', '다음 러닝 메모'),
  'medical-history': sections('증상 · 진료 내용', '검사 · 처방', '다음 질문'),
  medication: sections('복용 반응 · 컨디션', '메모'),
  injection: sections('부위 · 컨디션', '메모'),
  meal: sections('식사 내용', '포만감 · 컨디션'),
  'body-composition': sections('측정 메모', '변화 추이'),
  routine: sections('실천 메모', '방해 · 조정 포인트'),
  'skill-goal': sections('목표 기준', '현재 위치 · 계획', '점검 메모'),
  'skill-session': sections('연습 내용', '성공 · 실패 패턴', '다음 세션 초점')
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
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const timeStr = `${hh}:${mm}`;
  const weekday = new Intl.DateTimeFormat('ko-KR', { weekday: 'long' }).format(now);
  const title = typeof ctx.title === 'string' ? ctx.title : '';
  const folder = typeof ctx.folder === 'string' ? ctx.folder : '';
  const formName = typeof ctx.form === 'string' ? ctx.form : (ctx.type?.name || '');
  const fields = ctx.fields && typeof ctx.fields === 'object' ? ctx.fields : {};
  const yesterdayStr = formatYesterdayTasks(ctx.yesterdayTasks);

  let out = source.replace(/\{\{\s*([a-zA-Z0-9_:+.-]+)\s*\}\}/g, (match, expr) => {
    if (expr === 'date') return localDay(0, now);
    const dateOffset = /^date([+-]\d+)$/.exec(expr);
    if (dateOffset) {
      const n = Math.max(-3650, Math.min(3650, Number(dateOffset[1])));
      return Number.isFinite(n) ? localDay(n, now) : match;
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
  defaultBodyTemplate,
  effectiveBodyTemplate,
  renderNoteTemplate,
  builtinTemplateIds
};
