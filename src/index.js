import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { api, relayAuth } from './api.js';
import { handleUpgrade } from './play.js';
import { config, screenscraperEnabled } from './config.js';
import { defaultLanguage, t, translateToken } from './i18n.js';
import { scanAll } from './library.js';
import { startMirrorRefresh } from './emulator-mirror.js';
import { cleanStoredPlayers, purgeDroppedSystems } from './systems.js';
import { gameBandwidthMbps } from './throttle.js';

const app = express();
app.disable('x-powered-by');
app.use('/api', api);
app.use(express.static(path.join(config.rootDir, 'public')));

// Systèmes abandonnés par RomCloud (systems.js, DROPPED_SYSTEMS) : supprimés, avant le scan de leurs dossiers.
for (const name of purgeDroppedSystems()) console.log(`[systems] système abandonné supprimé : ${name}`);

// Synchronise la base avec les dossiers au démarrage (ROMs copiées à la main, etc.).
try {
  scanAll();
} catch (err) {
  console.error(t(defaultLanguage, 'log.initialScanFailed', { error: translateToken(err.message, defaultLanguage) }));
}

// Émulateurs externes des consoles du moteur intégré retirés des systèmes enregistrés.
const cleaned = cleanStoredPlayers();
if (cleaned) console.log(`[systems] ${cleaned} émulateur(s) externe(s) retiré(s) des consoles du moteur intégré`);

// Miroir des émulateurs : nouvelles versions des fichiers déjà gardés récupérées d'avance.
startMirrorRefresh();

const server = app.listen(config.port, config.host, () => {
  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i.address}:${config.port}`);
  console.log(t(defaultLanguage, 'log.started', { port: config.port }));
  for (const a of addresses) console.log(`  → ${a}`);
  console.log(t(defaultLanguage, 'log.roms', { dir: config.romsDir }));
  if (gameBandwidthMbps() > 0) console.log(t(defaultLanguage, 'log.gameBandwidth', { mbps: gameBandwidthMbps() }));
  console.log(t(defaultLanguage, config.apiKey ? 'log.apiKeyOn' : 'log.apiKeyOff'));
  console.log(t(defaultLanguage, config.adminKey ? 'log.adminKeyOn' : 'log.adminKeyOff'));
  console.log(t(defaultLanguage, screenscraperEnabled() ? 'log.ssOn' : 'log.ssOff'));
});

// Jeu à plusieurs par Internet : relais entre deux appareils (play.js).
server.on('upgrade', (req, socket, head) => {
  if (head?.length) socket.unshift(head);
  if (!handleUpgrade(req, socket, relayAuth)) socket.destroy();
});
