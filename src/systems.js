import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db } from './db.js';
import { HttpError } from './http-error.js';
import { SCREENSCRAPER_SYSTEM_IDS } from './screenscraper-systems.js';
import { DEFAULT_SYSTEM_COLORS, normalizeColor } from './system-colors.js';
import { normalizeEmulatorOrder } from './emulator-order.js';
import { normalizeCoreOptions, parseCoreOptions } from './core-options.js';
import { usefulPlayers } from './extra-cores.js';
import { optimizeOriginal } from './media-optimize.js';
import { chdDisc } from './chd-systems.js';

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Plateformes des applications (en-tête X-RomCloud-Platform). */
export const PLATFORMS = ['android', 'androidtv', 'windows'];

/**
 * Plateformes où le système est proposé, dans l'ordre de PLATFORMS ; liste vide = toutes
 * (aussi quand toutes sont cochées, pour que les plateformes ajoutées plus tard en profitent).
 */
export function normalizePlatforms(input) {
  if (input == null || input === '') return [];
  const given = (Array.isArray(input) ? input : [input]).map((p) => String(p).toLowerCase());
  const unknown = given.find((p) => !PLATFORMS.includes(p));
  if (unknown) throw new HttpError(400, 'errors.unknownPlatform', { platform: unknown });
  const list = PLATFORMS.filter((p) => given.includes(p));
  return list.length === PLATFORMS.length ? [] : list;
}

/** Système proposé à la plateforme [platform] (inconnue ou absente, comme l'administration : tous). */
export function availableOn(system, platform) {
  return !PLATFORMS.includes(platform) || !system.platforms.length || system.platforms.includes(platform);
}

function rowToSystem(row, stats) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    shortname: row.shortname,
    folder: row.folder,
    filenameRegex: row.filename_regex,
    libretroName: row.libretro_name,
    screenscraperId: row.screenscraper_id,
    players: JSON.parse(row.players || '[]'),
    platforms: JSON.parse(row.platforms || '[]'),
    // Ordre des émulateurs par plateforme ({ windows: [...], android: [...] } ; absente : ordre de l'application).
    emulatorOrder: JSON.parse(row.emulator_order || '{}'),
    // Options par défaut des émulateurs intégrés ({ clé: valeur }, core-options.js).
    coreOptions: parseCoreOptions(row.core_options),
    // Jeux en dossiers (PC Windows) : un sous-dossier par jeu, lancé par son exécutable.
    folderGames: Boolean(row.folder_games),
    // Jeux convertibles en CHD (chd.js) : « cd », « dvd » (PS2) ; null : non.
    chd: chdDisc({ id: row.id, shortname: row.shortname, folderGames: Boolean(row.folder_games) }),
    source: row.source,
    hasImage: Boolean(row.image),
    // Nom du fichier image : change à chaque envoi, sert à invalider les caches.
    imageVersion: row.image,
    // Couleur de fond dans les applications : choisie dans les réglages, sinon celle de la console.
    color: row.color || DEFAULT_SYSTEM_COLORS[row.id] || null,
    customColor: Boolean(row.color),
    defaultColor: DEFAULT_SYSTEM_COLORS[row.id] || null,
    sourceRevision: row.source_revision,
    createdAt: row.created_at,
    // Jeux distincts : les disques, mises à jour et DLC rattachés à un jeu ne comptent pas.
    gameCount: stats?.game_count ?? 0,
    totalSize: stats?.total_size ?? 0,
    biosCount: stats?.bios_count ?? 0,
  };
}

const biosCount = (id) => db.prepare('SELECT COUNT(*) AS n FROM bios WHERE system_id = ?').get(id).n;

