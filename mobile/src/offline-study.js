const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TASKS_PER_DAY = 100;
const MAX_FLASHCARDS = 500;

export function createOfflineStudyState() {
  return {
    version: 1,
    focusMinutes: 0,
    focusSessions: 0,
    dailyGoalMinutes: 60,
    timer: {
      durationSeconds: 25 * 60,
      remainingSeconds: 25 * 60,
      running: false,
      endsAt: 0
    },
    days: {},
    flashcards: [],
    exam: { title: '', date: '' }
  };
}

export function normalizeOfflineStudyState(value) {
  const base = createOfflineStudyState();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return base;
  const timer = value.timer && typeof value.timer === 'object' ? value.timer : {};
  const duration = clampInteger(timer.durationSeconds, 60, 3 * 60 * 60, base.timer.durationSeconds);
  const remaining = clampInteger(timer.remainingSeconds, 0, duration, duration);
  const days = {};
  if (value.days && typeof value.days === 'object' && !Array.isArray(value.days)) {
    for (const [key, record] of Object.entries(value.days).slice(-90)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !record || typeof record !== 'object') continue;
      const tasks = Array.isArray(record.tasks) ? record.tasks.slice(0, MAX_TASKS_PER_DAY).map((task, index) => ({
        id: cleanText(task?.id, 100) || 'task-' + index,
        title: cleanText(task?.title, 160),
        subject: cleanText(task?.subject, 50),
        done: task?.done === true,
        createdAt: clampInteger(task?.createdAt, 0, Number.MAX_SAFE_INTEGER, 0)
      })).filter(task => task.title) : [];
      days[key] = {
        minutes: clampInteger(record.minutes, 0, 10_000_000, 0),
        sessions: clampInteger(record.sessions, 0, 1_000_000, 0),
        tasks
      };
    }
  }
  const flashcards = Array.isArray(value.flashcards) ? value.flashcards.slice(0, MAX_FLASHCARDS).map((card, index) => ({
    id: cleanText(card?.id, 100) || 'card-' + index,
    question: cleanText(card?.question, 1000),
    answer: cleanText(card?.answer, 3000),
    stage: clampInteger(card?.stage, 0, 3, 0),
    dueAt: clampInteger(card?.dueAt, 0, Number.MAX_SAFE_INTEGER, 0),
    createdAt: clampInteger(card?.createdAt, 0, Number.MAX_SAFE_INTEGER, 0)
  })).filter(card => card.question && card.answer) : [];
  const exam = value.exam && typeof value.exam === 'object' ? value.exam : {};
  return {
    version: 1,
    focusMinutes: clampInteger(value.focusMinutes, 0, 10_000_000, 0),
    focusSessions: clampInteger(value.focusSessions, 0, 1_000_000, 0),
    dailyGoalMinutes: clampInteger(value.dailyGoalMinutes, 15, 600, 60),
    timer: {
      durationSeconds: duration,
      remainingSeconds: timer.running === true ? remaining : remaining,
      running: timer.running === true && clampInteger(timer.endsAt, 0, Number.MAX_SAFE_INTEGER, 0) > Date.now(),
      endsAt: timer.running === true && clampInteger(timer.endsAt, 0, Number.MAX_SAFE_INTEGER, 0) > Date.now() ? clampInteger(timer.endsAt, 0, Number.MAX_SAFE_INTEGER, 0) : 0
    },
    days,
    flashcards,
    exam: {
      title: cleanText(exam.title, 120),
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(exam.date || '')) ? String(exam.date) : ''
    }
  };
}

export function localStudyDayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

