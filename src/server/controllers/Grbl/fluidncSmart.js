/*
 * Funciones "Smart" para placas FluidNC (CNCuyo Control): Wi-Fi de la placa,
 * archivos de la tarjeta SD y copia de archivos por cable (XModem) o por Wi-Fi.
 *
 * Los comandos se mandan de a uno y se junta la respuesta de la placa hasta el
 * "ok" o el "error:". Mientras tanto se pausan las consultas automaticas de estado
 * para que sus respuestas no se mezclen.
 */
import { xmodemSend } from '../../lib/xmodem';
import { httpDownloadSpeed, httpUploadSD } from '../../lib/fluidncNet';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ERRORS = {
    3: 'La placa no reconoce el comando (actualizá FluidNC).',
    8: 'La máquina tiene que estar quieta, sin trabajo en curso.',
    60: 'No se encontró la tarjeta SD. Revisá que esté bien colocada.',
    61: 'No se pudo leer el archivo de la tarjeta.',
    62: 'No se pudo abrir la carpeta de la tarjeta.',
    63: 'No existe esa carpeta en la tarjeta.',
    64: 'El archivo está vacío.',
    65: 'No se encontró el archivo en la tarjeta.',
    66: 'No se pudo abrir el archivo de la tarjeta.',
    67: 'La tarjeta SD está ocupada. Probá de nuevo en un momento.',
    68: 'No se pudo borrar la carpeta.',
    69: 'No se pudo borrar el archivo.',
    81: 'Valor no válido.',
    82: 'No se pudo crear el archivo en la tarjeta.',
    160: 'Falló la copia del archivo.',
};

/** Texto en castellano para una respuesta "error:N" de FluidNC. */
export const errorText = (line = '') => {
    const match = String(line).match(/error:\s*(\d+)/i);
    if (!match) {
        return String(line);
    }
    return ERRORS[Number(match[1])] || `La placa respondió ${line.trim()}.`;
};

/** MACs de los pendants guardados, de la respuesta de $ESPNow/List. */
export const parsePendantList = (lines = []) => {
    const macs = [];
    lines.forEach((line) => {
        const match = String(line).match(/ESP-NOW:\s*\d+:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i);
        if (match) {
            macs.push(match[1].toLowerCase());
        }
    });
    return macs;
};

/** Por que no se pudo abrir la vinculacion del pendant, en castellano. */
export const pendantPairError = (error = '', text = '') => {
    if (/pairing is not available/i.test(text)) {
        return 'La placa no pudo prender la radio para vincular. Reiniciala y probá de nuevo.';
    }
    if (error === errorText('error:3') || /error:\s*(3|20)\b/i.test(error)) {
        return 'Esta placa no tiene vinculación de pendant: necesita FluidNC 4.1 o más nuevo, versión Wi-Fi.';
    }
    return error;
};

/**
 * Deshace el formato de linea de FluidNC: las lineas que empiezan con "[" llevan
 * un "]" agregado al final, y algunas versiones envuelven el JSON en "[JSON:...]".
 */
const unwrapLine = (line) => {
    const text = String(line).replace(/\r$/, '');
    const tagged = text.match(/^\[(?:MSG:)?JSON:(.*)\]$/);
    if (tagged) {
        return tagged[1];
    }
    if (text.startsWith('[') && text.endsWith(']')) {
        return text.slice(0, -1);
    }
    return text;
};

