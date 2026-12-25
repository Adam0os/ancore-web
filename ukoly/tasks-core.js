// Úkoly ANCORE – společná logika webu (web/ukoly) a MCP serveru pro Clauda
// (tools/ukoly-mcp). Bez závislostí, běží v prohlížeči i v Node.
//
// Dokument úkolu ve Firestore musí vypadat přesně jako z telefonu
// (FirestoreMappers.taskToMap): users/{uid}/tasks/{id}, id = číslo ze SyncIds,
// dateTime = LocalDateTime.toString(), smazání = náhrobek deleted = true.
// Pravidla rychlého zápisu jsou stejná jako QuickTaskParser.kt v aplikaci;
// hlídá je společný soubor quick-task-cases.json.

export const DEFAULT_EMOJI = "📋";
export const DEFAULT_TIME = { h: 9, min: 0 };

// --- Datum bez časové zóny (jako kotlinx LocalDate) ---

/** {y, m, d} → počet dní od 1. 1. 1970 (UTC, bez letního času). */
function toDays({ y, m, d }) {
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

function fromDays(days) {
  const t = new Date(days * 86400000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function plusDays(date, n) {
  return fromDays(toDays(date) + n);
}

/** Přičte měsíce; den za koncem měsíce se zkrátí (31. 1. + 1 = 28./29. 2.), jako kotlinx. */
export function plusMonths(date, n) {
  const index = date.y * 12 + (date.m - 1) + n;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { y, m, d: Math.min(date.d, last) };
}

/** 1 = pondělí … 7 = neděle. */
export function isoWeekday(date) {
  const w = new Date(Date.UTC(date.y, date.m - 1, date.d)).getUTCDay();
  return w === 0 ? 7 : w;
}

export function compareDates(a, b) {
  return toDays(a) - toDays(b);
}

function validDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= last ? { y, m, d } : null;
}

const pad = (n) => String(n).padStart(2, "0");

/** {date, h, min} → „2026-12-20T09:00" (formát LocalDateTime.toString bez sekund). */
export function formatDateTime({ date, h, min }) {
  return `${date.y}-${pad(date.m)}-${pad(date.d)}T${pad(h)}:${pad(min)}`;
}

/** „2026-12-20T09:00[:00[.000]]" → {date, h, min}; nesmysl = null. */
export function parseDateTime(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text ?? "");
  if (!m) return null;
  const date = validDate(+m[1], +m[2], +m[3]);
  return date ? { date, h: +m[4], min: +m[5] } : null;
}

/** Teď v místním čase počítače. */
export function localNow(at = new Date()) {
  return {
    date: { y: at.getFullYear(), m: at.getMonth() + 1, d: at.getDate() },
    h: at.getHours(),
    min: at.getMinutes()
  };
}

function minutesOf(dt) {
  return toDays(dt.date) * 1440 + dt.h * 60 + dt.min;
}

export function compareDateTimes(a, b) {
  return minutesOf(a) - minutesOf(b);
}

// --- Rychlý zápis (QuickTaskParser.kt) ---

const PREP = String.raw`(?:(?:na|do|ve|v)\s+)?`;
const END = String.raw`(?=$|[\s,.;!?])`;
const re = (source) => new RegExp(source, "iu");

const RELATIVE = re(String.raw`(?<!\S)${PREP}(dnes|dneska|zítra|zitra|pozítří|pozitri)${END}`);
const IN_DAYS = re(String.raw`(?<!\S)za\s+(\d{1,3})\s+(?:dny|dní|dni|den)${END}`);
const IN_WEEKS = re(String.raw`(?<!\S)za\s+(?:(\d{1,2})\s+)?(?:týden|tyden|týdny|tydny|týdnů|tydnu)${END}`);
const WEEKDAY = re(
  String.raw`(?<!\S)${PREP}(příští\s+|pristi\s+)?(pondělí|pondeli|úterý|utery|středu|středa|stredu|streda|čtvrtek|ctvrtek|pátek|patek|sobotu|sobota|neděli|neděle|nedeli|nedele)${END}`
);
const DATE = re(String.raw`(?<!\S)${PREP}(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}))?${END}`);
const CLOCK = re(String.raw`(?<!\S)(?:(?:v|ve|od)\s+)?(\d{1,2}):(\d{2})(?:\s?h)?${END}`);
const HOUR = re(String.raw`(?<!\S)(?:v|ve)\s+(\d{1,2})\s?(?:h|hod|hodin)${END}`);
const HOUR_AT_END = re(String.raw`(?<!\S)(?:v|ve)\s+(\d{1,2})\s*$`);
const HOUR_ANYWHERE = re(String.raw`(?<!\S)(?:v|ve)\s+(\d{1,2})${END}`);

function removeMatch(text, match) {
  return text.slice(0, match.index) + text.slice(match.index + match[0].length);
}

function weekdayNumber(word) {
  const w = word.toLowerCase().slice(0, 2);
  return { po: 1, út: 2, ut: 2, st: 3, čt: 4, ct: 4, pá: 5, pa: 5, so: 6 }[w] ?? 7;
}

function tidy(text) {
  const cleaned = text
    .replace(/\s+/gu, " ")
    .replace(/\s+([,.;!?])/gu, "$1")
    .trim()
    .replace(/^[,;\-– ]+|[,;\-– ]+$/gu, "")
    .trim();
  return cleaned.charAt(0).toLocaleUpperCase("cs") + cleaned.slice(1);
}

/**
 * Rozloží větu na název a termín.
 * @param {string} text Co uživatel napsal.
 * @param {{date,h,min}} now Teď.
 * @returns {{title: string, dateTime: {date,h,min} | null}}
 */
export function parseQuickTask(text, now = localNow()) {
  const today = now.date;
  let rest = text.trim();
  let date = null;
  let weekdayIsToday = false;
  let time = null;
  let m;

  if ((m = DATE.exec(rest))) {
    const day = +m[1], month = +m[2], year = m[3] ? +m[3] : null;
    let parsed;
    if (year !== null) {
      parsed = validDate(year, month, day);
    } else {
      parsed = validDate(today.y, month, day);
      if (parsed && compareDates(parsed, today) < 0) parsed = validDate(today.y + 1, month, day);
    }
    if (parsed) {
      date = parsed;
      rest = removeMatch(rest, m);
    }
  }
  if (!date && (m = RELATIVE.exec(rest))) {
    const word = m[1].toLowerCase();
    date = word.startsWith("dne") ? today : word.startsWith("zí") || word.startsWith("zi") ? plusDays(today, 1) : plusDays(today, 2);
    rest = removeMatch(rest, m);
  }
  if (!date && (m = IN_DAYS.exec(rest))) {
    date = plusDays(today, +m[1]);
    rest = removeMatch(rest, m);
  }
  if (!date && (m = IN_WEEKS.exec(rest))) {
    date = plusDays(today, 7 * (m[1] ? +m[1] : 1));
    rest = removeMatch(rest, m);
  }
  if (!date && (m = WEEKDAY.exec(rest))) {
    const target = weekdayNumber(m[2]);
    const current = isoWeekday(today);
    let ahead = (target - current + 7) % 7;
    if (m[1] && m[1].trim()) {
      if (ahead === 0) ahead = 7;
      if (current + ahead <= 7) ahead += 7;
    }
    date = plusDays(today, ahead);
    weekdayIsToday = ahead === 0;
    rest = removeMatch(rest, m);
  }

  if ((m = CLOCK.exec(rest))) {
    const h = +m[1], min = +m[2];
    if (h <= 23 && min <= 59) {
      time = { h, min };
      rest = removeMatch(rest, m);
    }
  }
  if (!time) {
    m = HOUR.exec(rest) ?? (date ? HOUR_ANYWHERE : HOUR_AT_END).exec(rest);
    if (m && +m[1] <= 23) {
      time = { h: +m[1], min: 0 };
      rest = removeMatch(rest, m);
    }
  }

  const title = tidy(rest) || tidy(text);
  let dateTime = null;
  if (date && time) {
    dateTime = { date, ...time };
    // „V pátek v 9" napsané v pátek odpoledne myslí příští pátek
    if (weekdayIsToday && compareDateTimes(dateTime, now) <= 0) dateTime = { date: plusDays(date, 7), ...time };
  } else if (date) {
    const sameDay = compareDates(date, today) === 0;
    const afterNine = now.h * 60 + now.min >= DEFAULT_TIME.h * 60 + DEFAULT_TIME.min;
    dateTime = sameDay && afterNine ? { date, h: Math.min(now.h + 1, 23), min: 0 } : { date, ...DEFAULT_TIME };
  } else if (time) {
    const todayAt = { date: today, ...time };
    dateTime = compareDateTimes(todayAt, now) > 0 ? todayAt : { date: plusDays(today, 1), ...time };
  }
  return { title, dateTime };
}

// --- Opakování (TaskRecurrence.kt) ---

function atLeast(a, b) {
  return compareDates(a, b) < 0 ? b : a;
}

/** Další výskyt opakovaného úkolu; neopakuje se = null. */
export function nextOccurrence(code, scheduled, completedOn) {
  if (!code) return null;
  if (code === "DAILY") return atLeast(plusDays(scheduled, 1), plusDays(completedOn, 1));
  if (code === "WEEKDAYS") {
    let day = atLeast(plusDays(scheduled, 1), plusDays(completedOn, 1));
    while (isoWeekday(day) > 5) day = plusDays(day, 1);
    return day;
  }
  if (code === "MONTHLY") {
    // Vždy od původního dne: krok po kroku by z 31. ledna zbyl 28. březen
    let months = 1;
    while (compareDates(plusMonths(scheduled, months), completedOn) <= 0) months++;
    return plusMonths(scheduled, months);
  }
  let m;
  if ((m = /^DAYS:(.+)$/.exec(code))) {
    const days = new Set(m[1].split(",").map((x) => parseInt(x.trim(), 10)).filter((x) => x >= 1 && x <= 7));
    if (!days.size) return null;
    let day = atLeast(plusDays(scheduled, 1), plusDays(completedOn, 1));
    while (!days.has(isoWeekday(day))) day = plusDays(day, 1);
    return day;
  }
  if ((m = /^EVERY:(\d+)$/.exec(code)) && +m[1] > 0) {
    let day = plusDays(scheduled, +m[1]);
    while (compareDates(day, completedOn) <= 0) day = plusDays(day, +m[1]);
    return day;
  }
  if ((m = /^AFTER:(\d+)$/.exec(code)) && +m[1] > 0) return plusDays(completedOn, +m[1]);
  return null;
}

// --- Id a dokument (SyncIds.kt, FirestoreMappers.taskToMap) ---

const SYNC_EPOCH = 1577836800000n; // 1. 1. 2020 UTC
let lastId = 0n;

/** Nové id úkolu: milisekundy od 2020 posunuté o 22 bitů + 22 náhodných bitů (jako SyncIds). */
export function newTaskId() {
  const random = BigInt(Math.floor(Math.random() * 4194304));
  const id = ((BigInt(Date.now()) - SYNC_EPOCH) << 22n) | random;
  lastId = id > lastId ? id : lastId + 1n;
  return lastId.toString();
}

/** Razítko změny: novější než verze, kterou přepisuje (jako SyncClock.after). */
export function stampAfter(previous = 0) {
  return Math.max(Date.now(), Number(previous) + 1);
}

function value(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "bigint") return { integerValue: v.toString() };
  return { stringValue: String(v) };
}

