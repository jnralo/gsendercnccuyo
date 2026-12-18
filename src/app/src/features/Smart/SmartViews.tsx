import { CSSProperties, JSX, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import cx from 'classnames';
import { LuRadioTower, LuWifi, LuX } from 'react-icons/lu';
import { MdSdCard, MdSettingsRemote } from 'react-icons/md';

import { ConnectionSection } from './ConnectionSection';
import { PendantSection } from './PendantSection';
import { SdSection } from './SdSection';
import { WifiSection } from './WifiSection';
import { useIsSmart, useMachineConnection, useSmartLayout } from './hooks';
import { initSmartListeners, SmartTab, smartActions, useSmartState } from './store';
import { LayoutPicker, Notice, ORANGE, SmartCard } from './ui';

const TABS: { id: SmartTab; label: string; icon: JSX.Element }[] = [
    { id: 'connection', label: 'Conexión', icon: <LuRadioTower /> },
    { id: 'wifi', label: 'Wi-Fi', icon: <LuWifi /> },
    { id: 'pendant', label: 'Pendant', icon: <MdSettingsRemote /> },
    { id: 'sd', label: 'Tarjeta SD', icon: <MdSdCard /> },
];

const TITLES: Record<SmartTab, string> = {
    connection: 'Conexión inalámbrica',
    wifi: 'Wi-Fi de la placa',
    pendant: 'Pendant inalámbrico',
    sd: 'Tarjeta SD',
};

const NOTE = 'Solo con placas Wi-Fi (FluidNC): MKS DLC32, ESP32 Max, Arduino D1 R32';

function TabBody({ tab, compact }: { tab: SmartTab; compact?: boolean }) {
    if (tab === 'connection') {
        return <ConnectionSection compact={compact} />;
    }
    if (tab === 'wifi') {
        return <WifiSection compact={compact} />;
    }
    if (tab === 'pendant') {
        return <PendantSection compact={compact} />;
    }
    return <SdSection compact={compact} />;
}

function NotSmartNotice() {
    const isSmart = useIsSmart();
    if (isSmart) {
        return null;
    }
    return (
        <Notice tone="amber">
            Estas funciones son para la línea Smart. Elegí un modelo Smart o
            conectá una placa con FluidNC.
        </Notice>
    );
}

// --- Vista 1: pagina propia en el menu lateral -------------------------------

export function SmartPage() {
    useEffect(() => {
        initSmartListeners();
    }, []);
    return (
        <div
            className="fixed-content-area flex w-full flex-col gap-3 overflow-hidden bg-gray-100 px-6 py-4 dark:bg-slate-900"
            data-no-translate
        >
            <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                    <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
                        Máquina Smart
                    </h1>
                    <p className="text-gray-500 dark:text-gray-400">
                        Wi-Fi, pendant, archivos de la tarjeta SD y conexión inalámbrica
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    <span className="text-xs text-gray-500 max-2xl:hidden">{NOTE}</span>
                    <LayoutPicker />
                </div>
            </div>
            <NotSmartNotice />
            <div className="grid min-h-0 flex-1 grid-cols-[1fr_1fr_1.6fr] gap-3 overflow-y-auto max-xl:grid-cols-2">
                <div className="flex flex-col gap-3">
                    <SmartCard title="Conexión inalámbrica" icon={<LuRadioTower />} className="shrink-0">
                        <ConnectionSection />
                    </SmartCard>
                    <SmartCard title="Pendant inalámbrico" icon={<MdSettingsRemote />} className="shrink-0">
                        <PendantSection />
                    </SmartCard>
                </div>
                <SmartCard title="Wi-Fi de la placa" icon={<LuWifi />}>
                    <WifiSection />
                </SmartCard>
                <SmartCard
                    title="Tarjeta SD"
                    icon={<MdSdCard />}
                    className="max-xl:col-span-2 max-xl:min-h-[420px]"
                >
                    <SdSection />
                </SmartCard>
            </div>
        </div>
    );
}

// --- Medidas de la pantalla de trabajo ---------------------------------------

interface Rect {
    top: number;
    left: number;
    width: number;
    height: number;
}

function useVisualizerRect(active: boolean): Rect | null {
    const [rect, setRect] = useState<Rect | null>(null);
    useEffect(() => {
        if (!active) {
            return;
        }
        const update = () => {
            const element = document.querySelector('#visualizer_container');
            const r = element?.getBoundingClientRect();
            const next = r && r.width > 0 ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
            setRect((prev) =>
                prev && next && Math.abs(prev.top - next.top) < 1 && Math.abs(prev.left - next.left) < 1 && Math.abs(prev.width - next.width) < 1 && Math.abs(prev.height - next.height) < 1
                    ? prev
                    : next,
            );
        };
        update();
        const timer = setInterval(update, 500);
        window.addEventListener('resize', update);
        return () => {
            clearInterval(timer);
            window.removeEventListener('resize', update);
        };
    }, [active]);
    return rect;
}

function Header({ title, onClose, dark }: { title: string; onClose: () => void; dark?: boolean }) {
    return (
        <div
            className={cx(
                'flex shrink-0 items-center justify-between gap-2',
                dark ? 'bg-gray-800 px-3 py-2 text-white' : 'text-gray-900 dark:text-white',
            )}
        >
            <span className="flex items-center gap-2 text-lg font-extrabold">
                <span className="flex h-7 w-7 items-center justify-center rounded text-white" style={{ backgroundColor: ORANGE }}>
                    <LuWifi />
                </span>
                {title}
            </span>
            <div className="flex items-center gap-2">
                <LayoutPicker dark={dark} />
                <button
                    type="button"
                    title="Cerrar"
                    onClick={onClose}
                    className={cx(
                        'flex h-7 w-7 items-center justify-center rounded border',
                        dark
                            ? 'border-gray-600 text-gray-200 hover:bg-gray-700'
                            : 'border-gray-300 text-gray-600 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700',
                    )}
                >
                    <LuX />
                </button>
            </div>
        </div>
    );
}

// --- Vista 2: panel a la derecha ------------------------------------------

function SmartDrawer({ rect }: { rect: Rect | null }) {
    const top = rect ? rect.top - 4 : 56;
    return (
        <div
            className="fixed right-0 flex flex-col gap-3 overflow-y-auto border-l-[3px] bg-gray-50 p-3 shadow-2xl dark:bg-slate-900"
            style={{
                top,
                bottom: 0,
                width: Math.min(540, Math.max(420, Math.round(window.innerWidth * 0.34))),
                borderColor: ORANGE,
                borderRadius: '12px 0 0 12px',
                zIndex: 890,
            }}
            aria-label="Máquina Smart"
            data-no-translate
        >
            <Header title="Máquina Smart" onClose={() => smartActions.close()} />
            <NotSmartNotice />
            <SmartCard title="Conexión inalámbrica" icon={<LuRadioTower />} className="shrink-0">
                <ConnectionSection compact />
            </SmartCard>
            <SmartCard title="Wi-Fi de la placa" icon={<LuWifi />} className="shrink-0">
                <WifiSection compact />
            </SmartCard>
            <SmartCard title="Pendant inalámbrico" icon={<MdSettingsRemote />} className="shrink-0">
                <PendantSection compact />
            </SmartCard>
            <SmartCard title="Tarjeta SD" icon={<MdSdCard />} className="min-h-[380px] shrink-0">
                <SdSection compact />
            </SmartCard>
        </div>
    );
}

// --- Vista 3: tarjeta sobre el visualizador -----------------------------------

function SmartFloating({ rect, tab }: { rect: Rect | null; tab: SmartTab }) {
    const style: CSSProperties = rect
        ? {
              left: rect.left + rect.width * 0.3,
              top: rect.top + 12,
              width: Math.min(720, rect.width * 0.68),
              maxHeight: rect.height - 24,
          }
        : { right: 24, top: 80, width: 640, maxHeight: '80vh' };
    return (
        <div
            className="fixed flex flex-col gap-2.5 overflow-hidden rounded-xl border-2 bg-white p-3.5 shadow-2xl dark:bg-dark"
            style={{ ...style, borderColor: ORANGE, zIndex: 890 }}
            aria-label="Máquina Smart"
            data-no-translate
        >
            <Header title={tab === 'sd' ? 'Tarjeta SD de la máquina' : 'Máquina Smart'} onClose={() => smartActions.close()} />
            <div className="flex shrink-0 rounded-lg bg-gray-100 p-0.5 dark:bg-gray-800">
                {TABS.map((item) => (
                    <button
                        type="button"
                        key={item.id}
                        onClick={() => smartActions.setTab(item.id)}
                        className={cx(
                            'flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-sm font-bold',
                            tab === item.id
                                ? 'bg-white text-[#F47B20] shadow dark:bg-dark'
                                : 'text-gray-500 hover:text-gray-800 dark:text-gray-400',
                        )}
                    >
                        {item.icon}
                        {item.label}
                    </button>
                ))}
            </div>
            <NotSmartNotice />
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                <TabBody tab={tab} />
            </div>
        </div>
    );
}

// --- Vista 4: ventana con pestanas --------------------------------------------

function SmartModal({ tab }: { tab: SmartTab }) {
    const smart = useSmartState();
    const { isConnected, port, isNetwork } = useMachineConnection();
    const info = smart.info;
    return (
        <div
            className="fixed inset-0 flex items-center justify-center bg-black/45"
            style={{ zIndex: 890 }}
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                    smartActions.close();
                }
            }}
            data-no-translate
        >
            <div
                className="flex overflow-hidden rounded-2xl border-t-[5px] bg-white shadow-2xl dark:bg-dark"
                style={{ borderColor: ORANGE, width: 'min(980px, 92vw)', height: 'min(640px, 86vh)' }}
                aria-label="Máquina Smart"
            >
                <div className="flex w-52 shrink-0 flex-col gap-1.5 border-r border-gray-200 bg-gray-50 px-2.5 py-4 dark:border-gray-700 dark:bg-slate-900">
                    <div className="px-2 pb-2 text-lg font-extrabold text-gray-900 dark:text-white">
                        Máquina Smart
                    </div>
                    {TABS.map((item) => (
                        <button
                            type="button"
                            key={item.id}
                            onClick={() => smartActions.setTab(item.id)}
                            className={cx(
                                'flex items-center gap-2 rounded-lg px-2.5 py-2.5 text-left text-sm font-bold',
                                tab === item.id
                                    ? 'border-l-4 bg-[#FFF4EB] text-[#F47B20] dark:bg-[#3a2412]'
                                    : 'text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800',
                            )}
                            style={tab === item.id ? { borderColor: ORANGE } : undefined}
                        >
                            {item.icon}
                            {item.id === 'wifi' ? 'Wi-Fi de la placa' : item.label}
                        </button>
                    ))}
                    <div className="flex-1" />
                    <div className="px-2 text-xs text-gray-500 dark:text-gray-400">
                        {isConnected ? (
                            <>
                                {info?.version ? `Placa: FluidNC ${info.version}` : 'Placa conectada'}
                                <br />
                                {isNetwork ? `IP: ${port}` : info?.ip ? `IP: ${info.ip}` : 'Por USB'}
                            </>
                        ) : (
                            'Máquina desconectada'
                        )}
                    </div>
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
                    <Header title={TITLES[tab]} onClose={() => smartActions.close()} />
                    <NotSmartNotice />
                    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                        <TabBody tab={tab} />
                    </div>
                </div>
            </div>
        </div>
    );
}

