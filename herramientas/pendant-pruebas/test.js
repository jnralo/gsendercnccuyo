// Prueba de electron-app/pendant.js con puertos, esptool y portero simulados.
// Uso: node herramientas/pendant-pruebas/test.js  (tarda alrededor de un minuto)
const assert = require('assert'); const crypto = require('crypto'); const path = require('path'); const os = require('os');
const REPO = path.resolve(__dirname, '../..');
const esbuild = require(path.join(REPO, 'node_modules/esbuild'));
const OUT = path.join(os.tmpdir(), 'cncuyo-pendant-pruebas');
esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/electron-app/pendant.js')], bundle: true, platform: 'node', format: 'cjs', outfile: path.join(OUT, 'pendant.js'), packages: 'external', logLevel: 'error' });
esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/server/lib/pendantRegistry.js')], bundle: true, platform: 'node', format: 'cjs', outfile: path.join(OUT, 'registry.js'), logLevel: 'error' });
const P = require(path.join(OUT, 'pendant.js')); const R = require(path.join(OUT, 'registry.js'));
const Fake = require('./fakeSerial'); const createPortero = require('./gasFake');

const t0 = Date.now(); const step = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
(async () => {
  // --- Funciones sueltas
  assert.deepEqual(P.parseId('xx\r\n@cncuyo id {"producto":"pendant-cnccuyo","placa":"cyd28","version":"v2.3.3-cnccuyo14","mac":"aa:bb:cc:dd:ee:ff","clave":1}\r\n'),
    { placa: 'cyd28', version: '2.3.3-cnccuyo14', mac: 'AA:BB:CC:DD:EE:FF', clave: true });
  assert.equal(P.parseId('@cncuyo id {"producto":"otro","mac":"x"}\n'), null);
  assert.deepEqual(P.parseReply('\r\n@cncuyo ok\r\n'), { ok: true });
  assert.deepEqual(P.parseReply('\r\n@cncuyo error sin-clave\r\n'), { error: 'sin-clave' });
  assert.equal(P.parseReply('@cncuyo auth 12\r\n'), null);
  assert.ok(P.looksLikeMachine('\r\nok\r\n')); assert.ok(P.looksLikeMachine('error:1\r\n')); assert.ok(P.looksLikeMachine('<Idle|MPos:0,0,0>'));
  assert.ok(!P.looksLikeMachine('\x00\x80\x00')); assert.ok(!P.looksLikeMachine('broken'));
  assert.ok(P.compareVersions('2.3.3-cnccuyo14', '2.3.3-cnccuyo13') > 0); assert.equal(P.compareVersions('v2.3.3-cnccuyo14', '2.3.3-cnccuyo14'), 0);
  const tr = P.createProgressTracker([100, 300]);
  assert.equal(tr.line('Writing at 0x1000... (50 %)'), 12); assert.equal(tr.line('Wrote 100 bytes (90 compressed)'), 25);
  assert.equal(tr.line('Writing at 0x10000... (100 %)'), 100);
  assert.throws(() => P.decodeArchivos([{ nombre: 'a', direccion: '0x1000', base64: Buffer.from('hola').toString('base64'), sha256: '00' }]), /dañado/);
  step('funciones ok');

  // --- AckWatch: no mandar movimientos mientras la placa no confirma
  esbuild.buildSync({ entryPoints: [path.join(REPO, 'src/server/lib/AckWatch.js')], bundle: true, platform: 'node', format: 'cjs', outfile: path.join(OUT, 'ackwatch.js'), logLevel: 'error' });
  const AW = require(path.join(OUT, 'ackwatch.js'));
  let clock = 0; const aw = new AW.default({ now: () => clock });
  assert.ok(AW.isJogLine('$J=G21G91X10F1000') && !AW.isJogLine('M3 S1000'));
  aw.sent('M3 S1000'); clock = 100; assert.equal(aw.busy(150), null, 'recien mandada: no bloquea');
  clock = 400; assert.deepEqual(aw.busy(150), { line: 'M3 S1000', ms: 400 });
  aw.sent('$J=G21G91X10F1000'); aw.stopJog();
  let a = aw.acked(); assert.equal(a.line, 'M3 S1000'); assert.equal(a.ms, 400); assert.equal(a.cancel, false);
  a = aw.acked(); assert.equal(a.cancel, true, 'el movimiento que arranca tarde se frena'); assert.equal(aw.cancelJog, false);
  aw.sent('$J=G21G91X1F1000'); clock = 5000; assert.equal(aw.busy(150), null, 'un movimiento pendiente no bloquea a otro');
  aw.clear(); assert.equal(aw.size(), 0);
  assert.ok(AW.isLongCommand('$H') && AW.isLongCommand('G4 P5') && !AW.isLongCommand('M3 S1000'));
  step('AckWatch ok');

  // --- Dispositivos
  const maquina = Fake.add({ path: 'COM3', kind: 'maquina' });
  const pendant = Fake.add({ path: 'COM4', kind: 'pendant', placa: 'cyd28', version: '2.3.3-cnccuyo14', mac: 'A4:CF:12:34:56:78', clave: null, bootMs: 600 });
  const generica = Fake.add({ path: 'COM5', kind: 'nada', mac: 'A4:CF:99:99:99:01' });
  const otro = Fake.add({ path: 'COM9', kind: 'pendant', vid: '0403', pid: '6001', placa: 'cyd28', version: '1', mac: 'X' }); // FTDI: no se revisa

  // probePort
  assert.deepEqual(await P.probePort(Fake, 'COM3'), { tipo: 'maquina' });
  assert.equal(maquina.junkAtWrongBaud || 0, 0, 'a la maquina no se le manda nada a 1M');
  const pr = await P.probePort(Fake, 'COM4'); assert.equal(pr.tipo, 'pendant'); assert.equal(pr.id.clave, false);
  assert.deepEqual(await P.probePort(Fake, 'COM5', { quick: true }), { tipo: 'desconocido' });
  // Arduino con GRBL: se reinicia al abrir; se lo reconoce por el saludo y no recibe nada a 1M
  const uno = Fake.add({ path: 'COM6', kind: 'arduino' });
  let tUno = Date.now();
  assert.deepEqual(await P.probePort(Fake, 'COM6'), { tipo: 'maquina' });
  assert.equal(uno.resets, 1, 'una sola apertura'); assert.equal(uno.junkAtWrongBaud || 0, 0, 'nada a 1M');
  assert.ok(Date.now() - tUno < 2500, 'tarda poco');
  Fake.devices.delete('COM6');
  step('probePort ok (maquina / arduino que se reinicia / pendant con arranque lento / desconocido)');

  // --- Portero con la version cnccuyo15 publicada
  const portero = createPortero(path.join(REPO, 'herramientas/pendant-apps-script/Codigo.gs'));
  const fw15 = Buffer.concat([Buffer.from('FWVER=2.3.3-cnccuyo15;'), crypto.randomBytes(200000)]);
  const boot = crypto.randomBytes(17536), part = crypto.randomBytes(3072), app0 = crypto.randomBytes(8192), lfs = crypto.randomBytes(150000);
  const V = '2.3.3-cnccuyo15', n = (s) => `pendant-cyd28-${V}-${s}.bin`;
  portero.addFile(n('bootloader'), boot); portero.addFile(n('partitions'), part); portero.addFile(n('boot_app0'), app0);
  portero.addFile(n('firmware'), fw15); portero.addFile(n('littlefs'), lfs);
  portero.addFile(`pendant-cyd28-${V}.json`, JSON.stringify({ placa: 'cyd28', version: V, notas: 'Prueba', publicado: true, archivos: [
    { nombre: n('bootloader'), direccion: '0x1000' }, { nombre: n('partitions'), direccion: '0x8000' }, { nombre: n('boot_app0'), direccion: '0xe000' },
    { nombre: n('firmware'), direccion: '0x10000' }, { nombre: n('littlefs'), direccion: '0x290000' }] }));

  const sent = []; const handlers = {};
  const win = { isDestroyed: () => false, webContents: { send: (ch, p) => sent.push([ch, p]) } };
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  const invoke = (ch, arg) => handlers[ch]({}, arg);
  const log = { info: () => {}, warn: (m) => step('  warn: ' + m), error: () => {} };
  const mgr = P.createPendantManager({ SerialPort: Fake, ipcMain, getWindow: () => win, log, fetchImpl: portero.fetchImpl,
    esptoolPath: 'esptool.exe', porteroUrl: 'https://script.google.com/macros/s/TEST/exec', spawnImpl: Fake.spawnEsptool });
  mgr.register();

  // Contexto: COM3 es la maquina
  await invoke('cncuyo:pendant-context', { machinePorts: ['com3'], connectedPort: null, jobRunning: false });
  const opensBefore = maquina.opens;
  await mgr.poll();
  assert.equal(maquina.opens, opensBefore, 'el puerto de la maquina no se abre solo');
  assert.equal(mgr.ports.get('COM3').tipo, 'maquina'); assert.equal(mgr.ports.get('COM4').tipo, 'pendant'); assert.equal(mgr.ports.get('COM5').tipo, 'desconocido');
  assert.ok(!mgr.ports.has('COM9'));
  assert.ok(R.isPendantPort('com4') && !R.isPendantPort('COM5'));
  assert.ok(!sent.some(([ch]) => ch === 'cncuyo:pendant-available'), 'sin clave no se avisa');
  step('poll ok: maquina salteada, pendant sin clave sin aviso');

  // Cliente sin registrar no puede descargar
  let r = await invoke('cncuyo:pendant-update', 'COM4'); assert.equal(r.ok, false); assert.match(r.error, /no está registrado/);

  // Taller: clave mala
  r = await invoke('cncuyo:pendant-taller-alta', { path: 'COM4', claveTaller: 'mala', cliente: 'Juan' });
  assert.equal(r.ok, false); assert.match(r.error, /taller incorrecta/); assert.equal(pendant.clave, null);
  // Taller: alta
  r = await invoke('cncuyo:pendant-taller-alta', { path: 'COM4', claveTaller: portero.claveTaller, cliente: 'Juan Pérez' });
  assert.equal(r.ok, true, r.error); assert.equal(r.nuevo, true); assert.match(pendant.clave, /^[0-9a-f]{64}$/);
  const fila = portero.book.getSheetByName('Pendants').rows[1]; assert.equal(fila[0], 'A4:CF:12:34:56:78'); assert.equal(fila[4], 'Juan Pérez'); assert.equal(fila[2], pendant.clave);
  step('taller alta ok (clave grabada en el pendant y en la planilla)');

  // Consulta: hay cnccuyo15
  r = await invoke('cncuyo:pendant-check', 'COM4'); assert.equal(r.ok, true, r.error); assert.equal(r.disponible.version, V); assert.equal(r.actual, '2.3.3-cnccuyo14');
  // Al re-enchufar se avisa solo
  Fake.devices.delete('COM4'); await mgr.poll(); assert.ok(!mgr.ports.has('COM4')); assert.ok(!R.isPendantPort('COM4'));
  Fake.devices.set('COM4', pendant); await mgr.poll();
  const aviso = sent.find(([ch]) => ch === 'cncuyo:pendant-available'); assert.ok(aviso, 'aviso enviado');
  assert.deepEqual(aviso[1].disponible.version, V); assert.equal(aviso[1].path, 'COM4');
  step('aviso automatico ok');

  // Con trabajo en curso no se actualiza
  await invoke('cncuyo:pendant-context', { jobRunning: true });
  r = await invoke('cncuyo:pendant-update', 'COM4'); assert.equal(r.ok, false); assert.match(r.error, /trabajo en curso/);
  await invoke('cncuyo:pendant-context', { jobRunning: false });

  // Actualizar
  const before = sent.length;
  r = await invoke('cncuyo:pendant-update', 'COM4'); assert.equal(r.ok, true, r.error); assert.equal(r.version, V); assert.equal(pendant.version, V);
  const fl = Fake.lastFlash; assert.deepEqual(fl.pairs.map(p => p[0]), ['0x1000', '0x8000', '0xe000', '0x10000', '0x290000']);
  assert.ok(fl.pairs[3][1].equals(fw15) && fl.pairs[4][1].equals(lfs) && fl.pairs[0][1].equals(boot));
  const prog = sent.slice(before).filter(([ch]) => ch === 'cncuyo:pendant-progress').map(([, p]) => `${p.etapa}:${p.percent}`);
  assert.ok(prog.includes('grabando:100') && prog.includes('reiniciando:100'), prog.join(','));
  assert.ok(!R.isBusy('COM4'), 'puerto liberado');
  assert.equal(portero.book.getSheetByName('Descargas').rows.length, 2);
  r = await invoke('cncuyo:pendant-check', 'COM4'); assert.equal(r.actualizado, true);
  assert.equal(portero.book.getSheetByName('Pendants').rows[1][5], V, 'version instalada en la planilla');
  step('actualizacion ok: 5 archivos en sus direcciones, progreso, planilla al dia');

  // Taller: pantalla generica -> grabar + registrar
  r = await invoke('cncuyo:pendant-taller-grabar', { path: 'COM5', placa: 'cyd28', claveTaller: 'mala' }); assert.equal(r.ok, false); assert.match(r.error, /taller incorrecta/);
  assert.equal(generica.kind, 'nada');
  r = await invoke('cncuyo:pendant-taller-grabar', { path: 'COM5', placa: 'cyd28', claveTaller: portero.claveTaller }); assert.equal(r.ok, true, r.error); assert.equal(r.version, V);
  r = await invoke('cncuyo:pendant-taller-alta', { path: 'COM5', claveTaller: portero.claveTaller, cliente: 'Ana' }); assert.equal(r.ok, true, r.error);
  r = await invoke('cncuyo:pendant-check', 'COM5'); assert.equal(r.actualizado, true);
  assert.equal(portero.book.getSheetByName('Descargas').rows.at(-1)[1], 'taller');
  step('pendant nuevo preparado ok');

  // Firmware copiado a otra pantalla con una clave inventada: el portero no lo reconoce
  const trucha = Fake.add({ path: 'COM7', kind: 'pendant', placa: 'cyd28', version: V, mac: 'DE:AD:BE:EF:00:01', clave: 'a'.repeat(64) });
  await mgr.poll(); r = await invoke('cncuyo:pendant-update', 'COM7'); assert.equal(r.ok, false); assert.match(r.error, /no registrado/);
  // Otra pantalla que copia la MAC de un pendant registrado, pero no su clave
  const clon = Fake.add({ path: 'COM8', kind: 'pendant', placa: 'cyd28', version: '2.3.3-cnccuyo14', mac: 'A4:CF:12:34:56:78', clave: 'b'.repeat(64) });
  await mgr.poll(); r = await invoke('cncuyo:pendant-update', 'COM8'); assert.equal(r.ok, false); assert.match(r.error, /no reconocido/);
  step('rechazos ok (pantalla trucha y MAC clonada)');

  // Puerto ocupado por otro programa
  const busy = Fake.add({ path: 'COM10', kind: 'pendant', placa: 'cyd28', version: '1', mac: 'X', openBy: {} });
  await mgr.poll(); assert.equal(mgr.ports.get('COM10').tipo, 'ocupado');
  // El server espera a que el proceso principal suelte el puerto
  const release = R.markBusy('COM11'); setTimeout(release, 200); const t1 = Date.now(); assert.equal(await R.waitUntilFree('com11', 2000), true); assert.ok(Date.now() - t1 >= 150);
  const release2 = R.markBusy('COM12'); assert.equal(await R.waitUntilFree('COM12', 200), false); release2();
  // Error de esptool traducido
  pendant.openBy = {}; r = await mgr.update('COM4').catch(e => e); pendant.openBy = null;
  assert.ok(r instanceof Error);
  step('ocupado / espera del server / errores ok');

  // Lista del taller
  const lista = await invoke('cncuyo:pendant-taller-ports'); assert.ok(lista.some(p => p.path === 'COM3' && p.tipo === 'maquina'));
  console.log('\nTODO OK', portero.calls.length, 'pedidos al portero');
})().catch((e) => { console.error('FALLO:', e); process.exit(1); });
