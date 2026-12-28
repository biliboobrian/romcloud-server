// Limiteur de débit des jeux envoyés aux applications : un seul débit, partagé entre tous les
// téléchargements en cours, pour ne pas saturer le débit montant de la connexion. Réglé dans
// l'interface d'administration (onglet Téléchargements), sinon par GAME_BANDWIDTH_MBPS. Les appareils
// du réseau local, qui ne passent pas par la connexion Internet, ne sont pas limités (réglable).
import fs from 'node:fs';
import net from 'node:net';
import { pipeline, Transform } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from './config.js';
import { db } from './db.js';
import { HttpError } from './http-error.js';

// Crédit gardé au plus (ms de débit) : rattrape le retard des minuteries sans dépasser le débit moyen.
const BURST_MS = 100;

export class RateLimiter {
  constructor(bytesPerSecond) {
    this.next = 0; // moment où les octets déjà accordés auront été écoulés
    this.setRate(bytesPerSecond);
  }

  /** Change le débit (Infinity : sans limite), y compris pour les envois en cours. */
  setRate(bytesPerSecond) {
    this.rate = bytesPerSecond;
    // Envoi par tranches d'environ 50 ms de débit : partage régulier entre les téléchargements.
    this.slice = Math.min(65536, Math.max(1024, Math.round(bytesPerSecond / 20)));
  }

  /** Attend le tour de ces octets : les demandes sont servies à la suite, au débit fixé. */
  async take(bytes) {
    const now = performance.now();
    const at = Math.max(this.next, now - BURST_MS);
    this.next = at + (bytes / this.rate) * 1000;
    if (at - now >= 1) await sleep(at - now);
  }

  /** Flux de passage qui ne laisse sortir les données qu'au débit fixé. */
  stream() {
    const limiter = this;
    return new Transform({
      async transform(chunk, encoding, done) {
        // Taille des tranches relue à chaque tour : le débit peut changer pendant l'envoi.
        for (let offset = 0; offset < chunk.length;) {
          const part = chunk.subarray(offset, offset + limiter.slice);
          await limiter.take(part.length);
          if (this.destroyed) return; // téléchargement interrompu pendant l'attente
          this.push(part);
          offset += part.length;
        }
        done();
      },
    });
  }
}

// Réglages du serveur modifiables dans l'interface d'administration.
db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');

// Plus haut débit accepté (Mbit/s) : au-delà, autant ne pas limiter.
export const MAX_BANDWIDTH_MBPS = 100000;

const readSetting = (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
const writeSetting = (key, value) =>
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, String(value));

/** Débit des jeux en Mbit/s (0 : pas de limite) : réglage enregistré, sinon GAME_BANDWIDTH_MBPS. */
function storedBandwidth() {
  const mbps = Number(readSetting('gameBandwidthMbps') ?? config.gameBandwidthMbps);
  return mbps > 0 && mbps <= MAX_BANDWIDTH_MBPS ? mbps : 0;
}

let bandwidthMbps = storedBandwidth();
// Réseau local non limité, sauf réglage contraire.
let lanExempt = readSetting('gameBandwidthLanExempt') !== '0';
const limiter = new RateLimiter(bandwidthMbps > 0 ? bandwidthMbps * 125000 : Infinity);

/** Débit total d'envoi des jeux, en Mbit/s ; 0 : pas de limite. */
export const gameBandwidthMbps = () => bandwidthMbps;

/** Vrai si les appareils du réseau local ne sont pas limités. */
export const gameBandwidthLanExempt = () => lanExempt;

/**
 * Adresse du réseau local : boucle locale, plages privées (10/8, 172.16/12, 192.168/16), lien local,
 * et leurs équivalents IPv6 (::1, fc00::/7, fe80::/10). Les adresses 100.64/10 (CGNAT, Tailscale) n'en
 * sont pas : elles passent par la connexion Internet.
 */
export function isLocalAddress(address) {
  let ip = String(address ?? '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase();
  if (ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (!net.isIPv6(ip)) return false;
  return ip === '::1' || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip);
}

/**
 * Adresse de l'appareil qui fait la requête. Derrière un proxy inverse du réseau local (connexion
 * venue d'une adresse locale, avec X-Forwarded-For) : la dernière adresse de l'en-tête, ajoutée par
 * ce proxy (les précédentes, fournies par le client, ne sont pas fiables). Sinon celle de la connexion.
 */
export function clientAddress(req) {
  const peer = req.socket?.remoteAddress ?? '';
  const forwarded = String(req.headers?.['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return forwarded.length && isLocalAddress(peer) ? forwarded[forwarded.length - 1] : peer;
}

/** Limiteur des jeux pour cette requête, null sans limite (aucun débit fixé, ou appareil du réseau local exempté). */
export function gameLimiter(req) {
  if (!(bandwidthMbps > 0)) return null;
  return lanExempt && isLocalAddress(clientAddress(req)) ? null : limiter;
}

/** Enregistre si les appareils du réseau local échappent à la limite (appliqué aux téléchargements suivants). */
export function setGameBandwidthLanExempt(value) {
  if (typeof value !== 'boolean') throw new HttpError(400, 'errors.invalidSettings');
  writeSetting('gameBandwidthLanExempt', value ? '1' : '0');
  lanExempt = value;
  return value;
}

/**
 * Enregistre le débit des jeux (Mbit/s ; 0 ou vide : pas de limite), appliqué tout de suite, y compris
 * aux téléchargements en cours déjà limités (ceux commencés sans limite finissent sans limite).
 */
export function setGameBandwidthMbps(value) {
  const mbps = value === '' || value == null ? 0 : Number(value);
  if (typeof value === 'boolean' || !Number.isFinite(mbps) || mbps < 0 || mbps > MAX_BANDWIDTH_MBPS) throw new HttpError(400, 'errors.invalidSettings');
  writeSetting('gameBandwidthMbps', mbps);
  bandwidthMbps = mbps;
  limiter.setRate(mbps > 0 ? mbps * 125000 : Infinity);
  return mbps;
}

/**
 * Fichier envoyé en téléchargement au débit de [limiter], comme res.download : reprise (Range,
 * If-Range), mêmes ETag et Last-Modified, 304 si l'application l'a déjà. Fichier absent : erreur 404.
 */
export function sendThrottled(req, res, file, name, limiter) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new HttpError(404, 'errors.fileNotFound');
  const size = stat.size;
  const etag = `W/"${size.toString(16)}-${stat.mtime.getTime().toString(16)}"`;
  const modified = stat.mtime.toUTCString();
  res.set({ 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=0', 'Last-Modified': modified, ETag: etag });
  if (req.fresh) return res.status(304).end();

  let start = 0;
  let end = size - 1;
  // If-Range : la plage ne vaut que si le fichier n'a pas changé depuis le début du téléchargement.
  const ifRange = req.get('if-range');
  const unchanged = !ifRange || (ifRange.includes('"') ? ifRange.includes(etag) : Date.parse(modified) <= Date.parse(ifRange));
  const ranges = unchanged ? req.range(size, { combine: true }) : undefined;
  if (ranges === -1) return res.status(416).set('Content-Range', `bytes */${size}`).end();
  if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
    ({ start, end } = ranges[0]);
    res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  res.attachment(name).set('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD' || end < start) return res.end();
  // Erreur de lecture ou application partie : pipeline ferme le fichier et la connexion.
  pipeline(fs.createReadStream(file, { start, end }), limiter.stream(), res, () => {});
}
