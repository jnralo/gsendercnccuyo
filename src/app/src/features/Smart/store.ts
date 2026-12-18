// Estado de las funciones Smart (placas FluidNC con Wi-Fi): datos que manda el
// servidor y estado de la interfaz. Vive fuera de React para que lo compartan las
// cuatro vistas (menu lateral, panel derecho, pantalla de trabajo y ventana).

import { useSyncExternalStore } from 'react';
import pubsub from 'pubsub-js';

import controller from 'app/lib/controller';
import store from 'app/store';
import { VISUALIZER_PRIMARY } from 'app/constants';
import { uploadGcodeFileToServer } from 'app/lib/fileupload';
import { toast } from 'app/lib/toaster';

export interface SmartInfo {
    detected: boolean;
    version: string;
    machine: string;
    /** STA (conectada a una red), AP (red propia "FluidNC") u OFF */
    mode: string;
    ssid: string;
    ip: string;
    connected: boolean;
    /** Arrancando y tratando de entrar a la red */
    connecting?: boolean;
    /** Por que no entro: auth, failed, notfound, security, timeout, unset, start */
    staError?: string;
    /** Red configurada para conectarse (cuando la placa quedo con su red propia) */
    staSsid?: string;
    /** Lineas del Wi-Fi del registro de arranque de la placa */
    wifiLog?: string[];
    via: 'usb' | 'wifi';
    busy: boolean;
}

export interface WifiNetwork {
    ssid: string;
    signal: number;
    secure: boolean;
}

export interface SdFile {
    name: string;
    path: string;
    size: number;
    depth: number;
}

export interface SdSpace {
    free: string;
    used: string;
    total: string;
}

export interface Upload {
    key: string;
    name: string;
    progress: number;
    state: 'progress' | 'done' | 'error';
    method?: 'wifi' | 'usb';
    error?: string;
}

export interface FoundBoard {
    ip: string;
    name: string;
    version?: string;
    found?: boolean;
}

export type SmartTab = 'connection' | 'wifi' | 'pendant' | 'sd';

/** Vinculacion del pendant inalambrico (ESP-NOW) con la placa. */
export interface PendantState {
    /** Pidiendo a la placa que abra la vinculacion */
    asking: boolean;
    /** Hora (ms) en que se cierra la ventana de vinculacion; 0 si esta cerrada */
    until: number;
    /** Pendants guardados en la placa (MAC); null si la placa no tiene ESP-NOW */
    list: string[] | null;
    notice: { kind: 'ok' | 'error' | 'info'; text: string } | null;
}

export interface SmartState {
    info: SmartInfo | null;
    networks: WifiNetwork[];
    wifiScanning: boolean;
    wifiError: string | null;
    wifiApplying: boolean;
    wifiNotice: { kind: 'ok' | 'error'; text: string } | null;
    /** Red a la que se mando conectar la placa (para limpiar el aviso al volver) */
    wifiTarget: string | null;
    files: SdFile[];
    space: SdSpace | null;
    sdLoading: boolean;
    sdLoaded: boolean;
    sdError: string | null;
    uploads: Upload[];
    opening: string | null;
    scanned: FoundBoard[];
    boardsScanning: boolean;
    open: boolean;
    tab: SmartTab;
    pendant: PendantState;
}

const initialState: SmartState = {
    info: null,
    networks: [],
    wifiScanning: false,
    wifiError: null,
    wifiApplying: false,
    wifiNotice: null,
    wifiTarget: null,
    files: [],
    space: null,
    sdLoading: false,
    sdLoaded: false,
    sdError: null,
    uploads: [],
    opening: null,
    scanned: [],
    boardsScanning: false,
    open: false,
    tab: 'sd',
    pendant: { asking: false, until: 0, list: null, notice: null },
};

let state: SmartState = initialState;
const subscribers = new Set<() => void>();

export const getSmartState = () => state;

export const setSmartState = (partial: Partial<SmartState>) => {
    state = { ...state, ...partial };
    subscribers.forEach((fn) => fn());
};

const subscribe = (fn: () => void) => {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
};

export function useSmartState(): SmartState {
    return useSyncExternalStore(subscribe, getSmartState, getSmartState);
}

// --- Placas conocidas (se guardan entre sesiones) ----------------------------

export const getKnownBoards = (): FoundBoard[] => {
    const list = store.get('workspace.smartBoards', []);
    return Array.isArray(list) ? list : [];
};

