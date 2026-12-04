import test from 'node:test';
import assert from 'node:assert/strict';
import { avatarCrop } from '../../scripts/portal/profile.mjs';

test('avatar crop centers by default and reaches edges without showing blank space', () => {
  assert.deepEqual(avatarCrop(800, 400, 1, 0, 0), { side: 400, x: 200, y: 0 });
  assert.deepEqual(avatarCrop(800, 400, 2, -100, 100), { side: 200, x: 0, y: 200 });
  assert.deepEqual(avatarCrop(400, 800, 2, 100, -100), { side: 200, x: 200, y: 0 });
});
