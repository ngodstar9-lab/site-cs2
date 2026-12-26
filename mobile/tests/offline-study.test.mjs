import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createOfflineStudyState,
  normalizeOfflineStudyState,
  localStudyDayKey,
  addStudyTask,
  toggleStudyTask,
  removeStudyTask,
  getDailyStudyStats,
  recordOfflineFocusSession,
  addOfflineFlashcard,
  getNextOfflineFlashcard,
  getUpcomingOfflineFlashcard,
  reviewOfflineFlashcard,
  getExamCountdown,
  getStudyStreak
} from '../src/offline-study.js';

test('offline study state normalizes untrusted or corrupted stored values', () => {
  const clean = normalizeOfflineStudyState({ timer: { durationSeconds: -2, running: true }, flashcards: [{ question: 'Q', answer: 'A' }] });
  assert.equal(clean.version, 1);
  assert.equal(clean.timer.durationSeconds, 60);
  assert.equal(clean.flashcards.length, 1);
});

test('daily tasks are added, completed and removed without losing other study data', () => {
  const day = '2026-12-26';
  let state = addStudyTask(createOfflineStudyState(), { id: 'a', title: 'تمرین ریاضی', subject: 'ریاضی', day });
  state = addStudyTask(state, { id: 'b', title: 'مرور زبان', subject: 'انگلیسی', day });
  state = toggleStudyTask(state, 'a', day);
  assert.deepEqual(getDailyStudyStats(state, day), { minutes: 0, sessions: 0, tasks: 2, completedTasks: 1, taskPercent: 50 });
  state = removeStudyTask(state, 'b', day);
  assert.equal(getDailyStudyStats(state, day).tasks, 1);
});

test('focus sessions update lifetime and daily statistics and create a study streak', () => {
  let state = recordOfflineFocusSession(createOfflineStudyState(), 25, '2026-12-26');
  state = recordOfflineFocusSession(state, 15, '2026-12-25');
  assert.equal(state.focusSessions, 2);
  assert.equal(state.focusMinutes, 40);
  assert.equal(getDailyStudyStats(state, '2026-12-26').minutes, 25);
  assert.equal(getStudyStreak(state, '2026-12-26'), 2);
});

test('flashcards use spaced review intervals and return an available card first', () => {
  const now = 1_800_000_000_000;
  let state = addOfflineFlashcard(createOfflineStudyState(), { id: 'c1', question: '۲+۲؟', answer: '۴', now });
  assert.equal(getNextOfflineFlashcard(state, now).id, 'c1');
  state = reviewOfflineFlashcard(state, 'c1', true, now);
  assert.equal(state.flashcards[0].stage, 1);
  assert.equal(state.flashcards[0].dueAt, now + 24 * 60 * 60 * 1000);
  assert.equal(getNextOfflineFlashcard(state, now + 1000), null);
  assert.equal(getUpcomingOfflineFlashcard(state, now + 1000).id, 'c1');
  assert.equal(getNextOfflineFlashcard(state, now + 24 * 60 * 60 * 1000).id, 'c1');
});

test('exam countdown uses calendar dates and returns null until configured', () => {
  const empty = createOfflineStudyState();
  assert.equal(getExamCountdown(empty, new Date('2026-12-26T12:00:00')), null);
  const state = { ...empty, exam: { title: 'آزمون', date: '2026-12-29' } };
  assert.equal(getExamCountdown(state, new Date('2026-12-26T20:00:00')), 3);
});

test('local study day keys use local calendar components', () => {
  assert.equal(localStudyDayKey(new Date(2026, 11, 26)), '2026-12-26');
});
