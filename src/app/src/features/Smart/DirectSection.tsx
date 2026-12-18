import { useEffect, useState } from 'react';
import { LuRadio, LuRefreshCw, LuUndo2, LuGauge } from 'react-icons/lu';

import { useMachineConnection } from './hooks';
import {
    AP_IP,
    directActions,
    initDirectListeners,
    rateDownload,
    rateLatency,
    SpeedResult,
    useDirectState,
} from './directo';
import { useSmartState } from './store';
import { Notice, SignalBars, SmartButton, Spinner } from './ui';

const BUSY_TEXT: Record<string, string> = {
    board: 'Reiniciando la máquina…',
    pc: 'Cambiando el Wi-Fi de la PC…',
    connecting: 'Conectando…',
    returning: 'Volviendo al Wi-Fi del taller…',
    searching: 'Buscando la máquina…',
};

/**
 * Red propia de la placa (CNC-Cuyo-XXXX): la PC se conecta directo a la maquina,
 * sin router. Se puede usar con la placa nueva (todavia sin Wi-Fi del taller) o
 * despues, cuando ya tiene el Wi-Fi del taller.
 */
export function DirectSection({ compact }: { compact?: boolean }) {
    const direct = useDirectState();
    const smart = useSmartState();
    const { isConnected, port } = useMachineConnection();
    const [confirming, setConfirming] = useState(false);
    const [manualSsid, setManualSsid] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const info = smart.info;
    const busy = direct.phase !== 'idle';
    const onBoardAp = isConnected && port === AP_IP;

    useEffect(() => {
        initDirectListeners();
        directActions.refreshPc();
    }, []);

    // Sin maquina conectada se buscan las redes de placas que ve la PC
    useEffect(() => {
        if (!isConnected && !busy) {
            directActions.scanAps();
        }
    }, [isConnected]);

    const pc = direct.pc;
    const manualOnly = pc && pc.supported === false;
    const pcOnBoard = Boolean(pc?.onBoard);

    const status = busy ? (
        <div className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
            <Spinner />
            {direct.message?.text || BUSY_TEXT[direct.phase]}
        </div>
    ) : (
        direct.message && (
            <Notice tone={direct.message.kind === 'ok' ? 'green' : direct.message.kind === 'error' ? 'red' : 'blue'}>
                {direct.message.text}
            </Notice>
        )
    );

    // 1) Conectado por la red propia: volver al taller
    if (onBoardAp) {
        return (
            <div className="flex flex-col gap-2" data-no-translate>
                <Notice tone="green">
                    Conectado directo a la máquina{direct.ssid ? ` (red "${direct.ssid}")` : ''}, sin router.
                </Notice>
                {status}
                <SmartButton
                    onClick={() => directActions.backToShop()}
                    disabled={busy || !direct.staSsid}
                    title={direct.staSsid ? '' : 'Primero elegí el Wi-Fi del taller en "Wi-Fi de la placa"'}
                >
                    <LuUndo2 />
                    Volver al Wi-Fi del taller{direct.staSsid ? ` (${direct.staSsid})` : ''}
                </SmartButton>
                {!direct.staSsid && (
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                        Para dejarla en el Wi-Fi del taller elegí la red en "Wi-Fi de la placa": la PC vuelve sola a tu red.
                    </span>
                )}
            </div>
        );
    }

    // 2) Conectada por USB o por el Wi-Fi del taller: pasar a la red propia
    if (isConnected) {
        if (!info?.detected) {
            return null;
        }
        return (
            <div className="flex flex-col gap-2" data-no-translate>
                {status}
                {!confirming ? (
                    <SmartButton onClick={() => setConfirming(true)} disabled={busy || info.busy}>
                        <LuRadio />
                        Conectar directo a la red de la máquina
                    </SmartButton>
                ) : (
                    <Notice tone="amber">
                        <div className="flex flex-col gap-2">
                            <span>
                                La máquina se reinicia y arma su propia red
                                {info.mode === 'AP' && info.ssid ? ` "${info.ssid}"` : ' (CNC-Cuyo-…)'}. La PC se
                                pasa a esa red y el programa se vuelve a conectar solo. Mientras tanto la PC queda
                                sin internet. ¿Seguir?
                            </span>
                            <div className="flex gap-2">
                                <SmartButton
                                    kind="primary"
                                    small
                                    onClick={() => {
                                        setConfirming(false);
                                        directActions.useOwnNetwork();
                                    }}
                                >
                                    Sí, conectar directo
                                </SmartButton>
                                <SmartButton small onClick={() => setConfirming(false)}>
                                    Cancelar
                                </SmartButton>
                            </div>
                        </div>
                    </Notice>
                )}
                {!compact && (
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                        Sirve si el Wi-Fi del taller anda lento o se corta: la PC habla directo con la máquina.
                    </span>
                )}
            </div>
        );
    }

    // 3) Sin conexion: entrar a la red que arma la placa
    return (
        <div className="flex flex-col gap-2" data-no-translate>
            {status}
            {pcOnBoard && !busy && (
                <Notice tone="blue">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>La PC está en la red de la máquina "{pc?.ssid}".</span>
                        <div className="flex gap-1.5">
                            <SmartButton kind="primary" small onClick={() => directActions.connectManually()}>
                                Conectar
                            </SmartButton>
                            <SmartButton small onClick={() => directActions.pcBack()}>
                                Volver a mi Wi-Fi
                            </SmartButton>
                        </div>
                    </div>
                </Notice>
            )}

            {manualOnly ? (
                <Notice>
                    Conectá la PC a la red de la máquina (CNC-Cuyo-…, clave de fábrica 12345678) desde el ícono de
                    Wi-Fi y tocá
                    <SmartButton small className="ml-1.5" onClick={() => directActions.connectManually()}>
                        Ya estoy en la red
                    </SmartButton>
                </Notice>
            ) : (
                <>
                    <div className="flex items-center justify-between">
                        <span className="text-sm text-gray-600 dark:text-gray-300">Redes de máquinas cerca:</span>
                        <SmartButton small onClick={() => directActions.scanAps()} disabled={direct.apsScanning || busy}>
                            {direct.apsScanning ? <Spinner /> : <LuRefreshCw />}
                            {direct.apsScanning ? 'Buscando…' : 'Buscar'}
                        </SmartButton>
                    </div>
                    {pc?.location && (
                        <Notice tone="amber">
                            Windows no deja ver las redes sin la ubicación activada (Configuración &gt; Privacidad &gt;
                            Ubicación). Podés escribir el nombre de la red abajo.
                        </Notice>
                    )}
                    {direct.aps.length === 0 && !direct.apsScanning && !pc?.location && (
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            No se ve ninguna. La red propia aparece con la placa nueva, cuando no logra entrar al
                            Wi-Fi del taller, o si la pasás a red propia estando conectado.
                        </p>
                    )}
                    {direct.aps.map((ap) => (
                        <div
                            key={ap.ssid}
                            className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 px-2.5 py-1.5 dark:border-gray-700"
                        >
                            <span className="flex min-w-0 items-center gap-2 text-sm font-bold">
                                <SignalBars signal={ap.signal} />
                                <span className="truncate">{ap.ssid}</span>
                            </span>
                            <SmartButton kind="primary" small disabled={busy} onClick={() => directActions.joinBoardAp(ap.ssid)}>
                                Conectar directo
                            </SmartButton>
                        </div>
                    ))}
                    <form
                        className="flex items-center gap-1.5"
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (manualSsid.trim()) {
                                directActions.joinBoardAp(manualSsid.trim());
                            }
                        }}
                    >
                        <input
                            value={manualSsid}
                            onChange={(event) => setManualSsid(event.target.value)}
                            placeholder={direct.ssid || 'Nombre: CNC-Cuyo-____'}
                            className="min-w-0 flex-1 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-900 outline-none focus:border-[#F47B20] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                        />
                        <SmartButton type="submit" small disabled={!manualSsid.trim() || busy}>
                            Entrar
                        </SmartButton>
                    </form>
                    <button
                        type="button"
                        className="self-start text-xs text-gray-500 underline dark:text-gray-400"
                        onClick={() => setShowPassword(!showPassword)}
                    >
                        {showPassword ? 'Ocultar clave de la red' : 'Cambiar la clave de la red de la máquina'}
                    </button>
                    {showPassword && (
                        <input
                            value={direct.password}
                            onChange={(event) => directActions.setPassword(event.target.value)}
                            placeholder="12345678"
                            className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-900 outline-none focus:border-[#F47B20] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                        />
                    )}
                </>
            )}
        </div>
    );
}

