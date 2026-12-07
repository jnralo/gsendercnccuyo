// Aviso mientras la placa no confirma una orden (por ejemplo encender la
// fresadora). En ese tiempo el programa no manda movimientos: llegarian tarde.

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { LuHourglass } from 'react-icons/lu';

import controller from 'app/lib/controller';
import { toast } from 'app/lib/toaster';

interface Waiting {
    line: string;
    ms: number;
}

export const describeCommand = (line: string): string => {
    const text = String(line || '').trim().toUpperCase();
    if (/^M0?[34]\b|\bM0?[34]\b/.test(text)) {
        return 'Encendiendo la fresadora';
    }
    if (/^M0?5\b|\bM0?5\b/.test(text)) {
        return 'Apagando la fresadora';
    }
    if (/^\$H/.test(text)) {
        return 'Buscando el origen (homing)';
    }
    if (/^M0?[78]\b|\bM0?[78]\b/.test(text)) {
        return 'Encendiendo la aspiradora';
    }
    if (/^M0?9\b|\bM0?9\b/.test(text)) {
        return 'Apagando la aspiradora';
    }
    return `Esperando que la máquina confirme "${line}"`;
};

let lastBlockedToast = 0;

export function MachineWaitNotice() {
    const [waiting, setWaiting] = useState<Waiting | null>(null);

    useEffect(() => {
        const onWaiting = (payload: Waiting | null) => {
            setWaiting(payload && payload.line ? payload : null);
        };
        const onJogBlocked = (payload: Waiting) => {
            const now = Date.now();
            if (now - lastBlockedToast < 2500) {
                return;
            }
            lastBlockedToast = now;
            toast.warning(
                `Movimiento no enviado: la máquina todavía está con "${payload?.line || 'la orden anterior'}". Probá de nuevo cuando termine.`,
                { position: 'top-center' },
            );
        };
        const onClose = () => setWaiting(null);
        controller.addListener('controller:waiting', onWaiting);
        controller.addListener('controller:jogBlocked', onJogBlocked);
        controller.addListener('serialport:close', onClose);
        return () => {
            controller.removeListener('controller:waiting', onWaiting);
            controller.removeListener('controller:jogBlocked', onJogBlocked);
            controller.removeListener('serialport:close', onClose);
        };
    }, []);

    if (!waiting) {
        return null;
    }

    return createPortal(
        <div
            className="pointer-events-none fixed left-1/2 top-16 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-amber-900 shadow-xl dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
            style={{ zIndex: 960 }}
            role="status"
            data-no-translate
        >
            <LuHourglass className="h-5 w-5 shrink-0 animate-pulse" />
            <div className="flex flex-col leading-tight">
                <span className="text-sm font-bold">
                    {describeCommand(waiting.line)}… {(waiting.ms / 1000).toFixed(0)} s
                </span>
                <span className="text-xs">
                    Los movimientos quedan en pausa hasta que la máquina responda.
                </span>
            </div>
        </div>,
        document.body,
    );
}
