import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveAdminFeatureMap } from '../../supabase/functions/_shared/feature-policy.js';

const keys = ['astral_ai', 'learning_center', 'math_solver', 'exam_prep'];

test('admin defaults to all features unless an explicit override denies one', () => {
  const result = effectiveAdminFeatureMap(keys, { math_solver: false, exam_prep: true });
  assert.deepEqual(result, {
    astral_ai: true,
    learning_center: true,
    math_solver: false,
    exam_prep: true,
  });
});

test('admin may re-enable an explicitly blocked feature', () => {
  const result = effectiveAdminFeatureMap(keys, { math_solver: true });
  assert.equal(result.math_solver, true);
});

test('blocked account disables all admin features regardless of overrides', () => {
  const result = effectiveAdminFeatureMap(keys, { astral_ai: true }, true);
  assert.deepEqual(result, {
    astral_ai: false,
    learning_center: false,
    math_solver: false,
    exam_prep: false,
  });
});
