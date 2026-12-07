// FluidNC: aviso cuando la placa tiene configurada una espera al encender o apagar
// la fresadora (spinup_ms / spindown_ms). Mientras espera no hace nada mas, asi
// que el rele y los movimientos responden tarde. Con un clic se saca la espera de
// la placa y el programa espera solo al encender la fresadora dentro de un trabajo.

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { LuTimer, LuX } from 'react-icons/lu';

import controller from 'app/lib/controller';
import store from 'app/store';
import { noticeRoot } from 'app/features/AppUpdate/noticeRoot';

const ORANGE = '#F47B20';

interface SpindleInfo {
    name: string;
    spinup: number;
    spindown: number;
}

interface FixResult {
    changed?: boolean;
    spinup?: number;
    spindown?: number;
    error?: string | null;
}

const seconds = (ms: number) => `${(ms / 1000).toLocaleString('es-AR', { maximumFractionDigits: 1 })} s`;

let dismissedThisSession = false;

export function SpindleDelayNotice() {
    const [spindles, setSpindles] = useState<SpindleInfo[] | null>(null);
    const [phase, setPhase] = useState<'ask' | 'working' | 'done' | 'error'>('ask');
    const [message, setMessage] = useState('');

    useEffect(() => {
        const onDelay = (payload: { spindles: SpindleInfo[] }) => {
            if (dismissedThisSession || !payload?.spindles?.length) {
                return;
            }
            setSpindles(payload.spindles);
            setPhase('ask');
        };
        const onFixed = (result: FixResult) => {
            if (result?.error) {
                setPhase('error');
                setMessage(result.error);
                return;
            }
            const spinup = Number(result?.spinup || 0);
            if (spinup > 0) {
                // Los trabajos siguen esperando a que la fresa llegue a velocidad
                const delay = Math.ceil(spinup / 100) / 10;
                store.set('widgets.spindle.delay', delay);
                controller.command('settings:updated', { spindleDelay: delay });
            }
            setPhase('done');
            setMessage(
                spinup > 0
                    ? `Listo: la placa responde al instante. Los trabajos esperan ${seconds(spinup)} después de encender la fresadora.`
                    : 'Listo: la placa responde al instante.',
            );
        };
        const onClose = () => setSpindles(null);
        controller.addListener('fluidnc:spindleDelay', onDelay);
        controller.addListener('fluidnc:spindleDelayFixed', onFixed);
        controller.addListener('serialport:close', onClose);
        return () => {
            controller.removeListener('fluidnc:spindleDelay', onDelay);
            controller.removeListener('fluidnc:spindleDelayFixed', onFixed);
            controller.removeListener('serialport:close', onClose);
        };
    }, []);

    if (!spindles) {
        return null;
    }

    const spinup = Math.max(...spindles.map((sp) => sp.spinup));
    const spindown = Math.max(...spindles.map((sp) => sp.spindown));
    const close = () => {
        dismissedThisSession = phase !== 'done';
        setSpindles(null);
    };

    const waits = [
        spinup > 0 ? `${seconds(spinup)} después de encender` : '',
        spindown > 0 ? `${seconds(spindown)} después de apagar` : '',
    ]
        .filter(Boolean)
        .join(' y ');

    return createPortal(
        <div
            className="pointer-events-auto flex w-[380px] flex-col gap-2.5 rounded-xl border border-gray-200 border-t-4 bg-white p-4 text-gray-900 shadow-2xl dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            style={{ borderTopColor: ORANGE }}
            role="dialog"
            aria-label="Espera de la fresadora"
            data-no-translate
        >
            <div className="flex items-start gap-3">
                <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-white"
                    style={{ backgroundColor: ORANGE }}
                >
                    <LuTimer />
                </span>
                <div className="min-w-0 flex-1">
                    <div className="text-base font-extrabold">
                        {phase === 'done' ? 'Fresadora sin demora' : 'La fresadora responde tarde'}
                    </div>
                    {phase !== 'done' && (
                        <div className="text-sm text-gray-600 dark:text-gray-300">
                            La placa está configurada para esperar {waits} la fresadora. Mientras espera no
                            hace nada más: por eso el relé y los movimientos responden tarde.
                        </div>
                    )}
                </div>
                {phase !== 'working' && (
                    <button
                        type="button"
                        title="Cerrar"
                        onClick={close}
                        className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700"
                    >
                        <LuX />
                    </button>
                )}
            </div>

            {phase === 'ask' && (
                <>
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                        Al corregirlo, la placa responde al instante y el programa espera{' '}
                        {spinup > 0 ? seconds(spinup) : 'ese tiempo'} solo al encender la fresadora dentro de un
                        trabajo, para que la fresa llegue a velocidad antes de cortar.
                    </span>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            className="flex-1 rounded-md border border-[#F47B20] bg-[#F47B20] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#E06A10]"
                            onClick={() => {
                                setPhase('working');
                                controller.command('fluidnc:spindleDelayFix');
                            }}
                        >
                            Corregir
                        </button>
                        <button
                            type="button"
                            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-dark dark:text-gray-200 dark:hover:bg-gray-700"
                            onClick={close}
                        >
                            Ahora no
                        </button>
                    </div>
                </>
            )}

            {phase === 'working' && (
                <span className="text-sm text-gray-600 dark:text-gray-300">Guardando en la placa…</span>
            )}

            {phase === 'done' && (
                <>
                    <span className="rounded-md bg-[#ECFDF5] px-2.5 py-1.5 text-sm text-[#065F46]">{message}</span>
                    <button
                        type="button"
                        className="rounded-md border border-[#F47B20] bg-[#F47B20] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#E06A10]"
                        onClick={close}
                    >
                        Listo
                    </button>
                </>
            )}

            {phase === 'error' && (
                <>
                    <span className="rounded-md bg-[#FEF2F2] px-2.5 py-1.5 text-sm text-[#991B1B]">{message}</span>
                    <button
                        type="button"
                        className="rounded-md border border-[#F47B20] bg-[#F47B20] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#E06A10]"
                        onClick={() => {
                            setPhase('working');
                            controller.command('fluidnc:spindleDelayFix');
                        }}
                    >
                        Reintentar
                    </button>
                </>
            )}
        </div>,
        noticeRoot(),
    );
}
