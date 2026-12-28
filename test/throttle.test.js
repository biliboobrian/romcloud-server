import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dataDir = path.join(os.tmpdir(), `romcloud-throttle-test-${process.pid}`);
process.env.DATA_DIR = dataDir;
process.env.GAME_BANDWIDTH_MBPS = '1.6'; // 200 Ko/s

const express = (await import('express')).default;
const { api } = await import('../src/api.js');
const { db } = await import('../src/db.js');
const { RateLimiter, clientAddress, isLocalAddress } = await import('../src/throttle.js');

// Jeu de 100 Ko dans le dossier des ROMs.
fs.mkdirSync(path.join(dataDir, 'roms', 'snes'), { recursive: true });
const rom = Buffer.from(Array.from({ length: 100_000 }, (_, i) => i % 251));
fs.writeFileSync(path.join(dataDir, 'roms', 'snes', 'zelda.sfc'), rom);
db.prepare("INSERT INTO systems (id, name, shortname, folder) VALUES ('snes', 'Super Nintendo', 'snes', 'snes')").run();
const add = (name) => Number(db.prepare("INSERT INTO games (system_id, file_name, size, mtime, title) VALUES ('snes', ?, 100000, 0, ?)").run(name, name).lastInsertRowid);
const gameId = add('zelda.sfc');
const missingId = add('absent.sfc');

const server = await new Promise((resolve) => {
  const s = express().use('/api', api).listen(0, '127.0.0.1', () => resolve(s));
});
after(() => server.close());

// Requête venue d'Internet par un proxy inverse local (X-Forwarded-For) ; { local: true } : appareil du réseau local.
const request = (pathname, headers = {}, method = 'GET', { local = false } = {}) => new Promise((resolve, reject) => {
  const started = performance.now();
  const from = local ? {} : { 'X-Forwarded-For': '10.0.0.7, 203.0.113.5' };
  const req = http.request({ host: '127.0.0.1', port: server.address().port, path: pathname, headers: { ...from, ...headers }, method, agent: false }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), ms: performance.now() - started }));
  });
  req.on('error', reject);
  req.end();
});
const file = `/api/games/${gameId}/file`;

test('téléchargement complet au débit fixé', async () => {
  const res = await request(file);
  assert.equal(res.status, 200);
  assert.ok(res.body.equals(rom));
  assert.equal(res.headers['content-length'], '100000');
  assert.equal(res.headers['accept-ranges'], 'bytes');
  assert.match(res.headers['content-disposition'], /zelda\.sfc/);
  // 100 Ko à 200 Ko/s : 0,5 s, moins le crédit de départ (100 ms) et la dernière tranche (50 ms).
  assert.ok(res.ms >= 300 && res.ms < 2000, `durée : ${Math.round(res.ms)} ms`);
});

test('débit partagé entre les téléchargements simultanés', async () => {
  const started = performance.now();
  const both = await Promise.all([request(file, { Range: 'bytes=0-49999' }), request(file, { Range: 'bytes=50000-' })]);
  assert.deepEqual(both.map((r) => r.body.length), [50000, 50000]);
  assert.ok(performance.now() - started >= 300); // 100 Ko en tout, comme un seul téléchargement
});

test('reprise : Range, If-Range, plage impossible', async () => {
  const part = await request(file, { Range: 'bytes=1000-1999' });
  assert.equal(part.status, 206);
  assert.equal(part.headers['content-range'], 'bytes 1000-1999/100000');
  assert.ok(part.body.equals(rom.subarray(1000, 2000)));
  const tail = await request(file, { Range: 'bytes=-500' });
  assert.ok(tail.body.equals(rom.subarray(99500)));
  // Fichier inchangé depuis le début du téléchargement : la plage est servie.
  const same = await request(file, { Range: 'bytes=99000-', 'If-Range': part.headers.etag });
  assert.equal(same.status, 206);
  assert.equal(same.body.length, 1000);
  const sameDate = await request(file, { Range: 'bytes=99000-', 'If-Range': part.headers['last-modified'] });
  assert.equal(sameDate.status, 206);
  // Fichier changé : tout le fichier.
  const changed = await request(file, { Range: 'bytes=99000-', 'If-Range': 'W/"1-1"' }, 'HEAD');
  assert.equal(changed.status, 200);
  assert.equal(changed.headers['content-length'], '100000');
  const beyond = await request(file, { Range: 'bytes=200000-' });
  assert.equal(beyond.status, 416);
  assert.equal(beyond.headers['content-range'], 'bytes */100000');
});

test('HEAD, 304 et fichier absent', async () => {
  const head = await request(file, {}, 'HEAD');
  assert.deepEqual([head.status, head.headers['content-length'], head.body.length], [200, '100000', 0]);
  assert.equal((await request(file, { 'If-None-Match': head.headers.etag })).status, 304);
  assert.equal((await request(`/api/games/${missingId}/file`)).status, 404);
});

test('journal : octets et téléchargement complet notés', async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  const rows = db.prepare('SELECT bytes, range_start, complete, status FROM download_logs ORDER BY id').all();
  assert.ok(rows[0].bytes >= 100000 && rows[0].complete === 1 && rows[0].status === 200);
  assert.ok(rows.some((r) => r.range_start === 50000 && r.complete === 1 && r.status === 206));
});

