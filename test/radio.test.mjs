import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { database } from '../server/db.mjs';
import { createApp } from '../server/app.mjs';
import { config } from '../server/config.mjs';
import { radio } from '../server/scheduler.mjs';
import { hashPassword } from '../server/auth.mjs';

const origin = 'https://site.example';

async function setup(t) {
  const data = mkdtempSync(join(tmpdir(), 'blessingsoul-test-'));
  const settings = config({ DATA_DIR: data, PUBLIC_ORIGIN: origin, APPROVED_AUDIO_HOSTS: 'audio.example' });
  const db = database(settings.database);
  const app = await createApp(settings, db);
  t.after(async () => { await app.close(); db.close(); rmSync(data, { recursive: true }); });
  return { app, db, settings };
}

test('retorna status sem acervo e só permite a origem do frontend no preflight', async t => {
  const { app } = await setup(t);
  assert.equal((await app.inject('/api/health')).statusCode, 200);
  const status = (await app.inject('/api/radio')).json();
  assert.equal(status.playable, false);
  assert.equal(status.playback, null);
  assert.equal((await app.inject('/api/admin/dashboard')).statusCode, 401);
  const cors = await app.inject({ method: 'OPTIONS', url: '/api/admin/session', headers: { origin } });
  assert.equal(cors.statusCode, 204);
  assert.equal(cors.headers['access-control-allow-origin'], origin);
  assert.equal((await app.inject({ method: 'OPTIONS', url: '/api/admin/session', headers: { origin: 'https://other.example' } })).statusCode, 403);
});

test('autentica, cadastra URL autorizada, programa e revoga a sessão', async t => {
  const { app, db } = await setup(t);
  const password = 'teste-radio-apenas-local';
  db.query("INSERT INTO users(login,password,role) VALUES (?,?,'admin')", ['admin', await hashPassword(password)]);
  const signIn = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { login: 'admin', password } });
  assert.equal(signIn.statusCode, 200);
  const headers = { origin, authorization: 'Bearer ' + signIn.json().token };
  const send = (url, payload) => app.inject({ method: 'POST', url, headers, payload });
  const track = { title: 'Louvor', artist: 'Coral', playlist: 'Manhã', authorized: true, duration: 180, cors: false };
  assert.equal((await send('/api/admin/tracks/url', { ...track, url: 'https://other.example/test.mp3' })).statusCode, 400);
  assert.equal((await send('/api/admin/tracks/url', { ...track, url: 'https://audio.example/test.mp3' })).statusCode, 200);
  const radio = (await app.inject('/api/radio')).json();
  assert.equal(radio.playback.url, 'https://audio.example/test.mp3');
  const slot = { name: 'Manhã de louvor', playlist: 'Manhã', day: 1, start: 60, end: 120 };
  assert.equal((await send('/api/admin/programs', slot)).statusCode, 200);
  assert.equal((await send('/api/admin/programs', { ...slot, start: 90 })).statusCode, 409);
  assert.equal((await app.inject('/api/schedule')).json().events[0].name, slot.name);
  assert.equal((await app.inject({ url: '/api/admin/dashboard', headers })).json().resources.libraryBytes, 0);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/admin/session', headers })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/admin/session', headers })).statusCode, 401);
});

test('mantém o relógio compartilhado e corta a rotação nos limites dos programas', async t => {
  const { db } = await setup(t);
  db.query("INSERT INTO tracks(title,artist,playlist,duration_ms,source,url) VALUES ('A','','normal',90000,'url','https://audio.example/a.mp3')");
  db.query("INSERT INTO tracks(title,artist,playlist,duration_ms,source,url) VALUES ('B','','programada',90000,'url','https://audio.example/b.mp3')");
  db.query("INSERT INTO programs(name,playlist,day,start,end) VALUES ('Programa','programada',1,480,481)");
  const engine = radio(db);
  const starts = Date.parse('2026-12-07T11:00:00Z');
  assert.equal(engine.status(starts - 250).playback.remainingMs, 250);
  assert.equal(engine.status(starts + 1000).song.title, 'B');
  assert.equal(engine.status(starts + 1000).playback.offsetMs, 1000);
  assert.equal(engine.status(starts + 1000).playback.remainingMs, 59000);
  assert.ok(engine.status(starts + 60001).history.some(track => track.title === 'B'));
});

test('preserva moderação de orações, consentimento e limitação por origem', async t => {
  const { app } = await setup(t);
  const send = (headers, consent) => app.inject({ method: 'POST', url: '/api/prayers', headers, payload: { message: 'Pedimos oração pela paz.', consent } });
  assert.equal((await send({}, true)).statusCode, 403);
  assert.equal((await send({ origin }, false)).statusCode, 400);
  assert.equal((await send({ origin }, true)).statusCode, 201);
  assert.equal((await send({ origin }, true)).statusCode, 201);
  assert.equal((await send({ origin }, true)).statusCode, 429);
});

test('mantém o orçamento conjunto de mídia e RTMP em SQLite', async t => {
  const { db } = await setup(t);
  const { monitoring } = await import('../server/metrics.mjs');
  const local = monitoring({ egressBytes: 200 }, db);
  assert.equal(local.use('audio', 140), true);
  assert.equal(local.use('video', 60), true);
  assert.equal(local.use('audio', 1), false);
  local.close();
  const restarted = monitoring({ egressBytes: 200 }, db);
  try {
    assert.equal(restarted.remaining(), 0);
    assert.equal(restarted.use('video', 1), false);
  } finally {
    restarted.close();
  }
});

test('produção exige persistência montada no backend', () => {
  assert.throws(() => config({ NODE_ENV: 'production', PUBLIC_ORIGIN: origin, DATA_DIR: '/tmp/volume-inexistente' }),
    /volume montado/);
});

test('autoriza o host público do R2 e recusa credenciais incompletas', () => {
  const complete = {
    R2_ACCOUNT_ID: 'a'.repeat(32), R2_ACCESS_KEY_ID: 'key', R2_SECRET_ACCESS_KEY: 'secret',
    R2_BUCKET: 'blessingsoul-audio', R2_PUBLIC_HOST: 'audio.example',
  };
  const settings = config(complete);
  assert.equal(settings.r2.publicHost, 'audio.example');
  assert.ok(settings.approvedHosts.has('audio.example'));
  assert.throws(() => config({ R2_BUCKET: 'blessingsoul-audio' }), /R2_/);
});

test('corta gravações R2 ao atingir o orçamento mensal de Classe A', async t => {
  const { db, settings } = await setup(t);
  const { monitoring } = await import('../server/metrics.mjs');
  const local = monitoring({ ...settings, r2: {}, r2ClassA: 1, egressBytes: 1000 }, db);
  assert.equal(local.use('r2', 1), true);
  assert.equal(local.use('r2', 1), false);
  assert.equal(local.snapshot(0).r2ClassA, 1);
  local.close();
});
