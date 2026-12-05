import fs from 'node:fs';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import { config, screenscraperEnabled } from '../config.js';
import { I18nError } from '../i18n.js';
import { db } from '../db.js';
import {
  SCREENSHOT_TYPES,
  compactScreenshots,
  ensureHashes,
  gameFilePath,
  gameMediaDir,
  gameWithParts,
  requireGameRow,
  titleFromFileName,
} from '../library.js';
import { requireSystem } from '../systems.js';
import { mergeDetails, parseStoredDetails } from './details.js';
import { combineRatings } from './rating.js';
import { libretroMetadata, scrapeLibretro, titleFromLibretroName } from './libretro.js';
import { zipEntries, zipMainEntry } from './rom-identity.js';
import { findArcadeGame, isArcadeSystem } from './arcade.js';
import { scrapeScreenScraper, searchScreenScraper } from './screenscraper.js';
import { scrapeLaunchBox } from './launchbox.js';
import { expandAbbreviation } from './abbreviations.js';
import { scrapeWikipedia, wikidataFacts } from './wikipedia.js';
import { APPID_FILE_RE, appIdFromText, scrapeSteam } from './steam.js';
import { folderFiles, sourceAppId, sourceGameDir } from '../folder-games.js';
import { packedFileStream } from '../folder-pack.js';

export { QuotaError } from './screenscraper.js';

import { optimizeOriginal } from '../media-optimize.js';

export const SCRAPE_SOURCES = ['auto', 'screenscraper', 'libretro'];

const EXT_BY_TYPE = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

async function downloadMedia(url, dir, baseName) {
  const res = await fetch(url);
  if (!res.ok) return null;
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!type.startsWith('image/')) return null;
  // Enregistrée au plus léger (WebP, au plus 1600 px : media-optimize.js).
  const image = await optimizeOriginal(Buffer.from(await res.arrayBuffer()), EXT_BY_TYPE[type] || '.png');
  fs.mkdirSync(dir, { recursive: true });
  for (const old of fs.readdirSync(dir)) if (old.startsWith(`${baseName}.`)) fs.rmSync(path.join(dir, old));
  const file = `${baseName}${image.ext}`;
  fs.writeFileSync(path.join(dir, file), image.buffer);
  return file;
}

/** Ajoute aux captures trouvées [meta.media.screenshots] celles d'une source (adresses, sans doublon). */
function addScreenshots(meta, ...urls) {
  const list = (meta.media.screenshots ||= []);
  for (const url of urls.flat()) if (url && !list.includes(url)) list.push(url);
}

/** Système des jeux PC (jeux en dossiers, Windows) : la boutique Steam les connaît. */
function isPcSystem(system) {
  return Boolean(system.folderGames) || ['windows', 'pc', 'win'].includes(String(system.id).toLowerCase()) || ['windows', 'pc', 'win'].includes(String(system.shortname).toLowerCase());
}

/**
 * AppID Steam d'un jeu PC lu dans ses fichiers (« steam_appid.txt », .ini des émulateurs Steam ;
 * fichiers compressés compris), le moins profond d'abord ; null sans eux.
 */
async function folderSteamAppId(row) {
  const dir = gameFilePath(row);
  const files = folderFiles(dir);
  const read = async (f) => {
    const file = path.join(dir, ...f.path.split('/'));
    return f.packed ? (await buffer(packedFileStream(dir, f.path, f))).toString('utf8') : fs.readFileSync(file, 'utf8');
  };
  // Jeu sur moteur Source : AppID du jeu que lance l'exécutable (« hl2/gameinfo.txt ») ; un pack
  // de plusieurs jeux (Half-Life 2 et ses épisodes) n'a souvent qu'un steam_appid.txt, celui d'un autre.
  const sourceDir = sourceGameDir(files, row.exe, row.launch_args);
  const gameInfo = sourceDir && files.find((f) => f.path.toLowerCase() === `${sourceDir}/gameinfo.txt`.toLowerCase());
  if (gameInfo && gameInfo.size <= 64 * 1024) {
    try {
      const appId = sourceAppId(await read(gameInfo));
      if (appId) return appId;
    } catch {
      // Illisible : fichiers des émulateurs Steam.
    }
  }
  const candidates = files
    .filter((f) => APPID_FILE_RE.test(f.path) && f.size <= 64 * 1024)
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  for (const f of candidates) {
    try {
      const appId = appIdFromText(f.path, await read(f));
      if (appId) return appId;
    } catch {
      // Fichier illisible : le suivant.
    }
  }
  return null;
}