/** Systèmes ; `platform` : seulement ceux proposés à cette plateforme. */
/** Systèmes ; [platform] : ceux proposés à cette application ; [only] : Set des identifiants permis (clé limitée). */
export function listSystems({ platform, only } = {}) {
  const stats = new Map(
    db
      .prepare('SELECT system_id, SUM(parent_id IS NULL) AS game_count, SUM(size) AS total_size FROM games GROUP BY system_id')
      .all()
      .map((r) => [r.system_id, r]),
  );
  return db
    .prepare('SELECT * FROM systems ORDER BY name COLLATE NOCASE')
    .all()
    .map((r) => rowToSystem(r, { ...stats.get(r.id), bios_count: biosCount(r.id) }))
    .filter((s) => availableOn(s, platform) && (!only || only.has(s.id)));
}

export function getSystem(id) {
  const row = db.prepare('SELECT * FROM systems WHERE id = ?').get(id);
  if (!row) return null;
  const stats = db
    .prepare('SELECT COALESCE(SUM(parent_id IS NULL), 0) AS game_count, SUM(size) AS total_size FROM games WHERE system_id = ?')
    .get(id);
  return rowToSystem(row, { ...stats, bios_count: biosCount(id) });
}

export function requireSystem(id) {
  const system = getSystem(id);
  if (!system) throw new HttpError(404, 'errors.systemNotFound', { id });
  return system;
}

export function systemDir(system) {
  return path.join(config.romsDir, system.folder);
}

/** Case cochée d'un formulaire (« on », « true », true, 1) ; vide, absente ou « false » : non. */
const flag = (value) => value === true || value === 1 || ['on', 'true', '1'].includes(String(value ?? '').toLowerCase());

function validateRegex(re) {
  if (!re) return null;
  try {
    new RegExp(re);
    return re;
  } catch {
    throw new HttpError(400, 'errors.invalidRegex', { re });
  }
}

function validateColor(input) {
  const color = normalizeColor(input);
  if (color === undefined) throw new HttpError(400, 'errors.invalidColor');
  return color;
}

function validateFolder(folder) {
  if (!folder || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(folder)) {
    throw new HttpError(400, 'errors.invalidFolder');
  }
  return folder;
}

