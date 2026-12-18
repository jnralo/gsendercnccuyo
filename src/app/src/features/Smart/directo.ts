// Red propia de la placa (CNC-Cuyo-XXXX) y medicion de velocidad de la conexion.
//
// "Conectar directo": la placa arma su propia red Wi-Fi y la PC se pasa a esa red,
// sin router de por medio. Sirve antes de darle el Wi-Fi del taller (placa nueva)
// y despues (si el Wi-Fi del taller anda lento o se corta). El cambio de red de la
// PC lo hace el programa de escritorio con netsh (solo Windows).

import { useSyncExternalStore } from 'react';
import pubsub from 'pubsub-js';

import controller from 'app/lib/controller';
import store from 'app/store';

import { getSmartState, smartActions } from './store';

/** IP de la placa en su red propia (FluidNC, por defecto). */
export const AP_IP = '192.168.0.1';
/** Clave de fabrica de la red propia. */
export const AP_DEFAULT_PASSWORD = '12345678';

export type DirectPhase =
    | 'idle'
    | 'board' // pasando la placa a su red propia
    | 'pc' // pasando la PC a la red de la placa
    | 'connecting' // conectando el programa a 192.168.0.1
    | 'returning' // volviendo al Wi-Fi del taller
    | 'searching'; // buscando la placa en el Wi-Fi del taller

export interface PcWifi {
    supported: boolean;
    location?: boolean;
    noWifi?: boolean;
    ssid?: string;
    onBoard?: boolean;
    previous?: { ssid: string } | null;
}

export interface BoardAp {
    ssid: string;
    signal: number;
}

export interface SpeedResult {
    at: number;
    via: 'usb' | 'wifi';
    /** Como estaba conectada: "USB", "Wi-Fi del taller (Casa)", "Red propia (CNC-Cuyo-AB12)" */
    label: string;
    latency: { median: number; min: number; max: number; lost: number; psMode?: string } | null;
    download: { kbps: number; bytes: number } | null;
    error?: string;
}

export interface DirectState {
    phase: DirectPhase;
    message: { kind: 'ok' | 'error' | 'info'; text: string } | null;
    pc: PcWifi | null;
    aps: BoardAp[];
    apsScanning: boolean;
    /** Red propia de la ultima placa usada (para volver a entrar) */
    ssid: string;
    password: string;
    /** Wi-Fi del taller guardado en la placa */
    staSsid: string;
    /** IP de la placa en el Wi-Fi del taller, para reconectar al volver */
    shopIp: string;
    speed: {
        running: boolean;
        step: 'latency' | 'download' | null;
        last: SpeedResult | null;
        history: SpeedResult[];
    };
}

const saved = store.get('workspace.smartDirect', {}) as Partial<DirectState>;
const savedHistory = store.get('workspace.smartSpeedHistory', []);

let state: DirectState = {
    phase: 'idle',
    message: null,
    pc: null,
    aps: [],
    apsScanning: false,
    ssid: typeof saved.ssid === 'string' ? saved.ssid : '',
    password: typeof saved.password === 'string' && saved.password ? saved.password : AP_DEFAULT_PASSWORD,
    staSsid: typeof saved.staSsid === 'string' ? saved.staSsid : '',
    shopIp: typeof saved.shopIp === 'string' ? saved.shopIp : '',
    speed: {
        running: false,
        step: null,
        last: null,
        history: Array.isArray(savedHistory) ? savedHistory.slice(0, 6) : [],
    },
};

const subscribers = new Set<() => void>();
const set = (partial: Partial<DirectState>) => {
    state = { ...state, ...partial };
    subscribers.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
};
export const getDirectState = () => state;
export function useDirectState(): DirectState {
    return useSyncExternalStore(subscribe, getDirectState, getDirectState);
}

const persist = () => {
    store.set('workspace.smartDirect', {
        ssid: state.ssid,
        password: state.password,
        staSsid: state.staSsid,
        shopIp: state.shopIp,
    });
};

// --- Wi-Fi de la PC (programa de escritorio) ------------------------------------

const ipc = () => (window as any).ipcRenderer as { invoke: (...args: unknown[]) => Promise<any> } | undefined;

