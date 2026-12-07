// Prueba: cambiar la red Wi-Fi de una placa FluidNC (v4). Despues del reinicio
// el programa vuelve a leer el estado: muestra la IP o explica por que no entro.
// Uso: node herramientas/pruebas-maquina/fluidnc-wifi.js
const assert = require('assert'); const path = require('path');
const { EventEmitter } = require('events');
const REPO = path.resolve(__dirname, '../..');
const esbuild = require(path.join(REPO, 'node_modules/esbuild'));
const OUT = path.join(REPO, 'node_modules/.cache/cncuyo-pruebas/grbl-wifi.js'); // dentro del repo para encontrar las dependencias
esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/server/controllers/Grbl/GrblController.js')], bundle: true, platform: 'node', format: 'cjs', outfile: OUT, packages: 'external', logLevel: 'error', loader: { '.hex': 'text' } });
const GrblController = require(OUT).default;
esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/server/controllers/Grbl/fluidncSmart.js')], bundle: true, platform: 'node', format: 'cjs', outfile: OUT.replace('.js', '-smart.js'), packages: 'external', logLevel: 'error' });
const { parseBoardLine } = require(OUT.replace('.js', '-smart.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Placa FluidNC v4 simulada
const board = { ssid: 'Viejo', pass: '', okPass: 'clave1234', state: 'AP', log: [], startup: [] };
const statusLine = () => (board.state === 'STA'
  ? `[MSG:Mode=STA:SSID=${board.ssid}:Status=Connected:IP=192.168.1.50:MAC=AA-BB-CC-DD-EE-FF]`
  : '[MSG:Mode=AP:SSID=FluidNC:IP=192.168.0.1:MAC=AA-BB-CC-DD-EE-00]');

class FakeConnection extends EventEmitter {
  constructor() { super(); this.isFluidNC = true; this.firmwareLine = '[VER:4.0 FluidNC v4.1.1 (esp32-wifi) :]'; this.emitted = []; }
  setWriteFilter(fn) { this.writeFilter = fn; }
  write(data) { this.handle(this.writeFilter ? this.writeFilter(data) : data); }
  writeImmediate(data) { this.handle(data); }
  send(lines, ms = 5) { setTimeout(() => lines.forEach((l) => this.listeners('data').forEach((fn) => fn(l))), ms); }
  handle(data) {
    const line = String(data).trim(); board.log.push(line);
    let m;
    if (line === '$SS') return this.send([...board.startup, 'ok']);
    if (line === '$I') return this.send(['[VER:4.0 FluidNC v4.1.1 (esp32-wifi) :]', '[OPT:PHSEW]', '[MSG:Machine: CNC Cuyo 9060]', statusLine(), 'ok']);
    if ((m = line.match(/^\$Sta\/SSID=(.+)$/))) { board.ssid = m[1]; return this.send(['ok']); }
    if ((m = line.match(/^\$Sta\/Password=(.+)$/))) { board.pass = m[1]; return this.send(['ok']); }
    if (line === '$Bye') {
      // Reinicio: arranque, intento de conexion y saludo
      const ok = board.pass === board.okPass;
      board.state = ok ? 'STA' : 'AP';
      board.startup = ['[MSG:INFO: FluidNC v4.1.1]', '[MSG:INFO: Hostname is fluidnc]', `[MSG:INFO: Connecting to STA SSID:${board.ssid}]`,
        ...(ok ? ['[MSG:INFO: Connected - IP is 192.168.1.50]'] : ['[MSG:INFO: Connecting.]', '[MSG:INFO: Bad authentication reported (transient), retrying]', '[MSG:INFO: Bad authentication]', '[MSG:INFO: AP SSID FluidNC IP 192.168.0.1 mask 255.255.255.0 channel 1]', '[MSG:INFO: AP started]']),
        '[MSG:INFO: WiFi on]'];
      return this.send(['ets Jul 29 2019 12:21:46', ...board.startup, "Grbl 4.0 [FluidNC v4.1.1 (esp32-wifi) '$' for help]"], 200);
    }
    if (line && line !== '?') return this.send(['ok']);
  }
  isOpen() { return true; } isClose() { return false; } isNetwork() { return false; }
  emitToSockets(name, ...args) { this.emitted.push([name, ...args]); }
  restoreListeners() {} removeListener() { return this; }
}

(async () => {
  // Lineas de arranque
  assert.deepEqual(parseBoardLine('[MSG:INFO: Connecting to STA SSID:OHANA]'), { mode: 'STA', ssid: 'OHANA', ip: '', connected: false, connecting: true, staError: '' });
  assert.deepEqual(parseBoardLine('[MSG:INFO: Connection failed]'), { connecting: false, staError: 'failed' });
  assert.deepEqual(parseBoardLine('[MSG:INFO: No SSID]'), { connecting: false, staError: 'notfound' });
  assert.deepEqual(parseBoardLine('[MSG:INFO: AP SSID FluidNC IP 192.168.0.1 mask 255.255.255.0 channel 1]'), { mode: 'AP', ssid: 'FluidNC', ip: '192.168.0.1', connected: true, connecting: false });
  assert.equal(parseBoardLine('[MSG:Mode=STA:SSID=OHANA:Status=Connected:IP=192.168.1.50:MAC=AA-BB]').ip, '192.168.1.50');

  const { parseWifiFailure } = require(OUT.replace('.js', '-smart.js'));
  const f1 = parseWifiFailure(['[MSG:INFO: Connecting to STA SSID:Viejo]', '[MSG:INFO: Connected - IP is 1.2.3.4]', '[MSG:INFO: Connecting to STA SSID:OHANA]', '[MSG:INFO: Connecting.]', '[MSG:INFO: Connecting..]', '[MSG:INFO: Disconnected]']);
  assert.equal(f1.ssid, 'OHANA'); assert.equal(f1.reason, 'timeout');
  assert.equal(parseWifiFailure(['[MSG:ERR: No AP found for SSID OHANA meeting minimum security requirement]', '[MSG:INFO: Connecting to STA SSID:OHANA]']).reason, 'timeout', 'mira el ultimo intento');
  assert.equal(parseWifiFailure(['[MSG:INFO: Connecting to STA SSID:OHANA]', '[MSG:ERR: No AP found for SSID OHANA meeting minimum security requirement]']).reason, 'security');
  assert.equal(parseWifiFailure(['[MSG:INFO: Connecting to STA SSID:OHANA]', '[MSG:INFO: No SSID]']).reason, 'notfound');

  const conn = new FakeConnection();
  const c = new GrblController({ io: null }, conn, { port: 'COM10', baudrate: 115200 });
  if (conn.listeners('data').length === 0) conn.on('data', c.connectionEventListener.data);
  conn.send(["Grbl 4.0 [FluidNC v4.1.1 (esp32-wifi) '$' for help]"], 0);
  c.isIdle = () => true;
  await sleep(4000); // deteccion y primer $I
  const infos = () => conn.emitted.filter(([n]) => n === 'fluidnc:info').map(([, i]) => i);
  assert.equal(infos().at(-1).mode, 'AP', 'estado inicial leido');

  // 1) Contraseña mala: no se queda en "leyendo": explica que no pudo entrar
  await c.smart.wifiConnect('OHANA', 'mala12345');
  assert.equal(infos().at(-1).connecting, true, 'muestra conectandose');
  await sleep(2500);
  let last = infos().at(-1);
  assert.equal(last.mode, 'AP', 'quedo con su red propia'); assert.equal(last.connecting, false);
  assert.equal(last.staSsid, 'OHANA', 'sabe a que red intento entrar'); assert.equal(last.staError, 'auth', 'motivo: contraseña');
  assert.ok(last.wifiLog.some((l) => /Bad authentication/.test(l)), 'detalle de la placa');
  assert.ok(!last.wifiLog.some((l) => /FluidNC v4/.test(l)), 'solo lineas del wi-fi');
  assert.ok(board.log.filter((l) => l === '$I').length >= 2, 'relee el estado despues del reinicio');

  // 2) Contraseña buena: aparece la IP
  await c.smart.wifiConnect('OHANA', 'clave1234');
  await sleep(2500);
  last = infos().at(-1);
  assert.equal(last.mode, 'STA'); assert.equal(last.connected, true); assert.equal(last.staError, ''); assert.equal(last.ip, '192.168.1.50'); assert.equal(last.ssid, 'OHANA');
  c.destroy();
  console.log('TODO OK');
  process.exit(0);
})().catch((e) => { console.error('FALLO:', e); process.exit(1); });
