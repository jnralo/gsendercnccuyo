// Prueba: red propia de la placa (CNC-Cuyo-XXXX) y "Medir velocidad".
// - Pasar la placa a su red propia ($WiFi/Mode=AP + $Bye) y volver al Wi-Fi del
//   taller ($WiFi/Mode=STA>AP + $Bye), sin tocar nada con un trabajo en curso.
// - Medir velocidad: 12 consultas de estado (?) y descarga del servidor web.
// - Lectores de netsh (Wi-Fi de la PC) en ingles y en castellano.
// Uso: node herramientas/pruebas-maquina/fluidnc-red-propia.js  (necesita el puerto 80 libre)
const assert = require('assert'); const path = require('path'); const http = require('http');
const { EventEmitter } = require('events');
const REPO = path.resolve(__dirname, '../..');
const esbuild = require(path.join(REPO, 'node_modules/esbuild'));
const OUT = path.join(REPO, 'node_modules/.cache/cncuyo-pruebas/grbl-red.js');
const build = (entry, out) => esbuild.buildSync({ entryPoints: [path.join(REPO, entry)], bundle: true, platform: 'node', format: 'cjs', outfile: out, packages: 'external', logLevel: 'error', loader: { '.hex': 'text' } });
build('src/server/controllers/Grbl/GrblController.js', OUT);
build('src/server/controllers/Grbl/fluidncSmart.js', OUT.replace('.js', '-smart.js'));
build('src/electron-app/pcWifi.js', OUT.replace('.js', '-pc.js'));
const GrblController = require(OUT).default;
const { parseSettingValue, summarizeTimes } = require(OUT.replace('.js', '-smart.js'));
const pc = require(OUT.replace('.js', '-pc.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Placa FluidNC 4.1.1-cnccuyo1 simulada, en el Wi-Fi del taller (IP 127.0.0.1 para la descarga)
const board = { ps: 'Min', mode: 'STA>AP', sta: 'Taller', ap: 'CNC-Cuyo-AB12', pingMs: 12, log: [] };

class FakeConnection extends EventEmitter {
  constructor() { super(); this.isFluidNC = true; this.firmwareLine = '[VER:4.0 FluidNC v4.1.1-cnccuyo1 (esp32-wifi) :]'; this.emitted = []; }
  setWriteFilter(fn) { this.writeFilter = fn; }
  write(data) { this.handle(this.writeFilter ? this.writeFilter(data) : data); }
  writeImmediate(data) { this.handle(data); }
  send(lines, ms = 5) { setTimeout(() => lines.forEach((l) => this.listeners('data').forEach((fn) => fn(l))), ms); }
  handle(data) {
    const line = String(data).trim(); board.log.push(line);
    if (line === '?') return this.send(['<Idle|MPos:0.000,0.000,0.000|FS:0,0>'], (board.plan && board.plan.length) ? board.plan.shift() : board.pingMs);
    if (line === '$I') return this.send(['[VER:4.0 FluidNC v4.1.1-cnccuyo1 (esp32-wifi) :]', '[MSG:Mode=STA:SSID=Taller:Status=Connected:IP=127.0.0.1:MAC=AA-BB]', 'ok']);
    if (line === '$AP/SSID') return this.send([`$AP/SSID=${board.ap}`, 'ok']);
    if (line === '$AP/IP') return this.send(['$AP/IP=192.168.0.1', 'ok']);
    if (line === '$WiFi/PsMode') return this.send([`$WiFi/PsMode=${board.ps}`, 'ok']);
    const ps = line.match(/^\$WiFi\/PsMode=(.+)$/); if (ps) { board.ps = ps[1]; return this.send(['ok']); }
    if (line === '$Sta/SSID') return this.send([`$Sta/SSID=${board.sta}`, 'ok']);
    const mode = line.match(/^\$WiFi\/Mode=(.+)$/); if (mode) { board.mode = mode[1]; return this.send(['ok']); }
    if (line === '$Bye') return undefined;
    if (line) return this.send(['ok']);
  }
  isOpen() { return true; } isClose() { return false; } isNetwork() { return false; }
  emitToSockets(name, ...args) { this.emitted.push([name, ...args]); }
  restoreListeners() {} removeListener() { return this; }
}

(async () => {
  // --- Lectores ---------------------------------------------------------------
  assert.equal(parseSettingValue(['$AP/SSID=CNC-Cuyo-AB12'], 'AP/SSID'), 'CNC-Cuyo-AB12');
  assert.equal(parseSettingValue(['$Sta/SSID='], 'Sta/SSID'), '');
  assert.equal(parseSettingValue(['[MSG:INFO: x]', '$sta/ssid=Mi Casa'], 'Sta/SSID'), 'Mi Casa');
  assert.deepEqual(summarizeTimes([30, 10, 20]), { median: 20, min: 10, max: 30 });
  assert.equal(summarizeTimes([]), null);

  const ifEs = `
Hay 1 interfaz en el sistema:

    Nombre                 : Wi-Fi
    Descripción            : Intel(R) Wi-Fi 6 AX201 160MHz
    GUID                   : 1234
    Dirección física       : aa:bb:cc:dd:ee:ff
    Estado                 : conectado
    SSID                   : Taller Nico
    BSSID                  : 11:22:33:44:55:66
    Perfil                 : Taller Nico
    Señal                  : 88%
`;
  assert.deepEqual(pc.parseInterfaces(ifEs), [{ name: 'Wi-Fi', ssid: 'Taller Nico', profile: 'Taller Nico', connected: true }]);
  const ifEn = '    Name                   : WLAN 2\n    State                  : disconnected\n    Radio status           : Hardware On\n';
  assert.deepEqual(pc.parseInterfaces(ifEn), [{ name: 'WLAN 2', ssid: '', profile: '', connected: false }]);
  const nets = `
SSID 1 : Taller Nico
    Network type            : Infrastructure
    Authentication          : WPA2-Personal
    BSSID 1                 : 11:22:33:44:55:66
         Signal             : 70%
SSID 2 : CNC-Cuyo-AB12
    Tipo de red             : Infraestructura
    BSSID 1                 : 24:6f:28:00:00:01
         Señal              : 91%
SSID 3 : FluidNC
    BSSID 1                 : 24:6f:28:00:00:02
         Señal              : 40%
`;
  const parsed = pc.parseNetworks(nets);
  assert.deepEqual(parsed.map((n) => n.ssid), ['CNC-Cuyo-AB12', 'Taller Nico', 'FluidNC']);
  assert.deepEqual(parsed.filter((n) => pc.BOARD_SSID.test(n.ssid)).map((n) => n.ssid), ['CNC-Cuyo-AB12', 'FluidNC']);
  assert.ok(!pc.BOARD_SSID.test('Taller Nico'));
  assert.ok(pc.isLocationError('Network shell commands need location permission to access WLAN information. ms-settings:privacy-location'));
  assert.ok(!pc.isLocationError('Connection request was completed successfully.'));
  const xml = pc.profileXml('CNC-Cuyo-AB12', 'a<b&c"12');
  assert.match(xml, /<keyMaterial>a&lt;b&amp;c&quot;12<\/keyMaterial>/);
  assert.match(xml, /<connectionMode>manual<\/connectionMode>/);
  assert.match(pc.profileXml('Abierta'), /<authentication>open<\/authentication>/);
  // Fuera de Windows no se toca nada
  if (process.platform !== 'win32') {
    assert.deepEqual(await pc.handle('status'), { supported: false });
    assert.equal((await pc.handle('join', { ssid: 'X' })).error, 'unsupported');
    assert.equal((await pc.handle('borrar-todo')).error, 'action');
  }

  // --- Servidor web de la placa (para la descarga) -------------------------------
  const page = Buffer.alloc(110 * 1024, 'x');
  const web = http.createServer((req, res) => {
    if (req.url.startsWith('/flash/avanzada.html')) { res.writeHead(200, { 'Content-Length': page.length }); res.end(page); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => web.listen(80, '127.0.0.1', r));

  const conn = new FakeConnection();
  const c = new GrblController({ io: null }, conn, { port: 'COM10', baudrate: 115200 });
  if (conn.listeners('data').length === 0) conn.on('data', c.connectionEventListener.data);
  conn.send(["Grbl 4.0 [FluidNC v4.1.1-cnccuyo1 (esp32-wifi) '$' for help]"], 0);
  c.isIdle = () => true;
  await sleep(3500);
  const events = (name) => conn.emitted.filter(([n]) => n === name).map(([, p]) => p);

  // 1) Medir velocidad
  await c.smart.speedTest();
  const speed = events('fluidnc:speed');
  assert.equal(speed[0].state, 'latency');
  assert.ok(speed.some((p) => p.state === 'download'), 'mide la descarga con la placa en la red');
  const done = speed.at(-1);
  assert.equal(done.state, 'done');
  assert.equal(done.via, 'usb');
  assert.equal(done.ip, '127.0.0.1');
  assert.equal(done.latency.lost, 0);
  assert.ok(done.latency.median >= 10 && done.latency.median < 60, `respuesta ${done.latency.median} ms`);
  assert.ok(done.download && done.download.bytes === page.length && done.download.kbps > 0, 'descarga medida');
  assert.equal(board.log.filter((l) => l === '?').length >= 12, true, 'manda 12 consultas');
  assert.ok(!board.log.includes('?\n'), 'el ? va sin salto de linea');
  assert.equal(done.latency.psMode, 'Min', 'informa el ahorro de energia del Wi-Fi');

  // 1b) Apagar el ahorro de energia: lo guarda y reinicia
  board.log.length = 0;
  await c.smart.wifiPowerSaveOff();
  await sleep(50);
  assert.equal(board.ps, 'None');
  assert.ok(board.log.includes('$Bye'));
  assert.equal(events('fluidnc:psModeFixed').length, 1);

  // 2) La placa no contesta las consultas
  board.pingMs = 5000;
  await c.smart.speedTest();
  assert.match(events('fluidnc:speed').at(-1).error, /no respondió/);
  board.pingMs = 12;

  // 2b) Una consulta se pierde (llega tarde): su respuesta no se cuenta como la siguiente
  await sleep(5200);
  board.plan = [2600];
  await c.smart.speedTest();
  const late = events('fluidnc:speed').at(-1);
  assert.equal(late.latency.lost, 1);
  assert.ok(late.latency.min >= 10, `ninguna respuesta falsa (min ${late.latency.min} ms)`);

  // 3) Pasar a la red propia
  board.log.length = 0;
  await c.smart.useOwnNetwork();
  await sleep(50);
  assert.equal(board.mode, 'AP');
  assert.ok(board.log.includes('$Bye'), 'reinicia la placa');
  assert.ok(board.log.indexOf('$WiFi/Mode=AP') < board.log.indexOf('$Bye'));
  assert.deepEqual(events('fluidnc:ownNetwork').at(-1), { ssid: 'CNC-Cuyo-AB12', ip: '192.168.0.1', staSsid: 'Taller', restarting: true });

  // 4) Volver al Wi-Fi del taller
  board.log.length = 0;
  await c.smart.useShopNetwork();
  await sleep(50);
  assert.equal(board.mode, 'STA>AP');
  assert.ok(board.log.includes('$Bye'));
  assert.deepEqual(events('fluidnc:shopNetwork').at(-1), { staSsid: 'Taller', restarting: true });

  // 5) Sin Wi-Fi del taller guardado no se puede volver (no se reinicia)
  board.sta = ''; board.log.length = 0;
  await c.smart.useShopNetwork();
  assert.match(events('fluidnc:shopNetwork').at(-1).error, /no tiene guardado/);
  assert.ok(!board.log.includes('$Bye'));
  board.sta = 'Taller';

  // 6) Con un trabajo en curso no se toca la placa
  c.isIdle = () => false; board.log.length = 0;
  await c.smart.useOwnNetwork();
  await c.smart.speedTest();
  assert.match(events('fluidnc:ownNetwork').at(-1).error, /termine el trabajo/);
  assert.match(events('fluidnc:speed').at(-1).error, /termine el trabajo/);
  assert.equal(board.log.length, 0, 'no mando nada');

  c.destroy();
  web.close();
  console.log('TODO OK');
  process.exit(0);
})().catch((e) => { console.error('FALLO:', e); process.exit(1); });
