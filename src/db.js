import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

export const db = new DatabaseSync(config.dbFile);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS systems (
    id               TEXT PRIMARY KEY,
    name             TEXT NOT NULL,
    shortname        TEXT NOT NULL,
    folder           TEXT NOT NULL UNIQUE,
    filename_regex   TEXT,
    libretro_name    TEXT,
    screenscraper_id INTEGER,
    players          TEXT NOT NULL DEFAULT '[]',
    platforms        TEXT NOT NULL DEFAULT '[]',
    source           TEXT NOT NULL DEFAULT 'custom',
    source_revision  INTEGER,
    created_at       TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS games (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    system_id      TEXT NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
    file_name      TEXT NOT NULL,
    size           INTEGER NOT NULL,
    mtime          INTEGER NOT NULL,
    crc32          TEXT,
    md5            TEXT,
    title          TEXT NOT NULL,
    description    TEXT,
    release_date   TEXT,
    developer      TEXT,
    publisher      TEXT,
    genre          TEXT,
    players        TEXT,
    rating         REAL,
    boxart         TEXT,
    screenshot     TEXT,
    details        TEXT,
    scrape_status  TEXT NOT NULL DEFAULT 'none',
    scrape_source  TEXT,
    scrape_error   TEXT,
    scraped_at     TEXT,
    -- Partie d'un jeu (disque, mise à jour, DLC) rattachée au fichier principal (voir groups.js).
    parent_id      INTEGER REFERENCES games(id) ON DELETE SET NULL,
    part_kind      TEXT,
    part_index     INTEGER,
    group_mode     TEXT,
    added_at       TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (system_id, file_name)
  );

  CREATE INDEX IF NOT EXISTS games_system ON games(system_id);

  -- BIOS d'un système, stockés dans data/bios/<id du système>/<path>.
  CREATE TABLE IF NOT EXISTS bios (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    system_id  TEXT NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
    path       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    md5        TEXT,
    sha1       TEXT,
    added_at   TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (system_id, path)
  );

  -- APK des émulateurs Android envoyés à la main (data/apks/), remplacés par le miroir des émulateurs.
  DROP TABLE IF EXISTS apks;
`);
// Leurs fichiers aussi.
fs.rmSync(path.join(config.dataDir, 'apks'), { recursive: true, force: true });

// Profils des joueurs : comptes, sessions par appareil, journal des connexions, temps de jeu,
// sauvegardes (fichiers dans data/saves/<utilisateur>/<jeu>/) et erreurs signalées par les applications.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    username       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash  TEXT NOT NULL,
    disabled       INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    last_login_at  TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash    TEXT NOT NULL UNIQUE,
    device        TEXT,
    platform      TEXT,
    app_version   TEXT,
    ip            TEXT,
    method        TEXT NOT NULL DEFAULT 'password',
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS login_events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
    username    TEXT,
    event       TEXT NOT NULL,
    success     INTEGER NOT NULL,
    reason      TEXT,
    device      TEXT,
    platform    TEXT,
    app_version TEXT,
    ip          TEXT,
    user_agent  TEXT,
    at          TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS login_events_user ON login_events(user_id);

  CREATE TABLE IF NOT EXISTS playtime (
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_id         INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    seconds         INTEGER NOT NULL DEFAULT 0,
    sessions        INTEGER NOT NULL DEFAULT 0,
    first_played_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_played_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, game_id)
  );

  -- Parties une à une (historique du profil) ; playtime en garde le total par jeu.
  CREATE TABLE IF NOT EXISTS play_sessions (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_id   INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    seconds   INTEGER NOT NULL,
    ended_at  TEXT NOT NULL DEFAULT (datetime('now')),
    device    TEXT,
    platform  TEXT
  );
  CREATE INDEX IF NOT EXISTS play_sessions_user ON play_sessions(user_id, ended_at);

  -- Réglages d'un jeu choisis par le profil (jeux PC : Proton, pilote Turnip, DXVK, qualité
  -- graphique), en JSON { clé: valeur } ; communs à ses appareils.
  CREATE TABLE IF NOT EXISTS game_settings (
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_id     INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    settings    TEXT NOT NULL,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, game_id)
  );

  -- Jeux favoris du profil (téléchargés ou non) : rangée « Favoris » de la page des systèmes.
  CREATE TABLE IF NOT EXISTS favorites (
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_id     INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    added_at    TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, game_id)
  );

  CREATE TABLE IF NOT EXISTS saves (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_id     INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    core        TEXT NOT NULL,
    kind        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    md5         TEXT NOT NULL,
    saved_at    INTEGER NOT NULL,
    device      TEXT,
    platform    TEXT,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, game_id, core, kind)
  );

  -- Historique des états de sauvegarde (plusieurs par jeu) : identifiant donné par l'appareil,
  -- date de l'état sur l'appareil, appareil d'origine ; fichiers dans data/states/<utilisateur>/<jeu>/.
  CREATE TABLE IF NOT EXISTS state_history (
    id          TEXT PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_id     INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    core        TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    device      TEXT,
    platform    TEXT,
    size        INTEGER NOT NULL,
    md5         TEXT NOT NULL,
    thumbnail   TEXT,
    pinned      INTEGER NOT NULL DEFAULT 0,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS state_history_game ON state_history(user_id, game_id);

  CREATE TABLE IF NOT EXISTS error_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
    session_id  INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
    platform    TEXT,
    device      TEXT,
    app_version TEXT,
    context     TEXT,
    message     TEXT NOT NULL,
    details     TEXT,
    ip          TEXT,
    at          TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS error_logs_user ON error_logs(user_id);

  -- Clés d'accès générées (api-tokens.js) : mêmes droits que la clé des applications, sur un nombre
  -- limité d'appareils. Clé reconnue par son empreinte SHA-256 ; la clé elle-même est gardée pour que
  -- l'administration puisse la copier et la partager (NULL pour celles d'avant : seule l'empreinte).
  CREATE TABLE IF NOT EXISTS api_tokens (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    token_hash    TEXT NOT NULL UNIQUE,
    token         TEXT,
    prefix        TEXT NOT NULL,
    max_devices   INTEGER NOT NULL,
    -- Systèmes permis (liste JSON d'identifiants) ; NULL : tous.
    systems       TEXT,
    disabled      INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    last_used_at  TEXT
  );

  -- Appareils qui ont utilisé une clé générée (au moins une fois : place prise).
  CREATE TABLE IF NOT EXISTS api_token_devices (
    token_id      INTEGER NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,
    device_id     TEXT NOT NULL,
    device        TEXT,
    platform      TEXT,
    app_version   TEXT,
    ip            TEXT,
    first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (token_id, device_id)
  );

  -- Options déclarées par les cœurs des émulateurs intégrés, envoyées par les applications
  -- (core-options.js) : listes proposées dans l'administration pour les options par défaut.
  CREATE TABLE IF NOT EXISTS core_option_catalog (
    core        TEXT NOT NULL,
    platform    TEXT NOT NULL,
    systems     TEXT NOT NULL DEFAULT '[]',
    options     TEXT NOT NULL DEFAULT '[]',
    app_version TEXT,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (core, platform)
  );
`);

