import { readFileSync } from 'node:fs';
import { config } from '../server/config.mjs';
import { database } from '../server/db.mjs';

const input = process.argv[2];
if (!input) throw new Error('Informe o caminho do JSON exportado pelo script SQL.');
const snapshot = JSON.parse(readFileSync(input, 'utf8'));
const tables = {
  users: ['id', 'login', 'password', 'role', 'active'],
  prayers: ['id', 'message', 'status', 'created_at'],
  editorial: ['id', 'kind', 'body', 'reference', 'published'],
  preferences: ['key', 'value'],
  audit: ['id', 'actor', 'action', 'target', 'created_at'],
};
const db = database(config().database);
try {
  db.transaction(() => {
    for (const [table, fields] of Object.entries(tables)) {
      if (!Array.isArray(snapshot[table])) throw new Error(`Exportação inválida para ${table}.`);
      if (db.query(`SELECT 1 FROM ${table} LIMIT 1`).rowCount) throw new Error('A importação requer um banco de destino vazio.');
      const placeholders = fields.map(() => '?').join(',');
      for (const row of snapshot[table]) {
        const values = fields.map(field => {
          if (field === 'created_at') return new Date(row[field]).toISOString();
          if (table === 'preferences' && field === 'value') return JSON.stringify(row.value);
          return row[field];
        });
        db.query(`INSERT INTO ${table} (${fields.join(',')}) VALUES (${placeholders})`, values);
      }
    }
  });
  console.log('Dados importados. Abra uma nova sessão no painel.');
} finally {
  db.close();
}