const modelName = () => {
    const profile = store.get('workspace.machineProfile', {}) as {
        name?: string;
        company?: string;
    };
    return profile?.company === 'CNC Cuyo' && profile.name ? profile.name : '';
};

const rememberBoard = (ip: string, name?: string) => {
    if (!ip) {
        return;
    }
    const boards = getKnownBoards().filter((board) => board.ip !== ip);
    const previous = getKnownBoards().find((board) => board.ip === ip);
    const label = name || previous?.name || modelName() || 'Placa FluidNC';
    store.set('workspace.smartBoards', [{ ip, name: label }, ...boards].slice(0, 8));
};

export const forgetBoard = (ip: string) => {
    store.set(
        'workspace.smartBoards',
        getKnownBoards().filter((board) => board.ip !== ip),
    );
};

// --- Eventos del servidor ----------------------------------------------------

/** Por que la placa no pudo entrar a la red. */
export const wifiFailText = (ssid: string, reason?: string) => {
    switch (reason) {
        case 'notfound':
            return `La placa no encuentra la red "${ssid}". Acercá la máquina al router y probá de nuevo.`;
        case 'auth':
            return `El router rechazó la contraseña de "${ssid}". Escribila de nuevo: mayúsculas y minúsculas cuentan.`;
        case 'security':
            return `El router de "${ssid}" usa una seguridad que la placa no acepta (por ejemplo, solo WPA3). En el router poné la red de 2,4 GHz en WPA2 o WPA2/WPA3.`;
        case 'timeout':
            return `La placa encontró "${ssid}" pero el router no le dio conexión a tiempo. Pasa con señal débil o con redes en malla (varios equipos con el mismo nombre): acercá la máquina al router principal y probá de nuevo.`;
        case 'unset':
            return 'La placa no tiene ninguna red guardada. Elegí tu Wi-Fi abajo.';
        case 'failed':
            return `El router no aceptó la conexión a "${ssid}". Revisá la contraseña; si está bien, revisá en el router que la red de 2,4 GHz esté en WPA2 y sin filtro de MAC.`;
        default:
            return `La placa no pudo conectarse a "${ssid}". Revisá la contraseña y probá de nuevo (tiene que ser una red de 2,4 GHz).`;
    }
};

let listening = false;
const uploadTimers = new Map<string, ReturnType<typeof setTimeout>>();

interface PendantEvent {
    error?: string;
    pairing?: boolean;
    seconds?: number;
    cancelled?: boolean;
    paired?: string;
    list?: string[] | null;
    link?: { mac: string; connected: boolean };
}