function Rating({ text }: { text: string }) {
    const color =
        text === 'excelente' || text === 'buena'
            ? 'text-[#16A34A]'
            : text === 'regular'
              ? 'text-amber-600'
              : 'text-[#DC2626]';
    return <span className={`font-bold ${color}`}>{text}</span>;
}

function ResultLine({ result }: { result: SpeedResult }) {
    if (result.error) {
        return <span className="text-[#DC2626]">{result.error}</span>;
    }
    return (
        <span>
            {result.latency && (
                <>
                    Respuesta <b>{Math.round(result.latency.median)} ms</b> (<Rating text={rateLatency(result.latency.median)} />)
                </>
            )}
            {result.download && (
                <>
                    {' · '}Descarga <b>{Math.round(result.download.kbps)} KB/s</b> (
                    <Rating text={rateDownload(result.download.kbps)} />)
                </>
            )}
        </span>
    );
}

/** "Medir velocidad": tiempo de respuesta de la placa y descarga de su servidor web. */
export function SpeedSection() {
    const direct = useDirectState();
    const smart = useSmartState();
    const { isConnected, port } = useMachineConnection();
    const { speed } = direct;
    const info = smart.info;

    useEffect(() => {
        initDirectListeners();
    }, []);

    if (!isConnected || !info?.detected) {
        return null;
    }
    const last = speed.last;
    const onShopWifi = port !== AP_IP && last?.via === 'wifi';
    const slow = last?.latency && last.latency.median > 80;

    return (
        <div className="flex flex-col gap-2 border-t border-gray-200 pt-2.5 dark:border-gray-700" data-no-translate>
            <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold">Probar la conexión</span>
                <SmartButton small onClick={() => directActions.speedTest()} disabled={speed.running || info.busy}>
                    {speed.running ? <Spinner /> : <LuGauge />}
                    {speed.running
                        ? speed.step === 'download'
                            ? 'Midiendo descarga…'
                            : 'Midiendo respuesta…'
                        : 'Medir velocidad'}
                </SmartButton>
            </div>
            {last && !speed.running && (
                <div className="rounded-lg border border-gray-200 px-3 py-2 text-sm leading-relaxed dark:border-gray-700">
                    <div className="text-xs text-gray-500 dark:text-gray-400">{last.label}</div>
                    <ResultLine result={last} />
                    {last.latency && !last.error && (
                        <div className="text-xs text-gray-500 dark:text-gray-400">
                            Entre {Math.round(last.latency.min)} y {Math.round(last.latency.max)} ms
                            {last.latency.lost > 0 ? ` · ${last.latency.lost} sin respuesta` : ''}
                            {!last.download && last.via === 'usb' ? ' · la descarga se mide con la placa en una red' : ''}
                        </div>
                    )}
                    {last.latency?.psMode && !/^none$/i.test(last.latency.psMode) && (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-300">
                            La placa tiene el ahorro de energía del Wi-Fi prendido ({last.latency.psMode}): responde más
                            lento.
                            <SmartButton small onClick={() => directActions.wifiPowerSaveOff()}>
                                Apagarlo y reiniciar la placa
                            </SmartButton>
                        </div>
                    )}
                    {onShopWifi && slow && (
                        <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                            El Wi-Fi del taller responde lento. Probá "Conectar directo a la red de la máquina" y
                            medí de nuevo para comparar.
                        </div>
                    )}
                </div>
            )}
            {speed.history.length > 1 && (
                <details className="text-xs text-gray-600 dark:text-gray-300">
                    <summary className="cursor-pointer">Mediciones anteriores (para comparar)</summary>
                    <ul className="mt-1 flex flex-col gap-1">
                        {speed.history.map((item) => (
                            <li key={item.at}>
                                <span className="text-gray-500">
                                    {new Date(item.at).toLocaleString('es-AR', {
                                        day: '2-digit',
                                        month: '2-digit',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                    })}{' '}
                                    · {item.label}:
                                </span>{' '}
                                <ResultLine result={item} />
                            </li>
                        ))}
                    </ul>
                    <button type="button" className="mt-1 underline" onClick={() => directActions.clearSpeedHistory()}>
                        Borrar mediciones
                    </button>
                </details>
            )}
            <span className="text-xs text-gray-500 dark:text-gray-400">
                Referencia: respuesta menor a 80 ms y descarga de más de 120 KB/s es buena.
            </span>
        </div>
    );
}