/** Redes de la respuesta de $WiFi/ListAPs, de mejor a peor señal. */
export const parseApList = (lines = []) => {
    const text = lines
        .filter((line) => !/^\[MSG:(?!JSON:)/.test(line))
        .map(unwrapLine)
        .join('');
    const pattern =
        /"SSID"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"SIGNAL"\s*:\s*"?(-?\d+)"?\s*,\s*"IS_PROTECTED"\s*:\s*"?(\w+)"?/g;
    const bySsid = new Map();
    let match = pattern.exec(text);
    while (match) {
        let ssid = match[1];
        try {
            ssid = JSON.parse(`"${match[1]}"`);
        } catch (e) {
            // se deja como vino
        }
        const signal = Number(match[2]);
        const secure = match[3] === '1' || match[3] === 'true';
        if (ssid && (!bySsid.has(ssid) || bySsid.get(ssid).signal < signal)) {
            bySsid.set(ssid, { ssid, signal, secure });
        }
        match = pattern.exec(text);
    }
    return [...bySsid.values()].sort((a, b) => b.signal - a.signal);
};

const HIDDEN = /^(\.|system volume information$)/i;

/** Archivos de la respuesta de $SD/List (con sus carpetas) y el espacio de la tarjeta. */
export const parseSdList = (lines = []) => {
    const files = [];
    const dirStack = [];
    const hiddenDepth = { value: -1 };
    let space = null;

    lines.forEach((raw) => {
        const line = String(raw).replace(/\r$/, '');
        const dir = line.match(/^\[DIR:( *)(.+?)\]?$/);
        if (dir) {
            const depth = dir[1].length;
            dirStack.length = depth;
            dirStack[depth] = dir[2];
            if (hiddenDepth.value >= 0 && depth <= hiddenDepth.value) {
                hiddenDepth.value = -1;
            }
            if (hiddenDepth.value < 0 && HIDDEN.test(dir[2])) {
                hiddenDepth.value = depth;
            }
            return;
        }
        const file = line.match(/^\[FILE: ?( *)(.+?)\|SIZE:\s*(\d+)\]?$/);
        if (file) {
            let depth = file[1].length;
            let name = file[2];
            let path;
            if (name.startsWith('/')) {
                // Versiones viejas: ruta completa
                path = name.replace(/^\/sd(?=\/)/i, '');
                name = path.split('/').pop();
                depth = path.split('/').length - 2;
            } else {
                if (hiddenDepth.value >= 0 && depth <= hiddenDepth.value) {
                    hiddenDepth.value = -1;
                }
                path = `/${[...dirStack.slice(0, depth), name].join('/')}`;
            }
            if (hiddenDepth.value >= 0 || HIDDEN.test(name)) {
                return;
            }
            files.push({ name, path, size: Number(file[3]), depth });
            return;
        }
        const summary = line.match(/^\[(\S+) Free:\s*(.+?) Used:\s*(.+?) Total:\s*(.+?)\]?$/);
        if (summary) {
            space = { free: summary[2], used: summary[3], total: summary[4] };
        }
    });
    return { files, space };
};

/** Datos de red y version que informa la placa en sus mensajes. */
export const parseBoardLine = (line = '') => {
    const text = String(line);
    const info = {};
    const version = text.match(/FluidNC\s+(v[\w.\-+]+)/i);
    if (version) {
        info.version = version[1];
    }
    const station = text.match(
        /Mode=(STA|AP):SSID=(.*?):(?:Status=([^:]*):)?IP=([\d.]+)/,
    );
    if (station) {
        info.mode = station[1];
        info.ssid = station[2];
        info.ip = station[4];
        info.connected = station[1] === 'AP' ? true : /^connected$/i.test(station[3] || '');
        info.connecting = false;
    }
    const connected = text.match(/Connected - IP is ([\d.]+)/i);
    if (connected) {
        info.mode = 'STA';
        info.ip = connected[1];
        info.connected = true;
        info.connecting = false;
        info.staError = '';
    }
    // Mensajes del arranque de la placa (FluidNC v3 y v4)
    const connecting = text.match(/Connecting to STA SSID:\s*(.+?)\]?\s*$/i);
    if (connecting) {
        info.mode = 'STA';
        info.ssid = connecting[1];
        info.ip = '';
        info.connected = false;
        info.connecting = true;
        info.staError = '';
    }
    if (/\bNo SSID\b/i.test(text)) {
        info.connecting = false;
        info.staError = 'notfound';
    }
    if (/Connection failed/i.test(text)) {
        info.connecting = false;
        info.staError = 'failed';
    }
    if (/STA SSID is not set/i.test(text)) {
        info.connecting = false;
        info.staError = 'unset';
    }
    const ap = text.match(/AP SSID (\S+) IP ([\d.]+)/i);
    if (ap) {
        info.mode = 'AP';
        info.ssid = ap[1];
        info.ip = ap[2];
        info.connected = true;
        info.connecting = false;
    }
    if (/No Wifi|WiFi Off|WiFi is disabled/i.test(text)) {
        info.mode = 'OFF';
        info.connected = false;
        info.ip = '';
    }
    const machine = text.match(/\[MSG:Machine:\s*(.+?)\]?$/);
    if (machine) {
        info.machine = machine[1];
    }
    return Object.keys(info).length ? info : null;
};

/**
 * Logica Smart de una conexion. `host` es el controlador Grbl, que da acceso a la
 * conexion (write, emit, pausar consultas, puerto en bruto).
 */
/**
 * Esperas de la fresadora en la configuracion de FluidNC ($CD): cada seccion de
 * husillo (Relay, PWM, 10V, Laser...) puede tener spinup_ms y spindown_ms. Mientras
 * espera, la placa no hace nada mas.
 */
