import { config } from './config.mjs';
import { database } from './db.mjs';
import { createApp } from './app.mjs';

const options = config();
const db = database(options.database);
const app = await createApp(options, db, { logger: true });
const purge = () => {
  db.query('DELETE FROM sessions WHERE expiry<=?', [Date.now()]);
  db.query("DELETE FROM prayers WHERE created_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days')");
  db.query("DELETE FROM audit WHERE created_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now','-90 days')");
};
purge();
const timer = setInterval(purge, 3600000);
app.addHook('onClose', () => { clearInterval(timer); db.close(); });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
  setTimeout(() => process.exit(0), 8000).unref();
  await app.close();
});
await app.listen({ host: process.env.BIND_HOST || '127.0.0.1', port: options.port });
