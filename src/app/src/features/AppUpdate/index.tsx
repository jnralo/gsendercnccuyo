// Aviso de version nueva de CNCuyo Control. El proceso principal (electron-app/
// updater.js) consulta GitHub Releases y manda los avisos; aca se muestra la
// tarjeta para descargar e instalar.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import cx from 'classnames';
import { LuChevronDown, LuChevronUp, LuDownload, LuX } from 'react-icons/lu';

import { RootState } from 'app/store/redux';
import { WORKFLOW_STATE_PAUSED, WORKFLOW_STATE_RUNNING } from 'app/constants';

import { noticeRoot } from './noticeRoot';

const ORANGE = '#F47B20';

export interface UpdateInfo {
    current: string;
    version: string;
    notes: string;
    publishedAt: string;
    size: number;
    pageUrl: string;
}

type Phase = 'available' | 'downloading' | 'downloaded' | 'error';

interface UpdateState {
    info: UpdateInfo | null;
    phase: Phase;
    percent: number;
    received: number;
    total: number;
    error: string;
    hidden: boolean;
    /** Vista previa en una version de prueba: no descarga nada */
    preview?: boolean;
}

let state: UpdateState = {
    info: null,
    phase: 'available',
    percent: 0,
    received: 0,
    total: 0,
    error: '',
    hidden: true,
};
const subscribers = new Set<() => void>();
const setState = (partial: Partial<UpdateState>) => {
    state = { ...state, ...partial };
    subscribers.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
};
const useUpdateState = () =>
    useSyncExternalStore(subscribe, () => state, () => state);

type Ipc = {
    invoke: (channel: string, ...args: unknown[]) => Promise<any>;
    on: (channel: string, fn: (event: unknown, payload: any) => void) => void;
};
// El preload de Electron deja ipcRenderer en window; en el navegador no existe
const ipc = (): Ipc | null => (window as any).ipcRenderer || null;

let listening = false;
const listen = () => {
    const renderer = ipc();
    if (listening || !renderer) {
        return;
    }
    listening = true;
    renderer.on('cncuyo:update-available', (_event, info: UpdateInfo) => {
        const sameVersion = state.info?.version === info.version;
        // Si el usuario dijo "Mas tarde" en esta sesion, no se vuelve a abrir solo
        if (sameVersion && state.hidden) {
            return;
        }
        setState({
            info,
            phase: sameVersion ? state.phase : 'available',
            hidden: false,
        });
    });
    renderer.on('cncuyo:update-progress', (_event, payload) => {
        setState({
            phase: 'downloading',
            percent: payload.percent,
            received: payload.received,
            total: payload.total,
        });
    });
    renderer.on('cncuyo:update-downloaded', () => {
        setState({ phase: 'downloaded', percent: 100, hidden: false });
    });
    renderer.on('cncuyo:update-error', (_event, payload) => {
        setState({ phase: 'error', error: payload.message, hidden: false });
    });
};
listen();

const MB = 1024 * 1024;
const mb = (bytes: number) => `${Math.round(bytes / MB)} MB`;

export const appUpdate = {
    isAvailable: () => Boolean(ipc()),
    /** Consulta a pedido del usuario. */
    async checkNow(): Promise<{ current: string; latest: UpdateInfo | null; error?: 'offline' | 'server' }> {
        const renderer = ipc();
        if (!renderer) {
            throw new Error('Solo en el programa instalado');
        }
        const result = await renderer.invoke('cncuyo:update-check');
        if (result?.latest) {
            const sameVersion = state.info?.version === result.latest.version;
            setState({
                info: result.latest,
                phase: sameVersion ? state.phase : 'available',
                hidden: false,
            });
        }
        return result;
    },
    download() {
        setState({ phase: 'downloading', percent: 0, received: 0, error: '' });
        ipc()?.invoke('cncuyo:update-download');
    },
    cancel() {
        ipc()?.invoke('cncuyo:update-cancel');
        setState({ phase: 'available', percent: 0, received: 0 });
    },
    async install() {
        try {
            await ipc()?.invoke('cncuyo:update-install');
        } catch (err) {
            setState({
                phase: 'error',
                error: err instanceof Error ? err.message : String(err),
            });
        }
    },
    openPage() {
        ipc()?.invoke('cncuyo:update-open-page');
    },
    later() {
        setState({ hidden: true });
    },
    /** Vuelve a mostrar la tarjeta (desde el aviso de la barra superior). */
    show() {
        setState({ hidden: false });
    },
    /** Versiones de prueba: muestra como se ve el aviso, sin descargar nada. */
    preview(current: string) {
        setState({
            info: {
                current,
                version: 'nueva (vista previa)',
                notes: '## Vista previa\n- Así se ve el aviso cuando hay una versión nueva publicada.\n- En esta vista previa no se descarga nada.',
                publishedAt: '',
                size: 0,
                pageUrl: '',
            },
            phase: 'available',
            hidden: false,
            preview: true,
        });
    },
    closePreview() {
        setState({ info: null, hidden: true, preview: false });
    },
};

