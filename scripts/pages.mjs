import { writeFileSync } from 'node:fs';

const api = URL.parse(process.env.API_ORIGIN ?? '');
if (!api || api.protocol !== 'https:' || api.href !== api.origin + '/') {
  throw new Error('API_ORIGIN precisa ser a origem HTTPS pública do Northflank.');
}
const target = 'dist/blessingsoul/browser';
writeFileSync(`${target}/runtime-config.json`, JSON.stringify({ apiOrigin: api.origin }));
writeFileSync(`${target}/_headers`, `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' https: blob:; connect-src 'self' ${api.origin}; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; worker-src 'self'
/runtime-config.json
  Cache-Control: no-store
/index.html
  Cache-Control: no-cache
/ngsw.json
  Cache-Control: no-cache
`);
