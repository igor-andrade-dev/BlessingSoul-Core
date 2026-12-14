import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream, mkdirSync, statfsSync } from 'node:fs';
import { rename, rm, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { audit } from './db.mjs';
import { storage } from './r2.mjs';

const exec = promisify(execFile);
const formats = {
  mp3: 'audio/mpeg', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg',
  flac: 'audio/flac', wav: 'audio/wav', m4a: 'audio/mp4',
};

export function sourceUrl(value, approvedHosts) {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      !approvedHosts.has(url.hostname)) throw Object.assign(new Error('Use URL HTTPS pública de um domínio autorizado.'), { statusCode: 400 });
  return url;
}

async function identify(path) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file',
    '-format_whitelist', 'mp3,aac,ogg,flac,wav,mov,mp4,m4a,3gp,3g2,mj2', '-show_entries',
    'format=duration,format_name:stream=codec_type,codec_name:stream_disposition=attached_pic',
    '-of', 'json', path], { timeout: 8000, maxBuffer: 16000 });
  const { format, streams } = JSON.parse(stdout);
  const streamsAudio = streams.filter(item => item.codec_type === 'audio');
  const hasVideo = streams.some(item => item.codec_type === 'video' && !item.disposition?.attached_pic);
  const names = format.format_name.split(',');
  const extension = names.includes('m4a') && streamsAudio[0]?.codec_name === 'aac' ? 'm4a' : names[0];
  const duration = Math.round(Number(format.duration) * 1000);
  if (streamsAudio.length !== 1 || hasVideo || !formats[extension] || !Number.isFinite(duration) || duration < 1000 || duration > 3600000) {
    throw new Error('Formato fora do catálogo permitido.');
  }
  return { duration, extension, mime: formats[extension] };
}

export function filesystem(options, db, monitor) {
  const dir = resolve(options.data, 'audio');
  const remote = storage(options.r2);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let uploading = false;
  let readers = 0;

  async function upload(meta, payload, actor, update) {
    if (uploading) throw Object.assign(new Error('Já existe um upload em andamento.'), { statusCode: 409 });
    uploading = true;
    const temp = resolve(dir, `.upload-${randomUUID()}`);
    let destination;
    try {
      let size = 0;
      const used = db.query('SELECT coalesce(sum(bytes),0) AS bytes FROM tracks').rows[0].bytes;
      const disk = statfsSync(dir);
      const max = Math.min(options.uploadBytes, options.libraryBytes - used, disk.bavail * disk.bsize - 16 * 2 ** 20);
      await pipeline(payload, new Transform({
        transform(chunk, _encoding, callback) {
          size += chunk.length;
          callback(size > max ? Object.assign(new Error('Limite de armazenamento ou de upload atingido.'), { statusCode: 413 }) : null, chunk);
        },
      }), createWriteStream(temp, { mode: 0o600, flags: 'wx' }));
      let info;
      try { info = await identify(temp); }
      catch { throw Object.assign(new Error('Envie áudio MP3, AAC, M4A, Ogg, FLAC ou WAV de até uma hora.'), { statusCode: 422 }); }
      const filename = `${randomUUID()}.${info.extension}`;
      if (remote) {
        if (!monitor.use('r2', 1)) throw Object.assign(new Error('Limite mensal de gravações no R2 atingido.'), { statusCode: 413 });
        await remote.put(temp, filename, info.mime);
        try {
          const id = db.transaction(() => {
            const row = db.query(`INSERT INTO tracks(title,artist,playlist,duration_ms,source,url,filename,mime,bytes,cors)
              VALUES (?,?,?,?,'url',?,?,?,?,1) RETURNING id`,
              [meta.title, meta.artist, meta.playlist, info.duration, remote.publicUrl(filename), filename, info.mime, size]).rows[0];
            audit(db, actor, 'faixa.upload', row.id);
            update();
            return row.id;
          });
          return id;
        } catch (error) {
          await remote.remove(filename).catch(() => undefined);
          throw error;
        }
      }
      destination = resolve(dir, filename);
      await rename(temp, destination);
      const id = db.transaction(() => {
        const row = db.query(`INSERT INTO tracks(title,artist,playlist,duration_ms,source,filename,mime,bytes)
          VALUES (?,?,?,?,'file',?,?,?) RETURNING id`,
          [meta.title, meta.artist, meta.playlist, info.duration, filename, info.mime, size]).rows[0];
        audit(db, actor, 'faixa.upload', row.id);
        update();
        return row.id;
      });
      destination = undefined;
      return id;
    } finally {
      uploading = false;
      await rm(temp, { force: true });
      if (destination) await rm(destination, { force: true });
    }
  }

  async function stream(request, reply) {
    const track = db.query("SELECT filename,mime FROM tracks WHERE id=? AND source='file'", [request.params.id]).rows[0];
    if (!track) return reply.code(404).send({ error: 'Áudio indisponível.' });
    const filename = resolve(dir, track.filename);
    const file = await stat(filename).catch(() => null);
    if (!file?.isFile()) return reply.code(404).send({ error: 'Áudio indisponível.' });
    const size = file.size;
    let start = 0;
    let end = size - 1;
    const range = request.headers.range;
    if (range) {
      const match = /^bytes=(\d{0,16})-(\d{0,16})$/.exec(range);
      if (!match || (!match[1] && !match[2])) return reply.code(416).header('Content-Range', `bytes */${size}`).send();
      if (match[1]) {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      } else start = Math.max(0, size - Number(match[2]));
      if (start >= size || start > end) return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    }
    if (request.method !== 'HEAD' && (readers >= options.maxListeners || monitor.remaining() < 1)) {
      return reply.code(503).send({ error: 'Capacidade de áudio armazenado atingida.' });
    }
    if (range) reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`);
    reply.type(track.mime).header('Accept-Ranges', 'bytes').header('Content-Length', end - start + 1);
    if (request.method === 'HEAD') return reply.send();
    readers++;
    const source = createReadStream(filename, { start, end, highWaterMark: 32 * 1024 });
    const counting = new Transform({
      transform(chunk, _encoding, callback) {
        if (!monitor.use('audio', chunk.length)) return callback(new Error('Orçamento de dados atingido.'));
        callback(null, chunk);
      },
    });
    reply.raw.once('close', () => source.destroy());
    void pipeline(source, counting).catch(() => counting.destroy());
    source.once('close', () => { readers--; });
    return reply.send(counting);
  }

  return {
    upload, stream, readers: () => readers, path: filename => resolve(dir, filename),
    async remove(filename) {
      await rm(resolve(dir, filename), { force: true });
      if (remote) {
        await remote.remove(filename);
        monitor.use('r2', 1);
      }
    },
  };
}
