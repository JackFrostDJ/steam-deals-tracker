// Minimal Redis client over TCP/TLS (RESP2), no dependencies.
// Used when the project has REDIS_URL (e.g. "Redis" from the Vercel Marketplace).
// One connection is kept per warm serverless instance and reused.

import net from 'node:net';
import tls from 'node:tls';

const enc = (args) => {
  let out = `*${args.length}\r\n`;
  for (const a of args) { const s = String(a); out += `$${Buffer.byteLength(s)}\r\n${s}\r\n`; }
  return out;
};

// Parses one reply from buf at offset; returns [value, nextOffset] or null if incomplete.
function parse(buf, i) {
  if (i >= buf.length) return null;
  const end = buf.indexOf('\r\n', i);
  if (end === -1) return null;
  const type = String.fromCharCode(buf[i]);
  const line = buf.toString('utf8', i + 1, end);
  const next = end + 2;
  if (type === '+') return [line, next];
  if (type === '-') return [Object.assign(new Error(line), { redisError: true }), next];
  if (type === ':') return [Number(line), next];
  if (type === '$') {
    const len = Number(line);
    if (len === -1) return [null, next];
    if (buf.length < next + len + 2) return null;
    return [buf.toString('utf8', next, next + len), next + len + 2];
  }
  if (type === '*') {
    const n = Number(line);
    if (n === -1) return [null, next];
    const arr = [];
    let at = next;
    for (let k = 0; k < n; k++) {
      const r = parse(buf, at);
      if (!r) return null;
      arr.push(r[0]); at = r[1];
    }
    return [arr, at];
  }
  throw new Error('Unexpected Redis reply type ' + type);
}

class Client {
  constructor(url) {
    const u = new URL(url);
    this.ready = new Promise((resolve, reject) => {
      const opts = { host: u.hostname, port: Number(u.port || 6379) };
      this.sock = u.protocol === 'rediss:' ? tls.connect({ ...opts, servername: u.hostname }) : net.connect(opts);
      this.sock.setNoDelay(true);
      this.sock.setTimeout(10000, () => this.fail(new Error('Redis connection timed out')));
      this.buf = Buffer.alloc(0);
      this.queue = [];
      this.sock.on('data', (d) => this.onData(d));
      this.sock.on('error', (e) => { this.fail(e); reject(e); });
      this.sock.on('close', () => this.fail(new Error('Redis connection closed')));
      this.sock.once(u.protocol === 'rediss:' ? 'secureConnect' : 'connect', resolve);
    });
    const user = decodeURIComponent(u.username || '');
    const pass = decodeURIComponent(u.password || '');
    this.auth = pass ? (user && user !== 'default' ? ['AUTH', user, pass] : ['AUTH', pass]) : null;
    if (this.auth) this.authed = this.ready.then(() => this.send(this.auth));
    else this.authed = this.ready;
  }
  onData(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    let at = 0;
    for (;;) {
      const r = parse(this.buf, at);
      if (!r) break;
      at = r[1];
      const p = this.queue.shift();
      if (p) (r[0] instanceof Error ? p.reject(r[0]) : p.resolve(r[0]));
    }
    this.buf = this.buf.subarray(at);
  }
  fail(err) {
    this.dead = true;
    while (this.queue.length) this.queue.shift().reject(err);
    try { this.sock.destroy(); } catch { /* ignore */ }
  }
  send(args) {
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject });
      this.sock.write(enc(args));
    });
  }
  async command(args) {
    await this.authed;
    return this.send(args);
  }
}

let client = null;
export async function tcpCommand(url, args) {
  if (!client || client.dead) client = new Client(url);
  try {
    return await client.command(args);
  } catch (e) {
    if (e.redisError) throw e;
    client = null; // retry once on a fresh connection (stale socket after the instance was frozen)
    client = new Client(url);
    return client.command(args);
  }
}
