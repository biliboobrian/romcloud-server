import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

// Clés d'accès limitées à certains systèmes (cases cochées à la création).
process.env.DATA_DIR = path.join(os.tmpdir(), `romcloud-token-systems-test-${process.pid}`);
process.env.API_KEY = 'app';
process.env.ADMIN_KEY = 'admin';
const { default: express } = await import('express');
const { api, routeSystem } = await import('../src/api.js');
const { createSystem } = await import('../src/systems.js');
const { db } = await import('../src/db.js');
const tokens = await import('../src/api-tokens.js');

const DEVICE = 'device-test-0001';

createSystem({ id: 'snes', name: 'Super Nintendo', shortname: 'snes', folder: 'snes', players: [] });
createSystem({ id: 'gb', name: 'Game Boy', shortname: 'gb', folder: 'gb', players: [] });
const addGame = (systemId, title) => Number(db.prepare(
  'INSERT INTO games (system_id, file_name, size, mtime, title) VALUES (?, ?, 0, 0, ?)',
).run(systemId, `${title}.rom`, title).lastInsertRowid);
const marioId = addGame('snes', 'Mario World');
const tetrisId = addGame('gb', 'Mario Tetris');

test('clé générée : systèmes permis vérifiés et gardés', () => {
  assert.throws(() => tokens.createToken({ name: 'x', maxDevices: 1, systems: [] }), /errors.tokenSystemsRequired/);
  assert.throws(() => tokens.createToken({ name: 'x', maxDevices: 1, systems: ['inconnu'] }), /errors.systemNotFound/);
  const all = tokens.createToken({ name: 'Tous', maxDevices: 1 });
  assert.equal(all.systems, null);
  assert.equal(tokens.tokenSystems(all.token), null);
  const some = tokens.createToken({ name: 'Snes', maxDevices: 1, systems: ['snes', 'snes'] });
  assert.deepEqual(some.systems, ['snes']);
  assert.deepEqual([...tokens.tokenSystems(some.token)], ['snes']);
  assert.deepEqual(tokens.updateToken(some.id, { systems: ['gb', 'snes'] }).systems, ['gb', 'snes']);
  assert.equal(tokens.updateToken(some.id, { systems: null }).systems, null);
});

test('route : système visé', () => {
  assert.equal(routeSystem('/systems/snes/games'), 'snes');
  assert.equal(routeSystem(`/games/${tetrisId}/file`), 'gb');
  assert.equal(routeSystem('/games/999999'), null);
  assert.equal(routeSystem('/core-options', { system: 'gb' }), 'gb');
  assert.equal(routeSystem('/systems'), undefined);
  assert.equal(routeSystem('/search'), undefined);
});

test('clé limitée : seuls ses systèmes sont listés, cherchés et servis', async () => {
  const { token } = tokens.createToken({ name: 'Snes seul', maxDevices: 1, systems: ['snes'] });
  const app = express();
  app.use('/api', api);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const get = (route, key = token) => fetch(base + route, { headers: { Authorization: `Bearer ${key}`, 'X-RomCloud-Device-Id': DEVICE } });
  try {
    const systems = await (await get('/systems')).json();
    assert.deepEqual(systems.map((s) => s.id), ['snes']);
    const status = await (await get('/status')).json();
    assert.deepEqual(status.access.systems, [{ id: 'snes', name: 'Super Nintendo' }]);
    const found = await (await get('/search?q=mario')).json();
    assert.deepEqual(found.map((g) => g.id), [marioId]);
    assert.equal((await get('/systems/snes/games')).status, 200);
    assert.equal((await get(`/games/${marioId}`)).status, 200);
    const refused = await get('/systems/gb/games');
    assert.equal(refused.status, 403);
    assert.equal((await refused.json()).code, 'errors.systemNotAllowed');
    assert.equal((await get(`/games/${tetrisId}`)).status, 403);
    assert.equal((await get(`/games/${tetrisId}/file`)).status, 403);
    // Clé des applications : tout, accès non limité.
    assert.deepEqual((await (await get('/systems', 'app')).json()).map((s) => s.id).sort(), ['gb', 'snes']);
    assert.equal((await (await get('/status', 'app')).json()).access.systems, null);
    assert.equal((await get(`/games/${tetrisId}`, 'app')).status, 200);
  } finally {
    server.close();
  }
});
