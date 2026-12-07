/*
 * Pendant CNC Cuyo: deteccion por USB y actualizacion del firmware (solo Windows).
 *
 * Cuando aparece un puerto USB nuevo, se le pregunta si es un pendant CNC Cuyo
 * ("@cncuyo id"). Si lo es y tiene clave, se consulta al portero (Google Apps
 * Script) si hay una version mas nueva y se avisa a la pantalla. Para descargarla,
 * el pendant firma un desafio del portero con su clave (HMAC-SHA256) y el portero
 * solo entrega el firmware a pendants registrados. El grabado lo hace esptool.
 *
 * Seguridad con las maquinas: primero se habla a 115200 (lo que usan FluidNC y
 * grbl). Una maquina contesta "error" a la linea y no se le manda nada mas; recien
 * si nadie contesta se prueba a la velocidad del pendant. Los puertos que ya se
 * usaron como maquina no se revisan solos, y nunca el que esta conectado.
 *
 * Mensajes a la pantalla (webContents.send):
 *   cncuyo:pendant-status     { ports: [{ path, tipo, id?, error? }] }
 *   cncuyo:pendant-available  { path, actual, disponible: { version, notas, tamano } }
 *   cncuyo:pendant-progress   { path, etapa, percent }
 * Pedidos de la pantalla (ipcMain.handle):
 *   cncuyo:pendant-context  { machinePorts, connectedPort, jobRunning }
 *   cncuyo:pendant-list, cncuyo:pendant-probe(path), cncuyo:pendant-check(path),
 *   cncuyo:pendant-update(path)
 *   Taller: cncuyo:pendant-taller-grabar({ path, placa, claveTaller }),
 *           cncuyo:pendant-taller-alta({ path, claveTaller, cliente })
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { markBusy, setPendantPort } from '../server/lib/pendantRegistry';

/** Web app del portero. Se puede cambiar con CNCUYO_PORTERO_URL para pruebas. */
export const PORTERO_URL =
    'https://script.google.com/macros/s/AKfycbxRCRRdMLtgVjrAsugQ0OG8-ggin8Kt58Q2FAafjrEA7ENqoqFP-bC98pP_UT1SWvEJRA/exec';
const PORTERO_TIMEOUT_MS = 120 * 1000;

export const PENDANT_BAUD = 1000000;
const MACHINE_BAUD = 115200;
const FLASH_BAUD = 460800;
const POLL_MS = 2000;
const FIRST_POLL_MS = 3000;
const BUSY_RETRY_MS = 60 * 1000;

// Chips USB-serie de las pantallas CYD (CH340/CH9102) y de algunas placas ESP32
const USB_IDS = ['1a86:7523', '1a86:55d4', '1a86:55d3', '10c4:ea60'];

export const PLACAS = {
    cyd28: 'Pantalla 2,8" (JC2432W328C)',
    cyd35: 'Pantalla 3,5"',
};

// --- Protocolo ---------------------------------------------------------------

const ID_RE = /@cncuyo id (\{[^\r\n]*\})/;

/** Busca la respuesta "@cncuyo id {...}" y devuelve sus datos. */
export const parseId = (text) => {
    const match = String(text || '').match(ID_RE);
    if (!match) {
        return null;
    }
    try {
        const data = JSON.parse(match[1]);
        if (data.producto !== 'pendant-cnccuyo' || !data.mac) {
            return null;
        }
        return {
            placa: String(data.placa || ''),
            version: cleanVersion(data.version),
            mac: String(data.mac).toUpperCase(),
            clave: Boolean(data.clave),
        };
    } catch (err) {
        return null;
    }
};

/** Respuesta "@cncuyo <palabra> ..." (auth, ok, error). */
export const parseReply = (text) => {
    const match = String(text || '').match(/@cncuyo (auth [0-9a-f]{64}|ok|error [^\r\n]*)\r?\n/);
    if (!match) {
        return null;
    }
    const reply = match[1];
    if (reply.startsWith('auth ')) {
        return { auth: reply.slice(5) };
    }
    if (reply === 'ok') {
        return { ok: true };
    }
    return { error: reply.slice(6).trim() };
};

