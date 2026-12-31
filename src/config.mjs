import legacyAreas from "./legacy-areas.mjs";
export const standaloneOnly = typeof THREADMARK_STANDALONE !== "undefined" && THREADMARK_STANDALONE;
export const DEFAULT_SETTINGS = {
  openTimelineOnStartup: false,
  followDailyNote: true,
  showTimelineStatus: true,
  layoutMode: "auto",
  weekPreset: "full",
  layoutColumns: 2,
  columnPins: {},
  timelineZoom: 1.6,
  dailyFolder: "",
  autoConvertMarkerTags: false,
  useFirstArea: false,
  taskShortcuts: true,
  areaFromHeading: false,
  naturalQuickInput: true,
  rememberArea: false,
  lastArea: "",
  areaShortcuts: {},
  removeMarkerTags: true,
  markerTags: "#today, #timeline",
  scheduledMarker: "⏳",
  dueMarker: "📅",
  hideAllDaySubtasks: true,
  addAllDaySubtaskToggle: true,
  hideDuplicateNestedAllDayTasks: true,
  highlightAreaTags: true,
  polishTimeline: true,
  areaAppearance: "pill",
  areaAppearances: "미분류=none",
  areaEmphases: "미분류=line",
  bulkAreaEmphasis: "line",
  timelineDoubleClickCreate: true,
  timelineCreateSnapMinutes: 10,
  timelineResizeSnapMinutes: 5,
  timelineMinBlockMinutes: 30,
  defaultTaskMinutes: 30,
  durationPresets: [15, 30, 45, 60],
  timelineStartHour: 6,
  timelineInteractionGuides: true,
  timelineAxisMinorMinutes: 30,
  timelineShowTimeInBlock: true,
  timelineTimePosition: "meta",
  limitNowAutoScrollToActivation: true,
  plannerEditMode: "auto",
  timelineRefreshMode: "fast",
  timelineHorizontalReorder: true,
  sourceSearchMode: "vault",
  areas: "업무, 개인, 학습, 건강",
  areaStyles: "업무=#568BD7\n개인=#AC75B9\n학습=#CA8047\n건강=#419B91\n미분류=#8A8F98",
  todoHeading: "To do",
  insertMode: "auto-time",
};

// Older vaults may have saved only overrides. Don't silently change their area commands or automation.
const legacyDefaults = {
  useFirstArea: true,
  autoConvertMarkerTags: true,
  ...legacyAreas,
};

export function durationMinutes(value) {
  const text = String(value ?? "").trim();
  const minutes = /^\d+$/.test(text) ? Number(text) : 0;
  return minutes > 0 && minutes <= 1440 ? minutes : null;
}

export function plannerSettings(saved) {
  const settings = { ...DEFAULT_SETTINGS, ...(saved == null ? {} : legacyDefaults), ...saved };
  // Older versions also used the drag minimum as the new task duration.
  settings.defaultTaskMinutes = durationMinutes(saved?.defaultTaskMinutes ?? saved?.timelineMinBlockMinutes)
    ?? DEFAULT_SETTINGS.defaultTaskMinutes;
  const presets = Array.isArray(saved?.durationPresets) ? saved.durationPresets : DEFAULT_SETTINGS.durationPresets;
  settings.durationPresets = [...new Set(presets.map(durationMinutes).filter(Boolean))];
  return settings;
}

export const AREA_APPEARANCE_OPTIONS = {
  none: "배지 숨김",
  pill: "색상 배지",
  outline: "외곽선 배지",
  solid: "채움 배지",
  stripe: "라인형 배지",
};
export const AREA_EMPHASIS_OPTIONS = {
  none: "강조 없음",
  line: "좌측 라인 강조",
  border: "테두리 강조",
  soft: "은은한 배경 강조",
  strong: "강한 배경 강조",
  glow: "글로우 강조",
};
export const AREA_APPEARANCES = Object.keys(AREA_APPEARANCE_OPTIONS);
export const AREA_EMPHASES = Object.keys(AREA_EMPHASIS_OPTIONS);
export const UNCATEGORIZED_AREA = "미분류";
export const TIME_POSITION_OPTIONS = {
  meta: "배지 영역",
  prefix: "제목 앞",
  suffix: "제목 뒤",
  top: "카드 위",
  bottom: "카드 아래",
  edges: "양끝",
  hidden: "숨김",
};

export const DATE_PATTERN = /\d{4}-\d{2}-\d{2}/;
export const TIME_RANGE_CAPTURE_PATTERN =
  /\b(\d{1,2}[:.]\d{2})\s*[-–—]\s*(\d{1,2}[:.]\d{2})\b/;
export const SCHEDULED_PATTERN =
  /(?:⏳\s*\d{4}-\d{2}-\d{2}|\[(?:scheduled|start)::\s*\d{4}-\d{2}-\d{2}\]|\((?:scheduled|start)::\s*\d{4}-\d{2}-\d{2}\))/i;
export const BLOCK_ID_PATTERN = /\s+\^[A-Za-z0-9-]+$/;
export const DUE_PATTERN = /\s+📅\s*\d{4}-\d{2}-\d{2}/;
export const TASK_LINE_PATTERN = /^[ \t]*[-*+][ \t]+\[[^\]\r\n]?\](?:[ \t]+|$)/;
export const DOUBLE_CLICK_CREATE_MS = 420;
export const DOUBLE_CLICK_CREATE_DISTANCE = 28;
