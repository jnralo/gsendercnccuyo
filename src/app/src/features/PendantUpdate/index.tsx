// Aviso de version nueva del firmware del pendant CNC Cuyo. El proceso principal
// (electron-app/pendant.js) detecta el pendant por USB, consulta al portero y
// avisa; aca se muestra la tarjeta para grabar la version nueva.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import cx from 'classnames';
import { LuChevronDown, LuChevronUp, LuCpu, LuX } from 'react-icons/lu';

import store from 'app/store';
import { RootState } from 'app/store/redux';
import { WORKFLOW_STATE_PAUSED, WORKFLOW_STATE_RUNNING } from 'app/constants';
import { noticeRoot } from 'app/features/AppUpdate/noticeRoot';

const ORANGE = '#F47B20';

export interface PendantId {
    placa: string;
    version: string;
    mac: string;
    clave: boolean;
}

export interface PendantPort {
    path: string;
    tipo: 'pendant' | 'maquina' | 'desconocido' | 'ocupado' | 'sin-revisar' | 'revisando';
    id?: PendantId | null;
    error?: string;
}

interface Aviso {
    path: string;
    actual: string;
    disponible: { version: string; notas: string; tamano: number };
}

type Phase = 'available' | 'working' | 'done' | 'error';

interface PendantState {
    aviso: Aviso | null;
    phase: Phase;
    etapa: string;
    percent: number;
    error: string;
    hidden: boolean;
    ports: PendantPort[];
    // Avance de cualquier grabado (tambien el del taller)
    progress: { path: string; etapa: string; percent: number } | null;
}

let state: PendantState = {
    aviso: null,
    phase: 'available',
    etapa: '',
    percent: 0,
    error: '',
    hidden: true,
    ports: [],
    progress: null,
};
const subscribers = new Set<() => void>();
const setState = (partial: Partial<PendantState>) => {
    state = { ...state, ...partial };
    subscribers.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
};
export const usePendantState = () =>
    useSyncExternalStore(subscribe, () => state, () => state);

type Ipc = {
    invoke: (channel: string, ...args: unknown[]) => Promise<any>;
    on: (channel: string, fn: (event: unknown, payload: any) => void) => void;
};
export const ipc = (): Ipc | null => (window as any).ipcRenderer || null;

let listening = false;
const listen = () => {
    const renderer = ipc();
    if (listening || !renderer) {
        return;
    }
    listening = true;
    renderer.on('cncuyo:pendant-available', (_event, aviso: Aviso) => {
        if (state.phase === 'working') {
            return;
        }
        const same =
            state.aviso?.path === aviso.path &&
            state.aviso?.disponible.version === aviso.disponible.version;
        if (same && state.hidden) {
            return;
        }
        setState({ aviso, phase: 'available', error: '', hidden: false });
    });
    renderer.on('cncuyo:pendant-progress', (_event, payload) => {
        setState({ progress: payload });
        if (state.aviso && payload.path === state.aviso.path && state.phase === 'working') {
            setState({ etapa: payload.etapa, percent: payload.percent });
        }
    });
    renderer.on('cncuyo:pendant-status', (_event, payload) => {
        const ports: PendantPort[] = payload?.ports || [];
        setState({ ports });
        // Si desenchufaron el pendant, el aviso ya no sirve
        if (
            state.aviso &&
            state.phase !== 'working' &&
            !ports.some((p) => p.path === state.aviso?.path && p.tipo === 'pendant')
        ) {
            setState({ hidden: true, aviso: state.phase === 'done' ? state.aviso : null });
        }
    });
};
listen();

export const pendantUpdate = {
    async install() {
        const aviso = state.aviso;
        const renderer = ipc();
        if (!aviso || !renderer) {
            return;
        }
        setState({ phase: 'working', etapa: 'descargando', percent: 0, error: '' });
        const result = await renderer.invoke('cncuyo:pendant-update', aviso.path);
        if (result?.ok) {
            setState({ phase: 'done', percent: 100, etapa: '', hidden: false });
        } else {
            setState({ phase: 'error', error: result?.error || 'No se pudo actualizar el pendant.' });
        }
    },
    later() {
        setState({ hidden: true });
    },
};

const etapaTexto = (etapa: string, percent: number) => {
    if (etapa === 'descargando') {
        return 'Descargando la versión nueva…';
    }
    if (etapa === 'grabando') {
        return `Grabando… ${percent}%`;
    }
    if (etapa === 'reiniciando') {
        return 'Reiniciando el pendant…';
    }
    return 'Preparando…';
};

const buttonBase =
    'inline-flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60';
export const primary = `${buttonBase} border-[#F47B20] bg-[#F47B20] text-white hover:bg-[#E06A10]`;
export const ghost = `${buttonBase} border-gray-300 bg-white text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-dark dark:text-gray-200 dark:hover:bg-gray-700`;

export function ProgressBar({ percent }: { percent: number }) {
    return (
        <div className="h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
            <div
                className="h-full rounded-full transition-all"
                style={{ width: `${Math.max(3, percent)}%`, backgroundColor: ORANGE }}
            />
        </div>
    );
}