export function createSystem(input) {
  const id = String(input.id || '').toLowerCase();
  if (!ID_RE.test(id)) throw new HttpError(400, 'errors.invalidId');
  if (!input.name) throw new HttpError(400, 'errors.nameRequired');
  if (getSystem(id)) throw new HttpError(409, 'errors.systemExists', { id });
  const folder = validateFolder(input.folder || id);
  if (db.prepare('SELECT 1 FROM systems WHERE folder = ?').get(folder)) {
    throw new HttpError(409, 'errors.folderInUse', { folder });
  }
  db.prepare(
    `INSERT INTO systems (id, name, shortname, folder, filename_regex, libretro_name, screenscraper_id, players, platforms, source, source_revision, folder_games)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name,
    input.shortname || id,
    folder,
    validateRegex(input.filenameRegex),
    input.libretroName || null,
    input.screenscraperId ? Number(input.screenscraperId) : SCREENSCRAPER_SYSTEM_IDS[id] ?? null,
    JSON.stringify(usefulPlayers({ id, shortname: input.shortname || id }, input.players)),
    JSON.stringify(normalizePlatforms(input.platforms)),
    input.source || 'custom',
    input.sourceRevision ?? null,
    // « Windows » (catalogue Daijishou) : jeux PC en dossiers, sauf choix contraire.
    (input.folderGames === undefined ? id === 'windows' : flag(input.folderGames)) ? 1 : 0,
  );
  fs.mkdirSync(path.join(config.romsDir, folder), { recursive: true });
  return getSystem(id);
}

export function updateSystem(id, input) {
  const current = requireSystem(id);
  const next = {
    name: input.name ?? current.name,
    shortname: input.shortname ?? current.shortname,
    filenameRegex: input.filenameRegex !== undefined ? validateRegex(input.filenameRegex) : current.filenameRegex,
    libretroName: input.libretroName !== undefined ? input.libretroName || null : current.libretroName,
    screenscraperId:
      input.screenscraperId !== undefined
        ? input.screenscraperId === '' || input.screenscraperId === null
          ? null
          : Number(input.screenscraperId)
        : current.screenscraperId,
    players: input.players ?? current.players,
    platforms: input.platforms !== undefined ? normalizePlatforms(input.platforms) : current.platforms,
    // Vide : retour à la couleur par défaut du système.
    color: input.color !== undefined ? validateColor(input.color) : current.customColor ? current.color : null,
    emulatorOrder: input.emulatorOrder !== undefined ? normalizeEmulatorOrder(input.emulatorOrder) : current.emulatorOrder,
    folderGames: input.folderGames !== undefined ? flag(input.folderGames) : current.folderGames,
    coreOptions: input.coreOptions !== undefined ? normalizeCoreOptions(input.coreOptions) : current.coreOptions,
  };
  // Console du moteur intégré : émulateurs externes retirés (proposés à aucune application).
  next.players = usefulPlayers({ id, shortname: next.shortname }, next.players);
  db.prepare(
    `UPDATE systems SET name = ?, shortname = ?, filename_regex = ?, libretro_name = ?, screenscraper_id = ?, players = ?, platforms = ?, color = ?, emulator_order = ?, folder_games = ?, core_options = ?
     WHERE id = ?`,
  ).run(
    next.name,
    next.shortname,
    next.filenameRegex,
    next.libretroName,
    next.screenscraperId,
    JSON.stringify(next.players),
    JSON.stringify(next.platforms),
    next.color,
    JSON.stringify(next.emulatorOrder),
    next.folderGames ? 1 : 0,
    JSON.stringify(next.coreOptions),
    id,
  );
  return getSystem(id);
}

// ---------------------------------------------------------------------------
// Image du système (logo, photo de la console…) affichée dans l'application
// ---------------------------------------------------------------------------

const IMAGE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const systemImagesDir = () => path.join(config.mediaDir, 'systems');

function imageRow(id) {
  return db.prepare('SELECT image FROM systems WHERE id = ?').get(id)?.image || null;
}

export function systemImagePath(id) {
  requireSystem(id);
  const image = imageRow(id);
  return image ? path.join(systemImagesDir(), image) : null;
}

function removeImageFile(id) {
  const image = imageRow(id);
  if (image) fs.rmSync(path.join(systemImagesDir(), image), { force: true });
}

export async function setSystemImage(id, buffer, mimeType) {
  requireSystem(id);
  if (!IMAGE_EXT[mimeType]) throw new HttpError(415, 'errors.imageFormat');
  if (!buffer?.length) throw new HttpError(400, 'errors.imageMissing');
  // Enregistrée au plus léger (WebP, au plus 1600 px : media-optimize.js).
  const { buffer: data, ext } = await optimizeOriginal(buffer, IMAGE_EXT[mimeType]);
  fs.mkdirSync(systemImagesDir(), { recursive: true });
  removeImageFile(id);
  const file = `${id}-${Date.now()}${ext}`;
  fs.writeFileSync(path.join(systemImagesDir(), file), data);
  db.prepare('UPDATE systems SET image = ? WHERE id = ?').run(file, id);
  return getSystem(id);
}

export function deleteSystemImage(id) {
  requireSystem(id);
  removeImageFile(id);
  db.prepare('UPDATE systems SET image = NULL WHERE id = ?').run(id);
  return getSystem(id);
}

export function deleteSystem(id, { deleteFiles = false } = {}) {
  const system = requireSystem(id);
  removeImageFile(id);
  const gameIds = db.prepare('SELECT id FROM games WHERE system_id = ?').all(id).map((r) => r.id);
  db.prepare('DELETE FROM systems WHERE id = ?').run(id);
  for (const gid of gameIds) fs.rmSync(path.join(config.mediaDir, String(gid)), { recursive: true, force: true });
  fs.rmSync(path.join(config.dataDir, 'bios', system.id), { recursive: true, force: true });
  if (deleteFiles) fs.rmSync(systemDir(system), { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Import des plateformes Daijishou (https://github.com/TapiocaFox/Daijishou/tree/main/platforms)
// et des plateformes fournies par RomCloud (server/platforms/, même format), pour les
// systèmes absents du catalogue Daijishou (ex. Amstrad GX4000).
// ---------------------------------------------------------------------------

let indexCache = null;
let indexCacheAt = 0;

/**
 * Plateformes du catalogue Daijishou abandonnées par RomCloud (identifiant de la plateforme) : pas
 * d'émulateur intégré ni du miroir, ou systèmes non utilisés (lecteurs de livres et de vidéos,
 * streaming, Flash, N-Gage, Java ME, Model 3, Namco 246, Triforce…). Ni proposées à l'import, ni
 * importables ; celles déjà enregistrées sont supprimées au démarrage ([purgeDroppedSystems]).
 */
export const DROPPED_SYSTEMS = new Set([
  'ebook', 'elektor', 'flash', 'idtech', 'j2me', 'model3', 'moonlight', 'namcops2', 'ngage', 'ports', 'steam', 'triforce', 'videos', 'xcloud',
]);
const isDropped = (id) => DROPPED_SYSTEMS.has(String(id || '').toLowerCase());

const LOCAL_PLATFORMS_DIR = path.join(config.rootDir, 'platforms');

function localPlatformList() {
  try {
    return JSON.parse(fs.readFileSync(path.join(LOCAL_PLATFORMS_DIR, 'index.json'), 'utf8')).platformList || [];
  } catch {
    return [];
  }
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'romcloud-server' } });
  if (!res.ok) throw new HttpError(502, 'errors.downloadFailed', { url, status: res.status });
  return res.json();
}

export async function listDaijishouPlatforms() {
  const local = localPlatformList();
  if (!indexCache || Date.now() - indexCacheAt > 3600_000) {
    try {
      const index = await fetchJson(new URL('index.json', config.daijishouBaseUrl).href);
      indexCache = index.platformList;
      indexCacheAt = Date.now();
    } catch (err) {
      // Sans accès à GitHub, le catalogue RomCloud reste disponible.
      if (!local.length) throw err;
      indexCache = null;
    }
  }
  const daijishou = indexCache || [];
  const daijishouIds = new Set(daijishou.map((p) => p.platformUniqueId));
  const entries = [
    ...daijishou.filter((p) => !isDropped(p.platformUniqueId)).map((p) => ({ ...p, source: 'daijishou' })),
    // Une plateforme ajoutée plus tard au catalogue Daijishou prend le pas sur la version RomCloud.
    ...local.filter((p) => !daijishouIds.has(p.platformUniqueId)).map((p) => ({ ...p, source: 'romcloud' })),
  ].sort((a, b) => a.platformName.localeCompare(b.platformName, 'fr'));

  const existing = new Map(listSystems().map((s) => [s.id, s]));
  return entries.map((p) => ({
    filename: p.filename,
    name: p.platformName,
    shortname: p.platformShortname,
    uniqueId: p.platformUniqueId,
    revision: p.revisionNumber,
    source: p.source,
    imported: existing.has(p.platformUniqueId),
    importedRevision: existing.get(p.platformUniqueId)?.sourceRevision ?? null,
  }));
}

/** Transforme un fichier plateforme Daijishou en données de système. */
export function platformToSystem(json, source = 'daijishou') {
  const p = json.platform;
  if (!p?.uniqueId) throw new HttpError(400, 'errors.invalidPlatform');
  const libretro = (p.scraperSourceList || []).find((s) => s.startsWith('LIBRETRO:'));
  return {
    id: p.uniqueId.toLowerCase(),
    name: p.name,
    shortname: p.shortname || p.uniqueId,
    folder: p.shortname || p.uniqueId,
    filenameRegex: p.acceptedFilenameRegex || null,
    libretroName: libretro ? libretro.slice('LIBRETRO:'.length) : null,
    screenscraperId: SCREENSCRAPER_SYSTEM_IDS[p.uniqueId] ?? null,
    players: (json.playerList || []).map((pl) => ({
      name: pl.name,
      uniqueId: pl.uniqueId,
      description: pl.description || null,
      acceptedFilenameRegex: pl.acceptedFilenameRegex || null,
      amStartArguments: pl.amStartArguments,
      killPackageProcesses: Boolean(pl.killPackageProcesses),
    })),
    source,
    sourceRevision: json.revisionNumber ?? null,
    // Plateformes RomCloud où le système est proposé (ex. PS4 : Windows seulement, shadPS4).
    platforms: json.romcloud?.platforms,
  };
}

/** Charge une plateforme : catalogue RomCloud (fichier local) en priorité, sinon Daijishou. */
async function fetchPlatform(filename) {
  if (!filename || !/^[\w&.' -]+\.json$/.test(filename)) throw new HttpError(400, 'errors.invalidFileName');
  if (localPlatformList().some((p) => p.filename === filename)) {
    const json = JSON.parse(fs.readFileSync(path.join(LOCAL_PLATFORMS_DIR, filename), 'utf8'));
    return { json, source: 'romcloud' };
  }
  const json = await fetchJson(new URL(encodeURIComponent(filename), config.daijishouBaseUrl).href);
  return { json, source: 'daijishou' };
}

/** Émulateurs d'une plateforme du catalogue (pour les copier vers un autre système). */
export async function daijishouPlayers(filename) {
  const { json, source } = await fetchPlatform(filename);
  return platformToSystem(json, source).players;
}

/** Importe (ou met à jour) une plateforme à partir de son nom de fichier ou de son JSON brut. */
export async function importDaijishouPlatform({ filename, json }) {
  let source = 'daijishou';
  if (!json) ({ json, source } = await fetchPlatform(filename));
  const data = platformToSystem(json, source);
  if (isDropped(data.id)) throw new HttpError(400, 'errors.systemDropped', { name: data.name });
  const existing = getSystem(data.id);
  if (existing) {
    // Mise à jour : on conserve le dossier et les réglages de scraping saisis à la main.
    updateSystem(data.id, { name: data.name, shortname: data.shortname, filenameRegex: data.filenameRegex, players: data.players });
    db.prepare('UPDATE systems SET source = ?, source_revision = ? WHERE id = ?').run(source, data.sourceRevision, data.id);
    if (!existing.libretroName && data.libretroName) updateSystem(data.id, { libretroName: data.libretroName });
    if (!existing.screenscraperId && data.screenscraperId) updateSystem(data.id, { screenscraperId: data.screenscraperId });
    return getSystem(data.id);
  }
  let folder = data.folder;
  for (let i = 2; db.prepare('SELECT 1 FROM systems WHERE folder = ?').get(folder); i++) folder = `${data.folder}-${i}`;
  return createSystem({ ...data, folder });
}

/**
 * Systèmes abandonnés ([DROPPED_SYSTEMS]) déjà importés : supprimés avec leurs jeux, images, BIOS et
 * le dossier de leurs ROMs. Renvoie les noms des systèmes supprimés.
 */
export function purgeDroppedSystems() {
  const dropped = db.prepare('SELECT id, name FROM systems').all().filter((row) => isDropped(row.id));
  for (const row of dropped) deleteSystem(row.id, { deleteFiles: true });
  return dropped.map((row) => row.name);
}

/**
 * Systèmes déjà enregistrés : émulateurs externes des consoles du moteur intégré retirés de leurs
 * modèles (DuckStation, melonDS, Dolphin…, importés avant qu'ils ne soient plus proposés). Renvoie
 * le nombre de modèles retirés.
 */
export function cleanStoredPlayers() {
  let removed = 0;
  for (const row of db.prepare('SELECT id, shortname, players FROM systems').all()) {
    const players = JSON.parse(row.players || '[]');
    const kept = usefulPlayers(row, players);
    if (kept.length === players.length) continue;
    db.prepare('UPDATE systems SET players = ? WHERE id = ?').run(JSON.stringify(kept), row.id);
    removed += players.length - kept.length;
  }
  return removed;
}
