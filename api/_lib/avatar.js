// Profile pictures. The browser shrinks the image to 256×256 before upload, so each
// is ~10–40 KB and fits comfortably in Redis. We only accept real JPEG/PNG/WebP bytes
// (checked by magic number), never SVG, so a picture can't carry script.

import { redis } from './redis.js';

const MAX_BYTES = 200 * 1024;
const TYPES = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
};
const badRequest = (m) => Object.assign(new Error(m), { status: 400 });

export function parseImageDataUrl(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw badRequest('Picture must be a JPEG, PNG or WebP image');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw badRequest('Picture is too large (max 200 KB after resizing)');
  if (!TYPES[m[1]](bytes)) throw badRequest("That file isn't a valid image");
  return { type: m[1], bytes };
}

export async function saveAvatar(userId, dataUrl) {
  const { type, bytes } = parseImageDataUrl(dataUrl);
  await redis('SET', `avatar:${userId}`, JSON.stringify({ type, data: bytes.toString('base64') }));
  return Date.now();
}

export const deleteAvatar = (userId) => redis('DEL', `avatar:${userId}`);

export async function loadAvatar(userId) {
  const raw = await redis('GET', `avatar:${userId}`);
  if (!raw) return null;
  const { type, data } = JSON.parse(raw);
  return { type, bytes: Buffer.from(data, 'base64') };
}