test('limiteur : gros bloc découpé, débit tenu', async () => {
  const limiter = new RateLimiter(400_000);
  const stream = limiter.stream();
  const started = performance.now();
  let size = 0;
  let chunks = 0;
  stream.on('data', (c) => { size += c.length; chunks += 1; });
  stream.end(Buffer.alloc(200_000));
  await new Promise((resolve) => stream.on('end', resolve));
  assert.equal(size, 200_000);
  assert.ok(chunks >= 10);
  const ms = performance.now() - started;
  assert.ok(ms >= 300 && ms < 2000, `durée : ${Math.round(ms)} ms`);
});

const settings = (method, body) => new Promise((resolve, reject) => {
  const data = body === undefined ? '' : JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/logs/settings', method, agent: false,
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
    let text = '';
    res.on('data', (c) => (text += c));
    res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
  });
  req.on('error', reject);
  req.end(data);
});

test('réglage de l’administration : lu, changé sans redémarrage, gardé en base', async () => {
  // Valeur de départ : GAME_BANDWIDTH_MBPS.
  assert.deepEqual((await settings('GET')).json, { gameBandwidthMbps: 1.6, gameBandwidthLanExempt: true });
  for (const bad of [-1, 'vite', 1e9, true]) assert.equal((await settings('PUT', { gameBandwidthMbps: bad })).status, 400);
  assert.equal((await settings('GET')).json.gameBandwidthMbps, 1.6);

  // Sans limite (champ vidé) : téléchargement immédiat.
  assert.equal((await settings('PUT', { gameBandwidthMbps: '' })).json.gameBandwidthMbps, 0);
  const free = await request(file);
  assert.ok(free.body.equals(rom));
  assert.ok(free.ms < 250, `durée : ${Math.round(free.ms)} ms`);

  // Nouvelle limite (400 Ko/s) : appliquée au téléchargement suivant.
  assert.equal((await settings('PUT', { gameBandwidthMbps: '3.2' })).json.gameBandwidthMbps, 3.2);
  const limited = await request(file);
  assert.ok(limited.body.equals(rom));
  assert.ok(limited.ms >= 100 && limited.ms < 2000, `durée : ${Math.round(limited.ms)} ms`);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'gameBandwidthMbps'").get().value, '3.2');
});

test('limite changée pendant un envoi', async () => {
  const limiter = new RateLimiter(50_000);
  const stream = limiter.stream();
  const started = performance.now();
  let size = 0;
  stream.on('data', (c) => (size += c.length));
  stream.end(Buffer.alloc(500_000)); // 10 s à ce débit
  setTimeout(() => limiter.setRate(Infinity), 100);
  await new Promise((resolve) => stream.on('end', resolve));
  assert.equal(size, 500_000);
  assert.ok(performance.now() - started < 1500);
});

test('adresses du réseau local', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.90', '169.254.3.4', '::1', '::ffff:192.168.1.90', 'fd12:3456::1', 'fe80::1%eth0']) assert.ok(isLocalAddress(ip), ip);
  for (const ip of ['203.0.113.5', '172.32.0.1', '192.169.1.1', '100.64.0.1', '::ffff:8.8.8.8', '2001:db8::1', '', 'local', undefined]) assert.ok(!isLocalAddress(ip), String(ip));
  const req = (peer, forwarded) => ({ socket: { remoteAddress: peer }, headers: forwarded ? { 'x-forwarded-for': forwarded } : {} });
  assert.equal(clientAddress(req('192.168.1.90')), '192.168.1.90');
  // Proxy inverse local : dernière adresse de l'en-tête (les premières viennent du client).
  assert.equal(clientAddress(req('::ffff:192.168.16.3', '192.168.1.1, 203.0.113.5')), '203.0.113.5');
  assert.equal(clientAddress(req('192.168.16.3', '192.168.1.90')), '192.168.1.90');
  // Connexion directe depuis Internet : l'en-tête, fourni par le client, est ignoré.
  assert.equal(clientAddress(req('203.0.113.5', '192.168.1.90')), '203.0.113.5');
});

test('réseau local exempté de la limite, sauf réglage contraire', async () => {
  await settings('PUT', { gameBandwidthMbps: 1.6 });
  // Appareil du réseau local : plein débit ; par le proxy depuis le réseau local aussi.
  const lan = await request(file, {}, 'GET', { local: true });
  assert.ok(lan.body.equals(rom));
  assert.ok(lan.ms < 250, `durée : ${Math.round(lan.ms)} ms`);
  assert.ok((await request(file, { 'X-Forwarded-For': '192.168.1.90' })).ms < 250);
  // Appareil d'Internet qui se dit local (en-tête en tête de liste) : limité.
  assert.ok((await request(file, { 'X-Forwarded-For': '192.168.1.90, 203.0.113.5' })).ms >= 300);

  assert.equal((await settings('PUT', { gameBandwidthLanExempt: 'non' })).status, 400);
  assert.deepEqual((await settings('PUT', { gameBandwidthLanExempt: false })).json, { gameBandwidthMbps: 1.6, gameBandwidthLanExempt: false });
  assert.ok((await request(file, {}, 'GET', { local: true })).ms >= 300);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'gameBandwidthLanExempt'").get().value, '0');
});