function markStatus(id, status, source, error) {
  db.prepare(
    "UPDATE games SET scrape_status = ?, scrape_source = ?, scrape_error = ?, scraped_at = datetime('now') WHERE id = ?",
  ).run(status, source, error, id);
}

/**
 * Scrape un jeu et enregistre ses métadonnées + médias.
 * source = 'auto' : ScreenScraper (si configuré) puis repli sur Libretro pour les images manquantes.
 */
export async function scrapeGame(gameId, source = 'auto') {
  if (!SCRAPE_SOURCES.includes(source)) throw new I18nError('errors.unknownSource', { source });
  let row = requireGameRow(gameId);
  const system = requireSystem(row.system_id);
  const useSS = source === 'screenscraper' || (source === 'auto' && screenscraperEnabled());
  const useLibretro = source === 'libretro' || (source === 'auto' && system.libretroName);

  let meta = null;
  let usedSources = [];
  // Notes trouvées par source (voir rating.js), combinées en une note sur 5 à la fin.
  const ratings = new Map();
  const errors = [];
  // Jeu d'arcade renommé (« fatal fury.zip ») : retrouvé par les CRC des fichiers de l'archive,
  // puis cherché sous son nom court (« fatfury1.zip »).
  let arcade = null;
  if (isArcadeSystem(system) && /\.zip$/i.test(row.file_name)) {
    try {
      arcade = await findArcadeGame(zipEntries(gameFilePath(row)));
    } catch (err) {
      errors.push(err.message);
    }
  }
  const lookupName = arcade ? `${arcade.name}.zip` : row.file_name;
  // Autre jeu zippé : les bases connaissent la ROM de l'archive (nom, taille, CRC), pas le .zip.
  const inner = arcade || row.is_folder ? null : zipMainEntry(gameFilePath(row));
  // Titre tiré du nom du fichier (jeu PC : du dossier, sans « extension » à retirer : « Rock.Bottom »).
  const fileTitle = titleFromFileName(row.file_name, { folder: Boolean(row.is_folder) });

  if (useSS) {
    try {
      row = await ensureHashes(row);
      if (arcade && lookupName !== row.file_name) meta = await scrapeScreenScraper({ system, fileName: lookupName, size: row.size });
      if (inner) meta ||= await scrapeScreenScraper({ system, fileName: inner.name, size: inner.size, crc32: inner.crc32 });
      meta ||= await scrapeScreenScraper({
        system,
        fileName: row.file_name,
        size: row.size,
        crc32: row.crc32,
        md5: row.md5,
      });
      // Inconnu par son fichier (homebrew, fichier renommé) : recherche par titre, puis par le titre
      // complet d'un sigle (« GTA Chinatown Wars »).
      if (!meta && !arcade) meta = await searchScreenScraper({ system, title: fileTitle });
      const expanded = expandAbbreviation(fileTitle);
      if (!meta && !arcade && expanded) meta = await searchScreenScraper({ system, title: expanded });
      if (meta) usedSources.push('screenscraper');
      if (meta?.ratingScore != null) ratings.set('screenscraper', { source: 'screenscraper', score: meta.ratingScore });
    } catch (err) {
      if (source === 'screenscraper' || err.name === 'QuotaError') {
        markStatus(row.id, 'error', 'screenscraper', err.message);
        throw err;
      }
      errors.push(err.message);
    }
  }

  // Boutique Steam (jeux PC) : par l'AppID du jeu (fiche, ou fichiers du jeu), sinon par son titre.
  if (source !== 'screenscraper' && isPcSystem(system)) {
    try {
      const appId = row.steam_app_id || (row.is_folder ? await folderSteamAppId(row) : null);
      const st = await scrapeSteam({ appId, titles: [meta?.title, row.title, fileTitle], languages: config.screenscraper.languages });
      if (st) {
        meta ||= { media: {} };
        meta.title ||= st.title;
        if (!row.description) meta.description ||= st.description;
        for (const key of ['developer', 'publisher', 'genre', 'releaseDate']) meta[key] ||= st[key];
        if (st.rating) ratings.set('steam', { source: 'steam', score: st.rating.score, count: st.rating.count });
        meta.media.boxart ||= st.media.boxart;
        meta.media.coverFallback ||= st.media.coverFallback;
        meta.media.screenshot ||= st.media.screenshot;
        addScreenshots(meta, st.media.screenshots);
        meta.media.background ||= st.media.background;
        meta.details = mergeDetails(meta.details, { links: [{ label: 'Steam', url: st.url }] });
        usedSources.push('steam');
      }
    } catch (err) {
      errors.push(err.message);
    }
  }

  if (useLibretro && (!meta || !meta.media.boxart || !meta.media.screenshot)) {
    try {
      row = await ensureHashes(row);
      const lr = await scrapeLibretro({ system, fileName: lookupName, crc32: arcade ? null : inner?.crc32 || row.crc32 });
      if (lr) {
        meta = meta || { media: {} };
        meta.title ||= lr.title;
        meta.media.boxart ||= lr.media.boxart;
        meta.media.coverFallback ||= lr.media.coverFallback;
        meta.media.screenshot ||= lr.media.screenshot;
        addScreenshots(meta, lr.media.screenshots);
        usedSources.push('libretro');
      }
    } catch (err) {
      errors.push(err.message);
    }
  }

  // Fiches libretro-database (CRC, nom ou numéro de série) : complètent développeur, éditeur,
  // genre, date, joueurs et les informations détaillées (série, ESRB, vibrations…).
  if (useLibretro && system.libretroName && source !== 'screenscraper') {
    try {
      row = await ensureHashes(row);
      const lm = await libretroMetadata({ system, fileName: lookupName, crc32: arcade ? null : inner?.crc32 || row.crc32 });
      if (lm) {
        meta ||= { media: {} }; // jeu sans image chez libretro, mais présent dans ses fiches
        meta.title ||= lm.title;
        for (const key of ['developer', 'publisher', 'genre', 'releaseDate', 'players']) meta[key] ||= lm[key];
        meta.details = mergeDetails(meta.details, lm.details);
        if (!usedSources.includes('libretro')) usedSources.push('libretro');
      }
    } catch (err) {
      errors.push(err.message);
    }
  }

  // Jeu d'arcade identifié : titre, année et fabricant de la DAT FinalBurn Neo si rien de mieux.
  if (arcade) {
    meta ||= { media: {} };
    meta.title ||= titleFromLibretroName(arcade.description.split(' / ')[0]);
    if (/^\d{4}$/.test(arcade.year || '')) meta.releaseDate ||= arcade.year;
    meta.publisher ||= arcade.manufacturer;
    meta.details = mergeDetails(meta.details, { arcadeSet: arcade.name, arcadeParent: arcade.cloneOf });
    if (!usedSources.includes('fbneo')) usedSources.push('fbneo');
  }

  // LaunchBox Games DB (base de jeux rétro, sans compte) : complète tout ce qui manque — textes,
  // note, joueurs, titres alternatifs, coop, ESRB, vidéo, images — par le titre du jeu.
  let launchbox = null;
  const applyLaunchBox = (lb) => {
    launchbox = lb;
    meta ||= { media: {} };
    meta.title ||= lb.title;
    for (const key of ['developer', 'publisher', 'genre', 'releaseDate', 'players']) meta[key] ||= lb[key];
    if (lb.rating != null) ratings.set('launchbox', { source: 'launchbox', score: lb.rating, count: lb.ratingVotes });
    meta.media.boxart ||= lb.media.boxart;
    meta.media.coverFallback ||= lb.media.coverFallback;
    meta.media.screenshot ||= lb.media.screenshot;
    addScreenshots(meta, lb.media.screenshots);
    meta.media.background ||= lb.media.background;
    meta.details = mergeDetails(meta.details, lb.details);
    if (!usedSources.includes('launchbox')) usedSources.push('launchbox');
  };
  if (source !== 'screenscraper') {
    try {
      const lb = await scrapeLaunchBox({
        system,
        titles: [meta?.title, row.title, fileTitle, expandAbbreviation(row.title), expandAbbreviation(fileTitle), inner && titleFromLibretroName(inner.name)],
      });
      if (lb) applyLaunchBox(lb);
    } catch (err) {
      errors.push(err.message);
    }
  }

  // Wikipedia : résumé manquant et lien vers l'article. Jeu introuvable ailleurs (fichier mal
  // nommé) : l'article l'identifie (titre officiel, image, Wikidata), et libretro est réinterrogé
  // avec le titre officiel pour les images.
  if (source !== 'screenscraper') {
    try {
      const unidentified = !meta;
      const wiki = await scrapeWikipedia({
        // Titre tiré du nom de fichier par les règles actuelles (jeu ajouté avec une version
        // précédente : auteur, version ou article encore dans son titre).
        // Sigle d'une série (« GTA Chinatown Wars ») : titre complet.
        title: meta?.title || ((t) => expandAbbreviation(t) || t)(row.title === (row.is_folder ? row.file_name : row.file_name.replace(/\.[^.]+$/, '')) ? fileTitle : row.title),
        system: system.name,
        languages: config.screenscraper.languages,
        loose: unidentified,
      });
      if (wiki) {
        meta ||= { media: {} };
        if (!meta.description && !row.description) meta.description = wiki.text;
        // Un seul lien Wikipedia : l'article dans la langue préférée remplace celui de LaunchBox.
        const others = (meta.details?.links || []).filter((l) => l.label !== 'Wikipedia');
        meta.details = mergeDetails({ ...meta.details, links: others }, { links: [{ label: 'Wikipedia', url: wiki.url }] });
        if (unidentified) meta.title = wiki.title;
        // Wikidata : informations manquantes, série et liens vers les sites de jeux rétro
        // (MobyGames, GameFAQs, RetroAchievements…).
        const facts = await wikidataFacts(wiki.wikidataId, config.screenscraper.languages).catch(() => null);
        if (facts) {
          for (const key of ['developer', 'publisher', 'genre', 'releaseDate']) meta[key] ||= facts[key];
          meta.details = mergeDetails(meta.details, { modes: facts.modes, series: facts.series, links: facts.links });
          if (facts.press) ratings.set('press', { source: 'press', ...facts.press });
        }
        if (unidentified) {
          // Titre officiel de l'article : nouvel essai dans LaunchBox.
          const lb = await scrapeLaunchBox({ system, titles: [wiki.title] }).catch(() => null);
          if (lb) applyLaunchBox(lb);
          if (useLibretro && system.libretroName) {
            const lr = await scrapeLibretro({ system, fileName: `${wiki.title}.x`, crc32: null }).catch(() => null);
            if (lr) {
              meta.media.boxart ||= lr.media.boxart;
              meta.media.coverFallback ||= lr.media.coverFallback;
              meta.media.screenshot ||= lr.media.screenshot;
              addScreenshots(meta, lr.media.screenshots);
              if (!usedSources.includes('libretro')) usedSources.push('libretro');
            }
          }
          // Image de l'article (souvent la jaquette) à défaut d'autre.
          meta.media.boxart ||= wiki.image;
        }
        if (!usedSources.includes('wikipedia')) usedSources.push('wikipedia');
      }
    } catch (err) {
      errors.push(err.message);
    }
  }

  // Résumé LaunchBox (en anglais) à défaut d'un résumé dans une langue préférée.
  if (meta && !meta.description && !row.description && launchbox?.description) meta.description = launchbox.description;

  if (!meta) {
    const status = errors.length ? 'error' : 'notfound';
    markStatus(row.id, status, usedSources.join('+') || source, errors[0] || null);
    return gameWithParts(row.id);
  }

  // Étoiles : barème de chaque source puis moyenne ; détail par source (note brute et étoiles)
  // dans les informations du jeu.
  const combined = combineRatings([...ratings.values()]);
  delete meta.ratingScore;
  if (combined.rating !== null) {
    meta.rating = combined.rating;
    meta.details = mergeDetails(meta.details, { ratings: combined.ratings });
  } else {
    delete meta.rating;
  }

  const dir = gameMediaDir(row.id);
  // Aucune vraie jaquette dans les sources : écran-titre, capture ou logo à la place.
  meta.media.boxart ||= meta.media.coverFallback;
  const boxart = meta.media.boxart ? await downloadMedia(meta.media.boxart, dir, 'boxart') : null;
  // Jusqu'à 4 captures : la principale de la meilleure source, puis les autres trouvées. Rien de
  // téléchargé : celles du scraping précédent sont gardées.
  const shotUrls = [meta.media.screenshot, ...(meta.media.screenshots || [])].filter((u, i, all) => u && all.indexOf(u) === i);
  const shots = [];
  for (const url of shotUrls) {
    if (shots.length === SCREENSHOT_TYPES.length) break;
    const file = await downloadMedia(url, dir, SCREENSHOT_TYPES[shots.length]).catch(() => null);
    if (file) shots.push(file);
  }
  if (shots.length) {
    for (const type of SCREENSHOT_TYPES.slice(shots.length)) {
      for (const old of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (old.startsWith(`${type}.`)) fs.rmSync(path.join(dir, old));
    }
  }
  const screenshotColumns = shots.length ? SCREENSHOT_TYPES.map((type, i) => shots[i] ?? null) : null;
  // Image de fond (fanart, « hero » de Steam) ; rien de trouvé : celle d'avant est gardée.
  const background = meta.media.background ? await downloadMedia(meta.media.background, dir, 'background').catch(() => null) : null;

  db.prepare(
    `UPDATE games SET
       title = COALESCE(?, title),
       description = COALESCE(?, description),
       release_date = COALESCE(?, release_date),
       developer = COALESCE(?, developer),
       publisher = COALESCE(?, publisher),
       genre = COALESCE(?, genre),
       players = COALESCE(?, players),
       rating = COALESCE(?, rating),
       boxart = COALESCE(?, boxart),
       background = COALESCE(?, background),
       details = ?,
       updated_at = datetime('now')
     WHERE id = ?`,
  ).run(
    meta.title ?? null,
    meta.description ?? null,
    meta.releaseDate ?? null,
    meta.developer ?? null,
    meta.publisher ?? null,
    meta.genre ?? null,
    meta.players ?? null,
    meta.rating ?? null,
    boxart,
    background,
    // Nouvelles informations d'abord, complétées par celles d'un scraping précédent.
    JSON.stringify(mergeDetails(meta.details, parseStoredDetails(row.details))),
    row.id,
  );
  if (screenshotColumns) {
    db.prepare(`UPDATE games SET ${SCREENSHOT_TYPES.map((t) => `${t} = ?`).join(', ')} WHERE id = ?`).run(...screenshotColumns, row.id);
  }
  markStatus(row.id, 'ok', usedSources.join('+'), errors[0] || null);
  return gameWithParts(row.id);
}

/** Enregistre une image fournie manuellement (upload depuis l'interface web). */
export async function saveCustomMedia(gameId, type, buffer, mimeType) {
  const row = requireGameRow(gameId);
  if (!EXT_BY_TYPE[mimeType]) throw new I18nError('errors.imageFormat');
  const { buffer: data, ext } = await optimizeOriginal(buffer, EXT_BY_TYPE[mimeType]);
  const dir = gameMediaDir(row.id);
  fs.mkdirSync(dir, { recursive: true });
  for (const old of fs.readdirSync(dir)) if (old.startsWith(`${type}.`)) fs.rmSync(path.join(dir, old));
  fs.writeFileSync(path.join(dir, `${type}${ext}`), data);
  db.prepare(`UPDATE games SET ${type} = ?, updated_at = datetime('now') WHERE id = ?`).run(`${type}${ext}`, row.id);
  // Capture ajoutée après une place vide (« screenshot4 » sans « screenshot3 ») : remontée.
  if (SCREENSHOT_TYPES.includes(type)) compactScreenshots(row.id);
  return gameWithParts(row.id);
}