/** Tarjeta de aviso del pendant, en la pila de avisos de abajo a la izquierda. */
export function PendantUpdateNotice() {
    const pendant = usePendantState();
    const [showNotes, setShowNotes] = useState(false);
    const workflowState = useSelector((s: RootState) => s.controller.workflow.state);
    const jobRunning =
        workflowState === WORKFLOW_STATE_RUNNING || workflowState === WORKFLOW_STATE_PAUSED;

    if (!pendant.aviso || pendant.hidden) {
        return null;
    }
    const { aviso, phase } = pendant;
    const notas = aviso.disponible.notas;

    return createPortal(
        <div
            className="pointer-events-auto flex w-[380px] flex-col gap-2.5 rounded-xl border border-gray-200 border-t-4 bg-white p-4 text-gray-900 shadow-2xl dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            style={{ borderTopColor: ORANGE }}
            role="dialog"
            aria-label="Actualización del pendant"
            data-no-translate
        >
            <div className="flex items-start gap-3">
                <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-white"
                    style={{ backgroundColor: ORANGE }}
                >
                    <LuCpu />
                </span>
                <div className="min-w-0 flex-1">
                    <div className="text-base font-extrabold">
                        {phase === 'done' ? 'Pendant actualizado' : 'Hay una versión nueva para tu pendant'}
                    </div>
                    <div className="text-sm text-gray-600 dark:text-gray-300">
                        {phase === 'done'
                            ? `Quedó con la versión ${aviso.disponible.version}`
                            : `Tenés la ${aviso.actual} · ya está la ${aviso.disponible.version}`}
                    </div>
                </div>
                {phase !== 'working' && (
                    <button
                        type="button"
                        title="Cerrar"
                        onClick={() => pendantUpdate.later()}
                        className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700"
                    >
                        <LuX />
                    </button>
                )}
            </div>

            {notas && phase === 'available' && (
                <div className="flex flex-col gap-1.5">
                    <button
                        type="button"
                        onClick={() => setShowNotes(!showNotes)}
                        className="flex items-center gap-1 self-start text-sm font-semibold"
                        style={{ color: ORANGE }}
                    >
                        {showNotes ? <LuChevronUp /> : <LuChevronDown />}
                        {showNotes ? 'Ocultar novedades' : 'Ver novedades'}
                    </button>
                    {showNotes && (
                        <div className="max-h-40 overflow-y-auto whitespace-pre-line rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-200">
                            {notas}
                        </div>
                    )}
                </div>
            )}

            {phase === 'available' && (
                <>
                    {jobRunning && (
                        <span className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                            Hay un trabajo en curso: esperá a que termine para actualizar.
                        </span>
                    )}
                    <div className="flex gap-2">
                        <button
                            type="button"
                            className={cx(primary, 'flex-1')}
                            disabled={jobRunning}
                            onClick={() => pendantUpdate.install()}
                        >
                            Actualizar pendant
                        </button>
                        <button type="button" className={ghost} onClick={() => pendantUpdate.later()}>
                            Más tarde
                        </button>
                    </div>
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                        Tarda alrededor de un minuto. El emparejamiento con la máquina se mantiene.
                    </span>
                </>
            )}

            {phase === 'working' && (
                <>
                    <ProgressBar percent={pendant.percent} />
                    <span className="text-sm text-gray-600 dark:text-gray-300">
                        {etapaTexto(pendant.etapa, pendant.percent)}
                    </span>
                    <span className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                        No desenchufes el pendant hasta que termine.
                    </span>
                </>
            )}

            {phase === 'done' && (
                <button type="button" className={primary} onClick={() => pendantUpdate.later()}>
                    Listo
                </button>
            )}

            {phase === 'error' && (
                <>
                    <span className="rounded-md bg-[#FEF2F2] px-2.5 py-1.5 text-sm text-[#991B1B] dark:bg-[#3b0d0d] dark:text-[#fca5a5]">
                        {pendant.error}
                    </span>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            className={cx(primary, 'flex-1')}
                            disabled={jobRunning}
                            onClick={() => pendantUpdate.install()}
                        >
                            Reintentar
                        </button>
                        <button type="button" className={ghost} onClick={() => pendantUpdate.later()}>
                            Más tarde
                        </button>
                    </div>
                </>
            )}
        </div>,
        noticeRoot(),
    );
}

// Puertos que se usaron como maquina: el proceso principal no los revisa solo
const machinePorts = new Set<string>();

/** Le cuenta al proceso principal que puerto es la maquina y si hay un trabajo. */
export function PendantContextSync(): null {
    const isConnected = useSelector((s: RootState) => s.connection.isConnected);
    const port = useSelector((s: RootState) => s.connection.port);
    const workflowState = useSelector((s: RootState) => s.controller.workflow.state);
    const jobRunning =
        workflowState === WORKFLOW_STATE_RUNNING || workflowState === WORKFLOW_STATE_PAUSED;

    useEffect(() => {
        const renderer = ipc();
        if (!renderer) {
            return;
        }
        const saved = store.get('widgets.connection.port', null);
        if (saved) {
            machinePorts.add(String(saved));
        }
        if (isConnected && port) {
            machinePorts.add(String(port));
        }
        renderer
            .invoke('cncuyo:pendant-context', {
                machinePorts: Array.from(machinePorts),
                connectedPort: isConnected ? port : null,
                jobRunning,
            })
            .catch(() => {});
    }, [isConnected, port, jobRunning]);

    return null;
}