export function initSmartListeners() {
    if (listening) {
        return;
    }
    listening = true;

    controller.addListener('fluidnc:info', (info: SmartInfo) => {
        setSmartState({ info });
        // La placa ya volvio conectada a la red elegida: el aviso de reinicio sobra
        if (state.wifiTarget && info.mode === 'STA' && info.connected && info.ssid === state.wifiTarget) {
            setSmartState({
                wifiTarget: null,
                wifiNotice: { kind: 'ok', text: `Listo: la placa quedó conectada a "${info.ssid}" (IP ${info.ip}).` },
            });
        }
        // No pudo entrar a la red elegida: la placa armo su propia red o quedo sin conexion
        const failed =
            info.mode === 'AP' ||
            (info.mode === 'STA' && !info.connected && !info.connecting && Boolean(info.staError));
        // En modo red propia el motivo llega despues, con el registro de arranque
        const explained = info.mode !== 'AP' || Boolean(info.staError);
        if (state.wifiTarget && failed && explained) {
            const target = state.wifiTarget;
            setSmartState({
                wifiTarget: null,
                wifiNotice: { kind: 'error', text: wifiFailText(target, info.staError) },
            });
        }
        if (info.mode === 'STA' && info.connected && info.ip) {
            rememberBoard(info.ip, modelName() || info.machine || undefined);
        }
    });

    controller.addListener('fluidnc:pendant', (payload: PendantEvent) => {
        const pendant = { ...state.pendant };
        if (payload.error) {
            pendant.asking = false;
            pendant.until = 0;
            pendant.notice = { kind: 'error', text: payload.error };
        }
        if (payload.pairing === true) {
            pendant.asking = false;
            pendant.until = Date.now() + (payload.seconds || 60) * 1000;
            pendant.notice = null;
        }
        if (payload.pairing === false && payload.cancelled) {
            pendant.until = 0;
            pendant.notice = { kind: 'info', text: 'Vinculación cancelada.' };
        }
        if (payload.paired) {
            pendant.until = 0;
            pendant.notice = {
                kind: 'ok',
                text: 'Pendant vinculado. Queda guardado en la placa y en el pendant: la próxima vez se conecta solo.',
            };
            toast.success('Pendant vinculado con la máquina', { position: 'bottom-right' });
        }
        if (payload.list !== undefined) {
            pendant.list = payload.list;
        }
        setSmartState({ pendant });
    });

    controller.addListener('serialport:close', () => {
        setSmartState({
            info: null,
            files: [],
            space: null,
            sdLoaded: false,
            sdError: null,
            networks: [],
            uploads: [],
            opening: null,
            wifiScanning: false,
            sdLoading: false,
            pendant: { asking: false, until: 0, list: null, notice: null },
        });
    });

    controller.addListener(
        'fluidnc:wifiScan',
        (payload: { networks: WifiNetwork[]; error: string | null }) => {
            setSmartState({
                wifiScanning: false,
                networks: payload.networks || [],
                wifiError: payload.error,
            });
        },
    );

    controller.addListener(
        'fluidnc:wifiConnect',
        (payload: { ssid: string; error?: string; restarting?: boolean }) => {
            setSmartState({
                wifiApplying: false,
                wifiTarget: payload.error ? null : payload.ssid,
                wifiNotice: payload.error
                    ? { kind: 'error', text: payload.error }
                    : {
                          kind: 'ok',
                          text: `Listo. La placa se reinicia y se conecta a "${payload.ssid}". En unos segundos aparece su IP.`,
                      },
            });
        },
    );

    controller.addListener(
        'fluidnc:sdList',
        (payload: { files: SdFile[]; space: SdSpace | null; error?: string }) => {
            setSmartState({
                sdLoading: false,
                sdLoaded: true,
                files: payload.files || [],
                space: payload.space || null,
                sdError: payload.error || null,
            });
        },
    );

    controller.addListener('fluidnc:sdError', (payload: { error: string }) => {
        toast.error(payload.error, { position: 'bottom-right' });
    });

    controller.addListener(
        'fluidnc:sdFile',
        async (payload: { name: string; content: string; error?: string }) => {
            setSmartState({ opening: null });
            if (payload.error) {
                toast.error(payload.error, { position: 'bottom-right' });
                return;
            }
            const file = new File([payload.content], payload.name, {
                type: 'text/plain',
            });
            await uploadGcodeFileToServer(file, controller.port, VISUALIZER_PRIMARY);
            toast.success(`Archivo abierto: ${payload.name}`, {
                position: 'bottom-right',
            });
        },
    );

    controller.addListener(
        'fluidnc:upload',
        (payload: {
            key?: string;
            name: string;
            index: number;
            state: 'progress' | 'done' | 'error';
            progress?: number;
            method?: 'wifi' | 'usb';
            error?: string;
        }) => {
            const key = payload.key || `${payload.index}-${payload.name}`;
            const current = state.uploads.find((u) => u.key === key);
            const next: Upload = {
                key,
                name: payload.name,
                progress: payload.progress ?? current?.progress ?? 0,
                state: payload.state || 'progress',
                method: payload.method || current?.method,
                error: payload.error,
            };
            const uploads = current
                ? state.uploads.map((u) => (u.key === key ? next : u))
                : [...state.uploads, next];
            setSmartState({ uploads });
            if (next.state === 'done') {
                const timer = setTimeout(() => {
                    uploadTimers.delete(key);
                    setSmartState({
                        uploads: state.uploads.filter((u) => u.key !== key),
                    });
                }, 4000);
                uploadTimers.set(key, timer);
            }
        },
    );

    controller.addListener('fluidnc:scan', (found: { ip: string; version?: string; hostname?: string }[]) => {
        const known = getKnownBoards();
        const scanned: FoundBoard[] = (found || []).map((board) => ({
            ip: board.ip,
            version: board.version,
            found: true,
            name:
                known.find((k) => k.ip === board.ip)?.name ||
                (board.hostname && !/^(fluidnc|cnccuyo)$/i.test(board.hostname)
                    ? board.hostname
                    : 'Placa FluidNC'),
        }));
        setSmartState({ scanned, boardsScanning: false });
    });
}

// --- Acciones ----------------------------------------------------------------

