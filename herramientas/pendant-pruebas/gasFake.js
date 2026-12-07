// Portero (Codigo.gs) corriendo en Node con los servicios de Google simulados.
const fs = require('fs'); const vm = require('vm'); const crypto = require('crypto');
const signed = (buf) => Array.from(buf).map(b => (b > 127 ? b - 256 : b));
const toBuf = (v) => Array.isArray(v) ? Buffer.from(v.map(b => b & 0xff)) : Buffer.from(String(v), 'utf8');
function makeSheet(name) { const rows = []; return { name, rows,
  getName: () => name, getLastRow: () => rows.length, appendRow: (r) => rows.push([...r]), setFrozenRows() {},
  getDataRange: () => ({ getValues: () => rows.map(r => [...r]) }),
  getRange: (r, c) => ({ setValue: (v) => { while (rows.length < r) rows.push([]); rows[r - 1][c - 1] = v; } }) }; }
module.exports = function createPortero(codigoPath) {
  const book = { sheets: [makeSheet('Hoja 1')] };
  Object.assign(book, { getSheetByName: (n) => book.sheets.find(s => s.name === n) || null, insertSheet: (n) => { const s = makeSheet(n); book.sheets.push(s); return s; },
    getSheets: () => [...book.sheets], deleteSheet: (s) => { book.sheets = book.sheets.filter(x => x !== s); } });
  const files = [];
  const addFile = (name, content) => files.push({ getName: () => name, getSize: () => Buffer.from(content).length, getBlob: () => ({ getBytes: () => signed(Buffer.from(content)), getDataAsString: () => Buffer.from(content).toString('utf8') }) });
  const props = {};
  const ctx = {
    Utilities: { DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (alg, v) => signed(crypto.createHash('sha256').update(toBuf(v)).digest()),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', Buffer.from(k, 'utf8')).update(Buffer.from(v, 'utf8')).digest()),
      base64Encode: (b) => toBuf(b).toString('base64'), getUuid: () => crypto.randomUUID() },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) },
    SpreadsheetApp: { openById: () => book },
    DriveApp: { getFolderById: () => ({ getFiles: () => { let i = 0; return { hasNext: () => i < files.length, next: () => files[i++] }; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
    Logger: { log: () => {} }, console,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(codigoPath, 'utf8'), ctx);
  ctx.configurar();
  const claveTaller = book.getSheetByName('Config').rows[0][1];
  const calls = [];
  // fetch como el de Electron: POST con texto, devuelve { text() }
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body.accion);
    const out = ctx.doPost({ postData: { contents: options.body } }).text;
    return { ok: true, status: 200, text: async () => out };
  };
  return { fetchImpl, claveTaller, addFile, book, calls, post: (o) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(o) } }).text) };
};
