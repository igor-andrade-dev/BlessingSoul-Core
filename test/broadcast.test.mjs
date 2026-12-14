import assert from 'node:assert/strict';
import { test } from 'node:test';
import { config } from '../server/config.mjs';
import { videoArgs } from '../broadcast/encoder.mjs';
import { broadcast } from '../broadcast/app.mjs';

test('entrega os dois presets verticais com codificação leve', () => {
  assert.throws(() => config({ VIDEO_PRESET: '1080' }), /VIDEO_PRESET/);
  const defaults = config({}).video;
  assert.deepEqual([defaults.width, defaults.height, defaults.fps], [480, 854, 15]);
  const higher = config({ VIDEO_PRESET: '720', VIDEO_FPS: '30' }).video;
  assert.deepEqual([higher.width, higher.height, higher.fps], [720, 1280, 30]);
  const args = videoArgs({ ...defaults, target: 'rtmp://localhost/live/testing' }, 'scene.jpg');
  assert.ok(args.includes('ultrafast'));
  assert.ok(args.includes('-threads:v'));
  assert.equal(args.at(-1), 'rtmp://localhost/live/testing');
});

test('evita duplicar envio e mantém o destino fora do status', async () => {
  const option = config({ RTMP_URL: 'rtmp://localhost/live/private' });
  const transmission = broadcast(option, { current: () => ({}) }, {}, { remaining: () => 100000, use: () => true },
    (_options, _radio, _files, signal, progress) => {
      progress();
      return new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    });
  assert.equal(transmission.start(), 202);
  assert.equal(transmission.status().state, 'streaming');
  assert.equal(transmission.start(), 409);
  assert.doesNotMatch(JSON.stringify(transmission.status()), /private/);
  assert.equal(transmission.stop(), 202);
  await transmission.close();
  assert.equal(transmission.status().state, 'idle');
});