/**
 * Aviso chico en la barra superior, entre el candado y Consola: queda a la vista
 * mientras haya una version nueva, aunque se cierre la tarjeta. Se achica segun el
 * lugar libre para no tapar el candado: texto completo, "Actualizar" o solo el
 * asterisco; si no entra ni eso, se muestra debajo de la barra.
 */
type ChipSize = 'full' | 'short' | 'icon' | 'below';
const CHIP_WIDTH: Record<Exclude<ChipSize, 'below'>, number> = { full: 270, short: 125, icon: 36 };

export function AppUpdateChip() {
    const update = useUpdateState();
    const ref = useRef<HTMLButtonElement | null>(null);
    const [size, setSize] = useState<ChipSize>('short');
    const visible = Boolean(update.info);

    useEffect(() => {
        if (!visible) {
            return undefined;
        }
        const measure = () => {
            const lock = document.querySelector('[data-cncuyo="unlock-anchor"]');
            const group = document.querySelector('[data-tour="quick-settings"]');
            if (!lock || !group) {
                setSize('short');
                return;
            }
            // Borde izquierdo que tendrian los botones sin el aviso
            const own = ref.current && ref.current.parentElement === group ? ref.current.offsetWidth + 4 : 0;
            const free = group.getBoundingClientRect().left + own - lock.getBoundingClientRect().right - 12;
            const next: ChipSize =
                free >= CHIP_WIDTH.full ? 'full' : free >= CHIP_WIDTH.short ? 'short' : free >= CHIP_WIDTH.icon ? 'icon' : 'below';
            setSize((prev) => (prev === next ? prev : next));
        };
        measure();
        const timer = setInterval(measure, 1500);
        window.addEventListener('resize', measure);
        return () => {
            clearInterval(timer);
            window.removeEventListener('resize', measure);
        };
    }, [visible]);

    if (!update.info) {
        return null;
    }
    const full =
        update.phase === 'downloading'
            ? `Descargando actualización ${update.percent}%`
            : update.phase === 'downloaded'
              ? 'Actualización lista para instalar'
              : 'Nueva actualización disponible';
    const short = update.phase === 'downloading' ? `${update.percent}%` : update.phase === 'downloaded' ? 'Instalar' : 'Actualizar';
    const label = size === 'full' || size === 'below' ? full : size === 'short' ? short : '';
    const button = (
        <button
            ref={ref}
            type="button"
            onClick={() => (update.hidden ? appUpdate.show() : appUpdate.later())}
            title={`${full}: CNCuyo Control ${update.info.version}. Tocá para ver.`}
            className={cx(
                'h-8 flex shrink-0 items-center justify-center gap-1.5 rounded-full border border-[#F47B20] bg-[#FFF4EB] px-3 text-sm font-bold text-[#C2410C] shadow-sm hover:bg-[#FFE4CC] dark:bg-orange-950 dark:text-orange-300 dark:hover:bg-orange-900',
                { 'w-8 px-0': size === 'icon', 'pointer-events-auto shadow-lg': size === 'below' },
            )}
            data-no-translate
        >
            <span className={cx('text-base leading-none', { 'animate-pulse': size === 'icon' })} style={{ color: ORANGE }}>
                ✱
            </span>
            {label && <span className="whitespace-nowrap">{label}</span>}
        </button>
    );
    if (size === 'below') {
        // Sin lugar en la barra: debajo, alineado con los botones
        return createPortal(
            <div className="pointer-events-none fixed right-48 top-14 max-xl:top-12" style={{ zIndex: 940 }}>
                {button}
            </div>,
            document.body,
        );
    }
    return button;
}