export function addStudyTask(state, { id, title, subject = '', day = localStudyDayKey(), createdAt = Date.now() }) {
  const current = normalizeOfflineStudyState(state);
  const cleanTitle = cleanText(title, 160);
  if (!cleanTitle || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return current;
  const record = current.days[day] || { minutes: 0, sessions: 0, tasks: [] };
  if (record.tasks.length >= MAX_TASKS_PER_DAY) return current;
  record.tasks = [...record.tasks, {
    id: cleanText(id, 100) || 'task-' + createdAt,
    title: cleanTitle,
    subject: cleanText(subject, 50),
    done: false,
    createdAt: clampInteger(createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now())
  }];
  return { ...current, days: { ...current.days, [day]: record } };
}

export function toggleStudyTask(state, id, day = localStudyDayKey()) {
  const current = normalizeOfflineStudyState(state);
  const record = current.days[day];
  if (!record) return current;
  return {
    ...current,
    days: {
      ...current.days,
      [day]: {
        ...record,
        tasks: record.tasks.map(task => task.id === id ? { ...task, done: !task.done } : task)
      }
    }
  };
}

export function removeStudyTask(state, id, day = localStudyDayKey()) {
  const current = normalizeOfflineStudyState(state);
  const record = current.days[day];
  if (!record) return current;
  return {
    ...current,
    days: {
      ...current.days,
      [day]: { ...record, tasks: record.tasks.filter(task => task.id !== id) }
    }
  };
}

export function getDailyStudyStats(state, day = localStudyDayKey()) {
  const record = normalizeOfflineStudyState(state).days[day] || { minutes: 0, sessions: 0, tasks: [] };
  const completedTasks = record.tasks.filter(task => task.done).length;
  return {
    minutes: record.minutes,
    sessions: record.sessions,
    tasks: record.tasks.length,
    completedTasks,
    taskPercent: record.tasks.length ? Math.round(completedTasks / record.tasks.length * 100) : 0
  };
}

export function recordOfflineFocusSession(state, minutes, day = localStudyDayKey()) {
  const current = normalizeOfflineStudyState(state);
  const amount = clampInteger(minutes, 1, 180, 25);
  const record = current.days[day] || { minutes: 0, sessions: 0, tasks: [] };
  return {
    ...current,
    focusMinutes: current.focusMinutes + amount,
    focusSessions: current.focusSessions + 1,
    days: {
      ...current.days,
      [day]: { ...record, minutes: record.minutes + amount, sessions: record.sessions + 1 }
    }
  };
}

export function addOfflineFlashcard(state, { id, question, answer, now = Date.now() }) {
  const current = normalizeOfflineStudyState(state);
  const cleanQuestion = cleanText(question, 1000);
  const cleanAnswer = cleanText(answer, 3000);
  if (!cleanQuestion || !cleanAnswer || current.flashcards.length >= MAX_FLASHCARDS) return current;
  return {
    ...current,
    flashcards: [...current.flashcards, {
      id: cleanText(id, 100) || 'card-' + now,
      question: cleanQuestion,
      answer: cleanAnswer,
      stage: 0,
      dueAt: 0,
      createdAt: clampInteger(now, 0, Number.MAX_SAFE_INTEGER, Date.now())
    }]
  };
}

export function getNextOfflineFlashcard(state, now = Date.now()) {
  const cards = normalizeOfflineStudyState(state).flashcards;
  return cards.filter(card => card.dueAt <= now).sort((a, b) => a.dueAt - b.dueAt || a.createdAt - b.createdAt)[0] || null;
}

export function getUpcomingOfflineFlashcard(state, now = Date.now()) {
  const cards = normalizeOfflineStudyState(state).flashcards;
  return cards.filter(card => card.dueAt > now).sort((a, b) => a.dueAt - b.dueAt)[0] || null;
}

export function reviewOfflineFlashcard(state, id, remembered, now = Date.now()) {
  const current = normalizeOfflineStudyState(state);
  const intervals = [0, 1, 3, 7];
  return {
    ...current,
    flashcards: current.flashcards.map(card => {
      if (card.id !== id) return card;
      const stage = remembered ? Math.min(3, card.stage + 1) : 0;
      const dueAt = now + (remembered ? intervals[stage] * DAY_MS : 10 * 60 * 1000);
      return { ...card, stage, dueAt };
    })
  };
}

export function getExamCountdown(state, now = new Date()) {
  const exam = normalizeOfflineStudyState(state).exam;
  if (!exam.title || !exam.date) return null;
  const target = new Date(exam.date + 'T00:00:00');
  if (!Number.isFinite(target.getTime())) return null;
  const current = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.ceil((target.getTime() - current.getTime()) / DAY_MS));
}

export function getStudyStreak(state, today = localStudyDayKey()) {
  const current = normalizeOfflineStudyState(state);
  const [year, month, day] = today.split('-').map(Number);
  let cursor = new Date(year, month - 1, day);
  let streak = 0;
  while (streak < 365) {
    const key = localStudyDayKey(cursor);
    const record = current.days[key];
    const active = Boolean(record && (record.minutes > 0 || record.tasks.some(task => task.done)));
    if (!active) break;
    streak += 1;
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 1);
  }
  return streak;
}

function cleanText(value, maxLength) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength);
}
function clampInteger(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.floor(number))) : fallback;
}
