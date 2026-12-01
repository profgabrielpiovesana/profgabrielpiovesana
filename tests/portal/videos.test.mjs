import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlaybackTracker, getYouTubeId } from '../../scripts/portal/videos.mjs';

test('accepts individual video links and rejects playlist-only and external lookalikes', () => {
  const id = 'M7lc1UVf-VE';
  for (const input of [id, `https://youtu.be/${id}?si=test`, `https://www.youtube.com/watch?v=${id}&list=x`]) {
    assert.equal(getYouTubeId(input), id);
  }
  assert.equal(getYouTubeId('https://www.youtube.com/playlist?list=abc'), null);
  assert.equal(getYouTubeId(`https://youtube.com.example/watch?v=${id}`), null);
});

test('records played intervals, skips seeking jumps and starts new intervals after pause', () => {
  const tracker = createPlaybackTracker();
  const sample = (time, clock, playing = true, rate = 1) => tracker.sample({ time, clock, playing, rate });
  sample(0, 0);
  sample(0.5, 500);
  sample(1, 1000);
  sample(97, 1500);
  sample(97.5, 2000);
  sample(98, 2500, false);
  sample(99, 4000);
  sample(99.5, 4500);
  assert.deepEqual(tracker.take(1000), [{ i: 0, f: 10 }, { i: 970, f: 980 }, { i: 990, f: 995 }]);
  assert.deepEqual(tracker.take(1000), []);
});

test('credits different playback speeds but does not infer playback during sampling gaps', () => {
  const tracker = createPlaybackTracker();
  tracker.sample({ time: 4, clock: 0, playing: true, rate: 2 });
  tracker.sample({ time: 5, clock: 500, playing: true, rate: 2 });
  tracker.sample({ time: 15, clock: 5500, playing: true, rate: 2 });
  assert.deepEqual(tracker.take(200), [{ i: 40, f: 50 }]);
});