function plain(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return v.integerValue; // řetězec – 19místné id by Number rozbil
  if ("doubleValue" in v) return v.doubleValue;
  if ("timestampValue" in v) return v.timestampValue;
  return null;
}

/** Úkol → pole dokumentu Firestore (REST). Id zůstává řetězec. */
export function taskToFields(task) {
  return {
    id: { integerValue: task.id },
    title: value(task.title),
    dateTime: value(task.dateTime),
    emoji: value(task.emoji ?? DEFAULT_EMOJI),
    isCompleted: value(!!task.isCompleted),
    isScheduled: value(task.isScheduled !== false),
    calendarEventId: value(task.calendarEventId ?? null),
    isMain: value(!!task.isMain),
    postponeCount: value(task.postponeCount ?? 0),
    recurrence: value(task.recurrence ?? ""),
    updatedAt: value(task.updatedAt),
    deleted: value(!!task.deleted)
  };
}

/** Pole dokumentu → úkol; neúplný dokument = null. */
export function fieldsToTask(fields) {
  const get = (name) => plain(fields?.[name]);
  const id = get("id");
  const title = get("title");
  const dateTime = get("dateTime");
  if (id === null || title === null || dateTime === null) return null;
  const scheduled = get("isScheduled");
  return {
    id: String(id),
    title,
    dateTime,
    emoji: get("emoji") ?? DEFAULT_EMOJI,
    isCompleted: get("isCompleted") === true,
    isScheduled: scheduled === null ? true : scheduled === true,
    calendarEventId: get("calendarEventId"),
    isMain: get("isMain") === true,
    postponeCount: Number(get("postponeCount") ?? 0),
    recurrence: get("recurrence") ?? "",
    updatedAt: Number(get("updatedAt") ?? 0),
    deleted: get("deleted") === true
  };
}

