// Aviso "Controladora detectada": el programa ya no se conecta solo a la placa.
// Mientras no hay conexion revisa los puertos USB y, cuando aparece una placa,
// ofrece conectarse con un clic.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import pubsub from 'pubsub-js';
import { LuUsb, LuX } from 'react-icons/lu';

import { RootState } from 'app/store/redux';
import { noticeRoot } from 'app/features/AppUpdate/noticeRoot';
import { ipc, usePendantState } from 'app/features/PendantUpdate';
import { refreshPorts } from './utils/connection';

const ORANGE = '#F47B20';
const POLL_MS = 2500;
// Sin el proceso principal (navegador) no hay quien distinga el pendant: se espera un poco
const SETTLE_MS = 1500;
// Con el proceso principal: le da tiempo a empezar a revisar el puerto
const MAIN_SETTLE_MS = 3500;

interface PortLike {
    port: string;
    manufacturer?: string;
    inuse?: boolean;
}

export function ControllerNotice() {
    const isConnected = useSelector((s: RootState) => s.connection.isConnected);
    const ports = useSelector((s: RootState) => (s.connection.ports || []) as PortLike[]);
    const pendant = usePendantState();
    const [, setTick] = useState(0);
    const firstSeen = useRef(new Map<string, number>());
    const dismissed = useRef(new Set<string>());
    const [connecting, setConnecting] = useState('');

    // Mientras no hay conexion, se revisan los puertos seguido
    useEffect(() => {
        if (isConnected) {
            setConnecting('');
            return undefined;
        }
        refreshPorts();
        const timer = setInterval(() => {
            refreshPorts();
            setTick((n) => n + 1);
        }, POLL_MS);
        return () => clearInterval(timer);
    }, [isConnected]);

    // Puertos que desaparecen: se olvidan (al volver a enchufar se avisa de nuevo)
    const present = new Set(ports.map((p) => p.port));
    Array.from(firstSeen.current.keys()).forEach((port) => {
        if (!present.has(port)) {
            firstSeen.current.delete(port);
            dismissed.current.delete(port);
        }
    });
    ports.forEach((p) => {
        if (!firstSeen.current.has(p.port)) {
            firstSeen.current.set(p.port, Date.now());
        }
    });

    if (isConnected) {
        return null;
    }

    const watched = new Map(pendant.ports.map((p) => [p.path, p.tipo]));
    const withMain = Boolean(ipc());
    const candidates = ports.filter((p) => {
        if (p.inuse || dismissed.current.has(p.port)) {
            return false;
        }
        const tipo = watched.get(p.port);
        if (tipo === 'pendant' || tipo === 'revisando') {
            // Puede ser el pendant: se espera a que el proceso principal lo identifique
            return false;
        }
        if (tipo) {
            return true;
        }
        // Puertos que el proceso principal no revisa (otros chips USB)
        const settle = withMain ? MAIN_SETTLE_MS : SETTLE_MS;
        return Date.now() - (firstSeen.current.get(p.port) || 0) > settle;
    });

    if (candidates.length === 0) {
        return null;
    }

    const connect = (port: string) => {
        setConnecting(port);
        pubsub.publish('cncuyo:connect', { port, type: 'USB' });
        setTimeout(() => setConnecting(''), 20000);
    };

    const dismiss = (port: string) => {
        dismissed.current.add(port);
        setTick((n) => n + 1);
    };

    return createPortal(
        <div
            className="pointer-events-auto flex w-[380px] flex-col gap-2.5 rounded-xl border border-gray-200 border-t-4 bg-white p-4 text-gray-900 shadow-2xl dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            style={{ borderTopColor: ORANGE }}
            role="dialog"
            aria-label="Controladora detectada"
            data-no-translate
        >
            {candidates.map((p) => (
                <div key={p.port} className="flex items-start gap-3">
                    <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-white"
                        style={{ backgroundColor: ORANGE }}
                    >
                        <LuUsb />
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <div>
                            <div className="text-base font-extrabold">Controladora detectada</div>
                            <div className="truncate text-sm text-gray-600 dark:text-gray-300">
                                {p.port}
                                {p.manufacturer ? ` · ${p.manufacturer}` : ''}
                            </div>
                        </div>
                        <div className="flex gap-2">
                            <button
                                type="button"
                                disabled={Boolean(connecting)}
                                onClick={() => connect(p.port)}
                                className="flex-1 rounded-md border border-[#F47B20] bg-[#F47B20] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#E06A10] disabled:cursor-wait disabled:opacity-70"
                            >
                                {connecting === p.port ? 'Conectando…' : 'Conectar'}
                            </button>
                            <button
                                type="button"
                                onClick={() => dismiss(p.port)}
                                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-dark dark:text-gray-200 dark:hover:bg-gray-700"
                            >
                                Ahora no
                            </button>
                        </div>
                    </div>
                    <button
                        type="button"
                        title="Cerrar"
                        onClick={() => dismiss(p.port)}
                        className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700"
                    >
                        <LuX />
                    </button>
                </div>
            ))}
        </div>,
        noticeRoot(),
    );
}