/**
 * Monta la vista elegida (2, 3 o 4) cuando esta abierta. La 1 es una ruta propia.
 * Va en el menu lateral, junto a la consola.
 */
export function SmartHost() {
    const smart = useSmartState();
    const layout = useSmartLayout();
    const isSmart = useIsSmart();
    const rect = useVisualizerRect(smart.open && (layout === 2 || layout === 3));

    useEffect(() => {
        initSmartListeners();
    }, []);

    // La vista 1 es una pagina: no queda nada flotando
    useEffect(() => {
        if (layout === 1 && smart.open) {
            smartActions.close();
        }
    }, [layout]);

    // Con un modelo comun y sin placa Smart, se cierra
    useEffect(() => {
        if (!isSmart && smart.open) {
            smartActions.close();
        }
    }, [isSmart]);

    useEffect(() => {
        if (!smart.open) {
            return;
        }
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                smartActions.close();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [smart.open]);

    if (!smart.open || layout === 1) {
        return null;
    }

    let view: JSX.Element;
    if (layout === 2) {
        view = <SmartDrawer rect={rect} />;
    } else if (layout === 3) {
        view = <SmartFloating rect={rect} tab={smart.tab} />;
    } else {
        view = <SmartModal tab={smart.tab} />;
    }
    return createPortal(view, document.body);
}