export const parseSpindleDelays = (lines = []) => {
    const spindles = [];
    let section = null;
    lines.forEach((raw) => {
        const line = String(raw).replace(/\r$/, '');
        const top = line.match(/^([A-Za-z0-9_]+):\s*$/);
        if (top) {
            section = { name: top[1], spinup: 0, spindown: 0, found: false };
            spindles.push(section);
            return;
        }
        if (/^\S/.test(line)) {
            section = null;
            return;
        }
        const item = line.match(/^ {2}(spinup_ms|spindown_ms):\s*(\d+)/);
        if (section && item) {
            section.found = true;
            section[item[1] === 'spinup_ms' ? 'spinup' : 'spindown'] = Number(item[2]);
        }
    });
    return spindles
        .filter((sp) => sp.found)
        .map(({ name, spinup, spindown }) => ({ name, spinup, spindown }));
};

/**
 * Motivo por el que la placa no entro a la red, a partir de su registro de
 * arranque ($SS). Devuelve { ssid, reason, lines } con las lineas del Wi-Fi.
 */
export const parseWifiFailure = (lines = []) => {
    const wifi = lines
        .map((line) => String(line).replace(/\r$/, '').replace(/^\[MSG:(?:INFO|ERR|WARN|DBG)?:?\s*/i, '').replace(/\]$/, ''))
        .filter((line) =>
            /STA|SSID|Connect|authentication|Disconnected|No Net|DHCP|Hostname|WiFi|AP started|minimum security|client failed/i.test(
                line,
            ),
        );
    // Solo el ultimo intento (desde el ultimo "Connecting to STA SSID")
    let start = 0;
    wifi.forEach((line, i) => {
        if (/Connecting to STA SSID/i.test(line)) {
            start = i;
        }
    });
    const attempt = wifi.slice(start);
    const ssidLine = attempt.find((line) => /Connecting to STA SSID/i.test(line));
    const ssid = ssidLine ? ssidLine.replace(/.*Connecting to STA SSID:\s*/i, '').trim() : '';
    const has = (re) => attempt.some((line) => re.test(line));
    let reason = '';
    if (has(/Connected - IP is/i)) {
        reason = '';
    } else if (has(/minimum security/i)) {
        reason = 'security';
    } else if (has(/Bad authentication/i)) {
        reason = 'auth';
    } else if (has(/\bNo SSID\b/i)) {
        reason = 'notfound';
    } else if (has(/Connection failed/i)) {
        reason = 'failed';
    } else if (has(/\bNo Net\b|\bDisconnected\b|waiting for DHCP/i)) {
        reason = 'timeout';
    } else if (has(/STA SSID is not set/i)) {
        reason = 'unset';
    } else if (has(/client failed/i)) {
        reason = 'start';
    } else if (ssid) {
        reason = 'timeout';
    }
    return { ssid, reason, lines: attempt.slice(0, 14) };
};

/** Valor de una consulta de ajuste de FluidNC ("$AP/SSID=CNC-Cuyo-AB12"). */
export const parseSettingValue = (lines = [], name = '') => {
    const key = String(name).replace(/^\$/, '').toLowerCase();
    for (const raw of lines) {
        const line = String(raw).replace(/\r$/, '').trim();
        const match = line.match(/^\$?([^=\s]+)\s*=\s*(.*)$/);
        if (match && match[1].toLowerCase() === key) {
            return match[2].trim();
        }
    }
    return '';
};

/** Mediana, minimo y maximo de una lista de tiempos (ms). */
export const summarizeTimes = (times = []) => {
    if (times.length === 0) {
        return null;
    }
    const sorted = [...times].sort((a, b) => a - b);
    return {
        median: sorted[sorted.length >> 1],
        min: sorted[0],
        max: sorted[sorted.length - 1],
    };
};

export class FluidNCSmart {
    host = null;

    capture = null;

    queue = Promise.resolve();

    busy = false;

    info = {
        detected: false,
        version: '',
        machine: '',
        mode: '',
        ssid: '',
        ip: '',
        connected: false,
        connecting: false,
        staError: '',
        via: 'usb',
    };

    infoTimer = null;

    statusWaiter = null;

    speedTesting = false;

    lateStatus = 0;

    restartTimer = null;

    constructor(host) {
        this.host = host;
    }

