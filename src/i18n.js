// Traductions des messages du serveur (erreurs de l'API, messages enregistrés, journal).
//
// Les messages destinés aux clients sont manipulés sous forme de jeton « i18n:<clé>|<variables JSON> »
// (voir token()). Un jeton peut être stocké (erreur de scraping en base, libellé de tâche) puis
// traduit au moment de la réponse, dans la langue du client (en-tête Accept-Language).
import { config } from './config.js';

export const LANGUAGES = ['fr', 'en'];

const messages = {
  en: {
    'errors.apiKey': 'Invalid or missing API key',
    'errors.adminKey': 'This key only gives read access: use the administration key (ADMIN_KEY)',
    'errors.routeNotFound': 'Unknown route',
    'errors.internal': 'Internal error',
    'errors.fileTooLarge': 'File too large',
    'errors.systemNotFound': 'Unknown system: {id}',
    'errors.gameNotFound': 'Unknown game: {id}',
    'errors.invalidRegex': 'Invalid regular expression: {re}',
    'errors.invalidColor': 'Invalid color (expected #rrggbb)',
    'errors.invalidEmulatorOrder': 'Invalid emulator order (expected { platform: [identifiers] })',
    'errors.invalidZrif': 'Invalid zRIF license (base64 text, e.g. KO5ifR1dQ+eHBl…)',
    'errors.invalidRap': 'Invalid RAP license (32 hexadecimal characters, e.g. 1763B2473C15530288…)',
    'errors.licenseListEmpty': 'The license list is empty',
    'errors.licenseListColumns': 'License list not recognised: tab-separated (TSV) file with a header line containing the « {column} » column and « Title ID » or « Content ID »',
    'errors.unknownLicenseKind': 'Unknown license type: {kind} (zrif, rap)',
    'errors.unknownPlatform': 'Unknown platform: {platform} (android, androidtv, windows)',
    'errors.unknownPartKind': 'Unknown part type: {kind} (disc, update, dlc)',
    'errors.invalidParent': 'The game to attach to must be another game of the same system',
    'errors.parentIsPart': 'This game is itself a part of another game',
    'errors.gameHasParts': 'This game has its own parts: detach them first',
    'errors.invalidFolder': 'Invalid folder name (letters, digits, space, . _ -)',
    'errors.invalidId': 'Invalid identifier (a-z, 0-9, . _ -)',
    'errors.nameRequired': 'The name is required',
    'errors.titleRequired': 'The title is required',
    'errors.systemExists': 'The system “{id}” already exists',
    'errors.folderInUse': 'The folder “{folder}” is already in use',
    'errors.imageFormat': 'Unsupported image format (PNG, JPEG, WebP or GIF)',
    'errors.imageMissing': 'Missing image',
    'errors.downloadFailed': 'Download failed: {url} ({status})',
    'errors.invalidPlatform': 'Invalid Daijishou platform file',
    'errors.systemDropped': '{name} is no longer supported by RomCloud',
    'errors.invalidFileName': 'Invalid file name',
    'errors.noSystemImage': 'This system has no image',
    'errors.noPlatform': 'No platform specified',
    'errors.fileNotFound': 'File not found on the server',
    'errors.invalidFilePath': 'Invalid file path',
    'errors.notFolderGame': 'This game is not a folder game',
    'errors.invalidNewVersion': 'Choose another PC game of the same system as the new version',
    'errors.invalidPackMode': 'Unknown compression mode (zstd or flat)',
    'errors.invalidCoreOptions': 'Invalid emulator options: { key: value } (key without spaces or =, value on one line)',
    'errors.invalidSteamAppId': 'Invalid Steam ID: a number (AppID) or the address of the game on the Steam store',
    'errors.xzMissing': 'The xz tool (XZ Utils) is missing on the server: install it (or set XZ_PATH) to read PC games compressed with xz',
    'errors.zstdMissing': 'The zstd tool is missing on the server: install it (or set ZSTD_PATH) to compress PC games',
    'errors.chdmanMissing': 'The chdman tool (MAME) is missing on the server: install it (or set CHDMAN_PATH) to convert games to CHD',
    'errors.chdUnsupportedSystem': 'The games of {system} are not converted to CHD',
    'errors.chdNotConvertible': '{file} cannot be converted to CHD: a .cue, .gdi, .toc or .iso disc image, or a .zip, .7z or .rar archive containing one, is needed',
    'errors.archiveToolMissing': 'The bsdtar tool (libarchive) is missing on the server: install it (or set BSDTAR_PATH) to read .7z and .rar archives',
    'errors.chdArchiveUnreadable': 'Unreadable archive {file}: {detail}',
    'errors.chdNoImage': 'No disc image (.cue, .gdi, .toc, .iso) in the archive {file}',
    'errors.chdSeveralDiscs': 'The archive contains {count} disc images: one disc per archive',
    'errors.chdTrackMissing': 'Track file missing next to the disc image: {file}',
    'errors.chdExists': 'A file {file} already exists in the system folder',
    'errors.folderGamePath': 'Folder game: indicate the file to download (path)',
    'errors.unknownExe': 'Executable not found in the game folder: {exe}',
    'errors.unknownMediaType': 'Unknown media type',
    'errors.noMedia': 'No media',
    'errors.unknownSource': 'Unknown source: {source}',
    'errors.unknownJob': 'Unknown job',
    'errors.noGames': 'No game specified',
    'errors.gamesNotInSystem': 'Games not in this system: {ids}',
    'errors.invalidBiosPath': 'Invalid BIOS path: {path}',
    'errors.biosNotFound': 'Unknown BIOS: {id}',
    'errors.biosNoSource': 'No Internet source for {path}',
    'errors.biosSourceUnavailable': 'The latest version of {path} could not be found (source unreachable)',
    'errors.biosSourceIncomplete': 'Incomplete download of {path} ({size} bytes instead of {expected})',
    'errors.biosZipUnreadable': 'The archive sent for {path} is empty or unreadable',
    'errors.biosZipTooLarge': 'The archive sent for {path} is too large',
    'errors.biosHashMismatch': '“{name}” refused: it is not the expected BIOS for {path} (MD5 {md5}, SHA1 {sha1}; expected: {expected})',
    'errors.noFiles': 'No file sent',
    'errors.unknownEmulator': 'Unknown emulator: {id}',
    'errors.emulatorFileNotFound': 'Emulator file not found: {name}',
    'errors.emulatorNoRelease': 'No version of {name} is available (neither online nor on the server)',
    'errors.invalidUsername': 'Invalid user name (3 to 32 letters, digits, . _ -)',
    'errors.invalidAvatar': 'Unknown avatar',
    'errors.passwordTooShort': 'The password must have at least {n} characters',
    'errors.usernameTaken': 'This user name is already taken',
    'errors.badCredentials': 'Wrong user name or password',
    'errors.tooManyAttempts': 'Too many failed attempts: try again in a few minutes',
    'errors.accountDisabled': 'This account is disabled',
    'errors.signedOut': 'Signed out: sign in again',
    'errors.pairExpired': 'This code has expired: show a new QR code on the TV',
    'errors.streamTvOnly': 'Only an Android TV can receive a streamed game',
    'errors.streamReceiver': 'Invalid TV address, port or key',
    'errors.playDevice': 'Invalid device identifier',
    'errors.playHosting': 'Invalid hosted game',
    'errors.playNotPresent': 'This device is not connected to multiplayer yet: try again in a few seconds',
    'errors.lobbyNotFound': 'This lobby no longer exists',
    'errors.lobbyHostOnly': 'Only the host of the lobby can do this',
    'errors.lobbyMode': 'This network play mode is not available for the game of the lobby',
    'errors.lobbyStatus': 'Invalid status (waiting, playing)',
    'errors.lobbyNoGame': 'No game has been chosen for the lobby yet',
    'errors.lobbyLimit': 'Too many lobbies are open',
    'errors.lobbyGameUnavailable': 'This game has no built-in emulator for network play on every device of the lobby',
    'errors.lobbyGameUnsupported': 'The game of this lobby cannot be played over the network on this device (no built-in emulator)',
    'errors.pairSecret': 'Invalid pairing request',
    'errors.invalidDuration': 'Invalid duration',
    'errors.invalidSettings': 'Invalid settings',
    'errors.invalidSaveKind': 'Unknown save type',
    'errors.invalidCore': 'Invalid core name',
    'errors.emptySave': 'Empty save',
    'errors.saveNotFound': 'No online save for this game',
    'errors.stateNotFound': 'Saved state not found',
    'errors.unsupportedEncoding': 'Unsupported content encoding (gzip expected)',
    'errors.invalidStateId': 'Invalid saved state identifier',
    'errors.stateConflict': 'This saved state identifier is already used',
    'errors.invalidThumbnail': 'Invalid thumbnail (JPEG or PNG image expected)',
    'errors.messageRequired': 'The message is required',
    'errors.userNotFound': 'Unknown user',
    'errors.sessionNotFound': 'Unknown session',
    'errors.tokenNotFound': 'Unknown access token',
    'errors.tokenDeviceNotFound': 'This device does not use this access token',
    'errors.invalidTokenName': 'Invalid token name (1 to 64 characters)',
    'errors.invalidMaxDevices': 'Invalid number of devices (1 to {max})',
    'errors.tokenDisabled': 'This access token is disabled',
    'errors.deviceIdRequired': 'This access token needs a device identifier: update the application',
    'errors.tokenDeviceLimit': 'This access token is already used on as many devices as allowed',
    'errors.tokenSystemsRequired': 'Choose at least one system for this access token (or all systems)',
    'errors.systemNotAllowed': 'This access token does not give access to this system',
    'scrape.libretroNotConfigured': 'Libretro system name not configured',
    'scrape.ssNotConfigured': 'ScreenScraper credentials not configured',
    'scrape.ssQuota': 'ScreenScraper quota reached ({status}): {detail}',
    'scrape.ssError': 'ScreenScraper {status}: {detail}',
    'scrape.ssUnreadable': 'Unreadable ScreenScraper response: {detail}',
    'jobs.newGames': '{system}: {count} new game(s)',
    'jobs.systemGames': '{system}: {count} game(s)',
    'jobs.ps4Convert': 'PS4: conversion of {file}',
    'jobs.recompressImages': 'Recompression of the images (box art, screenshots)',
    'jobs.folderPack': 'PC: compression of {title}',
    'jobs.folderUnpack': 'PC: decompression of {title}',
    'jobs.chdConvert': 'CHD: conversion of {title}',
    'messages.nothingToScrape': 'No game to scrape',
    'log.started': 'RomCloud started on port {port}',
    'log.roms': 'ROMs: {dir}',
    'log.gameBandwidth': 'Game downloads limited to {mbps} Mbit/s',
    'log.apiKeyOn': 'API key: enabled',
    'log.apiKeyOff': 'API key: disabled (server open on the network)',
    'log.adminKeyOn': 'Administration key: enabled (API key: read only)',
    'log.adminKeyOff': 'Administration key: not set (the API key gives full access)',
    'log.ssOn': 'ScreenScraper: configured',
    'log.ssOff': 'ScreenScraper: not configured (Libretro only)',
    'log.initialScanFailed': 'Initial scan failed: {error}',
  },
  fr: {
    'errors.apiKey': 'Clé d’API invalide ou manquante',
    'errors.adminKey': 'Cette clé ne donne accès qu’en lecture : utilisez la clé d’administration (ADMIN_KEY)',
    'errors.routeNotFound': 'Route inconnue',
    'errors.internal': 'Erreur interne',
    'errors.fileTooLarge': 'Fichier trop volumineux',
    'errors.systemNotFound': 'Système inconnu : {id}',
    'errors.gameNotFound': 'Jeu inconnu : {id}',
    'errors.invalidRegex': 'Expression régulière invalide : {re}',
    'errors.invalidColor': 'Couleur invalide (format attendu : #rrggbb)',
    'errors.invalidEmulatorOrder': 'Ordre des émulateurs invalide (format attendu : { plateforme: [identifiants] })',
    'errors.invalidZrif': 'Licence zRIF invalide (texte base64, ex. KO5ifR1dQ+eHBl…)',
    'errors.invalidRap': 'Licence RAP invalide (32 caractères hexadécimaux, ex. 1763B2473C15530288…)',
    'errors.licenseListEmpty': 'La liste de licences est vide',
    'errors.licenseListColumns': 'Liste de licences non reconnue : fichier séparé par des tabulations (TSV) avec une ligne d’en-tête contenant la colonne « {column} » et « Title ID » ou « Content ID »',
    'errors.unknownLicenseKind': 'Type de licence inconnu : {kind} (zrif, rap)',
    'errors.unknownPlatform': 'Plateforme inconnue : {platform} (android, androidtv, windows)',
    'errors.unknownPartKind': 'Type de partie inconnu : {kind} (disc, update, dlc)',
    'errors.invalidParent': 'Le jeu de rattachement doit être un autre jeu du même système',
    'errors.parentIsPart': 'Ce jeu est lui-même une partie d’un autre jeu',
    'errors.gameHasParts': 'Ce jeu a ses propres parties : détachez-les d’abord',
    'errors.invalidFolder': 'Nom de dossier invalide (lettres, chiffres, espace, . _ -)',
    'errors.invalidId': 'Identifiant invalide (a-z, 0-9, . _ -)',
    'errors.nameRequired': 'Le nom est obligatoire',
    'errors.titleRequired': 'Le titre est obligatoire',
    'errors.systemExists': 'Le système « {id} » existe déjà',
    'errors.folderInUse': 'Le dossier « {folder} » est déjà utilisé',
    'errors.imageFormat': 'Format d’image non supporté (PNG, JPEG, WebP ou GIF)',
    'errors.imageMissing': 'Image manquante',
    'errors.downloadFailed': 'Échec du téléchargement de {url} ({status})',
    'errors.invalidPlatform': 'Fichier plateforme Daijishou invalide',
    'errors.systemDropped': '{name} n’est plus pris en charge par RomCloud',
    'errors.invalidFileName': 'Nom de fichier invalide',
    'errors.noSystemImage': 'Aucune image pour ce système',
    'errors.noPlatform': 'Aucune plateforme indiquée',
    'errors.fileNotFound': 'Fichier introuvable sur le serveur',
    'errors.invalidFilePath': 'Chemin de fichier invalide',
    'errors.notFolderGame': 'Ce jeu n’est pas un jeu en dossier',
    'errors.invalidNewVersion': 'Choisissez comme nouvelle version un autre jeu PC du même système',
    'errors.invalidPackMode': 'Mode de compression inconnu (zstd ou flat)',
    'errors.invalidCoreOptions': 'Options des émulateurs invalides : { clé: valeur } (clé sans espace ni =, valeur sur une ligne)',
    'errors.invalidSteamAppId': 'ID Steam invalide : un nombre (AppID) ou l’adresse du jeu dans la boutique Steam',
    'errors.xzMissing': 'L’outil xz (XZ Utils) est absent du serveur : installez-le (ou indiquez XZ_PATH) pour lire les jeux PC compressés en xz',
    'errors.zstdMissing': 'L’outil zstd est absent du serveur : installez-le (ou indiquez ZSTD_PATH) pour compresser les jeux PC',
    'errors.chdmanMissing': 'L’outil chdman (MAME) est absent du serveur : installez-le (ou indiquez CHDMAN_PATH) pour convertir les jeux en CHD',
    'errors.chdUnsupportedSystem': 'Les jeux de {system} ne sont pas convertis en CHD',
    'errors.chdNotConvertible': '{file} ne peut pas être converti en CHD : il faut une image de disque .cue, .gdi, .toc ou .iso, ou une archive .zip, .7z ou .rar qui en contient une',
    'errors.archiveToolMissing': 'L’outil bsdtar (libarchive) est absent du serveur : installez-le (ou indiquez BSDTAR_PATH) pour lire les archives .7z et .rar',
    'errors.chdArchiveUnreadable': 'Archive illisible {file} : {detail}',
    'errors.chdNoImage': 'Aucune image de disque (.cue, .gdi, .toc, .iso) dans l’archive {file}',
    'errors.chdSeveralDiscs': 'L’archive contient {count} images de disque : un disque par archive',
    'errors.chdTrackMissing': 'Fichier de piste absent à côté de l’image de disque : {file}',
    'errors.chdExists': 'Un fichier {file} existe déjà dans le dossier du système',
    'errors.folderGamePath': 'Jeu en dossier : indiquez le fichier à télécharger (path)',
    'errors.unknownExe': 'Exécutable absent du dossier du jeu : {exe}',
    'errors.unknownMediaType': 'Type de média inconnu',
    'errors.noMedia': 'Aucun média',
    'errors.unknownSource': 'Source inconnue : {source}',
    'errors.unknownJob': 'Tâche inconnue',
    'errors.noGames': 'Aucun jeu indiqué',
    'errors.gamesNotInSystem': 'Jeux hors de ce système : {ids}',
    'errors.invalidBiosPath': 'Chemin de BIOS invalide : {path}',
    'errors.biosNotFound': 'BIOS inconnu : {id}',
    'errors.biosNoSource': 'Pas de source sur Internet pour {path}',
    'errors.biosSourceUnavailable': 'Dernière version de {path} introuvable (source injoignable)',
    'errors.biosSourceIncomplete': 'Téléchargement incomplet de {path} ({size} octets au lieu de {expected})',
    'errors.biosZipUnreadable': 'L’archive envoyée pour {path} est vide ou illisible',
    'errors.biosZipTooLarge': 'L’archive envoyée pour {path} est trop volumineuse',
    'errors.biosHashMismatch': '« {name} » refusé : ce n’est pas le BIOS attendu pour {path} (MD5 {md5}, SHA1 {sha1} ; attendu : {expected})',
    'errors.noFiles': 'Aucun fichier envoyé',
    'errors.unknownEmulator': 'Émulateur inconnu : {id}',
    'errors.emulatorFileNotFound': 'Fichier d’émulateur introuvable : {name}',
    'errors.emulatorNoRelease': 'Aucune version de {name} disponible (ni sur Internet ni sur le serveur)',
    'errors.invalidUsername': 'Nom d’utilisateur invalide (3 à 32 lettres, chiffres, . _ -)',
    'errors.invalidAvatar': 'Avatar inconnu',
    'errors.passwordTooShort': 'Le mot de passe doit faire au moins {n} caractères',
    'errors.usernameTaken': 'Ce nom d’utilisateur est déjà pris',
    'errors.badCredentials': 'Nom d’utilisateur ou mot de passe incorrect',
    'errors.tooManyAttempts': 'Trop de tentatives échouées : réessayez dans quelques minutes',
    'errors.accountDisabled': 'Ce compte est désactivé',
    'errors.signedOut': 'Session terminée : reconnectez-vous',
    'errors.pairExpired': 'Ce code a expiré : affichez un nouveau QR code sur la TV',
    'errors.streamTvOnly': 'Seule une Android TV peut recevoir un jeu diffusé',
    'errors.streamReceiver': 'Adresse, port ou clé de la TV invalide',
    'errors.playDevice': 'Identifiant d’appareil invalide',
    'errors.playHosting': 'Partie proposée invalide',
    'errors.playNotPresent': 'Cet appareil n’est pas encore connecté au multijoueur : réessayez dans quelques secondes',
    'errors.lobbyNotFound': 'Ce lobby n’existe plus',
    'errors.lobbyHostOnly': 'Seul l’hôte du lobby peut le faire',
    'errors.lobbyMode': 'Ce mode de jeu en réseau n’est pas possible pour le jeu du lobby',
    'errors.lobbyStatus': 'Statut invalide (waiting, playing)',
    'errors.lobbyNoGame': 'Aucun jeu n’a encore été choisi pour le lobby',
    'errors.lobbyLimit': 'Trop de lobbies sont ouverts',
    'errors.lobbyGameUnavailable': 'Ce jeu n’a pas d’émulateur intégré pour jouer en réseau sur tous les appareils du lobby',
    'errors.lobbyGameUnsupported': 'Le jeu de ce lobby ne se joue pas en réseau sur cet appareil (pas d’émulateur intégré)',
    'errors.pairSecret': 'Demande de connexion invalide',
    'errors.invalidDuration': 'Durée invalide',
    'errors.invalidSettings': 'Réglages invalides',
    'errors.invalidSaveKind': 'Type de sauvegarde inconnu',
    'errors.invalidCore': 'Nom de cœur invalide',
    'errors.emptySave': 'Sauvegarde vide',
    'errors.saveNotFound': 'Aucune sauvegarde en ligne pour ce jeu',
    'errors.stateNotFound': 'État de sauvegarde introuvable',
    'errors.unsupportedEncoding': 'Encodage non pris en charge (gzip attendu)',
    'errors.invalidStateId': 'Identifiant d’état de sauvegarde invalide',
    'errors.stateConflict': 'Cet identifiant d’état de sauvegarde est déjà utilisé',
    'errors.invalidThumbnail': 'Miniature invalide (image JPEG ou PNG attendue)',
    'errors.messageRequired': 'Le message est obligatoire',
    'errors.userNotFound': 'Utilisateur inconnu',
    'errors.sessionNotFound': 'Session inconnue',
    'errors.tokenNotFound': 'Clé d’accès inconnue',
    'errors.tokenDeviceNotFound': 'Cet appareil n’utilise pas cette clé d’accès',
    'errors.invalidTokenName': 'Nom de clé invalide (1 à 64 caractères)',
    'errors.invalidMaxDevices': 'Nombre d’appareils invalide (1 à {max})',
    'errors.tokenDisabled': 'Cette clé d’accès est désactivée',
    'errors.deviceIdRequired': 'Cette clé d’accès a besoin de l’identifiant de l’appareil : mettez l’application à jour',
    'errors.tokenDeviceLimit': 'Cette clé d’accès est déjà utilisée sur autant d’appareils que permis',
    'errors.tokenSystemsRequired': 'Choisissez au moins un système pour cette clé d’accès (ou tous les systèmes)',
    'errors.systemNotAllowed': 'Cette clé d’accès ne donne pas accès à ce système',
    'scrape.libretroNotConfigured': 'Nom de système Libretro non configuré',
    'scrape.ssNotConfigured': 'Identifiants ScreenScraper non configurés',
    'scrape.ssQuota': 'Quota ScreenScraper atteint ({status}) : {detail}',
    'scrape.ssError': 'ScreenScraper {status} : {detail}',
    'scrape.ssUnreadable': 'Réponse ScreenScraper illisible : {detail}',
    'jobs.newGames': '{system} : {count} nouveau(x) jeu(x)',
    'jobs.systemGames': '{system} : {count} jeu(x)',
    'jobs.ps4Convert': 'PS4 : conversion de {file}',
    'jobs.recompressImages': 'Recompression des images (jaquettes, captures)',
    'jobs.folderPack': 'PC : compression de {title}',
    'jobs.folderUnpack': 'PC : décompression de {title}',
    'jobs.chdConvert': 'CHD : conversion de {title}',
    'messages.nothingToScrape': 'Aucun jeu à scraper',
    'log.started': 'RomCloud démarré sur le port {port}',
    'log.roms': 'ROMs : {dir}',
    'log.gameBandwidth': 'Téléchargement des jeux limité à {mbps} Mbit/s',
    'log.apiKeyOn': 'Clé d’API : activée',
    'log.apiKeyOff': 'Clé d’API : désactivée (serveur ouvert sur le réseau)',
    'log.adminKeyOn': 'Clé d’administration : activée (clé d’API : lecture seule)',
    'log.adminKeyOff': 'Clé d’administration : non définie (la clé d’API donne un accès complet)',
    'log.ssOn': 'ScreenScraper : configuré',
    'log.ssOff': 'ScreenScraper : non configuré (Libretro seulement)',
    'log.initialScanFailed': 'Scan initial impossible : {error}',
  },
};