type BannerSize = 'full' | 'medium' | 'short' | 'icon';
const BANNER_WIDTH: Record<BannerSize, number> = { full: 290, medium: 210, short: 130, icon: 40 };

/**
 * Interfaz nueva: aviso grande y naranja en la barra de arriba, a la izquierda
 * (entre "Conectar al CNC" y el estado de la máquina). Se achica si no entra.
 */
export function AppUpdateBanner() {
    const update = useUpdateState();
    const ref = useRef<HTMLButtonElement | null>(null);
    const [size, setSize] = useState<BannerSize>('full');
    const visible = Boolean(update.info);

    useEffect(() => {
        if (!visible) {
            return undefined;
        }
        const measure = () => {
            const centro = document.querySelector('[data-cn="centro"]');
            if (!ref.current || !centro) {
                return;
            }
            const free =
                centro.getBoundingClientRect().left - ref.current.getBoundingClientRect().left - 14;
            const next: BannerSize =
                free >= BANNER_WIDTH.full
                    ? 'full'
                    : free >= BANNER_WIDTH.medium
                      ? 'medium'
                      : free >= BANNER_WIDTH.short
                        ? 'short'
                        : 'icon';
            setSize((prev) => (prev === next ? prev : next));
        };
        measure();
        const timer = setInterval(measure, 1500);
        window.addEventListener('resize', measure);
        return () => {
            clearInterval(timer);
            window.removeEventListener('resize', measure);
        };
    }, [visible]);

    if (!update.info) {
        return null;
    }
    const downloading = update.phase === 'downloading';
    const ready = update.phase === 'downloaded';
    const labels: Record<BannerSize, string> = {
        full: downloading
            ? `Descargando actualización ${update.percent}%`
            : ready
              ? 'Actualización lista para instalar'
              : 'Nueva actualización disponible',
        medium: downloading ? `Descargando ${update.percent}%` : ready ? 'Lista para instalar' : 'Nueva actualización',
        short: downloading ? `${update.percent}%` : ready ? 'Instalar' : 'Actualizar',
        icon: '',
    };
    return (
        <button
            ref={ref}
            type="button"
            data-cn="banner-actualizacion"
            onClick={() => (update.hidden ? appUpdate.show() : appUpdate.later())}
            title={`${labels.full}: CNCuyo Control ${update.info.version}. Tocá para ver.`}
            className={cx('cn-banner', { 'cn-banner-icono': size === 'icon' })}
            data-no-translate
        >
            <span className="cn-banner-ast" aria-hidden>
                ✱
            </span>
            {labels[size] && <span className="whitespace-nowrap">{labels[size]}</span>}
        </button>
    );
}

/** Notas de la version en texto simple: titulos y vinetas. */
function Notes({ text }: { text: string }) {
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 30);
    return (
        <div className="max-h-40 overflow-y-auto rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-200">
            {lines.map((line, index) => {
                const heading = line.match(/^#+\s*(.*)$/);
                if (heading) {
                    return (
                        <div key={index} className="mt-1 font-bold first:mt-0">
                            {heading[1]}
                        </div>
                    );
                }
                const bullet = line.match(/^[-*]\s+(.*)$/);
                const content = (bullet ? bullet[1] : line).replace(/\*\*(.+?)\*\*/g, '$1');
                return (
                    <div key={index} className={bullet ? 'flex gap-1.5' : undefined}>
                        {bullet && <span style={{ color: ORANGE }}>•</span>}
                        <span>{content}</span>
                    </div>
                );
            })}
        </div>
    );
}

const buttonBase =
    'inline-flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60';
const primary = `${buttonBase} border-[#F47B20] bg-[#F47B20] text-white hover:bg-[#E06A10]`;
const ghost = `${buttonBase} border-gray-300 bg-white text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-dark dark:text-gray-200 dark:hover:bg-gray-700`;

