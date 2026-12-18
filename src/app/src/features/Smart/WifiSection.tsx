import { useEffect, useState } from 'react';
import cx from 'classnames';
import { LuEye, LuEyeOff, LuLock, LuRefreshCw, LuExternalLink } from 'react-icons/lu';

import { useMachineConnection } from './hooks';
import { smartActions, useSmartState, wifiFailText } from './store';
import { Chip, Notice, SignalBars, SmartButton, Spinner } from './ui';

let autoScannedFor = '';

/** Red Wi-Fi de la placa: a cual esta conectada y lista para cambiarla. */
export function WifiSection({ compact }: { compact?: boolean }) {
    const smart = useSmartState();
    const { isConnected, isNetwork, port } = useMachineConnection();
    const [selected, setSelected] = useState<string | null>(null);
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const info = smart.info;
    const ready = isConnected && Boolean(info?.detected);
    const busy = Boolean(info?.busy) || smart.wifiApplying;

    // Busca redes una vez por conexion, la primera vez que se muestra
    useEffect(() => {
        if (ready && autoScannedFor !== port && !smart.wifiScanning) {
            autoScannedFor = port;
            smartActions.wifiScan();
        }
    }, [ready, port]);

    // Si el estado del Wi-Fi no llega (o la placa sigue arrancando), se vuelve a preguntar
    const unknown = ready && (!info?.mode || Boolean(info?.connecting));
    useEffect(() => {
        if (!unknown) {
            return undefined;
        }
        const timer = setInterval(() => {
            if (!smart.wifiScanning && !busy) {
                smartActions.refreshInfo();
            }
        }, 8000);
        return () => clearInterval(timer);
    }, [unknown, busy, smart.wifiScanning]);

    if (!isConnected) {
        return (
            <Notice>
                Conectá la máquina por USB o directo a su red propia (en
                "Conexión inalámbrica") para ver y cambiar la red Wi-Fi de la
                placa.
            </Notice>
        );
    }
    if (!info?.detected) {
        return (
            <Notice tone="amber">
                Esperando que la placa se identifique… Si no aparece nada, esta
                placa no tiene FluidNC (no es Smart).
            </Notice>
        );
    }

    const current = info.mode === 'STA' ? info.ssid : '';
    const currentSignal = smart.networks.find((n) => n.ssid === current)?.signal;
    const chosen = smart.networks.find((n) => n.ssid === selected) || null;
    const passwordOk = !chosen?.secure || password.length >= 8;

    return (
        <div className="flex flex-col gap-2.5" data-no-translate>
            {info.mode === 'STA' && info.connected && (
                <div className="flex items-center justify-between rounded-lg border border-[#BBF7D0] bg-[#ECFDF3] px-3 py-2 dark:border-[#14532d] dark:bg-[#052e1a]">
                    <div className="text-sm">
                        <div className="font-bold text-[#166534] dark:text-[#86efac]">
                            Conectada a: {info.ssid}
                        </div>
                        <div className="text-xs text-gray-600 dark:text-gray-300">
                            IP {info.ip}
                            {currentSignal !== undefined ? ` · señal ${currentSignal}%` : ''}
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {currentSignal !== undefined && (
                            <span className="text-[#16A34A]">
                                <SignalBars signal={currentSignal} />
                            </span>
                        )}
                        {info.ip && (
                            <SmartButton
                                small
                                title="Abre en el navegador la página propia de la placa (FluidNC WebUI)"
                                onClick={() => smartActions.abrirWebPlaca(info.ip)}
                            >
                                <LuExternalLink />
                                Abrir interfaz web
                            </SmartButton>
                        )}
                    </div>
                </div>
            )}
            {info.mode === 'STA' && !info.connected && info.connecting && (
                <Notice tone="blue">
                    Conectándose a "{info.ssid}"… La placa se está reiniciando; tarda unos segundos.
                </Notice>
            )}
            {info.mode === 'STA' && !info.connected && !info.connecting && info.ssid && (
                <Notice tone="amber">
                    {info.staError
                        ? wifiFailText(info.ssid, info.staError)
                        : `Configurada para "${info.ssid}" pero no se pudo conectar. Revisá la contraseña o acercá la máquina al router.`}
                </Notice>
            )}
            {info.mode === 'AP' && !(info.staSsid && info.staError) && (
                <Notice tone="blue">
                    Todavía no está en tu red: la placa armó su propia red "
                    {info.ssid}" (IP {info.ip}). Elegí tu Wi-Fi abajo.
                </Notice>
            )}
            {info.mode === 'AP' && info.staSsid && info.staError && (
                <Notice tone="amber">
                    {wifiFailText(info.staSsid, info.staError)} Mientras tanto la placa armó su propia red "
                    {info.ssid}".
                </Notice>
            )}
            {(info.wifiLog?.length ?? 0) > 0 && !(info.mode === 'STA' && info.connected) && (
                <details className="rounded-md border border-gray-200 px-2.5 py-1.5 text-xs dark:border-gray-700">
                    <summary className="cursor-pointer text-gray-600 dark:text-gray-300">
                        Detalle de la placa
                    </summary>
                    <pre className="mt-1.5 whitespace-pre-wrap break-all font-mono text-[11px] text-gray-600 dark:text-gray-300">
                        {info.wifiLog?.join('\n')}
                    </pre>
                </details>
            )}
            {(!info.mode || info.mode === 'OFF') && (
                <Notice>
                    {info.mode === 'OFF'
                        ? 'El Wi-Fi de la placa está apagado. Elegí una red para encenderlo.'
                        : 'Leyendo el estado del Wi-Fi…'}
                </Notice>
            )}

            <div className="flex items-center justify-between">
                <span className="text-sm text-gray-600 dark:text-gray-300">
                    Redes disponibles
                </span>
                <SmartButton
                    small
                    onClick={() => smartActions.wifiScan()}
                    disabled={smart.wifiScanning || busy}
                >
                    {smart.wifiScanning ? <Spinner /> : <LuRefreshCw />}
                    {smart.wifiScanning ? 'Buscando…' : 'Buscar'}
                </SmartButton>
            </div>

            <div
                className={cx(
                    'flex flex-col overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-700',
                    compact ? 'max-h-44' : 'max-h-64',
                )}
            >
                {smart.networks.length === 0 && (
                    <p className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
                        {smart.wifiScanning
                            ? 'La placa está buscando redes (tarda unos segundos)…'
                            : smart.wifiError || 'Tocá Buscar para ver las redes.'}
                    </p>
                )}
                {smart.networks.map((network, index) => {
                    const isCurrent = network.ssid === current && info.connected;
                    const isSelected = network.ssid === selected;
                    return (
                        <button
                            type="button"
                            key={network.ssid}
                            onClick={() => {
                                setSelected(network.ssid);
                                setPassword('');
                            }}
                            className={cx(
                                'flex items-center gap-2.5 px-3 py-1.5 text-left text-sm',
                                index > 0 && 'border-t border-gray-100 dark:border-gray-800',
                                isSelected
                                    ? 'bg-[#FFE3CC] dark:bg-[#3a2412]'
                                    : isCurrent
                                      ? 'bg-[#FFF4EB] dark:bg-gray-800'
                                      : 'hover:bg-gray-50 dark:hover:bg-gray-800',
                            )}
                        >
                            <SignalBars signal={network.signal} />
                            <span className={cx('flex-1 truncate', (isCurrent || isSelected) && 'font-bold')}>
                                {network.ssid}
                            </span>
                            {network.secure && <LuLock className="text-gray-500" />}
                            {isCurrent && <Chip tone="orange">Conectada</Chip>}
                        </button>
                    );
                })}
            </div>

            {chosen && (
                <form
                    className="flex flex-col gap-1.5"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (passwordOk && !busy) {
                            smartActions.wifiConnect(chosen.ssid, chosen.secure ? password : '');
                        }
                    }}
                >
                    <div className="flex items-stretch gap-1.5">
                        {chosen.secure && (
                            <div className="relative min-w-0 flex-1">
                                <input
                                    type={showPassword ? 'text' : 'password'}
                                    value={password}
                                    onChange={(event) => setPassword(event.target.value)}
                                    placeholder="Contraseña"
                                    autoComplete="off"
                                    className="w-full rounded-md border border-gray-300 bg-white py-1.5 pl-2.5 pr-8 text-sm text-gray-900 outline-none focus:border-[#F47B20] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                                />
                                <button
                                    type="button"
                                    title={showPassword ? 'Ocultar' : 'Mostrar'}
                                    onClick={() => setShowPassword(!showPassword)}
                                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-gray-500"
                                >
                                    {showPassword ? <LuEyeOff /> : <LuEye />}
                                </button>
                            </div>
                        )}
                        <SmartButton
                            type="submit"
                            kind="primary"
                            disabled={!passwordOk || busy}
                            className={chosen.secure ? undefined : 'flex-1'}
                        >
                            {smart.wifiApplying ? <Spinner /> : null}
                            Conectar la placa
                        </SmartButton>
                    </div>
                    {chosen.secure && password.length > 0 && password.length < 8 && (
                        <span className="text-xs text-[#DC2626]">
                            Las contraseñas de Wi-Fi tienen al menos 8 caracteres.
                        </span>
                    )}
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                        La placa se reinicia para usar la red nueva. Si la
                        contraseña está mal, arma su propia red ({info.mode === 'AP' && info.ssid ? `"${info.ssid}"` : 'CNC-Cuyo-…'}).
                    </span>
                    {isNetwork && (
                        <Notice tone="amber">
                            Estás conectado por Wi-Fi: la conexión se va a cortar.
                            Después buscá la máquina de nuevo en "Conexión".
                        </Notice>
                    )}
                </form>
            )}

            {smart.wifiNotice && (
                <Notice tone={smart.wifiNotice.kind === 'ok' ? 'green' : 'red'}>
                    {smart.wifiNotice.text}
                </Notice>
            )}
        </div>
    );
}
