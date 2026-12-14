import Fastify, { LogController } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { audit } from './db.mjs';
import { digest, dummyPassword, hashPassword, issueToken, verifyPassword } from './auth.mjs';
import { radio } from './scheduler.mjs';
import { filesystem, sourceUrl } from './media.mjs';
import { monitoring } from './metrics.mjs';
import { broadcast } from '../broadcast/app.mjs';
import { themes } from './config.mjs';

const string = (minLength, maxLength) => ({ type: 'string', minLength, maxLength });
const choice = (...values) => ({ type: 'string', enum: values });
const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const body = properties => ({ schema: { body: object(properties) } });
const identifier = { type: 'string', pattern: '^[1-9][0-9]{0,14}$' };
const login = { ...string(3, 60), pattern: '^[a-zA-Z0-9._-]+$' };
const bool = { type: 'boolean' };
const editorial = { kind: choice('versiculo', 'mensagem'), body: string(1, 700), reference: string(0, 100), published: bool };
const preferences = {
  slogan: string(1, 80), theme: choice(...themes), clock: bool,
  tiktok: { ...string(0, 25), pattern: '^([a-zA-Z0-9_.]{2,24})?$' },
  accent: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
};
const defaults = { slogan: 'Música que toca a alma.', theme: 'adoracao', clock: false, tiktok: '', accent: '#efbe65' };
const limit = (max, timeWindow = '1 minute') => ({ rateLimit: { max, timeWindow } });
const fail = (reply, status, error) => reply.code(status).send({ error });

