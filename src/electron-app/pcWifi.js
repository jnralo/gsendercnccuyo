/*
 * CNCuyo Control: Wi-Fi de la PC (solo Windows, con netsh).
 *
 * Sirve para el boton "Conectar directo a la máquina": la PC se pasa a la red
 * propia que arma la placa (CNC-Cuyo-XXXX, o "FluidNC" en placas viejas) y
 * despues vuelve a la red en la que estaba.
 *
 * netsh contesta en el idioma de Windows, asi que solo se leen claves que no se
 * traducen (SSID) o se buscan las dos formas (Name/Nombre, Profile/Perfil).
 * Desde Windows 11 24H2 netsh puede pedir que la ubicacion este activada para
 * mostrar redes: en ese caso se avisa y se puede seguir escribiendo el nombre.
 */
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/** Redes propias de las placas: CNC-Cuyo-XXXX (firmware CNC Cuyo) o FluidNC (original). */
export const BOARD_SSID = /^(CNC-Cuyo(-[0-9A-F]{4})?|FluidNC)$/i;

const run = (args, timeoutMs = 15000) =>
    new Promise((resolve) => {
        execFile(
            'netsh',
            args,
            { windowsHide: true, timeout: timeoutMs, encoding: 'latin1', maxBuffer: 1024 * 1024 },
            (error, stdout = '', stderr = '') => {
                resolve({ ok: !error, text: `${stdout}\n${stderr}`.trim() });
            },
        );
    });

/** netsh se nego por la ubicacion de Windows (Windows 11 24H2 en adelante). */
export const isLocationError = (text = '') =>
    /location|ubicaci/i.test(text) && /(permission|permiso|privacy|privacidad|ms-settings)/i.test(text);

/** Interfaces Wi-Fi de "netsh wlan show interfaces". */
export const parseInterfaces = (text = '') => {
    const list = [];
    let current = null;
    String(text)
        .split(/\r?\n/)
        .forEach((raw) => {
            const match = raw.match(/^\s*([^:]+?)\s*:\s?(.*)$/);
            if (!match) {
                return;
            }
            const key = match[1].trim();
            const value = match[2].trim();
            if (/^(Name|Nombre)$/i.test(key)) {
                current = { name: value, ssid: '', profile: '', connected: false };
                list.push(current);
                return;
            }
            if (!current) {
                return;
            }
            if (key === 'SSID') {
                current.ssid = value;
                current.connected = Boolean(value);
            } else if (/^(Profile|Perfil)$/i.test(key)) {
                current.profile = value;
            }
        });
    return list;
};

/** Redes visibles de "netsh wlan show networks mode=bssid", de mejor a peor señal. */
export const parseNetworks = (text = '') => {
    const bySsid = new Map();
    let current = null;
    String(text)
        .split(/\r?\n/)
        .forEach((raw) => {
            const ssid = raw.match(/^\s*SSID\s+\d+\s*:\s?(.*)$/);
            if (ssid) {
                current = { ssid: ssid[1].trim(), signal: 0 };
                if (current.ssid && !bySsid.has(current.ssid)) {
                    bySsid.set(current.ssid, current);
                }
                return;
            }
            const signal = raw.match(/:\s*(\d{1,3})\s*%/);
            if (current && signal) {
                const value = Number(signal[1]);
                const saved = bySsid.get(current.ssid);
                if (saved && value > saved.signal) {
                    saved.signal = value;
                }
            }
        });
    return [...bySsid.values()].sort((a, b) => b.signal - a.signal);
};

const xmlEscape = (value) =>
    String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

/**
 * Perfil de Windows para la red de la placa (WPA2 personal). En modo "manual"
 * para que Windows no se pase solo a esa red otro dia.
 */