export const smartActions = {
    refreshInfo() {
        controller.command('fluidnc:info');
    },
    scanBoards() {
        setSmartState({ boardsScanning: true });
        controller.scanFluidNC(getKnownBoards().map((board) => board.ip));
        // Por si el servidor no contesta
        setTimeout(() => {
            if (state.boardsScanning) {
                setSmartState({ boardsScanning: false });
            }
        }, 30000);
    },
    /** Abre la página propia de la placa (http://IP) en el navegador. */
    abrirWebPlaca(ip: string) {
        const ipc = (window as any).ipcRenderer;
        if (ipc) {
            ipc.invoke('cncuyo:abrir-web-placa', ip);
        } else {
            window.open(`http://${ip}/`, '_blank', 'noopener');
        }
    },
    connectByIp(ip: string) {
        const parts = ip.split('.').map(Number);
        if (parts.length === 4 && parts.every((n) => n >= 0 && n <= 255)) {
            store.set('widgets.connection.ip', parts);
        }
        pubsub.publish('cncuyo:connect', { port: ip, type: 'ETHERNET' });
    },
    disconnect() {
        pubsub.publish('cncuyo:disconnect');
    },
    /** Cambia la conexion por cable a Wi-Fi usando la IP que informo la placa. */
    switchToWifi(ip: string) {
        pubsub.publish('cncuyo:disconnect');
        setTimeout(() => smartActions.connectByIp(ip), 1500);
    },
    /** Abre la vinculacion del pendant en la placa ($ESPNow/Pair) por 60 segundos. */
    pendantPair() {
        setSmartState({ pendant: { ...state.pendant, asking: true, notice: null } });
        controller.command('fluidnc:pendantPair');
        // Por si la placa no contesta
        setTimeout(() => {
            if (state.pendant.asking) {
                setSmartState({
                    pendant: {
                        ...state.pendant,
                        asking: false,
                        notice: { kind: 'error', text: 'La placa no respondió. Probá de nuevo.' },
                    },
                });
            }
        }, 12000);
    },
    pendantCancel() {
        controller.command('fluidnc:pendantCancel');
    },
    /** La ventana de 60 s se cerro sin que se vinculara ningun pendant. */
    pendantExpired() {
        setSmartState({
            pendant: {
                ...state.pendant,
                until: 0,
                notice: {
                    kind: 'info',
                    text: 'Pasó el minuto y no se vinculó ningún pendant. Si no lo llegaste a tocar en el pendant, probá de nuevo.',
                },
            },
        });
    },
    pendantList() {
        controller.command('fluidnc:pendantList');
    },
    wifiScan() {
        setSmartState({ wifiScanning: true, wifiError: null });
        controller.command('fluidnc:wifiScan');
    },
    wifiConnect(ssid: string, password: string) {
        setSmartState({ wifiApplying: true, wifiNotice: null });
        controller.command('fluidnc:wifiConnect', ssid, password);
    },
    sdList() {
        setSmartState({ sdLoading: true, sdError: null });
        controller.command('fluidnc:sdList');
    },
    sdDelete(path: string) {
        setSmartState({ sdLoading: true });
        controller.command('fluidnc:sdDelete', path);
    },
    sdOpen(path: string) {
        setSmartState({ opening: path });
        controller.command('fluidnc:sdShow', path);
    },
    async upload(fileList: FileList | File[]) {
        const files = Array.from(fileList || []);
        if (files.length === 0) {
            return;
        }
        const MAX_BATCH = 25 * 1024 * 1024;
        let batch: { key: string; name: string; data: ArrayBuffer }[] = [];
        let size = 0;
        const stamp = Date.now();
        const pending: Upload[] = files.map((file, index) => ({
            key: `${stamp}-${index}`,
            name: file.name,
            progress: 0,
            state: 'progress',
        }));
        setSmartState({ uploads: [...state.uploads, ...pending] });
        for (let index = 0; index < files.length; index++) {
            const file = files[index];
            // eslint-disable-next-line no-await-in-loop
            const data = await file.arrayBuffer();
            if (size + data.byteLength > MAX_BATCH && batch.length > 0) {
                controller.command('fluidnc:sdUpload', batch);
                batch = [];
                size = 0;
            }
            batch.push({ key: `${stamp}-${index}`, name: file.name, data });
            size += data.byteLength;
        }
        if (batch.length > 0) {
            controller.command('fluidnc:sdUpload', batch);
        }
    },
    clearUpload(key: string) {
        setSmartState({ uploads: state.uploads.filter((u) => u.key !== key) });
    },
    open(tab?: SmartTab) {
        setSmartState({ open: true, ...(tab ? { tab } : {}) });
    },
    close() {
        setSmartState({ open: false });
    },
    setTab(tab: SmartTab) {
        setSmartState({ tab });
    },
};
