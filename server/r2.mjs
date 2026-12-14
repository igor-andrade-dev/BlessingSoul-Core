import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(key, value) {
  return createHmac('sha256', key).update(value).digest();
}

function authorization(secret, accessKey, amzDate, signedHeaders, canonical) {
  const date = amzDate.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonical)}`;
  const signing = ['auto', 's3', 'aws4_request'].reduce(hmac, hmac(`AWS4${secret}`, date));
  const signature = createHmac('sha256', signing).update(stringToSign).digest('hex');
  return `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

export function storage(r2) {
  if (!r2) return null;
  const host = `${r2.accountId}.r2.cloudflarestorage.com`;

  async function send(method, key, body, type) {
    const payload = body ?? Buffer.alloc(0);
    const hash = sha256(payload);
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
    const headers = {
      host,
      'content-length': String(payload.length),
      'x-amz-content-sha256': hash,
      'x-amz-date': amzDate,
    };
    if (type) {
      headers['cache-control'] = 'public, max-age=31536000, immutable';
      headers['content-type'] = type;
    }
    const names = Object.keys(headers).sort();
    const signed = names.join(';');
    const canonicalHeaders = names.map(name => `${name}:${headers[name]}\n`).join('');
    const canonical = `${method}\n/${r2.bucket}/${key}\n\n${canonicalHeaders}\n${signed}\n${hash}`;
    headers.authorization = authorization(r2.secretKey, r2.accessKey, amzDate, signed, canonical);
    const response = await fetch(`https://${host}/${r2.bucket}/${key}`, {
      method, headers, body: method === 'DELETE' ? undefined : payload, redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (method === 'DELETE' && response.status === 404) return;
    if (!response.ok) throw Object.assign(new Error('Armazenamento remoto indisponível.'), { statusCode: 503 });
  }

  async function ping() {
    const hash = sha256('');
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
    const headers = { host, 'x-amz-content-sha256': hash, 'x-amz-date': amzDate };
    const names = Object.keys(headers).sort();
    const signed = names.join(';');
    const canonicalHeaders = names.map(name => `${name}:${headers[name]}\n`).join('');
    const canonical = `HEAD\n/${r2.bucket}\n\n${canonicalHeaders}\n${signed}\n${hash}`;
    headers.authorization = authorization(r2.secretKey, r2.accessKey, amzDate, signed, canonical);
    const response = await fetch(`https://${host}/${r2.bucket}`, {
      method: 'HEAD', headers, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Object.assign(new Error('Armazenamento remoto indisponível.'), { statusCode: 503 });
  }

  return {
    publicUrl: key => `https://${r2.publicHost}/${key}`,
    ping,
    async put(path, key, type) {
      await send('PUT', key, await readFile(path), type);
    },
    remove: key => send('DELETE', key),
  };
}