/** Tarjeta de aviso, abajo a la izquierda. Va montada una sola vez (en el menu lateral). */
export function AppUpdateNotice() {
    const update = useUpdateState();
    const [showNotes, setShowNotes] = useState(false);
    const workflowState = useSelector((s: RootState) => s.controller.workflow.state);
    const jobRunning =
        workflowState === WORKFLOW_STATE_RUNNING || workflowState === WORKFLOW_STATE_PAUSED;

    if (!update.info || update.hidden) {
        return null;
    }
    const { info, phase } = update;

    return createPortal(
        <div
            className="pointer-events-auto flex w-[380px] flex-col gap-2.5 rounded-xl border border-gray-200 border-t-4 bg-white p-4 text-gray-900 shadow-2xl dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            style={{ borderTopColor: ORANGE }}
            role="dialog"
            aria-label="Nueva versión disponible"
            data-no-translate
        >
            <div className="flex items-start gap-3">
                <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-white"
                    style={{ backgroundColor: ORANGE }}
                >
                    <LuDownload />
                </span>
                <div className="min-w-0 flex-1">
                    <div className="text-base font-extrabold">
                        {phase === 'downloaded' ? 'Versión nueva lista para instalar' : 'Hay una versión nueva'}
                    </div>
                    <div className="text-sm text-gray-600 dark:text-gray-300">
                        CNCuyo Control {info.version} · tenés la {info.current}
                    </div>
                </div>
                {phase !== 'downloading' && (
                    <button
                        type="button"
                        title="Más tarde"
                        onClick={() => appUpdate.later()}
                        className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700"
                    >
                        <LuX />
                    </button>
                )}
            </div>

            {info.notes && phase !== 'downloading' && (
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
                    {showNotes && <Notes text={info.notes} />}
                </div>
            )}

            {phase === 'available' && update.preview && (
                <button type="button" className={primary} onClick={() => appUpdate.closePreview()}>
                    Cerrar vista previa
                </button>
            )}
            {phase === 'available' && !update.preview && (
                <>
                    <div className="flex gap-2">
                        <button type="button" className={cx(primary, 'flex-1')} onClick={() => appUpdate.download()}>
                            <LuDownload /> Descargar e instalar
                        </button>
                        <button type="button" className={ghost} onClick={() => appUpdate.later()}>
                            Más tarde
                        </button>
                    </div>
                    {info.size > 0 && (
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                            Descarga de {mb(info.size)}. Tus ajustes se mantienen.
                        </span>
                    )}
                </>
            )}

            {phase === 'downloading' && (
                <>
                    <div className="h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                        <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${update.percent}%`, backgroundColor: ORANGE }}
                        />
                    </div>
                    <div className="flex items-center justify-between text-sm">
                        <span className="text-gray-600 dark:text-gray-300">
                            Descargando… {update.percent}%
                            {update.total > 0 &&
                                ` · ${Math.round(update.received / MB)} de ${mb(update.total)}`}
                        </span>
                        <button type="button" className={ghost} onClick={() => appUpdate.cancel()}>
                            Cancelar
                        </button>
                    </div>
                </>
            )}

            {phase === 'downloaded' && (
                <>
                    <span className="text-sm text-gray-600 dark:text-gray-300">
                        Al instalar se cierra el programa y se abre el instalador
                        (Windows pide permiso). Tus ajustes se mantienen.
                    </span>
                    {jobRunning && (
                        <span className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                            Hay un trabajo en curso: esperá a que termine para instalar.
                        </span>
                    )}
                    <div className="flex gap-2">
                        <button
                            type="button"
                            className={cx(primary, 'flex-1')}
                            disabled={jobRunning}
                            onClick={() => appUpdate.install()}
                        >
                            Instalar ahora
                        </button>
                        <button type="button" className={ghost} onClick={() => appUpdate.later()}>
                            Más tarde
                        </button>
                    </div>
                </>
            )}

            {phase === 'error' && (
                <>
                    <span className="rounded-md bg-[#FEF2F2] px-2.5 py-1.5 text-sm text-[#991B1B] dark:bg-[#3b0d0d] dark:text-[#fca5a5]">
                        No se pudo descargar: {update.error}
                    </span>
                    <div className="flex gap-2">
                        <button type="button" className={cx(primary, 'flex-1')} onClick={() => appUpdate.download()}>
                            Reintentar
                        </button>
                        <button type="button" className={ghost} onClick={() => appUpdate.openPage()}>
                            Abrir página de descarga
                        </button>
                    </div>
                </>
            )}
        </div>,
        noticeRoot(),
    );
}