const pcWifi = async (action: string, payload?: Record<string, unknown>): Promise<any> => {
    const renderer = ipc();
    if (!renderer) {
        return { supported: false, ok: false, error: 'unsupported' };
    }
    try {
        return await renderer.invoke('cncuyo:pc-wifi', action, payload);
    } catch (err) {
        return { ok: false, error: 'exception' };
    }
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const connectedPort = () => controller.port || '';

/** Espera a que el programa quede conectado a `ip` (o se rinde). */
const waitConnected = async (ip: string, ms: number) => {
    const start = Date.now();
    while (Date.now() - start < ms) {
        if (connectedPort() === ip) {
            return true;
        }
        // eslint-disable-next-line no-await-in-loop
        await sleep(400);
    }
    return connectedPort() === ip;
};

const waitDisconnected = async (ms: number) => {
    const start = Date.now();
    while (Date.now() - start < ms && controller.port) {
        // eslint-disable-next-line no-await-in-loop
        await sleep(300);
    }
};

/** Texto para un fallo de netsh. */
export const pcJoinError = (error: string, ssid: string) => {
    switch (error) {
        case 'unsupported':
            return `Desde acá no se puede cambiar el Wi-Fi de la PC. Conectala a mano a la red "${ssid}" y tocá "Ya estoy en la red".`;
        case 'location':
            return 'Windows no deja cambiar de red sin la ubicación activada. Activala en Configuración > Privacidad > Ubicación (y "Permitir que las aplicaciones de escritorio accedan"), o conectate a mano a la red de la máquina.';
        case 'password':
            return 'La clave de la red de la máquina tiene que tener entre 8 y 63 caracteres.';
        case 'timeout':
            return `La PC no logró entrar a "${ssid}". Revisá la clave (de fábrica es 12345678) y que la máquina esté cerca.`;
        default:
            return `Windows no pudo conectarse a "${ssid}". Probá de nuevo o conectate a mano desde el ícono de Wi-Fi.`;
    }
};

const describeConnection = (via: 'usb' | 'wifi', mode: string, ssid: string) => {
    if (via === 'usb') {
        return 'Cable USB';
    }
    if (mode === 'AP') {
        return `Red propia${ssid ? ` (${ssid})` : ''}`;
    }
    return `Wi-Fi del taller${ssid ? ` (${ssid})` : ''}`;
};

// --- Eventos del servidor ---------------------------------------------------

let listening = false;

export function initDirectListeners() {
    if (listening) {
        return;
    }
    listening = true;

    // La placa ya paso (o no) a su red propia
    controller.addListener(
        'fluidnc:ownNetwork',
        (payload: { error?: string; ssid?: string; ip?: string; staSsid?: string }) => {
            if (payload.error) {
                set({ phase: 'idle', message: { kind: 'error', text: payload.error } });
                return;
            }
            set({ ssid: payload.ssid || state.ssid, staSsid: payload.staSsid || state.staSsid });
            persist();
            joinAfterBoardRestart(payload.ssid || state.ssid, payload.ip || AP_IP);
        },
    );

    controller.addListener('fluidnc:shopNetwork', (payload: { error?: string; staSsid?: string }) => {
        if (payload.error) {
            set({ phase: 'idle', message: { kind: 'error', text: payload.error } });
            return;
        }
        set({ staSsid: payload.staSsid || state.staSsid });
        persist();
        returnPcAndReconnect(payload.staSsid || state.staSsid);
    });

    // Se eligio el Wi-Fi del taller estando en la red propia: la PC tambien vuelve
    controller.addListener('fluidnc:wifiConnect', (payload: { ssid: string; error?: string }) => {
        if (!payload.error && connectedPort() === AP_IP && state.phase === 'idle') {
            set({ staSsid: payload.ssid });
            persist();
            returnPcAndReconnect(payload.ssid);
        }
    });

    // Se recuerda la IP de la placa en el Wi-Fi del taller
    controller.addListener('fluidnc:info', (info: { mode?: string; connected?: boolean; ip?: string; ssid?: string }) => {
        if (info?.mode === 'STA' && info.connected && info.ip && info.ip !== state.shopIp) {
            set({ shopIp: info.ip, staSsid: info.ssid || state.staSsid });
            persist();
        }
        if (info?.mode === 'AP' && info.ssid && info.ssid !== state.ssid) {
            set({ ssid: info.ssid });
            persist();
        }
    });

    controller.addListener(
        'fluidnc:speed',
        (payload: {
            state: 'latency' | 'download' | 'done';
            via: 'usb' | 'wifi';
            mode: string;
            ssid: string;
            latency?: SpeedResult['latency'];
            download?: SpeedResult['download'];
            error?: string;
        }) => {
            if (payload.state !== 'done') {
                set({ speed: { ...state.speed, running: true, step: payload.state } });
                return;
            }
            const result: SpeedResult = {
                at: Date.now(),
                via: payload.via,
                label: describeConnection(payload.via, payload.mode, payload.ssid),
                latency: payload.latency || null,
                download: payload.download || null,
                error: payload.error,
            };
            const history = payload.error ? state.speed.history : [result, ...state.speed.history].slice(0, 6);
            store.set('workspace.smartSpeedHistory', history);
            set({ speed: { running: false, step: null, last: result, history } });
        },
    );

    controller.addListener('fluidnc:psModeFixed', () => {
        set({
            message: {
                kind: 'ok',
                text: 'Listo: la placa se reinicia sin ahorro de energía en el Wi-Fi. Cuando vuelva, medí de nuevo.',
            },
        });
    });

    controller.addListener('serialport:close', () => {
        if (state.speed.running) {
            set({ speed: { ...state.speed, running: false, step: null } });
        }
    });
}

// --- Flujo: pasar a la red propia --------------------------------------------

/** Pasa la PC a la red de la placa y conecta el programa a 192.168.0.1. */
async function joinPcAndConnect(ssid: string, ip: string) {
    set({ phase: 'pc', message: { kind: 'info', text: `Pasando la PC a la red "${ssid}"…` } });
    const joined = await pcWifi('join', { ssid, password: state.password });
    if (!joined?.ok) {
        set({ phase: 'idle', message: { kind: 'error', text: pcJoinError(joined?.error || '', ssid) } });
        refreshPc();
        return;
    }
    await connectToBoardAp(ip);
}

/** Conecta el programa a la placa en su red propia (con reintentos: la placa puede estar arrancando). */
async function connectToBoardAp(ip: string) {
    set({ phase: 'connecting', message: { kind: 'info', text: `Conectando con la máquina (${ip})…` } });
    for (let attempt = 0; attempt < 3; attempt++) {
        // eslint-disable-next-line no-await-in-loop
        await sleep(attempt === 0 ? 1500 : 3000);
        if (connectedPort() !== ip) {
            smartActions.connectByIp(ip);
        }
        // eslint-disable-next-line no-await-in-loop
        if (await waitConnected(ip, 9000)) {
            set({
                phase: 'idle',
                message: {
                    kind: 'ok',
                    text: 'Listo: conectado directo a la máquina, sin router. Para volver a tu red tocá "Volver al Wi-Fi del taller".',
                },
            });
            refreshPc();
            return;
        }
    }
    set({
        phase: 'idle',
        message: {
            kind: 'error',
            text: `La PC está en la red de la máquina pero el programa no pudo conectarse a ${ip}. Esperá unos segundos y tocá "Conectar" con esa IP.`,
        },
    });
    refreshPc();
}

async function joinAfterBoardRestart(ssid: string, ip: string) {
    set({ phase: 'board', message: { kind: 'info', text: `La máquina se reinicia y arma su red "${ssid}"…` } });
    // Si estaba conectada por Wi-Fi o USB, la conexion actual ya no sirve
    pubsub.publish('cncuyo:disconnect');
    await waitDisconnected(4000);
    // La placa tarda unos segundos en arrancar y levantar su red
    await sleep(6000);
    await joinPcAndConnect(ssid, ip);
}

/** La PC vuelve a su red; despues se busca la placa en el Wi-Fi del taller y se conecta. */
async function returnPcAndReconnect(staSsid: string) {
    set({
        phase: 'returning',
        message: { kind: 'info', text: `La máquina se reinicia para entrar a "${staSsid || 'tu Wi-Fi'}"…` },
    });
    pubsub.publish('cncuyo:disconnect');
    await waitDisconnected(4000);
    const restored = await pcWifi('restore');
    if (!restored?.ok && restored?.error === 'unsupported') {
        set({
            phase: 'idle',
            message: {
                kind: 'info',
                text: `Conectá la PC de nuevo a "${staSsid || 'tu Wi-Fi'}" y buscá la máquina en la lista.`,
            },
        });
        return;
    }
    // Tiempo para que la placa entre al router y la PC recupere su red
    await sleep(9000);
    set({ phase: 'searching', message: { kind: 'info', text: 'Buscando la máquina en tu Wi-Fi…' } });
    const ip = await findBoardOnShop();
    if (ip) {
        smartActions.connectByIp(ip);
        if (await waitConnected(ip, 10000)) {
            set({ phase: 'idle', message: { kind: 'ok', text: `Listo: la máquina volvió a "${staSsid}" (IP ${ip}).` } });
            refreshPc();
            return;
        }
    }
    set({
        phase: 'idle',
        message: {
            kind: 'error',
            text: 'No encontré la máquina en tu Wi-Fi todavía. Esperá unos segundos y tocá "Buscar". Si no aparece, la placa no pudo entrar al router: volvé a su red propia y revisá la clave.',
        },
    });
    refreshPc();
}

/** Busca la placa (primero su IP conocida) en la red de la PC, con un par de intentos. */
async function findBoardOnShop(): Promise<string> {
    for (let attempt = 0; attempt < 3; attempt++) {
        smartActions.scanBoards();
        const start = Date.now();
        // eslint-disable-next-line no-await-in-loop
        await sleep(500);
        while (getSmartState().boardsScanning && Date.now() - start < 30000) {
            // eslint-disable-next-line no-await-in-loop
            await sleep(400);
        }
        const found = getSmartState().scanned;
        const exact = found.find((b) => b.ip === state.shopIp);
        if (exact) {
            return exact.ip;
        }
        if (found.length === 1) {
            return found[0].ip;
        }
        if (found.length > 1) {
            // Varias maquinas: que elija la persona
            return '';
        }
        // eslint-disable-next-line no-await-in-loop
        await sleep(4000);
    }
    return '';
}

async function refreshPc() {
    const pc = await pcWifi('status');
    set({ pc: { supported: pc?.supported !== false, ...pc } });
}

// --- Acciones ----------------------------------------------------------------

export const directActions = {
    refreshPc,
    async scanAps() {
        set({ apsScanning: true });
        const result = await pcWifi('scan');
        set({
            apsScanning: false,
            aps: Array.isArray(result?.networks) ? result.networks : [],
            pc: { ...(state.pc || { supported: true }), supported: result?.supported !== false, location: Boolean(result?.location) },
        });
    },
    setPassword(password: string) {
        set({ password });
        persist();
    },
    /** Con la maquina conectada: la pasa a su red propia y la PC la sigue. */
    useOwnNetwork() {
        set({ phase: 'board', message: { kind: 'info', text: 'Pasando la máquina a su red propia…' } });
        controller.command('fluidnc:ownNetwork');
    },
    /** Sin conexion: la placa ya tiene su red propia armada (nueva o sin Wi-Fi). */
    joinBoardAp(ssid: string) {
        set({ ssid });
        persist();
        joinPcAndConnect(ssid, AP_IP);
    },
    /** La persona conecto la PC a mano a la red de la placa. */
    connectManually() {
        connectToBoardAp(AP_IP);
    },
    /** Conectado en la red propia: la placa vuelve al Wi-Fi del taller y la PC tambien. */
    backToShop() {
        set({ phase: 'returning', message: { kind: 'info', text: 'Volviendo al Wi-Fi del taller…' } });
        controller.command('fluidnc:shopNetwork');
    },
    /** Sin conexion, la PC quedo en la red de la placa: solo vuelve la PC. */
    async pcBack() {
        set({ phase: 'returning', message: null });
        const restored = await pcWifi('restore');
        set({
            phase: 'idle',
            message: restored?.ok
                ? { kind: 'ok', text: `La PC volvió a ${restored.ssid ? `"${restored.ssid}"` : 'su Wi-Fi'}.` }
                : { kind: 'error', text: 'No se pudo volver solo. Elegí tu Wi-Fi desde el ícono de Windows.' },
        });
        refreshPc();
    },
    clearMessage() {
        set({ message: null });
    },
    speedTest() {
        set({ speed: { ...state.speed, running: true, step: 'latency', last: null } });
        controller.command('fluidnc:speedTest');
        setTimeout(() => {
            if (state.speed.running) {
                set({
                    speed: {
                        ...state.speed,
                        running: false,
                        step: null,
                        last: {
                            at: Date.now(),
                            via: 'usb',
                            label: '',
                            latency: null,
                            download: null,
                            error: 'La placa no contestó la medición.',
                        },
                    },
                });
            }
        }, 60000);
    },
    /** La placa tenia el ahorro de energia del Wi-Fi prendido: se apaga y se reinicia. */
    wifiPowerSaveOff() {
        controller.command('fluidnc:wifiPowerSaveOff');
    },
    clearSpeedHistory() {
        store.set('workspace.smartSpeedHistory', []);
        set({ speed: { ...state.speed, history: [] } });
    },
};

/** Calificacion con el mismo criterio que "Medir velocidad" de la interfaz web rapida. */
export const rateLatency = (ms: number) => (ms <= 30 ? 'excelente' : ms <= 80 ? 'buena' : ms <= 250 ? 'regular' : 'mala');
export const rateDownload = (kbps: number) =>
    kbps >= 300 ? 'excelente' : kbps >= 120 ? 'buena' : kbps >= 40 ? 'regular' : 'mala';

