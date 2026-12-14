import { spawn } from 'node:child_process';
import { unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { remoteAudio } from './source.mjs';

const sampleRate = 44100;
const byteRate = sampleRate * 4;
const audioFormat = 'mp3,aac,ogg,flac,wav,mov,mp4,m4a,3gp,3g2,mj2';
const original = resolve('public/horizonte.webp');
const logo = resolve('public/icone-192.png');

function processExit(child) {
  return new Promise(resolve => {
    child.once('error', () => resolve(1));
    child.once('close', code => resolve(code ?? 1));
  });
}

export function videoArgs(video, image) {
  const bitrate = video.bitrate;
  return ['-hide_banner', '-nostdin', '-loglevel', 'warning', '-stats_period', '2', '-progress', 'pipe:3',
    '-filter_threads', '1', '-re', '-thread_queue_size', '128', '-f', 's16le', '-ar', String(sampleRate), '-ac', '2', '-i', 'pipe:0',
    '-loop', '1', '-framerate', String(video.fps), '-i', image,
    '-map', '1:v:0', '-map', '0:a:0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-tune', 'stillimage', '-threads:v', '1', '-g', String(video.fps * 2), '-keyint_min', String(video.fps * 2),
    '-b:v', `${bitrate}k`, '-maxrate', `${bitrate}k`, '-bufsize', `${bitrate * 2}k`,
    '-c:a', 'aac', '-b:a', '64k', '-threads:a', '1', '-shortest', '-f', 'flv', '-rw_timeout', '10000000', video.target];
}

async function write(output, chunk, signal) {
  signal.throwIfAborted();
  if (!output.write(chunk)) await once(output, 'drain', { signal });
}

async function feed(output, options, radio, files, signal) {
  const silence = Buffer.alloc(byteRate / 5);
  let cursor = Date.now();
  while (!signal.aborted) {
    cursor = Math.max(cursor, Date.now() - 2000);
    const active = radio.current(cursor);
    if (!active) {
      await write(output, silence, signal);
      cursor += 200;
      continue;
    }
    const { track } = active;
    const local = track.source === 'file';
    const deadline = new AbortController();
    const currentSignal = AbortSignal.any([signal, deadline.signal]);
    let input;
    let decoder;
    try {
      if (!local) input = await remoteAudio(track.url, options.approvedHosts, currentSignal);
      const start = (active.offset / 1000).toFixed(3);
      const duration = Math.max(0.001, (active.end - cursor) / 1000);
      decoder = spawn('ffmpeg', ['-nostdin', '-loglevel', 'error', '-threads', '1',
        '-protocol_whitelist', local ? 'file' : 'pipe', '-format_whitelist', audioFormat,
        ...(local ? ['-ss', start] : []), '-i', local ? files.path(track.filename) : 'pipe:0',
        ...(local ? [] : ['-ss', start]), '-t', duration.toFixed(3), '-vn', '-ac', '2',
        '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'],
      { stdio: [local ? 'ignore' : 'pipe', 'pipe', 'ignore'], signal: currentSignal });
      const closed = processExit(decoder);
      if (input) void pipeline(input, decoder.stdin, { signal: currentSignal }).catch(() => undefined);
      const target = Math.floor(duration * sampleRate) * 4;
      let decoded = 0;
      for await (const chunk of decoder.stdout) {
        const accepted = chunk.subarray(0, Math.max(0, target - decoded));
        if (accepted.length) await write(output, accepted, currentSignal);
        decoded += accepted.length;
      }
      await closed;
      let missing = Math.max(0, target - decoded);
      while (missing && !currentSignal.aborted) {
        const part = Math.min(missing, silence.length);
        await write(output, silence.subarray(0, part), currentSignal);
        missing -= part;
      }
      cursor = active.end;
    } catch {
      if (!signal.aborted) await write(output, silence, signal);
      cursor += 200;
    } finally {
      deadline.abort();
      input?.destroy();
    }
  }
}

export async function encode(options, radio, files, signal, progress) {
  const video = options.video;
  const image = resolve(options.data, 'rtmp-scene.jpg');
  try {
    const scene = spawn('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-filter_complex_threads', '1',
      '-i', original, '-i', logo, '-filter_complex',
      `[0:v]scale=${video.width}:${video.height}:force_original_aspect_ratio=increase,crop=${video.width}:${video.height},eq=brightness=-0.19[bg];[1:v]scale=${Math.round(video.width / 5)}:-1[logo];[bg][logo]overlay=(W-w)/2:H*0.26,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text=BlessingSoul:fontcolor=white:fontsize=${Math.round(video.width / 13)}:x=(w-tw)/2:y=h*0.44,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text=Rádio Gospel:fontcolor=0xefbe65:fontsize=${Math.round(video.width / 23)}:x=(w-tw)/2:y=h*0.51`,
      '-frames:v', '1', '-threads', '1', image], { stdio: 'ignore', signal });
    if (await processExit(scene)) throw new Error('Falha ao compor a imagem vertical.');
    signal.throwIfAborted();
    const ffmpeg = spawn('ffmpeg', videoArgs(video, image), { stdio: ['pipe', 'ignore', 'pipe', 'pipe'], signal });
    const closed = processExit(ffmpeg);
    const input = new AbortController();
    const feeding = feed(ffmpeg.stdin, options, radio, files, AbortSignal.any([signal, input.signal]))
      .catch(() => ffmpeg.kill()).finally(() => ffmpeg.stdin.end());
    ffmpeg.stdin.on('error', () => input.abort());
    let denied = false;
    const errors = createInterface({ input: ffmpeg.stderr });
    errors.on('line', line => {
      if (/unauthorized|forbidden|authentication fail|publish\.badname|publish\.denied|invalid stream.?key/i.test(line)) denied = true;
    });
    const reports = createInterface({ input: ffmpeg.stdio[3] });
    let frames = 0;
    let lastProgress = Date.now();
    reports.on('line', line => {
      const count = Number(/^frame=\s*(\d+)$/.exec(line)?.[1]);
      if (count > frames) {
        frames = count;
        lastProgress = Date.now();
        progress();
      }
    });
    const watchdog = setInterval(() => { if (Date.now() - lastProgress > 25000) ffmpeg.kill(); }, 3000);
    await closed;
    clearInterval(watchdog);
    input.abort();
    await feeding;
    if (!signal.aborted) throw Object.assign(new Error(denied ? 'O destino rejeitou a autorização.' : 'Conexão RTMP interrompida.'), { permanent: denied });
  } finally {
    try { unlinkSync(image); } catch { /* The scene may not have been generated. */ }
  }
}
