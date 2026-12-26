const path = require('node:path');
const { isMarkdownPath } = require('./vault.cjs');

const MAX_ITEM = 4 * 1024 * 1024;
const MAX_TOTAL = 64 * 1024 * 1024;
const normalize = (file) => process.platform === 'win32' ? file.toLowerCase() : file;

// Local paths are derived by the main process from authorized documents.
// Fetch one body at a time so reopening a large history does not block the UI.
function openHistory(filename) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS snapshots (' +
    'id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT NOT NULL, time INTEGER NOT NULL, body BLOB NOT NULL);' +
    'CREATE INDEX IF NOT EXISTS snapshot_path ON snapshots(file,id)');
  const list = db.prepare('SELECT id,time,length(body) AS size FROM snapshots WHERE file=? ORDER BY id DESC');
  const read = db.prepare('SELECT body FROM snapshots WHERE file=? AND id=?');
  const add = db.prepare('INSERT INTO snapshots(file,time,body) VALUES(?,?,?)');
  const pruneFile = db.prepare('DELETE FROM snapshots WHERE file=? AND id NOT IN (SELECT id FROM snapshots WHERE file=? ORDER BY id DESC LIMIT 30)');
  const pruneTotal = db.prepare('DELETE FROM snapshots WHERE id IN (SELECT id FROM (SELECT id,sum(length(body)+256) OVER (ORDER BY id DESC) AS bytes FROM snapshots) WHERE bytes>?)');
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { fn(); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  return {
    save(file, bytes) {
      if (bytes.length > MAX_ITEM) return false;
      const key = normalize(file);
      transaction(() => {
        add.run(key, Date.now(), bytes);
        pruneFile.run(key, key);
        pruneTotal.run(MAX_TOTAL);
      });
      return true;
    },
    list(file) { return list.all(normalize(file)); },
    read(file, id) {
      const row = read.get(normalize(file), id);
      if (!row) throw new Error('此版本已清理，请重新打开版本记录。');
      return Buffer.from(row.body).toString('utf8');
    },
    clear(file) { db.prepare('DELETE FROM snapshots WHERE file=?').run(normalize(file)); },
    // A page rename also moves its same-stem child directory.
    move(oldPath, newPath, page) {
      const oldKey = normalize(oldPath);
      const newKey = newPath && normalize(newPath);
      const prefix = (key) => (page ? key.slice(0, -path.extname(key).length) : key) + path.sep;
      const oldPrefix = prefix(oldKey);
      const newPrefix = newKey && prefix(newKey);
      const update = db.prepare('UPDATE snapshots SET file=? WHERE file=?');
      const change = (file, next) => {
        if (newKey) update.run(next, file);
        else db.prepare('DELETE FROM snapshots WHERE file=?').run(file);
      };
      transaction(() => {
        for (const { file } of db.prepare('SELECT DISTINCT file FROM snapshots').all()) {
          if (file === oldKey && page && isMarkdownPath(file)) change(file, newKey);
          else if (file.startsWith(oldPrefix)) change(file, newPrefix + file.slice(oldPrefix.length));
        }
      });
    },
    close() { db.close(); },
  };
}

module.exports = { openHistory };