    destroy() {
        if (this.infoTimer) {
            clearTimeout(this.infoTimer);
        }
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
        }
        if (this.capture) {
            this.capture.finish('La conexión se cerró.');
        }
        this.host = null;
    }

    // --- Lectura de lineas -------------------------------------------------

    /** Se llama con cada linea que llega de la placa, antes de procesarla. */
    onLine(line) {
        // Medicion de velocidad: la respuesta de estado (<...>) cierra la espera
        if (this.speedTesting && String(line).trim().startsWith('<') && this.lateStatus > 0) {
            // Respuesta tardia de una consulta que ya se dio por perdida: no es de esta
            this.lateStatus--;
        } else if (this.statusWaiter && String(line).trim().startsWith('<')) {
            const waiter = this.statusWaiter;
            this.statusWaiter = null;
            waiter();
        }
        // Lo que devuelve una consulta interna (registro de arranque, configuracion)
        // es historia: no cambia el estado actual
        const data = this.capture?.quiet ? null : parseBoardLine(line);
        if (data) {
            const before = JSON.stringify(this.info);
            Object.assign(this.info, data);
            if (this.info.detected && before !== JSON.stringify(this.info)) {
                this.emitInfoSoon();
            }
        }
        if (/ESP-NOW:/i.test(line)) {
            this.onPendantLine(line);
        }
        if (this.capture) {
            this.collect(line);
        }
    }

    collect(raw) {
        const line = String(raw).replace(/\r$/, '');
        const text = line.trim();
        if (!text || text.startsWith('<') || text.startsWith('[GC:')) {
            return;
        }
        if (text === 'ok') {
            // El "ok" de una consulta $G en curso no es el nuestro
            if (this.host && this.host.isParserStateReply()) {
                return;
            }
            // Este "ok" es de la consulta: no confirma ninguna orden manual
            if (this.host) {
                this.host.smartConsumedOk = this.capture.quiet ? 'quiet' : 'loud';
            }
            this.capture.finish(null);
            return;
        }
        if (/^error:/i.test(text)) {
            if (this.host) {
                this.host.smartConsumedError = this.capture.quiet ? 'quiet' : 'loud';
            }
            this.capture.finish(errorText(text));
            return;
        }
        this.capture.lines.push(line);
    }

    /** Se llama al detectar FluidNC en la conexion. */
    detected() {
        if (this.info.detected) {
            return;
        }
        this.info.detected = true;
        this.info.via = this.host.isNetwork() ? 'wifi' : 'usb';
        if (this.info.via === 'wifi') {
            this.info.ip = this.host.getAddress();
            this.info.connected = true;
        }
        this.emitInfoSoon();
        // Los datos de Wi-Fi llegan con $I; si no vinieron, se piden
        setTimeout(() => {
            if (this.host && (!this.info.mode || !this.info.version)) {
                this.refreshInfo();
            }
        }, 2500);
        // Esperas de la fresadora configuradas en la placa
        setTimeout(() => this.checkSpindleDelay(), 5000);
    }

    emitInfoSoon() {
        if (this.infoTimer) {
            clearTimeout(this.infoTimer);
        }
        this.infoTimer = setTimeout(() => {
            this.infoTimer = null;
            this.emitInfo();
        }, 150);
    }

    emitInfo() {
        if (this.host) {
            this.host.emit('fluidnc:info', { ...this.info, busy: this.busy });
        }
    }

    setBusy(busy) {
        this.busy = busy;
        this.emitInfo();
    }

    // --- Comandos ------------------------------------------------------------

    run(task) {
        const result = this.queue.then(task, task);
        this.queue = result.catch(() => {});
        return result;
    }

    async waitFeederIdle(maxMs = 5000) {
        const start = Date.now();
        while (this.host && this.host.isFeederBusy() && Date.now() - start < maxMs) {
            // eslint-disable-next-line no-await-in-loop
            await sleep(100);
        }
    }

    /** Manda un comando y junta la respuesta hasta el ok. */
    async exec(command, { timeout = 8000, echo, quiet = false } = {}) {
        if (!this.host || !this.host.isOpen()) {
            return { lines: [], error: 'La máquina no está conectada.' };
        }
        await this.waitFeederIdle();
        this.host.setQueriesPaused(true);
        try {
            return await new Promise((resolve) => {
                const capture = {
                    quiet,
                    lines: [],
                    finish: (error) => {
                        clearTimeout(timer);
                        if (this.capture === capture) {
                            this.capture = null;
                        }
                        resolve({ lines: capture.lines, error });
                    },
                };
                const timer = setTimeout(
                    () => capture.finish('La placa no respondió a tiempo.'),
                    timeout,
                );
                this.capture = capture;
                this.host.writeLine(command, quiet ? false : echo === undefined ? command : echo);
            });
        } finally {
            if (this.host) {
                this.host.setQueriesPaused(false);
            }
        }
    }

    query(command, options) {
        return this.run(() => this.exec(command, options));
    }

    ensureIdle(event, extra = {}) {
        if (!this.host || !this.host.isOpen()) {
            this.host?.emit(event, { ...extra, error: 'La máquina no está conectada.' });
            return false;
        }
        if (!this.host.isIdle()) {
            this.host.emit(event, {
                ...extra,
                error: 'Esperá a que la máquina termine el trabajo.',
            });
            return false;
        }
        return true;
    }

    /**
     * La placa se reinicio (saludo de arranque). Cuando saluda ya termino de
     * conectarse al Wi-Fi, asi que se vuelve a leer su estado.
     */
    onRestart() {
        if (!this.info.detected) {
            return;
        }
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
        }
        this.restartTimer = setTimeout(() => {
            this.restartTimer = null;
            if (this.host && this.host.isOpen()) {
                this.refreshInfo();
            }
        }, 1500);
    }

    async refreshInfo() {
        await this.query('$I');
        // No esta en la red elegida: se lee el registro de arranque para saber por que
        const offline = this.info.mode === 'AP' || (this.info.mode === 'STA' && !this.info.connected && !this.info.connecting);
        if (offline && this.info.via !== 'wifi') {
            const { lines, error } = await this.query('$SS', { timeout: 8000, quiet: true });
            if (!error) {
                const failure = parseWifiFailure(lines);
                if (failure.ssid) {
                    this.info.staSsid = failure.ssid;
                    this.info.staError = failure.reason;
                    this.info.wifiLog = failure.lines;
                }
            }
        } else if (this.info.mode === 'STA' && this.info.connected) {
            this.info.staError = '';
            this.info.wifiLog = [];
        }
        this.emitInfo();
    }

    async wifiScan() {
        if (!this.ensureIdle('fluidnc:wifiScan', { networks: [] })) {
            return;
        }
        this.setBusy(true);
        const { lines, error } = await this.query('$WiFi/ListAPs', { timeout: 20000 });
        this.setBusy(false);
        const networks = parseApList(lines);
        this.host?.emit('fluidnc:wifiScan', {
            networks,
            error: error || (networks.length === 0 ? 'No se encontraron redes Wi-Fi.' : null),
        });
    }

    async wifiConnect(ssid, password = '') {
        if (!this.ensureIdle('fluidnc:wifiConnect', { ssid })) {
            return;
        }
        this.setBusy(true);
        const steps = [
            [`$Sta/SSID=${ssid}`],
            password
                ? [`$Sta/Password=${password}`, '$Sta/Password=********']
                : null,
            ['$Sta/IPMode=DHCP'],
            // Si no puede conectarse a la red, la placa arma su propia red "FluidNC"
            ['$WiFi/Mode=STA>AP'],
        ].filter(Boolean);
        for (const [command, echo] of steps) {
            // eslint-disable-next-line no-await-in-loop
            const { error } = await this.query(command, { echo });
            if (error) {
                this.setBusy(false);
                this.host?.emit('fluidnc:wifiConnect', { ssid, error });
                return;
            }
        }
        this.host?.emit('fluidnc:wifiConnect', { ssid, restarting: true });
        this.info = { ...this.info, mode: 'STA', ip: '', connected: false, connecting: true, staError: '', ssid };
        this.emitInfo();
        this.setBusy(false);
        // Reinicia la placa para que use la red nueva
        this.host?.writeLine('$Bye', '$Bye');
        // Si no llega el saludo de arranque, se pregunta igual el estado
        setTimeout(() => {
            if (this.host && this.host.isOpen() && !(this.info.mode === 'STA' && this.info.connected)) {
                this.refreshInfo();
            }
        }, 30000);
    }

    // --- Red propia de la placa (modo punto de acceso) ------------------------------

    /** Lee un ajuste de la placa ($AP/SSID, $Sta/SSID...). */
    async readSetting(name) {
        const { lines, error } = await this.query(`$${name}`, { timeout: 5000, quiet: true });
        return error ? '' : parseSettingValue(lines, name);
    }

    /**
     * Pasa la placa a su red propia (CNC-Cuyo-XXXX) y la reinicia. La PC despues
     * se conecta a esa red (lo hace la pantalla). Avisa el nombre, la IP y la red
     * del taller guardada, para poder volver.
     */
    async useOwnNetwork() {
        const event = 'fluidnc:ownNetwork';
        if (!this.ensureIdle(event)) {
            return;
        }
        this.setBusy(true);
        try {
            const ssid = (await this.readSetting('AP/SSID')) || this.info.ssid || 'CNC-Cuyo';
            const ip = (await this.readSetting('AP/IP')) || '192.168.0.1';
            const staSsid = await this.readSetting('Sta/SSID');
            const { error } = await this.query('$WiFi/Mode=AP');
            if (error) {
                this.host?.emit(event, { error });
                return;
            }
            this.host?.emit(event, { ssid, ip, staSsid, restarting: true });
        } finally {
            this.setBusy(false);
        }
        this.host?.writeLine('$Bye', '$Bye');
    }

    /** Vuelve la placa al Wi-Fi del taller (con su red propia si no puede entrar) y la reinicia. */
    async useShopNetwork() {
        const event = 'fluidnc:shopNetwork';
        if (!this.ensureIdle(event)) {
            return;
        }
        this.setBusy(true);
        let staSsid = '';
        try {
            staSsid = await this.readSetting('Sta/SSID');
            if (!staSsid) {
                this.host?.emit(event, {
                    error: 'La placa no tiene guardado ningún Wi-Fi del taller. Elegilo primero en "Wi-Fi de la placa".',
                });
                return;
            }
            const { error } = await this.query('$WiFi/Mode=STA>AP');
            if (error) {
                this.host?.emit(event, { error });
                return;
            }
            this.host?.emit(event, { staSsid, restarting: true });
        } finally {
            this.setBusy(false);
        }
        this.host?.writeLine('$Bye', '$Bye');
    }

    /** Apaga el ahorro de energia del Wi-Fi de la placa (responde mas rapido) y la reinicia. */
    async wifiPowerSaveOff() {
        const event = 'fluidnc:speed';
        if (!this.ensureIdle(event, { state: 'done' })) {
            return;
        }
        const { error } = await this.query('$WiFi/PsMode=None');
        if (error) {
            this.host?.emit(event, { state: 'done', error });
            return;
        }
        this.host?.emit('fluidnc:psModeFixed', {});
        this.host?.writeLine('$Bye', '$Bye');
    }

    // --- Medir la velocidad de la conexion ----------------------------------------

    /** Tiempo de ida y vuelta de una consulta de estado (?), en ms. */
    pingOnce(timeoutMs = 2000) {
        return new Promise((resolve) => {
            if (!this.host || !this.host.isOpen()) {
                resolve(null);
                return;
            }
            const start = process.hrtime.bigint();
            const timer = setTimeout(() => {
                this.statusWaiter = null;
                this.lateStatus++;
                resolve(null);
            }, timeoutMs);
            this.statusWaiter = () => {
                clearTimeout(timer);
                resolve(Number(process.hrtime.bigint() - start) / 1e6);
            };
            this.host.writeRealtime('?');
        });
    }

    /**
     * Mide el tiempo de respuesta (12 consultas de estado, como la interfaz web de la
     * placa) y, si la placa esta en una red, la velocidad de descarga de su servidor web.
     */
    async speedTest() {
        const event = 'fluidnc:speed';
        if (!this.ensureIdle(event)) {
            return;
        }
        const via = this.host.isNetwork() ? 'wifi' : 'usb';
        const ip = via === 'wifi' ? this.host.getAddress() : this.info.connected && this.info.ip;
        const base = { via, ip: ip || '', mode: this.info.mode || '', ssid: this.info.ssid || '' };
        this.host.emit(event, { ...base, state: 'latency' });

        const times = [];
        let lost = 0;
        await this.run(async () => {
            await this.waitFeederIdle();
            this.host?.setQueriesPaused(true);
            this.speedTesting = true;
            this.lateStatus = 0;
            try {
                // Que llegue la respuesta de la ultima consulta automatica
                await sleep(400);
                let lostInARow = 0;
                for (let i = 0; i < 12; i++) {
                    // eslint-disable-next-line no-await-in-loop
                    const ms = await this.pingOnce();
                    if (ms === null) {
                        lost++;
                        lostInARow++;
                        // No contesta: no tiene sentido esperar 12 veces
                        if (lostInARow >= 3) {
                            break;
                        }
                    } else {
                        lostInARow = 0;
                        times.push(ms);
                    }
                    // eslint-disable-next-line no-await-in-loop
                    await sleep(80);
                }
            } finally {
                this.statusWaiter = null;
                this.speedTesting = false;
                this.lateStatus = 0;
                this.host?.setQueriesPaused(false);
            }
        });
        const latency = summarizeTimes(times);
        if (!latency) {
            this.host?.emit(event, { ...base, state: 'done', error: 'La placa no respondió a las consultas.' });
            return;
        }
        latency.lost = lost;

        // Ahorro de energia del Wi-Fi de la placa: con "Min" o "Max" responde mucho mas lento
        let psMode = '';
        if (via === 'wifi' || this.info.mode) {
            psMode = await this.readSetting('WiFi/PsMode');
        }
        latency.psMode = psMode;

        let download = null;
        if (ip) {
            this.host?.emit(event, { ...base, state: 'download', latency });
            download = await httpDownloadSpeed(ip);
        }
        this.host?.emit(event, { ...base, state: 'done', latency, download });
    }

    // --- Pendant inalambrico (ESP-NOW) ------------------------------------------

    /**
     * Abre la ventana de vinculacion de la placa ($ESPNow/Pair, forma corta $EP):
     * durante 60 segundos acepta un pendant nuevo que este buscando maquina.
     */
    async pendantPair() {
        const event = 'fluidnc:pendant';
        if (!this.ensureIdle(event)) {
            return;
        }
        const { lines, error } = await this.query('$ESPNow/Pair', { timeout: 8000 });
        const text = lines.join('\n');
        if (error) {
            this.host?.emit(event, { error: pendantPairError(error, text) });
            return;
        }
        const seconds = Number((text.match(/pairing enabled for (\d+)/i) || [])[1]) || 60;
        this.host?.emit(event, { pairing: true, seconds });
    }

    async pendantCancel() {
        const { error } = await this.query('$ESPNow/Cancel', { timeout: 5000 });
        this.host?.emit('fluidnc:pendant', { pairing: false, cancelled: !error, error: error || undefined });
    }

    /** Pendants que la placa tiene guardados ($ESPNow/List). */
    async pendantList() {
        if (!this.host || !this.host.isOpen() || !this.host.isIdle()) {
            return;
        }
        const { lines, error } = await this.query('$ESPNow/List', { timeout: 5000, quiet: true });
        // Sin ESP-NOW (placa sin Wi-Fi o FluidNC viejo) no se muestra nada
        this.host?.emit('fluidnc:pendant', { list: error ? null : parsePendantList(lines) });
    }

    /** Avisos que la placa manda sola mientras la ventana de vinculacion esta abierta. */
    onPendantLine(line) {
        const text = String(line);
        const paired = text.match(/ESP-NOW: paired peripheral ([0-9a-f:]{17})/i);
        if (paired) {
            this.host?.emit('fluidnc:pendant', { pairing: false, paired: paired[1] });
            setTimeout(() => this.pendantList(), 500);
            return;
        }
        const connected = text.match(/ESP-NOW: peripheral (connected|disconnected) ([0-9a-f:]{17})/i);
        if (connected) {
            this.host?.emit('fluidnc:pendant', {
                link: { mac: connected[2], connected: /^connected$/i.test(connected[1]) },
            });
        }
    }

    /** Lee la configuracion y avisa si la fresadora tiene esperas de mas de medio segundo. */
    async checkSpindleDelay() {
        if (!this.host || !this.host.isOpen() || !this.host.isIdle()) {
            return [];
        }
        const { lines, error } = await this.query('$CD', { timeout: 10000, quiet: true });
        if (error) {
            return [];
        }
        const spindles = parseSpindleDelays(lines).filter(
            (sp) => sp.spinup >= 500 || sp.spindown >= 500,
        );
        if (spindles.length > 0) {
            this.host?.emit('fluidnc:spindleDelay', { spindles });
        }
        return spindles;
    }

    /**
     * Saca las esperas de la placa y las guarda en su configuracion. El programa
     * pasa a esperar solo al encender la fresadora dentro de un trabajo.
     */
    async fixSpindleDelay() {
        const event = 'fluidnc:spindleDelayFixed';
        if (!this.ensureIdle(event)) {
            return;
        }
        this.setBusy(true);
        try {
            const before = await this.query('$CD', { timeout: 10000, quiet: true });
            const spindles = parseSpindleDelays(before.lines).filter(
                (sp) => sp.spinup > 0 || sp.spindown > 0,
            );
            if (before.error || spindles.length === 0) {
                this.host?.emit(event, { error: before.error || null, spinup: 0, changed: false });
                return;
            }
            for (const sp of spindles) {
                for (const item of ['spinup_ms', 'spindown_ms']) {
                    // eslint-disable-next-line no-await-in-loop
                    const { error } = await this.query(`$/${sp.name}/${item}=0`);
                    if (error) {
                        this.host?.emit(event, { error });
                        return;
                    }
                }
            }
            const file = this.host.getConfigFile();
            const saved = await this.query(`$CD=${file}`, { timeout: 15000 });
            if (saved.error) {
                this.host?.emit(event, { error: saved.error });
                return;
            }
            const after = await this.query('$CD', { timeout: 10000, quiet: true });
            const still = parseSpindleDelays(after.lines).filter((sp) => sp.spinup > 0 || sp.spindown > 0);
            if (still.length > 0) {
                this.host?.emit(event, { error: 'La placa no aceptó el cambio. Probá de nuevo o reiniciala.' });
                return;
            }
            this.host?.emit(event, {
                changed: true,
                spinup: Math.max(...spindles.map((sp) => sp.spinup)),
                spindown: Math.max(...spindles.map((sp) => sp.spindown)),
                file,
            });
        } finally {
            this.setBusy(false);
        }
    }

    async sdList() {
        if (!this.ensureIdle('fluidnc:sdList', { files: [] })) {
            return;
        }
        const { lines, error } = await this.query('$SD/List', { timeout: 20000 });
        const { files, space } = parseSdList(lines);
        this.host?.emit('fluidnc:sdList', { files, space, error });
    }

    async sdDelete(path) {
        if (!this.ensureIdle('fluidnc:sdList', { files: [] })) {
            return;
        }
        const { error } = await this.query(`$SD/Delete=${path}`);
        if (error) {
            this.host?.emit('fluidnc:sdError', { error });
        }
        await this.sdList();
    }

    async sdShow(path) {
        const name = String(path).split('/').pop();
        if (!this.ensureIdle('fluidnc:sdFile', { path, name })) {
            return;
        }
        this.setBusy(true);
        const { lines, error } = await this.query(`$SD/Show=${path}`, {
            timeout: 300000,
            echo: `$SD/Show=${path}`,
        });
        this.setBusy(false);
        const content = lines.filter((line) => !/^\[MSG:/.test(line)).join('\n');
        this.host?.emit('fluidnc:sdFile', { path, name, content, error });
    }

    /** Copia archivos a la tarjeta: por Wi-Fi si se puede, si no por cable. */
    async sdUpload(files = []) {
        if (!this.ensureIdle('fluidnc:upload', { state: 'error' })) {
            return;
        }
        this.setBusy(true);
        const count = files.length;
        for (let index = 0; index < count; index++) {
            const file = files[index];
            const name = String(file.name || 'archivo.nc')
                .replace(/[\\/:*?"<>|]+/g, '_')
                .trim();
            const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data || '');
            const key = file.key || `${index}-${name}`;
            const report = (payload) =>
                this.host?.emit('fluidnc:upload', { key, name, index, count, ...payload });

            // eslint-disable-next-line no-await-in-loop
            const result = await this.run(() => this.uploadOne(name, data, report));
            if (result.error) {
                report({ state: 'error', error: result.error, method: result.method });
            } else {
                report({ state: 'done', progress: 100, method: result.method });
            }
        }
        this.setBusy(false);
        await this.sdList();
    }

    async uploadOne(name, data, report) {
        const wifiIp = this.host.isNetwork()
            ? this.host.getAddress()
            : this.info.mode === 'STA' && this.info.connected && this.info.ip;

        if (wifiIp) {
            report({ state: 'progress', progress: 0, method: 'wifi' });
            try {
                await httpUploadSD(wifiIp, name, data, (progress) =>
                    report({ state: 'progress', progress, method: 'wifi' }),
                );
                return { method: 'wifi' };
            } catch (err) {
                if (this.host.isNetwork()) {
                    return { method: 'wifi', error: err.message || String(err) };
                }
                // Por cable queda la copia por XModem
            }
        }

        report({ state: 'progress', progress: 0, method: 'usb' });
        const stream = this.host.getStream();
        if (!stream) {
            return { method: 'usb', error: 'La máquina no está conectada.' };
        }
        await this.waitFeederIdle();
        this.host.setQueriesPaused(true);
        this.host.setTransferring(true);
        await sleep(400);
        try {
            await xmodemSend(stream, data, {
                command: `$Xmodem/Receive=/sd/${name}\n`,
                onProgress: (progress) => report({ state: 'progress', progress, method: 'usb' }),
            });
            return { method: 'usb' };
        } catch (err) {
            return { method: 'usb', error: err.message || String(err) };
        } finally {
            if (this.host) {
                this.host.restoreListeners();
                this.host.setTransferring(false);
                this.host.setQueriesPaused(false);
            }
            // FluidNC contesta "ok" al terminar; se le da un momento
            await sleep(600);
        }
    }
}