export const defaultLanguage = LANGUAGES.includes(config.language) ? config.language : 'en';

/** Traduit une clé ; repli sur l'anglais puis sur la clé elle-même. */
export function t(lang, key, vars = {}) {
  const text = messages[lang]?.[key] ?? messages.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (m, name) => (vars[name] !== undefined ? String(vars[name]) : m));
}

const PREFIX = 'i18n:';

/** Jeton de message traduisible, stockable tel quel (base, tâches) et traduit à la réponse. */
export function token(key, vars) {
  return PREFIX + key + (vars && Object.keys(vars).length ? `|${JSON.stringify(vars)}` : '');
}

export function translateToken(value, lang) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  const body = value.slice(PREFIX.length);
  const sep = body.indexOf('|');
  const key = sep < 0 ? body : body.slice(0, sep);
  let vars = {};
  if (sep >= 0) {
    try {
      vars = JSON.parse(body.slice(sep + 1));
    } catch {
      /* variables illisibles : message sans substitution */
    }
  }
  return t(lang, key, vars);
}

/** Traduit tous les jetons contenus dans une réponse JSON (objets et tableaux imbriqués). */
export function localize(value, lang) {
  if (typeof value === 'string') return translateToken(value, lang);
  if (Array.isArray(value)) return value.map((v) => localize(v, lang));
  if (value && typeof value === 'object' && value.constructor === Object) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = localize(v, lang);
    return out;
  }
  return value;
}

/** Langue du client : en-tête Accept-Language (ex. « fr-FR,fr;q=0.9,en;q=0.8 »), sinon langue par défaut. */
export function requestLanguage(req) {
  const header = req.get('accept-language') || '';
  for (const part of header.split(',')) {
    const code = part.split(';')[0].trim().slice(0, 2).toLowerCase();
    if (LANGUAGES.includes(code)) return code;
  }
  return defaultLanguage;
}

/** Erreur dont le message est un jeton traduisible. */
export class I18nError extends Error {
  constructor(key, vars) {
    super(token(key, vars));
    this.key = key;
    this.vars = vars;
  }
}
