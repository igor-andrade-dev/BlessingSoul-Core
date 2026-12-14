import { mkdirSync, writeFileSync } from 'node:fs';
import { config } from '../server/config.mjs';

const options = config();
const origin = process.env.NORTHFLANK_PUBLIC_ORIGIN?.trim() || options.origin;
if (!URL.parse(origin) || URL.parse(origin).protocol !== 'https:') {
  throw new Error('Defina NORTHFLANK_PUBLIC_ORIGIN com a origem HTTPS do Pages.');
}
const variables = {
  NODE_ENV: 'production',
  BIND_HOST: '0.0.0.0',
  PORT: '3000',
  DATA_DIR: '/data',
  PUBLIC_ORIGIN: origin,
  APPROVED_AUDIO_HOSTS: [...options.approvedHosts].join(','),
  MAX_UPLOAD_MIB: String(options.uploadBytes / 2 ** 20),
  MAX_LIBRARY_MIB: String(options.libraryBytes / 2 ** 20),
  MONTHLY_EGRESS_MIB: String(options.egressBytes / 2 ** 20),
  MAX_FILE_CONNECTIONS: String(options.maxListeners),
  R2_CLASS_A_LIMIT: String(options.r2ClassA),
  VIDEO_PRESET: options.video.width === 720 ? '720' : '480',
  VIDEO_FPS: String(options.video.fps),
};
if (options.r2) {
  Object.assign(variables, {
    R2_ACCOUNT_ID: options.r2.accountId,
    R2_ACCESS_KEY_ID: options.r2.accessKey,
    R2_SECRET_ACCESS_KEY: options.r2.secretKey,
    R2_BUCKET: options.r2.bucket,
    R2_PUBLIC_HOST: options.r2.publicHost,
  });
}
mkdirSync('infra', { recursive: true });
writeFileSync('infra/northflank.runtime.json', JSON.stringify({ secrets: { variables } }), { mode: 0o600 });
const project = process.env.NORTHFLANK_PROJECT || 'blessingsoul';
const group = process.env.NORTHFLANK_SECRET_GROUP || 'blessingsoul';
console.log(`Arquivo gerado com ${Object.keys(variables).length} chaves (RTMP omitido).`);
console.log('Importe depois do login na CLI, sem aplicar ainda:');
console.log(`northflank patch secret --project ${project} --secret ${group} --file infra/northflank.runtime.json`);
console.log('O PATCH substitui o mapa inteiro do grupo. Confira o projeto e o grupo de segredos antes de aplicar.');