/** Nový úkol; dateTime null = bez dne (zásobník Někdy, datum = okamžik založení). */
export function newTask(title, dateTime, now = localNow()) {
  return {
    id: newTaskId(),
    title,
    dateTime: formatDateTime(dateTime ?? now),
    emoji: DEFAULT_EMOJI,
    isCompleted: false,
    isScheduled: !!dateTime,
    calendarEventId: null,
    isMain: false,
    postponeCount: 0,
    recurrence: "",
    updatedAt: stampAfter(0),
    deleted: false
  };
}

/**
 * Odškrtne / vrátí úkol. Opakovaný úkol po splnění založí další výskyt
 * (jako TasksViewModel.toggleCompletion).
 * @returns {{updated, next: object|null}}
 */
export function toggleTask(task, now = localNow(), all = []) {
  const updated = { ...task, isCompleted: !task.isCompleted, updatedAt: stampAfter(task.updatedAt) };
  const when = task.isScheduled && task.recurrence ? parseDateTime(task.dateTime) : null;
  const nextDate = when && nextOccurrence(task.recurrence, when.date, now.date);
  if (!nextDate) return { updated, next: null, removed: null };

  const dateTime = formatDateTime({ date: nextDate, h: when.h, min: when.min });
  const waiting = all.find((t) => t.id !== task.id && !t.deleted && !t.isCompleted &&
    t.title === task.title && t.recurrence === task.recurrence && t.dateTime === dateTime) ?? null;
  if (!updated.isCompleted) {
    // Vráceno mezi nesplněné: výskyt založený splněním by byl navíc
    const removed = waiting && { ...waiting, deleted: true, updatedAt: stampAfter(waiting.updatedAt) };
    return { updated, next: null, removed };
  }
  if (waiting) return { updated, next: null, removed: null };
  const next = {
    ...task,
    id: newTaskId(),
    dateTime,
    isCompleted: false,
    isMain: false,
    postponeCount: 0,
    calendarEventId: null,
    updatedAt: stampAfter(0)
  };
  return { updated, next, removed: null };
}

/** Rozdělení do sekcí jako TasksUiState.of. */
export function sections(tasks, today) {
  const live = tasks.filter((t) => !t.deleted);
  const open = live.filter((t) => !t.isCompleted);
  const done = live.filter((t) => t.isCompleted).sort((a, b) => b.dateTime.localeCompare(a.dateTime));
  const scheduled = open.filter((t) => t.isScheduled).sort((a, b) => a.dateTime.localeCompare(b.dateTime));
  const backlog = open.filter((t) => !t.isScheduled).sort((a, b) => b.dateTime.localeCompare(a.dateTime));
  const todayText = formatDateTime({ date: today, h: 0, min: 0 }).slice(0, 10);
  return {
    today: scheduled.filter((t) => t.dateTime.slice(0, 10) <= todayText),
    upcoming: scheduled.filter((t) => t.dateTime.slice(0, 10) > todayText),
    backlog,
    done
  };
}