export async function createApp(options, db, { logger = false, encoder } = {}) {
  const app = Fastify({
    logger, bodyLimit: 8192, trustProxy: options.production ? 1 : false,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    requestTimeout: 120000, logController: new LogController({ disableRequestLogging: true }),
  });
  const engine = radio(db);
  const monitor = monitoring(options, db);
  const files = filesystem(options, db, monitor);
  const video = broadcast(options, engine, files, monitor, encoder);
  app.addHook('onClose', async () => { await video.close(); monitor.close(); });
  await app.register(rateLimit, { global: false, cache: 10000 });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    reply.header('Vary', 'Origin');
    if (request.headers.origin === options.origin) {
      reply.header('Access-Control-Allow-Origin', options.origin)
        .header('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range');
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && request.headers.origin !== options.origin) {
      return fail(reply, 403, 'Origem da solicitação inválida.');
    }
  });
  app.options('/api/*', async (request, reply) => {
    if (request.headers.origin !== options.origin) return fail(reply, 403, 'Origem da solicitação inválida.');
    return reply.header('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS')
      .header('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range')
      .header('Access-Control-Max-Age', '600').code(204).send();
  });
  app.setErrorHandler((error, request, reply) => {
    if (error.validation || error.statusCode === 400) return fail(reply, 400, 'Confira os dados informados.');
    if (error.statusCode === 429) return fail(reply, 429, 'Muitas tentativas. Aguarde e tente novamente.');
    if (error.statusCode === 413) return fail(reply, 413, 'Limite de dados excedido.');
    if (error.statusCode === 422) return fail(reply, 422, error.message);
    if (error.statusCode === 415) return fail(reply, 415, 'Formato de dados não aceito.');
    request.log.error({ code: error.code ?? 'unexpected' }, 'Erro na solicitação');
    return fail(reply, 500, 'Não foi possível concluir a solicitação.');
  });

  async function settings() {
    const { rows } = await db.query("SELECT value FROM preferences WHERE key='visual'");
    return { ...defaults, ...JSON.parse(rows[0]?.value ?? '{}') };
  }

  app.get('/api/health', async (_request, reply) => {
    try {
      await db.query('SELECT 1');
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });
  app.get('/api/radio', { config: limit(100) }, () => engine.status());
  app.get('/api/schedule', { config: limit(70) }, () => engine.schedule());
  app.get('/api/media/:id', { schema: { params: object({ id: identifier }) }, config: limit(100) }, files.stream);
  app.get('/api/content', { config: limit(80) }, async () => {
    const { rows } = await db.query('SELECT id,kind,body,reference FROM editorial WHERE published ORDER BY id DESC LIMIT 24');
    return { settings: await settings(), items: rows };
  });
  app.post('/api/prayers', {
    ...body({ message: string(10, 800), consent: { const: true } }), config: limit(3, '15 minutes'),
  }, async (request, reply) => {
    const message = request.body.message.trim();
    if (message.length < 10) return fail(reply, 400, 'Escreva seu pedido em pelo menos 10 caracteres.');
    await db.query('INSERT INTO prayers(message) VALUES (?)', [message]);
    return reply.code(201).send({ ok: true });
  });

  app.post('/api/session', {
    ...body({ login, password: string(1, 128) }), config: limit(5, '15 minutes'),
  }, async (request, reply) => {
    const username = request.body.login.toLowerCase();
    const { rows: [user] } = await db.query('SELECT id,login,password,role FROM users WHERE login=? AND active', [username]);
    const valid = await verifyPassword(request.body.password, user?.password ?? dummyPassword);
    if (!user || !valid) return fail(reply, 401, 'Usuário ou senha inválidos.');
    const token = issueToken();
    db.transaction(() => {
      db.query('INSERT INTO sessions(token,user_id,expiry) VALUES (?,?,?)', [digest(token), user.id, Date.now() + 28800000]);
      audit(db, username, 'login');
    });
    return { login: username, role: user.role, token };
  });

  await app.register(async function administration(admin) {
    admin.addHook('onRequest', async (request, reply) => {
      const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.authorization ?? '')?.[1];
      if (!/^[a-f0-9]{64}$/.test(token ?? '')) return fail(reply, 401, 'Faça login para continuar.');
      request.sessionKey = digest(token);
      const { rows } = await db.query(
        'SELECT u.id,u.login,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expiry>? AND u.active',
        [request.sessionKey, Date.now()],
      );
      request.user = rows[0];
      if (!request.user) return fail(reply, 401, 'Sua sessão expirou. Entre novamente.');
    });
    admin.decorateRequest('user', null);
    admin.decorateRequest('sessionKey', '');
    const adminOnly = async (request, reply) => {
      if (request.user.role !== 'admin') return fail(reply, 403, 'Acesso exclusivo de administradores.');
    };
    const byId = { params: object({ id: identifier }) };

    function change(request, reply, sql, args, action) {
      try {
        const result = db.transaction(() => {
          const result = db.query(sql, args);
          if (result.rowCount) audit(db, request.user.login, action, result.rows[0]?.id ?? request.params?.id ?? '');
          return result;
        });
        if (!result.rowCount) return fail(reply, 404, 'Registro indisponível.');
        return { ok: true };
      } catch (error) {
        if (/UNIQUE constraint failed/.test(error.message)) return fail(reply, 409, 'Já existe um registro com esse identificador.');
        throw error;
      }
    }

    admin.get('/session', request => ({ login: request.user.login, role: request.user.role }));
    admin.delete('/session', async (request, reply) => {
      await db.query('DELETE FROM sessions WHERE token=?', [request.sessionKey]);
      return reply.send({ ok: true });
    });
    admin.get('/dashboard', async () => ({
      radio: engine.status(), settings: await settings(), worker: video.status().configured,
      apiUptime: Math.floor(process.uptime()), resources: monitor.snapshot(files.readers()),
    }));
    admin.get('/prayers', async () => (await db.query(
      "SELECT id,message,status,created_at FROM prayers WHERE created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days') ORDER BY id DESC LIMIT 100",
    )).rows);
    admin.patch('/prayers/:id', { schema: { ...byId, body: object({ status: choice('novo', 'acolhido') }) } }, (request, reply) =>
      change(request, reply, 'UPDATE prayers SET status=? WHERE id=?', [request.body.status, request.params.id], 'pedido.estado'));
    admin.delete('/prayers/:id', { schema: byId }, (request, reply) =>
      change(request, reply, 'DELETE FROM prayers WHERE id=?', [request.params.id], 'pedido.exclusao'));

    const editorialArgs = value => [value.kind, value.body.trim(), value.reference.trim(), value.published];
    admin.get('/editorial', async () => (await db.query('SELECT * FROM editorial ORDER BY id DESC LIMIT 200')).rows);
    admin.post('/editorial', body(editorial), (request, reply) => {
      const args = editorialArgs(request.body);
      if (!args[1]) return fail(reply, 400, 'Preencha o conteúdo.');
      return change(request, reply, 'INSERT INTO editorial(kind,body,reference,published) VALUES (?,?,?,?) RETURNING id', args, 'editorial.criacao');
    });
    admin.put('/editorial/:id', { schema: { ...byId, body: object(editorial) } }, (request, reply) => {
      const args = editorialArgs(request.body);
      if (!args[1]) return fail(reply, 400, 'Preencha o conteúdo.');
      return change(request, reply, 'UPDATE editorial SET kind=?,body=?,reference=?,published=? WHERE id=?',
        [...args, request.params.id], 'editorial.edicao');
    });
    admin.delete('/editorial/:id', { schema: byId }, (request, reply) =>
      change(request, reply, 'DELETE FROM editorial WHERE id=?', [request.params.id], 'editorial.exclusao'));
    admin.put('/settings', { ...body(preferences), preHandler: adminOnly }, (request, reply) => {
      const slogan = request.body.slogan.trim();
      if (!slogan) return fail(reply, 400, 'Preencha o slogan.');
      return change(request, reply, "INSERT INTO preferences(key,value) VALUES ('visual',?) ON CONFLICT (key) DO UPDATE SET value=excluded.value",
        [JSON.stringify({ ...request.body, slogan })], 'identidade.edicao');
    });

    admin.get('/users', { preHandler: adminOnly }, async () =>
      (await db.query('SELECT id,login,role,active FROM users ORDER BY id LIMIT 100')).rows);
    admin.post('/users', { ...body({ login, password: string(14, 128), role: choice('admin','editor') }), preHandler: adminOnly, config: limit(10) },
      async (request, reply) => change(request, reply, 'INSERT INTO users(login,password,role) VALUES (?,?,?) RETURNING id',
        [request.body.login.toLowerCase(), await hashPassword(request.body.password), request.body.role], 'usuario.criacao'));
    admin.patch('/users/:id', { schema: { ...byId, body: object({ active: bool }) }, preHandler: adminOnly }, (request, reply) => {
      if (request.user.id === request.params.id) return fail(reply, 409, 'Sua própria conta não pode ser desativada por aqui.');
      const changed = db.transaction(() => {
        const actor = db.query("SELECT id FROM users WHERE id=? AND active AND role='admin'", [request.user.id]);
        if (!actor.rowCount) return null;
        const result = db.query('UPDATE users SET active=? WHERE id=?', [request.body.active, request.params.id]);
        if (result.rowCount) {
          if (!request.body.active) db.query('DELETE FROM sessions WHERE user_id=?', [request.params.id]);
          audit(db, request.user.login, 'usuario.estado', request.params.id);
        }
        return result.rowCount;
      });
      if (changed === null) return fail(reply, 403, 'A permissão administrativa foi revogada.');
      return changed ? { ok: true } : fail(reply, 404, 'Registro indisponível.');
    });
    admin.get('/audit', { preHandler: adminOnly }, async () =>
      (await db.query('SELECT id,actor,action,target,created_at FROM audit ORDER BY id DESC LIMIT 60')).rows);

    const trackFields = { title: string(1, 150), artist: string(0, 120), playlist: string(1, 60) };
    const authorization = { authorized: { const: true } };
    const trackValues = value => [value.title.trim(), value.artist.trim(), value.playlist.trim()];
    const validate = (reply, values) => !values[0] || !values[2] ? fail(reply, 400, 'Preencha o título e a playlist.') : null;
    const positiveSeconds = { type: 'integer', minimum: 1, maximum: 3600 };
    function resetRotation() {
      db.query("INSERT INTO preferences(key,value) VALUES ('rotation_start',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [String(Date.now())]);
    }
    function libraryChanged(request, sql, args, action) {
      const row = db.transaction(() => {
        const result = db.query(sql, args).rows[0];
        if (result) {
          resetRotation();
          audit(db, request.user.login, action, result.id);
        }
        return result;
      });
      if (row) engine.reload();
      return row;
    }
    admin.get('/tracks', async () => db.query('SELECT id,title,artist,playlist,duration_ms,source,url,cors,bytes FROM tracks ORDER BY id').rows);
    admin.post('/tracks/url', { ...body({ ...trackFields, ...authorization, duration: positiveSeconds, cors: bool, url: string(9, 2048) }),
      preHandler: adminOnly, config: limit(30) }, (request, reply) => {
      const values = trackValues(request.body);
      if (validate(reply, values)) return;
      let url;
      try { url = sourceUrl(request.body.url, options.approvedHosts); }
      catch (error) { return fail(reply, 400, error.message); }
      return libraryChanged(request, `INSERT INTO tracks(title,artist,playlist,duration_ms,source,url,cors)
        VALUES (?,?,?,?,'url',?,?) RETURNING id`,
      [...values, request.body.duration * 1000, url.href, request.body.cors], 'faixa.url');
    });
    admin.addContentTypeParser('application/octet-stream', (_request, payload, done) => done(null, payload));
    admin.post('/tracks/upload', { schema: { querystring: object({ ...trackFields, authorized: { const: 'yes' } }) },
      preHandler: adminOnly, config: limit(10) }, async (request, reply) => {
      const values = trackValues(request.query);
      if (validate(reply, values)) return;
      if (!request.body?.pipe) return fail(reply, 415, 'Envie um arquivo de áudio.');
      try {
        const id = await files.upload({ title: values[0], artist: values[1], playlist: values[2] },
          request.body, request.user.login, resetRotation);
        engine.reload();
        return reply.code(201).send({ id });
      } catch (error) {
        if (error.statusCode === 409) return fail(reply, 409, error.message);
        throw error;
      }
    });
    admin.put('/tracks/:id', { schema: { ...byId, body: object(trackFields) }, preHandler: adminOnly }, (request, reply) => {
      const values = trackValues(request.body);
      if (validate(reply, values)) return;
      return libraryChanged(request, 'UPDATE tracks SET title=?,artist=?,playlist=? WHERE id=? RETURNING id',
        [...values, request.params.id], 'faixa.edicao') ?? fail(reply, 404, 'Faixa indisponível.');
    });
    admin.delete('/tracks/:id', { schema: byId, preHandler: adminOnly }, async (request, reply) => {
      const record = libraryChanged(request, 'DELETE FROM tracks WHERE id=? RETURNING id,filename',
        [request.params.id], 'faixa.exclusao');
      if (!record) return fail(reply, 404, 'Faixa indisponível.');
      if (record.filename) await files.remove(record.filename);
      return { ok: true };
    });
    admin.get('/programs', async () => db.query('SELECT * FROM programs ORDER BY day,start').rows);
    admin.post('/programs', { ...body({ name: string(1, 100), playlist: string(1, 60),
      day: { type: 'integer', minimum: 0, maximum: 6 }, start: { type: 'integer', minimum: 0, maximum: 1439 },
      end: { type: 'integer', minimum: 1, maximum: 1440 } }), preHandler: adminOnly },
    (request, reply) => {
      const { day, start, end } = request.body;
      const name = request.body.name.trim();
      const playlist = request.body.playlist.trim();
      if (!name || !playlist || start >= end) return fail(reply, 400, 'Preencha o nome e use um intervalo válido no mesmo dia.');
      if (!db.query('SELECT 1 FROM tracks WHERE playlist=? LIMIT 1', [playlist]).rowCount) {
        return fail(reply, 400, 'Cadastre pelo menos uma faixa na playlist.');
      }
      if (db.query('SELECT 1 FROM programs WHERE day=? AND start<? AND end>? LIMIT 1', [day, end, start]).rowCount) {
        return fail(reply, 409, 'Já existe um programa nesse horário.');
      }
      return libraryChanged(request, 'INSERT INTO programs(name,playlist,day,start,end) VALUES (?,?,?,?,?) RETURNING id',
        [name, playlist, day, start, end], 'programa.criacao');
    });
    admin.delete('/programs/:id', { schema: byId, preHandler: adminOnly }, (request, reply) =>
      libraryChanged(request, 'DELETE FROM programs WHERE id=? RETURNING id', [request.params.id], 'programa.exclusao') ??
        fail(reply, 404, 'Programa indisponível.'));

    admin.get('/broadcast', { preHandler: adminOnly }, () => video.status());
    for (const action of ['start', 'stop']) {
      admin.post(`/broadcast/${action}`, { preHandler: adminOnly, config: limit(12) }, (request, reply) => {
        const result = video[action]();
        if (result === 409) return fail(reply, 409, 'Já existe uma transmissão em andamento.');
        if (result === 503) return fail(reply, 503, 'Confira o destino RTMP, a programação e o orçamento de tráfego.');
        audit(db, request.user.login, `live.${action}`);
        return reply.code(result).send(video.status());
      });
    }
  }, { prefix: '/api/admin' });
  return app;
}
