// Prueba: vincular el pendant inalambrico desde Smart ($ESPNow/Pair = $EP).
// La placa abre la vinculacion 60 s, avisa cuando se vincula un pendant y lista
// los guardados. Tambien: placa sin ESP-NOW y "Firmware alternativo" = FluidNC.
// Uso: node herramientas/pruebas-maquina/fluidnc-pendant.js
const assert = require('assert'); const path = require('path');
const { EventEmitter } = require('events');
const REPO = path.resolve(__dirname, '../..');
const esbuild = require(path.join(REPO, 'node_modules/esbuild'));
const OUT = path.join(REPO, 'node_modules/.cache/cncuyo-pruebas/grbl-pendant.js');
esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/server/controllers/Grbl/GrblController.js')], bundle: true, platform: 'node', format: 'cjs', outfile: OUT, packages: 'external', logLevel: 'error', loader: { '.hex': 'text' } });
const GrblController = require(OUT).default;
esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/server/controllers/Grbl/fluidncSmart.js')], bundle: true, platform: 'node', format: 'cjs', outfile: OUT.replace('.js', '-smart.js'), packages: 'external', logLevel: 'error' });
const { parsePendantList, pendantPairError, errorText } = require(OUT.replace('.js', '-smart.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Placa FluidNC v4.1.1 simulada (con o sin ESP-NOW)
const board = { espnow: true, pairs: ['aa:bb:cc:00:11:22'], log: [] };

class FakeConnection extends EventEmitter {
  constructor() { super(); this.isFluidNC = true; this.firmwareLine = '[VER:4.0 FluidNC v4.1.1 (esp32-wifi) :]'; this.emitted = []; }
  setWriteFilter(fn) { this.writeFilter = fn; }
  write(data) { this.handle(this.writeFilter ? this.writeFilter(data) : data); }
  writeImmediate(data) { this.handle(data); }
  send(lines, ms = 5) { setTimeout(() => lines.forEach((l) => this.listeners('data').forEach((fn) => fn(l))), ms); }
  handle(data) {
    const line = String(data).trim(); board.log.push(line);
    if (line === '$I') return this.send(['[VER:4.0 FluidNC v4.1.1 (esp32-wifi) :]', '[OPT:PHSEW]', '[MSG:Mode=STA:SSID=Taller:Status=Connected:IP=192.168.1.175:MAC=AA-BB]', 'ok']);
    if (/^\$ESPNow\//i.test(line) && !board.espnow) return this.send(['error:3']);
    if (/^\$ESPNow\/Pair$/i.test(line)) return this.send(['[MSG:INFO: ESP-NOW: pairing enabled for 60 seconds]', 'ok']);
    if (/^\$ESPNow\/Cancel$/i.test(line)) return this.send(['[MSG:INFO: ESP-NOW: pairing cancelled]', 'ok']);
    if (/^\$ESPNow\/List$/i.test(line)) {
      return this.send([...(board.pairs.length ? board.pairs.map((m, i) => `[MSG:INFO: ESP-NOW: ${i + 1}: ${m}]`) : ['[MSG:INFO: ESP-NOW: whitelist is empty]']), 'ok']);
    }
    if (line && line !== '?') return this.send(['ok']);
  }
  // El pendant termina de vincularse: la placa lo avisa sola
  pendantPaired(mac) { board.pairs.push(mac); this.send([`[MSG:INFO: ESP-NOW: paired peripheral ${mac}]`, `[MSG:INFO: ESP-NOW: peripheral connected ${mac}]`]); }
  isOpen() { return true; } isClose() { return false; } isNetwork() { return false; }
  emitToSockets(name, ...args) { this.emitted.push([name, ...args]); }
  restoreListeners() {} removeListener() { return this; }
}

(async () => {
  // Lectores
  assert.deepEqual(parsePendantList(['[MSG:INFO: ESP-NOW: 1: AA:BB:CC:00:11:22]', '[MSG:INFO: ESP-NOW: 2: 10:20:30:40:50:60]']), ['aa:bb:cc:00:11:22', '10:20:30:40:50:60']);
  assert.deepEqual(parsePendantList(['[MSG:INFO: ESP-NOW: whitelist is empty]']), []);
  assert.match(pendantPairError(errorText('error:3'), ''), /FluidNC 4\.1/);
  assert.match(pendantPairError('La placa respondió error:20.', '[MSG:ERR: ESP-NOW: pairing is not available]'), /radio/);

  const conn = new FakeConnection();
  const c = new GrblController({ io: null }, conn, { port: 'COM10', baudrate: 115200 });
  if (conn.listeners('data').length === 0) conn.on('data', c.connectionEventListener.data);
  conn.send(["Grbl 4.0 [FluidNC v4.1.1 (esp32-wifi) '$' for help]"], 0);
  c.isIdle = () => true;
  await sleep(3500);
  const pendant = () => conn.emitted.filter(([n]) => n === 'fluidnc:pendant').map(([, p]) => p);

  // 1) Lista de pendants guardados
  await c.smart.pendantList();
  assert.deepEqual(pendant().at(-1).list, ['aa:bb:cc:00:11:22']);

  // 2) Vincular: abre la ventana de 60 s con el comando $ESPNow/Pair
  await c.smart.pendantPair();
  assert.ok(board.log.includes('$ESPNow/Pair'), 'manda $ESPNow/Pair');
  assert.deepEqual(pendant().at(-1), { pairing: true, seconds: 60 });

  // 3) El pendant se vincula: aviso y lista actualizada
  conn.pendantPaired('de:ad:be:ef:00:01');
  await sleep(900);
  const events = pendant();
  assert.ok(events.some((p) => p.paired === 'de:ad:be:ef:00:01' && p.pairing === false), 'avisa que se vinculo');
  assert.ok(events.some((p) => p.link && p.link.connected), 'avisa que se conecto');
  assert.deepEqual(events.at(-1).list, ['aa:bb:cc:00:11:22', 'de:ad:be:ef:00:01'], 'relee la lista');

  // 4) Cancelar
  await c.smart.pendantCancel();
  assert.deepEqual(pendant().at(-1), { pairing: false, cancelled: true, error: undefined });

  // 5) Con un trabajo en curso no se toca la placa
  c.isIdle = () => false;
  const before = board.log.length;
  await c.smart.pendantPair();
  assert.match(pendant().at(-1).error, /termine el trabajo/);
  assert.equal(board.log.filter((l, i) => i >= before && /ESPNow/i.test(l)).length, 0);
  c.isIdle = () => true;

  // 6) Placa sin ESP-NOW (FluidNC viejo o sin Wi-Fi)
  board.espnow = false;
  await c.smart.pendantPair();
  assert.match(pendant().at(-1).error, /FluidNC 4\.1 o más nuevo/);
  await c.smart.pendantList();
  assert.equal(pendant().at(-1).list, null, 'sin ESP-NOW no muestra lista');
  assert.equal(conn.emitted.filter(([n]) => n === 'error').length, 0, 'el error lo explica Smart: no sale como error de la maquina');

  c.destroy();
  console.log('TODO OK');
  process.exit(0);
})().catch((e) => { console.error('FALLO:', e); process.exit(1); });
