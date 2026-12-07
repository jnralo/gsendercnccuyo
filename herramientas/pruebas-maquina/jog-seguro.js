// Prueba: con la placa ocupada (por ejemplo encendiendo la fresadora) no salen
// movimientos manuales, y uno que arranca tarde se frena.
// Uso: node herramientas/pruebas-maquina/jog-seguro.js
const assert = require('assert'); const path = require('path');
const { EventEmitter } = require('events');
const REPO = path.resolve(__dirname, '../..');
const esbuild = require(path.join(REPO, 'node_modules/esbuild'));
const OUT = path.join(REPO, 'node_modules/.cache/cncuyo-pruebas/grbl.js'); // dentro del repo para encontrar las dependencias
esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/server/controllers/Grbl/GrblController.js')], bundle: true, platform: 'node', format: 'cjs', outfile: OUT, packages: 'external', logLevel: 'error', loader: { '.hex': 'text' } });
const GrblController = require(OUT).default;

class FakeConnection extends EventEmitter {
  constructor() { super(); this.written = []; this.sockets = []; this.isFluidNC = false; this.emitted = []; }
  setWriteFilter(fn) { this.writeFilter = fn; }
  write(data) { const out = this.writeFilter ? this.writeFilter(data) : data; this.written.push(out); }
  writeImmediate(data) { this.written.push(data); }
  isOpen() { return true; } isClose() { return false; }
  emitToSockets(name, ...args) { this.emitted.push([name, ...args]); }
  addConnection() {} removeConnection() {} restoreListeners() {}
  removeListener() { return this; }
}

(async () => {
  const conn = new FakeConnection();
  const engine = { io: null, sockets: [] };
  const c = new GrblController(engine, conn, { port: 'COM3', baudrate: 115200 });
  // La placa ya saludo
  const feed = (line) => conn.listeners('data').forEach((fn) => fn(line));
  if (conn.listeners('data').length === 0 && c.connectionEventListener) conn.on('data', c.connectionEventListener.data);
  feed("Grbl 1.1h ['$' for help]");
  // Ajustes de una maquina sin homing
  c.runner.settings = { ...c.runner.settings, settings: { $13: '0', $20: '0', $23: '0', $130: '600', $131: '900', $132: '70' } };
  c.settings = c.runner.settings;
  c.actionMask.queryParserState.state = true;
  feed('[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]'); feed('ok');
  feed('<Idle|MPos:10.000,10.000,-5.000|FS:0,0>');
  c.state = c.runner.state;
  const wrote = () => conn.written.join('');
  const jogs = () => conn.written.filter((w) => /\$J=/.test(w)).length;

  // 1) Fresadora: M3 sale; la placa tarda en confirmar
  c.command('gcode', 'M3 S1000');
  assert.ok(/M3 S1000/.test(wrote()), 'M3 enviado');
  await new Promise((r) => setTimeout(r, 300));
  c.command('gcode', '$J=G21G91X10F1000');
  assert.equal(jogs(), 0, 'el movimiento no sale mientras la placa no confirma');
  assert.ok(conn.emitted.some(([n, p]) => n === 'controller:jogBlocked' && p.line === 'M3 S1000'), 'avisa a la pantalla');
  // jog continuo tambien
  c.command('jog:start', { X: 1 }, 1000, 'mm');
  assert.equal(jogs(), 0, 'jog continuo bloqueado');
  // 2) La placa confirma: ahora si
  feed('ok');
  c.command('gcode', '$J=G21G91X10F1000');
  assert.equal(jogs(), 1, 'con la placa libre el movimiento sale');
  // 3) Movimiento sin confirmar + se suelta el boton: al confirmar se frena (0x85)
  const before = conn.written.filter((w) => w === '\x85').length;
  c.command('jog:stop');
  feed('ok');
  const after = conn.written.filter((w) => w === '\x85').length;
  assert.equal(after - before, 2, 'freno al soltar y otro al arrancar tarde');
  // 4) Aviso de espera y diagnostico en consola
  c.command('gcode', 'M5');
  await new Promise((r) => setTimeout(r, 1100));
  c.checkWaiting();
  assert.ok(conn.emitted.some(([n, p]) => n === 'controller:waiting' && p && p.line === 'M5'), 'aviso de espera');
  feed('ok');
  assert.ok(conn.emitted.some(([n, t]) => n === 'serialport:read' && /tardó 1\.\d s en confirmar "M5"/.test(t)), 'diagnostico en consola');
  c.checkWaiting();
  assert.ok(conn.emitted.some(([n, p]) => n === 'controller:waiting' && p === null), 'se quita el aviso');
  // 5) Si la placa se reinicia, no queda nada trabado
  c.command('gcode', 'M3 S1000'); await new Promise((r) => setTimeout(r, 200));
  feed("Grbl 1.1h ['$' for help]");
  c.command('gcode', '$J=G21G91Y5F1000');
  assert.equal(jogs(), 2, 'despues de un reinicio se puede mover');
  c.destroy();
  console.log('TODO OK');
  process.exit(0);
})().catch((e) => { console.error('FALLO:', e); process.exit(1); });
