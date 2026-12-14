import { stdin } from 'node:process';
import { database } from './db.mjs';
import { config } from './config.mjs';
import { hashPassword } from './auth.mjs';

const login = process.argv[2]?.toLowerCase();
if (!/^[a-z0-9._-]{3,60}$/.test(login ?? '') || stdin.isTTY) {
  console.error('Informe um login válido e encaminhe a senha pela entrada padrão.');
  process.exit(1);
}
const buffers = [];
let bytes = 0;
for await (const chunk of stdin) {
  bytes += chunk.length;
  if (bytes > 1024) throw new Error('Senha excede o limite.');
  buffers.push(chunk);
}
const password = Buffer.concat(buffers).toString('utf8').replace(/\r?\n$/, '');
if (password.length < 14 || password.length > 128) throw new Error('Use de 14 a 128 caracteres.');
const db = database(config().database);
try {
  await db.query('INSERT INTO users(login,password,role) VALUES (?,?,?)', [login, await hashPassword(password), 'admin']);
  console.log('Administrador criado.');
} finally {
  db.close();
}
