// Puertos serie simulados: maquina FluidNC, pendant CNC Cuyo, pantalla sin firmware.
const { EventEmitter } = require('events'); const crypto = require('crypto');
const devices = new Map();
const reply = (port, text) => setTimeout(() => port.isOpen && port.emit('data', Buffer.from(text, 'latin1')), 5);
class FakeSerialPort extends EventEmitter {
  constructor({ path, baudRate }) { super(); this.path = path; this.baudRate = baudRate; this.isOpen = false; this.line = ''; }
  static async list() { return Array.from(devices.values()).map(d => ({ path: d.path, vendorId: d.vid || '1A86', productId: d.pid || '7523' })); }
  open(cb) {
    const d = devices.get(this.path);
    if (!d) return cb(new Error('File not found'));
    if (d.openBy) return cb(new Error('Access denied'));
    d.openBy = this; d.opens = (d.opens || 0) + 1; d.openedAt = Date.now(); this.isOpen = true; this.dev = d;
    if (d.kind === 'arduino') {
      // Se reinicia al abrir: bootloader ~1 s y despues el saludo de GRBL
      d.resets = (d.resets || 0) + 1;
      const port = this;
      setTimeout(() => port.isOpen && port.baudRate === 115200 && port.emit('data', Buffer.from("\r\nGrbl 1.1h ['$' for help]\r\n")), 1000);
    }
    cb(null);
  }
  write(data, cb) {
    const d = this.dev; const text = Buffer.from(data).toString('latin1');
    d.log.push([this.baudRate, text]);
    if (d.kind === 'arduino') {
      if (this.baudRate !== 115200) { d.junkAtWrongBaud = (d.junkAtWrongBaud || 0) + text.length; }
      else if (Date.now() - d.openedAt < 1000) { d.bootBytes = (d.bootBytes || 0) + text.length; }
      else for (const ch of text) { if (ch === '\n') { reply(this, this.line.trim() ? 'error:1\r\n' : 'ok\r\n'); this.line = ''; } else this.line += ch; }
    } else if (d.kind === 'maquina') {
      if (this.baudRate === 115200) { for (const ch of text) { if (ch === '\n') { reply(this, this.line.trim() ? 'error:1\r\n' : 'ok\r\n'); this.line = ''; } else this.line += ch; } }
      else d.junkAtWrongBaud = (d.junkAtWrongBaud || 0) + text.length;
    } else if (d.kind === 'pendant') {
      if (this.baudRate !== 1000000) { reply(this, '\x00\x80\x00'); }
      else if (Date.now() - d.openedAt < (d.bootMs || 0)) { /* arrancando: se pierde */ }
      else for (const ch of text) { if (ch === '\n') { this.handle(this.line); this.line = ''; } else this.line += ch; }
    }
    cb && cb(null);
  }
  handle(line) {
    const d = this.dev; const i = line.indexOf('@cncuyo '); if (i < 0) return; const cmd = line.slice(i + 8).trim();
    if (cmd === 'id') return reply(this, `\r\n@cncuyo id {"producto":"pendant-cnccuyo","placa":"${d.placa}","version":"v${d.version}","mac":"${d.mac}","clave":${d.clave ? 1 : 0}}\r\n`);
    if (cmd.startsWith('auth ')) { if (!d.clave) return reply(this, '\r\n@cncuyo error sin-clave\r\n');
      return reply(this, '\r\n@cncuyo auth ' + crypto.createHmac('sha256', Buffer.from(d.clave)).update(`${cmd.slice(5)}|${d.mac}`).digest('hex') + '\r\n'); }
    if (cmd.startsWith('setkey ')) { const k = cmd.slice(7); if (!/^[0-9a-fA-F]{64}$/.test(k)) return reply(this, '\r\n@cncuyo error clave\r\n'); d.clave = k.toLowerCase(); return reply(this, '\r\n@cncuyo ok\r\n'); }
    reply(this, '\r\n@cncuyo error comando\r\n');
  }
  drain(cb) { cb && cb(null); }
  close(cb) { if (this.dev && this.dev.openBy === this) this.dev.openBy = null; this.isOpen = false; cb && cb(null); }
}
FakeSerialPort.devices = devices;
FakeSerialPort.add = (dev) => { dev.log = []; devices.set(dev.path, dev); return dev; };
// esptool simulado: "graba" el firmware y la pantalla pasa a tener esa version
FakeSerialPort.spawnEsptool = (cmd, args) => {
  const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  const fs = require('fs');
  const port = args[args.indexOf('--port') + 1]; const d = devices.get(port);
  const pairs = []; const start = args.indexOf('write_flash') + 1;
  for (let i = start; i < args.length; i += 2) pairs.push([args[i], args[i + 1]]);
  child.args = args; FakeSerialPort.lastFlash = { port, pairs: pairs.map(([a, f]) => [a, fs.readFileSync(f)]) };
  setTimeout(() => {
    if (!d || d.openBy) { child.stdout.emit('data', Buffer.from('A fatal error occurred: Could not open ' + port + ', the port is busy or doesn\'t exist.\n(could not open port)\n')); child.emit('close', 2); return; }
    for (const [addr, f] of pairs) { const size = fs.statSync(f).size;
      child.stdout.emit('data', Buffer.from(`Writing at ${addr}... (25 %)\rWriting at ${addr}... (100 %)\r\nWrote ${size} bytes (${size} compressed) at ${addr} in 1.0 seconds\n`)); }
    const fw = pairs.find(([a]) => a === '0x10000'); const m = fw && fs.readFileSync(fw[1]).toString().match(/FWVER=([\w.-]+)/);
    d.kind = 'pendant'; d.version = m ? m[1] : 'x'; d.placa = d.placa || 'cyd28';
    child.emit('close', 0);
  }, 20);
  return child;
};
module.exports = FakeSerialPort;
