// Prueba: FluidNC con espera de la fresadora (spinup_ms/spindown_ms). El programa
// la detecta sin ensuciar la consola, la saca de la placa y la guarda.
// Uso: node herramientas/pruebas-maquina/fluidnc-fresadora.js
const assert = require('assert'); const path = require('path');
const { EventEmitter } = require('events');
const REPO = path.resolve(__dirname, '../..');
const esbuild = require(path.join(REPO, 'node_modules/esbuild'));
const OUT = path.join(REPO, 'node_modules/.cache/cncuyo-pruebas/grbl-fluidnc.js'); // dentro del repo para encontrar las dependencias
esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/server/controllers/Grbl/GrblController.js')], bundle: true, platform: 'node', format: 'cjs', outfile: OUT, packages: 'external', logLevel: 'error', loader: { '.hex': 'text' } });
const mod = require(OUT); const GrblController = mod.default;
esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/server/controllers/Grbl/fluidncSmart.js')], bundle: true, platform: 'node', format: 'cjs', outfile: OUT.replace('.js', '-smart.js'), packages: 'external', logLevel: 'error' });
const { parseSpindleDelays } = require(OUT.replace('.js', '-smart.js'));

// Placa FluidNC simulada: guarda su configuracion y contesta $CD, $/x=y y $CD=archivo
const board = { spindle: { name: 'Relay', spinup: 4000, spindown: 3000 }, saved: null, log: [] };
const dump = () => ['board: D1 R32', 'name: CNC Cuyo', 'axes:', '  x:', '    steps_per_mm: 800.000', `${board.spindle.name}:`, '  direction_pin: NO_PIN', '  output_pin: gpio.17', `  spinup_ms: ${board.spindle.spinup}`, `  spindown_ms: ${board.spindle.spindown}`, '  tool_num: 0', 'start:', '  must_home: false'];

class FakeConnection extends EventEmitter {
  constructor() { super(); this.written = []; this.isFluidNC = true; this.firmwareLine = '[VER:3.9 FluidNC v3.9.5:]'; this.emitted = []; }
  setWriteFilter(fn) { this.writeFilter = fn; }
  write(data) { this.handle(this.writeFilter ? this.writeFilter(data) : data); }
  writeImmediate(data) { this.handle(data); }
  handle(data) {
    this.written.push(data); const line = String(data).trim(); board.log.push(line);
    const answer = (lines) => setTimeout(() => { lines.forEach((l) => this.listeners('data').forEach((fn) => fn(l))); }, 5);
    if (line === '$CD') return answer([...dump(), 'ok']);
    let m = line.match(/^\$\/(\w+)\/(spinup_ms|spindown_ms)=(\d+)$/);
    if (m) { board.spindle[m[2] === 'spinup_ms' ? 'spinup' : 'spindown'] = Number(m[3]); return answer(['ok']); }
    m = line.match(/^\$CD=(.+)$/); if (m) { board.saved = m[1]; return answer(['ok']); }
    if (line === '$I') return answer(['[VER:3.9 FluidNC v3.9.5:]', '[MSG:Mode=STA:SSID=Taller:Status=Connected:IP=192.168.1.50:MAC=AA]', 'ok']);
    if (line === '$G') return answer(['[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]', 'ok']);
    if (line && line !== '?') return answer(['ok']);
  }
  isOpen() { return true; } isClose() { return false; } isNetwork() { return false; }
  emitToSockets(name, ...args) { this.emitted.push([name, ...args]); }
  restoreListeners() {} removeListener() { return this; }
}

(async () => {
  // Parser
  assert.deepEqual(parseSpindleDelays(dump()), [{ name: 'Relay', spinup: 4000, spindown: 3000 }]);
  assert.deepEqual(parseSpindleDelays(['PWM:', '  spinup_ms: 0', '  spindown_ms: 0']), [{ name: 'PWM', spinup: 0, spindown: 0 }]);
  assert.deepEqual(parseSpindleDelays(['axes:', '  x:', '    spinup_ms: 5']), [], 'solo secciones de primer nivel');

  const conn = new FakeConnection();
  const c = new GrblController({ io: null }, conn, { port: 'COM7', baudrate: 115200 });
  const feed = (line) => conn.listeners('data').forEach((fn) => fn(line));
  if (conn.listeners('data').length === 0) conn.on('data', c.connectionEventListener.data);
  feed('Grbl 3.9 [FluidNC v3.9.5 (wifi) \'$\' for help]');
  c.runner.state.status.activeState = 'Idle'; c.state = c.runner.state;
  c.isIdle = () => true;

  // 1) Deteccion: avisa y no ensucia la consola con la configuracion
  const consoleBefore = conn.emitted.filter(([n]) => n === 'serialport:read').length;
  await new Promise((r) => setTimeout(r, 500)); // que termine la charla del arranque
  const found = await c.smart.checkSpindleDelay();
  assert.deepEqual(found, [{ name: 'Relay', spinup: 4000, spindown: 3000 }]);
  const notice = conn.emitted.find(([n]) => n === 'fluidnc:spindleDelay');
  assert.ok(notice && notice[1].spindles[0].spinup === 4000, 'avisa a la pantalla');
  const consoleLines = conn.emitted.filter(([n]) => n === 'serialport:read').slice(consoleBefore).map(([, t]) => t);
  assert.ok(!consoleLines.some((t) => /spinup_ms|steps_per_mm/.test(t)), 'la configuracion no va a la consola: ' + consoleLines.join('|'));
  assert.ok(!conn.emitted.some(([n, t]) => n === 'serialport:write' && /^\$CD\s*$/.test(t)), 'tampoco el comando');

  // 2) Correccion
  await c.smart.fixSpindleDelay();
  const fixed = conn.emitted.find(([n]) => n === 'fluidnc:spindleDelayFixed');
  assert.ok(fixed, 'responde'); assert.equal(fixed[1].error, undefined, String(fixed[1].error));
  assert.equal(fixed[1].changed, true); assert.equal(fixed[1].spinup, 4000); assert.equal(fixed[1].spindown, 3000);
  assert.equal(board.spindle.spinup, 0); assert.equal(board.spindle.spindown, 0);
  assert.equal(board.saved, 'config.yaml', 'guardado en el archivo de la placa');
  assert.ok(board.log.includes('$/Relay/spinup_ms=0') && board.log.includes('$/Relay/spindown_ms=0'));

  // 3) Sin esperas: no avisa
  const n = conn.emitted.filter(([e]) => e === 'fluidnc:spindleDelay').length;
  assert.deepEqual(await c.smart.checkSpindleDelay(), []);
  assert.equal(conn.emitted.filter(([e]) => e === 'fluidnc:spindleDelay').length, n);

  c.destroy();
  console.log('TODO OK');
  process.exit(0);
})().catch((e) => { console.error('FALLO:', e); process.exit(1); });
