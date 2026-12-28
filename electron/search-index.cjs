// A per-document character/bigram Bloom filter rules out impossible matches,
// including one-character CJK queries. Always verify positives against the text.
const { createHash } = require('node:crypto');
const { assertRoot, authorizedPath, documentStat } = require('./vault.cjs');
const MAX_NOTE = 256 * 1024;
const MAX_BYTES = 32 * 1024 * 1024;
const digest = value => createHash('sha256').update(value).digest('hex');
const stamp = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');

function visit(text, check) {
  let last = -1;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (!check(code) || (last !== -1 && !check((last * 65536 + code) ^ 0x6bdb27b9))) return false;
    last = code;
  }
  return true;
}

function bit(value, bytes) {
  return (Math.imul(value ^ (value >>> 16), 0x9e3779b1) >>> 0) % (bytes * 8);
}

function signature(text) {
  const bits = Buffer.alloc(Math.min(16384, Math.max(128, text.length * 2 + 1)));
  visit(text.toLowerCase(), value => {
    const i = bit(value, bits.length);
    bits[i >>> 3] |= 1 << (i & 7);
    return true;
  });
  return bits;
}

function possible(bits, lower) {
  return visit(lower, value => {
    const i = bit(value, bits.length);
    return bits[i >>> 3] & (1 << (i & 7));
  });
}

function openStore(filename, budget) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(filename);
  try {
    db.exec(`PRAGMA cache_size=-512; PRAGMA secure_delete=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS grams_v1 (
        id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, stamp TEXT NOT NULL,
        bits BLOB NOT NULL, checksum TEXT NOT NULL);`);
    // One SQLite read transaction for a whole IPC batch, including cache
    // misses. Fixed placeholders keep a single prepared statement reusable.
    const find = db.prepare(`SELECT key,stamp,bits,checksum FROM grams_v1
      WHERE key IN (` + Array(96).fill('?').join(',') + ')');
    const put = db.prepare(`INSERT INTO grams_v1(key,stamp,bits,checksum) VALUES(?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET stamp=excluded.stamp,bits=excluded.bits,checksum=excluded.checksum
      WHERE stamp<>excluded.stamp OR checksum<>excluded.checksum OR bits<>excluded.bits`);
    const size = db.prepare('SELECT count(*) AS count,coalesce(sum(length(bits)+256),0) AS bytes FROM grams_v1');
    const prune = db.prepare(`DELETE FROM grams_v1 WHERE id IN (SELECT id FROM
      (SELECT id,sum(length(bits)+256) OVER (ORDER BY id DESC) AS used FROM grams_v1) WHERE used>?)`);
    return {
      lookup(keys) {
        const rows = find.all(...keys, ...Array(96 - keys.length).fill(null));
        return new Map(rows.map(row => [row.key, row]));
      },
      write(rows) {
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const [key, row] of rows) put.run(key, row.stamp, row.bits, row.checksum);
          if (size.get().bytes > budget) prune.run(Math.floor(budget * 0.9));
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      },
      stats: () => size.get(),
      close: () => db.close(),
    };
  } catch (error) { db.close(); throw error; }
}

// The file contains hashed paths and bitsets only. Disk errors must never
// interrupt reading a note or turn a failed index lookup into a missing hit.
function searchIndex(filename, budget = MAX_BYTES) {
  let db, timer, idle;
  let unavailable = false;
  let generation = 0;
  const pending = new Map();
  let pendingBytes = 0;
  function discard() {
    pending.clear();
    pendingBytes = 0;
  }
  function release() {
    clearTimeout(timer);
    clearTimeout(idle);
    discard();
    try { db?.close(); } catch { /* A failed store stays disabled until cleared. */ }
    db = null;
  }
  function fail() { unavailable = true; release(); }
  function store() {
    if (unavailable) return null;
    if (!db) db = openStore(filename, budget);
    clearTimeout(idle);
    idle = setTimeout(close, 15000);
    idle.unref();
    return db;
  }
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!pending.size) return;
    try { store().write(pending); discard(); }
    catch { fail(); }
  }
  function close() { generation++; flush(); release(); }
  function writer() {
    const epoch = generation;
    return (file, text, stat) => {
      if (epoch !== generation || unavailable || stat.size > MAX_NOTE) return;
      try {
        const key = digest(file);
        const version = stamp(stat);
        const old = pending.get(key);
        if (old?.stamp === version) return;
        const bits = signature(text);
        pending.set(key, { stamp: version, bits, checksum: digest(bits) });
        pendingBytes += bits.length - (old?.bits.length || 0);
        // Small files can share a larger transaction without increasing the
        // buffer for large documents. Do not hold individual SQLite readers.
        if (pending.size >= 512 || pendingBytes >= 1024 * 1024) flush();
        else if (!timer) { timer = setTimeout(flush, 500); timer.unref(); }
      } catch { fail(); }
    };
  }
  async function filter(root, paths, term) {
    assertRoot(root);
    if (!Array.isArray(paths) || paths.length > 96 || typeof term !== 'string' || !term) throw new Error('无效的搜索请求。');
    const keys = paths.map(note => digest(authorizedPath(root, note, { document: true })));
    const lower = term.toLowerCase().slice(0, 256);
    const excluded = [];
    let reused = 0;
    const epoch = generation;
    try {
      const table = store();
      if (table) {
        const records = table.lookup(keys);
        // Capture just this IPC batch before yielding to stat calls. A timer
        // or stats() can flush and empty pending between two groups of 12.
        // Freshness is still checked against each current file below.
        if (pending.size) for (const key of keys) {
          const staged = pending.get(key);
          if (staged) records.set(key, staged);
        }
        if (!records.size) return { excluded, reused, unavailable };
        for (let i = 0; i < paths.length && generation === epoch; i += 12) {
          await Promise.all(paths.slice(i, i + 12).map(async (note, j) => {
            const key = keys[i + j];
            const row = records.get(key);
            if (!row || !row.bits.length || possible(row.bits, lower)) return;
            // Verify identity and freshness even across restarts or missed notifications.
            try {
              const current = await documentStat(root, note);
              if (!current.isFile() || stamp(current) !== row.stamp || digest(row.bits) !== row.checksum) return;
              reused++;
              excluded.push(note);
            } catch { /* Normal read reports the inaccessible file. */ }
          }));
        }
      }
    } catch { fail(); }
    if (generation !== epoch) return { excluded: [], reused: 0, unavailable };
    return { excluded, reused, unavailable };
  }
  return {
    writer, filter, close,
    async clear() {
      generation++;
      release();
      for (const suffix of ['-journal', '-wal', '-shm', '']) require('node:fs').rmSync(filename + suffix, { force: true });
      unavailable = false;
    },
    stats() {
      try { flush(); return store()?.stats() || { unavailable: true }; }
      catch { fail(); return { unavailable: true }; }
    },
  };
}

module.exports = { searchIndex, signature, possible };
