import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const themes = ['adoracao', 'amanhecer', 'estrelas', 'natureza', 'oracao', 'noturno', 'minimalista'];

export function config(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://localhost:4200');
  if (!['https:', 'http:'].includes(origin.protocol) || (production && origin.protocol !== 'https:') ||
      origin.href !== origin.origin + '/') throw new Error('Configure PUBLIC_ORIGIN com a origem do frontend.');
  const data = resolve(env.DATA_DIR || './data');
  if (production && env.ALLOW_EPHEMERAL_STORAGE !== 'true') {
    const mounted = readFileSync('/proc/self/mountinfo', 'utf8').split('\n').some(line => line.split(' ')[4] === data);
    if (!mounted) throw new Error('DATA_DIR precisa apontar para o volume montado da rádio.');
  }
  const number = (name, fallback, min, max) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Valor inválido em ${name}.`);
    return value;
  };
  const secret = name => env[`${name}_FILE`] ? readFileSync(env[`${name}_FILE`], 'utf8').trim() : env[name]?.trim();
  const approvedHosts = new Set((env.APPROVED_AUDIO_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean));
  const r2Values = {
    accountId: secret('R2_ACCOUNT_ID'), accessKey: secret('R2_ACCESS_KEY_ID'),
    secretKey: secret('R2_SECRET_ACCESS_KEY'), bucket: env.R2_BUCKET?.trim(),
    publicHost: env.R2_PUBLIC_HOST?.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''),
  };
  const r2Configured = Object.values(r2Values).some(Boolean);
  if (r2Configured) {
    if (Object.values(r2Values).some(value => !value) || !/^[a-z0-9-]{3,63}$/.test(r2Values.bucket) ||
        !/^[a-f0-9]{32}$/.test(r2Values.accountId) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(r2Values.publicHost)) {
      throw new Error('Complete R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET e R2_PUBLIC_HOST.');
    }
    approvedHosts.add(r2Values.publicHost);
  }
  if ([...approvedHosts].some(host => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host))) {
    throw new Error('Use nomes DNS exatos em APPROVED_AUDIO_HOSTS.');
  }
  const rtmp = secret('RTMP_URL');
  if (rtmp) {
    const url = URL.parse(rtmp);
    if (!url?.hostname || !['rtmp:', 'rtmps:'].includes(url.protocol) || url.username || url.password || url.hash ||
        url.pathname.length < 2 || /\s/.test(rtmp)) throw new Error('Destino RTMP inválido.');
  }
  const preset = env.VIDEO_PRESET || '480';
  if (!['480', '720'].includes(preset)) throw new Error('VIDEO_PRESET precisa ser 480 ou 720.');
  return {
    production, origin: origin.origin, port: number('PORT', 3000, 1024, 65535), data,
    database: resolve(data, 'blessingsoul.sqlite'), approvedHosts,
    uploadBytes: number('MAX_UPLOAD_MIB', 20, 1, 100) * 2 ** 20,
    libraryBytes: number('MAX_LIBRARY_MIB', 250, 1, 10240) * 2 ** 20,
    egressBytes: number('MONTHLY_EGRESS_MIB', 1024, 1, 1048576) * 2 ** 20,
    r2ClassA: number('R2_CLASS_A_LIMIT', 500000, 1, 1000000),
    maxListeners: number('MAX_FILE_CONNECTIONS', 10, 1, 100),
    r2: r2Configured ? r2Values : null,
    video: {
      target: rtmp, width: preset === '720' ? 720 : 480, height: preset === '720' ? 1280 : 854,
      fps: number('VIDEO_FPS', 15, 10, 30),
      bitrate: number('VIDEO_BITRATE_KBPS', preset === '720' ? 1100 : 650, 250, 3000),
    },
  };
}
