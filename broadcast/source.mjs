import { BlockList, isIPv4 } from 'node:net';
import { request } from 'node:https';
import { lookup } from 'node:dns/promises';
import { sourceUrl } from '../server/media.mjs';

const restricted = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) restricted.addSubnet(address, bits);

export async function remoteAudio(value, hosts, signal) {
  const url = sourceUrl(value, hosts);
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (!addresses.length || addresses.some(({ address }) => !isIPv4(address) || restricted.check(address))) {
    throw new Error('Origem pública indisponível.');
  }
  return new Promise((resolve, reject) => {
    const upstream = request(url, {
      agent: false, family: 4, autoSelectFamily: false, signal,
      headers: { 'Accept-Encoding': 'identity' },
      lookup: (_host, _options, callback) => callback(null, addresses[0].address, 4),
    }, response => {
      const type = response.headers['content-type']?.split(';')[0]?.toLowerCase() ?? '';
      if (response.statusCode !== 200 || !/^(audio\/[a-z0-9.+-]+|application\/ogg)$/.test(type)) {
        response.destroy();
        reject(new Error('A origem precisa servir o arquivo diretamente, com tipo de áudio.'));
        return;
      }
      resolve(response);
    });
    upstream.on('error', reject);
    upstream.setTimeout(10000, () => upstream.destroy(new Error('Tempo limite na fonte de áudio.')));
    upstream.end();
  });
}
