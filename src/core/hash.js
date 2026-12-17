import crypto from 'node:crypto';

export function sha1(value) {
  return crypto.createHash('sha1').update(value).digest('hex');
}

export function shortHash(value, length = 12) {
  return sha1(value).slice(0, length);
}

export function contentHash(text) {
  return sha1(text);
}