// Migrations légères pour les bases créées par une version antérieure.
// Avatar du profil (émoji choisi dans accounts.AVATARS ; NULL : aucun).
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'avatar')) db.exec('ALTER TABLE users ADD COLUMN avatar TEXT');
const systemColumns = db.prepare('PRAGMA table_info(systems)').all().map((c) => c.name);
if (!systemColumns.includes('image')) db.exec('ALTER TABLE systems ADD COLUMN image TEXT');
if (!systemColumns.includes('platforms')) db.exec("ALTER TABLE systems ADD COLUMN platforms TEXT NOT NULL DEFAULT '[]'");
// Couleur de fond choisie dans les réglages du système (NULL : couleur par défaut, system-colors.js).
if (!systemColumns.includes('color')) db.exec('ALTER TABLE systems ADD COLUMN color TEXT');
// Ordre des émulateurs dans chaque application (JSON { plateforme: [identifiants] }, emulator-order.js).
if (!systemColumns.includes('emulator_order')) db.exec("ALTER TABLE systems ADD COLUMN emulator_order TEXT NOT NULL DEFAULT '{}'");
// Options par défaut des émulateurs intégrés pour le système (JSON { clé: valeur }, core-options.js).
if (!systemColumns.includes('core_options')) db.exec("ALTER TABLE systems ADD COLUMN core_options TEXT NOT NULL DEFAULT '{}'");
// Jeux en dossiers (PC Windows) : chaque sous-dossier du système est un jeu (folder-games.js).
if (!systemColumns.includes('folder_games')) {
  db.exec('ALTER TABLE systems ADD COLUMN folder_games INTEGER NOT NULL DEFAULT 0');
  // Système « Windows » déjà créé (catalogue Daijishou) et encore vide : jeux PC en dossiers.
  db.exec("UPDATE systems SET folder_games = 1 WHERE id = 'windows' AND NOT EXISTS (SELECT 1 FROM games WHERE system_id = 'windows')");
}
// Clé d'accès générée gardée en clair, pour la copier depuis l'administration.
const tokenColumns = db.prepare('PRAGMA table_info(api_tokens)').all().map((c) => c.name);
if (!tokenColumns.includes('token')) db.exec('ALTER TABLE api_tokens ADD COLUMN token TEXT');
// Systèmes permis à la clé (liste JSON d'identifiants) ; NULL : tous (clés créées avant).
if (!tokenColumns.includes('systems')) db.exec('ALTER TABLE api_tokens ADD COLUMN systems TEXT');
const gameColumns = db.prepare('PRAGMA table_info(games)').all().map((c) => c.name);
// Options des émulateurs intégrés propres au jeu, qui remplacent celles du système (JSON, core-options.js).
if (!gameColumns.includes('core_options')) db.exec("ALTER TABLE games ADD COLUMN core_options TEXT NOT NULL DEFAULT '{}'");
if (!gameColumns.includes('details')) db.exec('ALTER TABLE games ADD COLUMN details TEXT');
// Licence zRIF d'un jeu PS Vita en .pkg (proposée aux applications pour l'installer dans Vita3K).
if (!gameColumns.includes('zrif')) db.exec('ALTER TABLE games ADD COLUMN zrif TEXT');
// Licence RAP d'un jeu ou DLC PS3 en .pkg (16 octets en hexadécimal, écrite dans RPCS3 avant le lancement).
if (!gameColumns.includes('rap')) db.exec('ALTER TABLE games ADD COLUMN rap TEXT');
// Jeu en dossier : fichier = dossier du jeu ; exe : exécutable qui le lance (chemin dans le dossier).
if (!gameColumns.includes('is_folder')) db.exec('ALTER TABLE games ADD COLUMN is_folder INTEGER NOT NULL DEFAULT 0');
if (!gameColumns.includes('exe')) db.exec('ALTER TABLE games ADD COLUMN exe TEXT');
// Désinstalleur du jeu en dossier, lancé par l'application Windows quand le jeu est supprimé du PC
// (NULL : à deviner au scan ; '' : aucun, choisi dans la fiche).
if (!gameColumns.includes('uninstall_exe')) db.exec('ALTER TABLE games ADD COLUMN uninstall_exe TEXT');
// Autres exécutables du jeu en dossier (prérequis : DirectX, Visual C++…), proposés par l'application
// Windows (JSON, chemins dans le dossier) ; devinés au scan tant qu'ils n'ont pas été choisis dans la fiche.
if (!gameColumns.includes('extra_exes')) db.exec('ALTER TABLE games ADD COLUMN extra_exes TEXT');
if (!gameColumns.includes('extra_exes_chosen')) db.exec('ALTER TABLE games ADD COLUMN extra_exes_chosen INTEGER NOT NULL DEFAULT 0');
// Arguments ajoutés à l'exécutable du jeu en dossier (« -novid -steam »), choisis dans la fiche.
if (!gameColumns.includes('launch_args')) db.exec('ALTER TABLE games ADD COLUMN launch_args TEXT');
// Jeu PC compressé fichier par fichier (folder-pack.js) : packed_files, fichiers compressés (0 : en
// clair) ; packed_size, taille à télécharger (archives et fichiers restés en clair) ; folder_files,
// nombre de fichiers du jeu. Mis à jour au scan.
if (!gameColumns.includes('folder_files')) db.exec('ALTER TABLE games ADD COLUMN folder_files INTEGER');
// Format des archives du jeu PC compressé : xz, zip (compressions d'avant le xz) ou mixed.
if (!gameColumns.includes('pack_format')) db.exec('ALTER TABLE games ADD COLUMN pack_format TEXT');
// Archives zstd d'un seul fichier qu'une nouvelle compression regrouperait (compressions d'avant les
// archives regroupées) ; null : pas encore compté (jeu pas rescanné depuis).
if (!gameColumns.includes('pack_loose')) db.exec('ALTER TABLE games ADD COLUMN pack_loose INTEGER');
// Identifiant Steam (AppID) d'un jeu PC, choisi dans la fiche : jeu retrouvé dans la boutique Steam au scraping.
if (!gameColumns.includes('steam_app_id')) db.exec('ALTER TABLE games ADD COLUMN steam_app_id TEXT');
// Version d'un jeu PC (game-version.js) : devinée (nom du dossier, version de l'exécutable) tant
// qu'elle n'a pas été choisie dans la fiche (version_chosen) ; version_mtime : date des fichiers
// quand elle a été devinée (devinée de nouveau quand ils changent).
if (!gameColumns.includes('version')) db.exec('ALTER TABLE games ADD COLUMN version TEXT');
if (!gameColumns.includes('version_chosen')) db.exec('ALTER TABLE games ADD COLUMN version_chosen INTEGER NOT NULL DEFAULT 0');
if (!gameColumns.includes('version_mtime')) db.exec('ALTER TABLE games ADD COLUMN version_mtime INTEGER');
if (!gameColumns.includes('packed_files')) db.exec('ALTER TABLE games ADD COLUMN packed_files INTEGER NOT NULL DEFAULT 0');
if (!gameColumns.includes('packed_size')) db.exec('ALTER TABLE games ADD COLUMN packed_size INTEGER');
// Image de fond du jeu (fanart, « hero » de Steam), affichée derrière la bannière et la fiche des applications.
if (!gameColumns.includes('background')) db.exec('ALTER TABLE games ADD COLUMN background TEXT');
// Captures d'écran 2 à 4 (« screenshot » : la première).
for (const column of ['screenshot2', 'screenshot3', 'screenshot4']) {
  if (!gameColumns.includes(column)) db.exec(`ALTER TABLE games ADD COLUMN ${column} TEXT`);
}
if (!gameColumns.includes('parent_id')) {
  db.exec(`
    ALTER TABLE games ADD COLUMN parent_id INTEGER REFERENCES games(id) ON DELETE SET NULL;
    ALTER TABLE games ADD COLUMN part_kind TEXT;
    ALTER TABLE games ADD COLUMN part_index INTEGER;
    ALTER TABLE games ADD COLUMN group_mode TEXT;
  `);
}
db.exec('CREATE INDEX IF NOT EXISTS games_parent ON games(parent_id)');
// Notes en étoiles entières (les versions précédentes gardaient une décimale).
db.exec('UPDATE games SET rating = MIN(5, MAX(0, ROUND(rating))) WHERE rating IS NOT NULL AND rating <> ROUND(rating)');
// Sauvegardes et états compressés sur le disque (« gzip »), « identity » si la compression n'y
// gagne rien ; NULL : fichier d'une version précédente, pas encore examiné (accounts.js).
for (const table of ['saves', 'state_history']) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!columns.includes('encoding')) db.exec(`ALTER TABLE ${table} ADD COLUMN encoding TEXT`);
  if (!columns.includes('stored_size')) db.exec(`ALTER TABLE ${table} ADD COLUMN stored_size INTEGER`);
}
const biosColumns = db.prepare('PRAGMA table_info(bios)').all().map((c) => c.name);
if (!biosColumns.includes('sha1')) db.exec('ALTER TABLE bios ADD COLUMN sha1 TEXT');
// Fichier récupéré sur Internet (system-files.js) : source et version installée.
if (!biosColumns.includes('source')) db.exec('ALTER TABLE bios ADD COLUMN source TEXT');
if (!biosColumns.includes('version')) db.exec('ALTER TABLE bios ADD COLUMN version TEXT');

/** Exécute fn dans une transaction. */
export function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