export const profileXml = (ssid, password = '') => {
    const name = xmlEscape(ssid);
    const security = password
        ? '<authEncryption><authentication>WPA2PSK</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption>' +
          `<sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>${xmlEscape(password)}</keyMaterial></sharedKey>`
        : '<authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption>';
    return (
        '<?xml version="1.0"?>\n' +
        '<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">' +
        `<name>${name}</name>` +
        `<SSIDConfig><SSID><name>${name}</name></SSID></SSIDConfig>` +
        '<connectionType>ESS</connectionType><connectionMode>manual</connectionMode>' +
        `<MSM><security>${security}</security></MSM>` +
        '</WLANProfile>'
    );
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Red en la que estaba la PC antes de pasarse a la de la placa
let previous = null;

/** Estado del Wi-Fi de la PC. */
export async function status() {
    if (process.platform !== 'win32') {
        return { supported: false };
    }
    const result = await run(['wlan', 'show', 'interfaces']);
    if (isLocationError(result.text)) {
        return { supported: true, location: true, previous };
    }
    const interfaces = parseInterfaces(result.text);
    if (interfaces.length === 0) {
        return { supported: true, noWifi: true, previous };
    }
    const main = interfaces.find((i) => i.connected) || interfaces[0];
    return {
        supported: true,
        iface: main.name,
        ssid: main.ssid,
        profile: main.profile,
        onBoard: BOARD_SSID.test(main.ssid),
        previous,
    };
}

/** Redes de placas que ve la PC. */
export async function scan() {
    if (process.platform !== 'win32') {
        return { supported: false, networks: [] };
    }
    const result = await run(['wlan', 'show', 'networks', 'mode=bssid']);
    if (isLocationError(result.text)) {
        return { supported: true, location: true, networks: [] };
    }
    const networks = parseNetworks(result.text).filter((n) => BOARD_SSID.test(n.ssid));
    return { supported: true, networks };
}

/**
 * Pasa la PC a la red de la placa. Guarda la red anterior para volver.
 * Espera hasta `waitMs` a que Windows quede conectado.
 */
export async function join({ ssid, password = '', waitMs = 30000 } = {}) {
    if (process.platform !== 'win32') {
        return { ok: false, error: 'unsupported' };
    }
    if (typeof ssid !== 'string' || !ssid.trim() || ssid.length > 32) {
        return { ok: false, error: 'ssid' };
    }
    if (password && (password.length < 8 || password.length > 63)) {
        return { ok: false, error: 'password' };
    }
    const before = await status();
    if (before.ssid && !BOARD_SSID.test(before.ssid)) {
        previous = { ssid: before.ssid, profile: before.profile || before.ssid, iface: before.iface };
    }
    const iface = before.iface;

    // Perfil de la red de la placa (se reemplaza si ya existia con otra clave)
    const file = path.join(os.tmpdir(), `cncuyo-wifi-${Date.now()}.xml`);
    try {
        fs.writeFileSync(file, profileXml(ssid, password), 'utf8');
        const added = await run(['wlan', 'add', 'profile', `filename=${file}`, 'user=current']);
        if (!added.ok) {
            return { ok: false, error: 'profile', detail: added.text.slice(0, 300) };
        }
    } finally {
        try {
            fs.unlinkSync(file);
        } catch (e) {
            // ya no estaba
        }
    }

    const args = ['wlan', 'connect', `name=${ssid}`, `ssid=${ssid}`];
    if (iface) {
        args.push(`interface=${iface}`);
    }
    const connected = await run(args);
    if (!connected.ok) {
        return {
            ok: false,
            error: isLocationError(connected.text) ? 'location' : 'connect',
            detail: connected.text.slice(0, 300),
            previous,
        };
    }

    // Windows tarda unos segundos en asociarse y pedir IP
    const start = Date.now();
    while (Date.now() - start < waitMs) {
        // eslint-disable-next-line no-await-in-loop
        await sleep(1500);
        // eslint-disable-next-line no-await-in-loop
        const now = await status();
        if (now.location) {
            // No se puede leer el SSID: quien llama confirma hablando con la placa
            return { ok: true, unverified: true, previous };
        }
        if (now.ssid === ssid) {
            return { ok: true, previous };
        }
    }
    return { ok: false, error: 'timeout', previous };
}

/** Vuelve a la red en la que estaba la PC (o deja que Windows elija la suya). */
export async function restore() {
    if (process.platform !== 'win32') {
        return { ok: false, error: 'unsupported' };
    }
    const target = previous;
    if (target && target.profile) {
        const args = ['wlan', 'connect', `name=${target.profile}`];
        if (target.iface) {
            args.push(`interface=${target.iface}`);
        }
        const result = await run(args);
        if (result.ok) {
            previous = null;
            return { ok: true, ssid: target.ssid };
        }
    }
    // Sin red anterior conocida: se suelta la de la placa y Windows vuelve a la suya
    const result = await run(['wlan', 'disconnect']);
    return { ok: result.ok, ssid: target?.ssid || '' };
}

/** Punto de entrada para ipcMain: acciones permitidas y nada mas. */
export async function handle(action, payload = {}) {
    try {
        switch (action) {
            case 'status':
                return await status();
            case 'scan':
                return await scan();
            case 'join':
                return await join(payload || {});
            case 'restore':
                return await restore();
            default:
                return { ok: false, error: 'action' };
        }
    } catch (err) {
        return { ok: false, error: 'exception', detail: String(err?.message || err) };
    }
}