/** Lo que contesta una maquina grbl/FluidNC a cualquier linea. */
export const looksLikeMachine = (text) =>
    /(^|[\r\n])(ok|error:\d+|ALARM:\d+|Grbl |GrblHAL|\[MSG:|\[VER:|\[GC:|<(Idle|Run|Hold|Alarm|Jog|Door|Check|Home|Sleep)[|>])/i.test(
        String(text || ''),
    );

/** Texto de arranque del ESP32 (la placa se acaba de reiniciar). */
const looksLikeBoot = (text) => /ets [A-Z][a-z]{2} |rst:0x/.test(String(text || ''));

export const cleanVersion = (version) => String(version || '').trim().replace(/^v/i, '');

/** "2.3.3-cnccuyo14" > "2.3.3-cnccuyo13": compara los numeros en orden. */
export const compareVersions = (a, b) => {
    const x = String(a || '').match(/\d+/g) || [];
    const y = String(b || '').match(/\d+/g) || [];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (Number(x[i]) || 0) - (Number(y[i]) || 0);
        if (d !== 0) {
            return d;
        }
    }
    return 0;
};

const candidatePort = (info) => {
    const id = `${String(info.vendorId || '').toLowerCase()}:${String(info.productId || '').toLowerCase()}`;
    return USB_IDS.includes(id);
};

// --- Puerto serie --------------------------------------------------------------

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Abre el puerto y junta lo que llega para esperar respuestas. */
export const openSession = async (SerialPort, portPath, baudRate) => {
    const port = new SerialPort({ path: portPath, baudRate, autoOpen: false });
    await new Promise((resolve, reject) => {
        port.open((err) =>
            err
                ? reject(new Error(`No se pudo abrir ${portPath}: lo está usando otro programa o se desenchufó.`))
                : resolve(),
        );
    });
    let buffer = '';
    const listeners = new Set();
    port.on('data', (chunk) => {
        buffer += Buffer.from(chunk).toString('latin1');
        if (buffer.length > 32768) {
            buffer = buffer.slice(-16384);
        }
        listeners.forEach((fn) => fn());
    });
    port.on('error', () => {});

    return {
        get text() {
            return buffer;
        },
        clear() {
            buffer = '';
        },
        write(text) {
            return new Promise((resolve, reject) => {
                port.write(text, (err) => {
                    if (err) {
                        reject(err);
                        return;
                    }
                    port.drain((drainErr) => (drainErr ? reject(drainErr) : resolve()));
                });
            });
        },
        /** Espera hasta que `test(texto)` devuelva algo, o null al vencer el tiempo. */
        waitFor(test, ms) {
            return new Promise((resolve) => {
                let timer = null;
                const finish = (value) => {
                    clearTimeout(timer);
                    listeners.delete(check);
                    resolve(value);
                };
                const check = () => {
                    const value = test(buffer);
                    if (value) {
                        finish(value);
                    }
                };
                timer = setTimeout(() => finish(null), ms);
                listeners.add(check);
                check();
            });
        },
        close() {
            return new Promise((resolve) => {
                if (!port.isOpen) {
                    resolve();
                    return;
                }
                port.close(() => resolve());
            });
        },
    };
};

/**
 * Pregunta al puerto que es. Devuelve { tipo: 'pendant', id } | { tipo: 'maquina' }
 * | { tipo: 'desconocido' }. Si no se puede abrir, tira el error.
 *
 * Un Arduino se reinicia al abrir el puerto y GRBL tarda alrededor de un segundo en
 * arrancar: primero se escucha a 115200 hasta ver el saludo ("Grbl ...", "ok") y
 * solo se mandan lineas vacias, que una maquina contesta con "ok" y no hacen nada.
 */
export const probePort = async (SerialPort, portPath, { quick = false } = {}) => {
    // 1) A 115200: maquina (GRBL / FluidNC) o no.
    let session = await openSession(SerialPort, portPath, MACHINE_BAUD);
    try {
        const deadline = Date.now() + 3200;
        let seen = await session.waitFor((t) => looksLikeMachine(t), 300);
        while (!seen && Date.now() < deadline) {
            // eslint-disable-next-line no-await-in-loop
            await session.write('\n');
            // eslint-disable-next-line no-await-in-loop
            seen = await session.waitFor((t) => looksLikeMachine(t), 900);
        }
        if (!seen && looksLikeBoot(session.text)) {
            // Placa ESP32 que se reinicio al abrir: FluidNC tarda un poco mas en saludar
            const bootDeadline = Date.now() + 5000;
            while (!seen && Date.now() < bootDeadline) {
                // eslint-disable-next-line no-await-in-loop
                await session.write('\n');
                // eslint-disable-next-line no-await-in-loop
                seen = await session.waitFor((t) => looksLikeMachine(t), 1000);
            }
        }
        if (seen) {
            return { tipo: 'maquina' };
        }
    } finally {
        await session.close();
    }

    // 2) Recien ahora a la velocidad del pendant.
    session = await openSession(SerialPort, portPath, PENDANT_BAUD);
    try {
        await wait(400);
        const tries = quick ? 2 : 3;
        for (let i = 0; i < tries; i++) {
            session.clear();
            // eslint-disable-next-line no-await-in-loop
            await session.write('\n@cncuyo id\n');
            // eslint-disable-next-line no-await-in-loop
            const id = await session.waitFor((t) => parseId(t), 1200);
            if (id) {
                return { tipo: 'pendant', id };
            }
        }
        return { tipo: 'desconocido' };
    } finally {
        await session.close();
    }
};

/** Manda un comando al pendant y espera la respuesta (auth/ok/error). */
export const pendantCommand = async (SerialPort, portPath, command, { tries = 4 } = {}) => {
    const session = await openSession(SerialPort, portPath, PENDANT_BAUD);
    try {
        await wait(300);
        for (let i = 0; i < tries; i++) {
            session.clear();
            // eslint-disable-next-line no-await-in-loop
            await session.write(`\n@cncuyo ${command}\n`);
            // eslint-disable-next-line no-await-in-loop
            const reply = await session.waitFor((t) => parseReply(t), 1500);
            if (reply) {
                return reply;
            }
        }
        throw new Error('El pendant no contestó.');
    } finally {
        await session.close();
    }
};

// --- esptool -----------------------------------------------------------------

/** "Writing at 0x00010000... (12 %)" -> 12 */
export const parseEsptoolPercent = (line) => {
    const match = String(line || '').match(/\((\d{1,3}) ?%\)/);
    return match ? Math.min(100, Number(match[1])) : null;
};

/**
 * Lleva el avance total de varios archivos a partir de las lineas de esptool.
 * Cada archivo arranca de 0 y llega a 100; "Wrote ..." cierra el archivo.
 */
export const createProgressTracker = (sizes) => {
    const total = sizes.reduce((a, b) => a + b, 0) || 1;
    let index = 0;
    let current = 0;
    const done = () => sizes.slice(0, index).reduce((a, b) => a + b, 0);
    return {
        line(text) {
            if (index >= sizes.length) {
                return 100;
            }
            if (/^Wrote \d+ bytes/.test(text.trim())) {
                index += 1;
                current = 0;
            } else {
                const percent = parseEsptoolPercent(text);
                if (percent !== null) {
                    current = percent;
                }
            }
            const size = sizes[index] || 0;
            return Math.min(100, Math.floor(((done() + (size * current) / 100) / total) * 100));
        },
    };
};

/** Traduce los errores comunes de esptool. */
const esptoolError = (output) => {
    if (/could not open port|PermissionError|Access is denied|acceso denegado/i.test(output)) {
        return 'El puerto del pendant está ocupado. Cerrá otros programas que lo usen y probá de nuevo.';
    }
    if (/Failed to connect|No serial data received|Wrong boot mode/i.test(output)) {
        return 'No se pudo entrar al modo de grabación. Desenchufá y volvé a enchufar el pendant y probá de nuevo.';
    }
    return 'No se pudo grabar el pendant.';
};

/** Graba los archivos con esptool. archivos: [{ direccion, data(Buffer) }] */
export const flashFiles = async ({ esptoolPath, portPath, archivos, onProgress, log, spawnImpl = spawn }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cncuyo-p-'));
    try {
        const args = ['--chip', 'esp32', '--port', portPath, '--baud', String(FLASH_BAUD), 'write_flash'];
        archivos.forEach((archivo, i) => {
            const file = path.join(dir, `${i}-${crypto.randomBytes(4).toString('hex')}.bin`);
            fs.writeFileSync(file, archivo.data);
            args.push(archivo.direccion, file);
        });
        const tracker = createProgressTracker(archivos.map((a) => a.data.length));
        await new Promise((resolve, reject) => {
            const child = spawnImpl(esptoolPath, args, { windowsHide: true });
            let output = '';
            let pending = '';
            let last = -1;
            const onData = (chunk) => {
                const text = chunk.toString();
                output = (output + text).slice(-8000);
                pending += text;
                const lines = pending.split(/[\r\n]/);
                pending = lines.pop();
                lines.forEach((line) => {
                    if (!line.trim()) {
                        return;
                    }
                    const percent = tracker.line(line);
                    if (percent !== last) {
                        last = percent;
                        onProgress?.(percent);
                    }
                });
            };
            child.stdout?.on('data', onData);
            child.stderr?.on('data', onData);
            child.on('error', (err) => reject(new Error(`No se pudo abrir esptool: ${err.message}`)));
            child.on('close', (code) => {
                if (code === 0) {
                    onProgress?.(100);
                    resolve();
                    return;
                }
                log?.error(`esptool termino con ${code}: ${output}`);
                reject(new Error(esptoolError(output)));
            });
        });
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
};

// --- Portero -----------------------------------------------------------------

/** Pasa los archivos del portero a Buffers y verifica su sha256. */
export const decodeArchivos = (archivos = []) =>
    archivos.map((archivo) => {
        const data = Buffer.from(String(archivo.base64 || ''), 'base64');
        const sha = crypto.createHash('sha256').update(data).digest('hex');
        if (!data.length || (archivo.sha256 && sha !== String(archivo.sha256).toLowerCase())) {
            throw new Error(`El archivo ${archivo.nombre || ''} llegó dañado. Probá de nuevo.`);
        }
        if (!/^0x[0-9a-f]+$/i.test(String(archivo.direccion || ''))) {
            throw new Error('La versión publicada tiene una dirección inválida.');
        }
        return { nombre: archivo.nombre, direccion: archivo.direccion, data };
    });

export function createPendantManager({
    SerialPort,
    ipcMain,
    getWindow,
    log,
    fetchImpl,
    esptoolPath,
    porteroUrl = process.env.CNCUYO_PORTERO_URL || PORTERO_URL,
    spawnImpl,
    now = () => Date.now(),
}) {
    const ports = new Map(); // path -> { tipo, id, error, checkedAt }
    const avisados = new Set(); // "mac|version" ya avisados en esta sesion
    let context = { machinePorts: [], connectedPort: null, jobRunning: false };
    let timer = null;
    let polling = false;
    let working = false; // grabando o registrando: no se revisan puertos

    const send = (channel, payload) => {
        const win = getWindow?.();
        if (win && !win.isDestroyed()) {
            win.webContents.send(channel, payload);
        }
    };

    const snapshot = () =>
        Array.from(ports.entries()).map(([portPath, info]) => ({
            path: portPath,
            tipo: info.tipo,
            id: info.id || null,
            error: info.error || '',
        }));

    const publish = () => send('cncuyo:pendant-status', { ports: snapshot() });

    const configured = () => /^https:\/\//.test(String(porteroUrl || ''));

    const portero = async (body) => {
        if (!configured()) {
            throw new Error('El servidor de actualizaciones no está configurado.');
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), PORTERO_TIMEOUT_MS);
        let text;
        try {
            const response = await fetchImpl(porteroUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify(body),
                redirect: 'follow',
                signal: controller.signal,
            });
            text = await response.text();
        } catch (err) {
            throw new Error('No hay conexión con el servidor de actualizaciones. Revisá internet y probá de nuevo.');
        } finally {
            clearTimeout(timer);
        }
        let data;
        try {
            data = JSON.parse(text);
        } catch (err) {
            throw new Error('El servidor de actualizaciones no respondió bien. Revisá la conexión a internet.');
        }
        if (data && data.error) {
            throw new Error(data.error);
        }
        return data;
    };

    /** Abre el puerto marcado como ocupado para que el server no lo toque. */
    const withPort = async (portPath, fn) => {
        const release = markBusy(portPath);
        try {
            return await fn();
        } finally {
            release();
        }
    };

    const setInfo = (portPath, info) => {
        ports.set(portPath, { ...info, checkedAt: now() });
        setPendantPort(portPath, info.tipo === 'pendant');
        publish();
    };

    const probe = (portPath, options) =>
        withPort(portPath, async () => {
            try {
                const result = await probePort(SerialPort, portPath, options);
                setInfo(portPath, result);
                return result;
            } catch (err) {
                const result = { tipo: 'ocupado', error: err.message || String(err) };
                setInfo(portPath, result);
                return result;
            }
        });

    /** El pendant firma un desafio del portero con su clave. */
    const autenticar = async (portPath, id) => {
        const desafio = await portero({ accion: 'desafio' });
        const reply = await withPort(portPath, () =>
            pendantCommand(SerialPort, portPath, `auth ${desafio.nonce}`),
        );
        if (reply.error === 'sin-clave') {
            throw new Error('Este pendant no está registrado.');
        }
        if (!reply.auth) {
            throw new Error('El pendant no pudo firmar el desafío.');
        }
        return {
            mac: id.mac,
            placa: id.placa,
            version: id.version,
            nonce: desafio.nonce,
            ts: desafio.ts,
            firma: desafio.firma,
            respuesta: reply.auth,
        };
    };

    const pendantAt = (portPath) => {
        const info = ports.get(portPath);
        if (!info || info.tipo !== 'pendant') {
            throw new Error('No hay un pendant CNC Cuyo en ese puerto.');
        }
        return info.id;
    };

    /** Consulta al portero si hay version nueva para el pendant del puerto. */
    const check = async (portPath) => {
        const id = pendantAt(portPath);
        if (!id.clave) {
            return { registrado: false };
        }
        const pedido = await autenticar(portPath, id);
        const result = await portero({ accion: 'consultar', ...pedido });
        return { registrado: true, actual: id.version, ...result };
    };

    /** Revisa solo si hay version nueva y avisa una vez por sesion. */
    const quietCheck = async (portPath) => {
        try {
            const result = await check(portPath);
            if (result.disponible) {
                const id = ports.get(portPath)?.id;
                const key = `${id?.mac}|${result.disponible.version}`;
                if (!avisados.has(key)) {
                    avisados.add(key);
                    send('cncuyo:pendant-available', {
                        path: portPath,
                        actual: result.actual,
                        disponible: result.disponible,
                    });
                }
            }
        } catch (err) {
            log?.warn(`No se pudo consultar la version del pendant: ${err.message || err}`);
        }
    };

    const progress = (portPath, etapa, percent) =>
        send('cncuyo:pendant-progress', { path: portPath, etapa, percent });

    /** Graba y vuelve a identificar el pendant. */
    const grabar = async (portPath, archivos) => {
        if (!esptoolPath) {
            throw new Error('Falta la herramienta de grabado (esptool).');
        }
        await withPort(portPath, () =>
            flashFiles({
                esptoolPath,
                portPath,
                archivos,
                log,
                spawnImpl,
                onProgress: (percent) => progress(portPath, 'grabando', percent),
            }),
        );
        progress(portPath, 'reiniciando', 100);
        await wait(3000);
        return probe(portPath);
    };

    const runExclusive = async (fn) => {
        if (working) {
            throw new Error('Ya hay un pendant grabándose. Esperá a que termine.');
        }
        working = true;
        try {
            return await fn();
        } finally {
            working = false;
        }
    };

    /** Actualizacion de un pendant registrado (la que ve el cliente). */
    const update = (portPath) =>
        runExclusive(async () => {
            if (context.jobRunning) {
                throw new Error('Hay un trabajo en curso: esperá a que termine para actualizar el pendant.');
            }
            const id = pendantAt(portPath);
            progress(portPath, 'descargando', 0);
            const pedido = await autenticar(portPath, id);
            const result = await portero({ accion: 'descargar', ...pedido });
            const archivos = decodeArchivos(result.archivos);
            const after = await grabar(portPath, archivos);
            const version = after.id?.version || '';
            if (after.tipo !== 'pendant' || compareVersions(version, result.version) !== 0) {
                throw new Error('El pendant se grabó pero no volvió a contestar. Desenchufalo y enchufalo de nuevo.');
            }
            log?.info(`Pendant ${id.mac} actualizado a ${version}`);
            return { version };
        });

    /** Taller: graba la ultima version en una pantalla (nueva o con firmware viejo). */
    const tallerGrabar = ({ path: portPath, placa, claveTaller }) =>
        runExclusive(async () => {
            if (!PLACAS[placa]) {
                throw new Error('Elegí la pantalla.');
            }
            progress(portPath, 'descargando', 0);
            const result = await portero({ accion: 'descargarTaller', placa, claveTaller });
            const archivos = decodeArchivos(result.archivos);
            const after = await grabar(portPath, archivos);
            if (after.tipo !== 'pendant') {
                throw new Error('Se grabó pero el pendant no contestó. Desenchufalo y enchufalo de nuevo.');
            }
            return { version: after.id.version, id: after.id };
        });

    /** Taller: registra el pendant y le graba su clave. */
    const tallerAlta = ({ path: portPath, claveTaller, cliente }) =>
        runExclusive(async () => {
            const first = await probe(portPath);
            if (first.tipo !== 'pendant') {
                throw new Error('No se reconoce un pendant CNC Cuyo en ese puerto. Primero grabale el firmware.');
            }
            const { id } = first;
            const alta = await portero({
                accion: 'alta',
                claveTaller,
                mac: id.mac,
                placa: id.placa,
                version: id.version,
                cliente: cliente || '',
            });
            const reply = await withPort(portPath, () =>
                pendantCommand(SerialPort, portPath, `setkey ${alta.clave}`),
            );
            if (!reply.ok) {
                throw new Error(`El pendant no guardó la clave (${reply.error || 'sin respuesta'}).`);
            }
            const after = await probe(portPath);
            if (after.tipo !== 'pendant' || !after.id.clave) {
                throw new Error('El pendant no quedó con la clave guardada.');
            }
            // Prueba completa: el portero tiene que reconocerlo
            const pedido = await autenticar(portPath, after.id);
            await portero({ accion: 'consultar', ...pedido });
            return { mac: id.mac, nuevo: Boolean(alta.nuevo) };
        });

    /** Revisa los puertos USB nuevos. */
    const poll = async () => {
        if (polling || working) {
            return;
        }
        polling = true;
        try {
            const list = await SerialPort.list();
            const present = new Set(list.map((p) => p.path));
            let changed = false;
            Array.from(ports.keys()).forEach((portPath) => {
                if (!present.has(portPath)) {
                    ports.delete(portPath);
                    setPendantPort(portPath, false);
                    changed = true;
                }
            });
            if (changed) {
                publish();
            }
            const machinePorts = new Set((context.machinePorts || []).map((p) => String(p).toUpperCase()));
            for (const info of list) {
                if (!candidatePort(info) || working) {
                    continue;
                }
                const portPath = info.path;
                const known = ports.get(portPath);
                const isMachine =
                    machinePorts.has(String(portPath).toUpperCase()) ||
                    String(context.connectedPort || '').toUpperCase() === String(portPath).toUpperCase();
                if (isMachine) {
                    if (!known) {
                        setInfo(portPath, { tipo: 'maquina' });
                    }
                    continue;
                }
                if (known && !(known.tipo === 'ocupado' && now() - known.checkedAt > BUSY_RETRY_MS)) {
                    continue;
                }
                setInfo(portPath, { tipo: 'revisando' });
                // eslint-disable-next-line no-await-in-loop
                const result = await probe(portPath);
                if (result.tipo === 'pendant') {
                    log?.info(`Pendant CNC Cuyo en ${portPath}: ${result.id.version} (${result.id.mac})`);
                    if (result.id.clave && configured()) {
                        // eslint-disable-next-line no-await-in-loop
                        await quietCheck(portPath);
                    }
                }
            }
        } catch (err) {
            log?.warn(`Revision de pendants: ${err.message || err}`);
        } finally {
            polling = false;
        }
    };

    const wrap = (fn) => async (_event, arg) => {
        try {
            return { ok: true, ...(await fn(arg)) };
        } catch (err) {
            return { ok: false, error: err.message || String(err) };
        }
    };

    const register = () => {
        ipcMain.handle('cncuyo:pendant-context', (_event, next) => {
            context = { ...context, ...(next || {}) };
            return true;
        });
        ipcMain.handle('cncuyo:pendant-list', () => ({ ports: snapshot(), configurado: configured() }));
        ipcMain.handle(
            'cncuyo:pendant-probe',
            wrap(async (portPath) => {
                if (working) {
                    throw new Error('Ya hay un pendant grabándose.');
                }
                return probe(portPath);
            }),
        );
        ipcMain.handle('cncuyo:pendant-check', wrap((portPath) => check(portPath)));
        ipcMain.handle('cncuyo:pendant-update', wrap((portPath) => update(portPath)));
        ipcMain.handle('cncuyo:pendant-taller-ports', async () => {
            // Todos los puertos USB-serie, tambien los de maquina, para elegir a mano
            const list = await SerialPort.list();
            return list.filter(candidatePort).map((info) => ({
                path: info.path,
                ...(ports.get(info.path) || { tipo: 'sin-revisar' }),
            }));
        });
        ipcMain.handle('cncuyo:pendant-taller-grabar', wrap((arg) => tallerGrabar(arg)));
        ipcMain.handle('cncuyo:pendant-taller-alta', wrap((arg) => tallerAlta(arg)));
    };

    const start = () => {
        setTimeout(() => {
            poll();
            timer = setInterval(poll, POLL_MS);
        }, FIRST_POLL_MS);
    };

    const stop = () => {
        if (timer) {
            clearInterval(timer);
        }
    };

    return { register, start, stop, poll, probe, check, update, tallerGrabar, tallerAlta, ports };
}
