import { useEffect, useState } from 'react';
import { LuLink, LuX } from 'react-icons/lu';

import { useMachineConnection } from './hooks';
import { smartActions, useSmartState } from './store';
import { Notice, ORANGE, SmartButton, Spinner } from './ui';

let listedFor = '';

/**
 * Pendant inalambrico (control remoto ESP-NOW): abre la vinculacion de la placa
 * ($ESPNow/Pair, forma corta $EP) por 60 segundos para sumar un pendant.
 */
export function PendantSection({ compact }: { compact?: boolean }) {
    const smart = useSmartState();
    const { isConnected, port } = useMachineConnection();
    const info = smart.info;
    const ready = isConnected && Boolean(info?.detected);
    const { asking, until, list, notice } = smart.pendant;
    const [now, setNow] = useState(Date.now());
    const pairing = until > now;

    // Pendants guardados en la placa: se piden una vez por conexion
    useEffect(() => {
        if (ready && listedFor !== port) {
            listedFor = port;
            smartActions.pendantList();
        }
        if (!isConnected) {
            listedFor = '';
        }
    }, [ready, port, isConnected]);

    // Cuenta regresiva de la ventana de vinculacion
    useEffect(() => {
        if (!until) {
            return undefined;
        }
        const timer = setInterval(() => {
            const t = Date.now();
            setNow(t);
            if (t >= until) {
                clearInterval(timer);
                smartActions.pendantExpired();
            }
        }, 250);
        return () => clearInterval(timer);
    }, [until]);

    if (!isConnected) {
        return (
            <Notice>
                Conectá la máquina (por USB o Wi-Fi) para vincularle un pendant.
            </Notice>
        );
    }
    if (!info?.detected) {
        return (
            <Notice tone="amber">
                Esperando que la placa se identifique… El pendant inalámbrico
                funciona solo con placas FluidNC (línea Smart).
            </Notice>
        );
    }

    const seconds = Math.max(0, Math.ceil((until - now) / 1000));
    const total = 60;

    return (
        <div className="flex flex-col gap-2.5" data-no-translate>
            {!pairing && (
                <>
                    <p className="text-sm text-gray-600 dark:text-gray-300">
                        Este botón pone la placa en modo vinculación durante un
                        minuto para sumar un control remoto inalámbrico. Se hace una sola vez
                        por pendant: después se conecta solo al prender la máquina.
                    </p>
                    <SmartButton
                        kind="primary"
                        onClick={() => smartActions.pendantPair()}
                        disabled={asking || Boolean(info.busy)}
                        className={compact ? undefined : 'self-start'}
                    >
                        {asking ? <Spinner /> : <LuLink />}
                        {asking ? 'Abriendo vinculación…' : 'Vincular pendant'}
                    </SmartButton>
                </>
            )}

            {pairing && (
                <div
                    className="flex flex-col gap-2 rounded-lg border-2 px-3 py-2.5"
                    style={{ borderColor: ORANGE }}
                    role="status"
                    aria-live="polite"
                >
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-gray-900 dark:text-white">
                            Placa en modo vinculación
                        </span>
                        <span
                            className="font-mono text-2xl font-extrabold tabular-nums"
                            style={{ color: ORANGE }}
                        >
                            {seconds} s
                        </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded bg-gray-200 dark:bg-gray-700">
                        <div
                            className="h-full rounded transition-[width] duration-200"
                            style={{
                                width: `${Math.min(100, (seconds / total) * 100)}%`,
                                backgroundColor: ORANGE,
                            }}
                        />
                    </div>
                    <ol className="ml-4 list-decimal text-sm text-gray-700 dark:text-gray-200">
                        <li>Prendé el pendant cerca de la máquina.</li>
                        <li>
                            En el pendant tocá <b>Menú › Estado › FluidNC</b> y, en
                            el recuadro <b>Conexión</b>, <b>Vincular</b>.
                        </li>
                        <li>Esperá el aviso de «Pendant vinculado».</li>
                    </ol>
                    <SmartButton
                        small
                        onClick={() => smartActions.pendantCancel()}
                        className="self-end"
                    >
                        <LuX />
                        Cancelar
                    </SmartButton>
                </div>
            )}

            {notice && !pairing && (
                <Notice
                    tone={
                        notice.kind === 'ok'
                            ? 'green'
                            : notice.kind === 'error'
                              ? 'red'
                              : 'blue'
                    }
                >
                    {notice.text}
                </Notice>
            )}

            {list !== null && (
                <div className="text-xs text-gray-500 dark:text-gray-400">
                    {list.length === 0
                        ? 'Esta placa todavía no tiene pendants vinculados.'
                        : `Pendants vinculados a esta placa: ${list.length}`}
                    {list.length > 0 && (
                        <span className="ml-1 font-mono">
                            ({list.map((mac) => mac.slice(-5).toUpperCase()).join(', ')})
                        </span>
                    )}
                </div>
            )}
        </div>
    );
}
