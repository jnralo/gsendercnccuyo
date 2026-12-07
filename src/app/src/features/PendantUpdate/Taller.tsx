// Taller (oculto): grabar el firmware CNC Cuyo en pantallas nuevas y registrar
// pendants en el portero. Se abre con Ctrl+Alt+Shift+P. Sin la clave del taller
// no hace nada; la clave no se guarda en la PC.

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { LuRefreshCw, LuX } from 'react-icons/lu';

import { ipc, ghost, primary, ProgressBar, usePendantState, PendantPort } from './index';

const PLACAS: Record<string, string> = {
    cyd28: 'Pantalla 2,8" (JC2432W328C)',
};

const estadoTexto = (port: PendantPort) => {
    if (port.tipo === 'pendant' && port.id) {
        return `Pendant CNC Cuyo ${port.id.version} · ${port.id.mac} · ${port.id.clave ? 'con clave' : 'sin registrar'}`;
    }
    if (port.tipo === 'maquina') {
        return 'Máquina (no se toca)';
    }
    if (port.tipo === 'desconocido') {
        return 'Pantalla sin firmware CNC Cuyo (o con uno viejo)';
    }
    if (port.tipo === 'revisando') {
        return 'Revisando…';
    }
    if (port.tipo === 'ocupado') {
        return `Ocupado: ${port.error || 'lo usa otro programa'}`;
    }
    return 'Sin revisar';
};

export function PendantTaller() {
    const [open, setOpen] = useState(false);
    const [ports, setPorts] = useState<PendantPort[]>([]);
    const [clave, setClave] = useState('');
    const [cliente, setCliente] = useState('');
    const [placa, setPlaca] = useState('cyd28');
    const [busy, setBusy] = useState('');
    const [confirmar, setConfirmar] = useState('');
    const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);
    const { progress } = usePendantState();

    const refresh = useCallback(async () => {
        const renderer = ipc();
        if (!renderer) {
            return;
        }
        setPorts(await renderer.invoke('cncuyo:pendant-taller-ports'));
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.ctrlKey && e.altKey && e.shiftKey && e.code === 'KeyP') {
                e.preventDefault();
                setOpen(true);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        if (open) {
            refresh();
        } else {
            setClave('');
        }
    }, [open, refresh]);

    if (!open || !ipc()) {
        return null;
    }

    const run = async (portPath: string, label: string, fn: () => Promise<string>) => {
        setBusy(portPath);
        setConfirmar('');
        setMensaje(null);
        try {
            setMensaje({ ok: true, texto: await fn() });
        } catch (err) {
            setMensaje({ ok: false, texto: `${label}: ${err instanceof Error ? err.message : String(err)}` });
        } finally {
            setBusy('');
            refresh();
        }
    };

    const call = async (channel: string, arg: unknown) => {
        const result = await ipc()!.invoke(channel, arg);
        if (!result?.ok) {
            throw new Error(result?.error || 'Error');
        }
        return result;
    };

    const revisar = (portPath: string) =>
        run(portPath, 'Revisar', async () => {
            const r = await call('cncuyo:pendant-probe', portPath);
            return `${portPath}: ${estadoTexto(r)}`;
        });

    const grabar = (portPath: string) =>
        run(portPath, 'Grabar', async () => {
            const r = await call('cncuyo:pendant-taller-grabar', { path: portPath, placa, claveTaller: clave });
            return `Grabado ${r.version} en ${portPath}. Falta registrarlo.`;
        });

    const registrar = (portPath: string) =>
        run(portPath, 'Registrar', async () => {
            const r = await call('cncuyo:pendant-taller-alta', { path: portPath, claveTaller: clave, cliente });
            return r.nuevo
                ? `Pendant ${r.mac} registrado${cliente ? ` para ${cliente}` : ''}. Ya puede recibir actualizaciones.`
                : `El pendant ${r.mac} ya estaba registrado: se le volvió a grabar su clave.`;
        });

    const preparar = (portPath: string) =>
        run(portPath, 'Preparar', async () => {
            const g = await call('cncuyo:pendant-taller-grabar', { path: portPath, placa, claveTaller: clave });
            const r = await call('cncuyo:pendant-taller-alta', { path: portPath, claveTaller: clave, cliente });
            return `Listo: ${g.version} grabado y pendant ${r.mac} registrado${cliente ? ` para ${cliente}` : ''}.`;
        });

    const sinClave = clave.trim().length === 0;

    return createPortal(
        <div
            className="fixed inset-0 flex items-center justify-center bg-black/50"
            style={{ zIndex: 1000 }}
            data-no-translate
        >
            <div className="flex max-h-[90vh] w-[720px] flex-col gap-3 overflow-y-auto rounded-xl bg-white p-5 text-gray-900 shadow-2xl dark:bg-dark dark:text-gray-100">
                <div className="flex items-center justify-between">
                    <div className="text-lg font-extrabold">Taller · Pendants CNC Cuyo</div>
                    <button
                        type="button"
                        className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                        onClick={() => !busy && setOpen(false)}
                        title="Cerrar"
                    >
                        <LuX />
                    </button>
                </div>

                <div className="grid grid-cols-3 gap-3 text-sm">
                    <label className="flex flex-col gap-1">
                        <span className="font-semibold">Clave del taller</span>
                        <input
                            type="password"
                            autoComplete="off"
                            value={clave}
                            onChange={(e) => setClave(e.target.value)}
                            className="rounded-md border border-gray-300 px-2 py-1.5 dark:border-gray-600 dark:bg-gray-800"
                        />
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="font-semibold">Cliente</span>
                        <input
                            type="text"
                            value={cliente}
                            onChange={(e) => setCliente(e.target.value)}
                            placeholder="Nombre del cliente"
                            className="rounded-md border border-gray-300 px-2 py-1.5 dark:border-gray-600 dark:bg-gray-800"
                        />
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="font-semibold">Pantalla</span>
                        <select
                            value={placa}
                            onChange={(e) => setPlaca(e.target.value)}
                            className="rounded-md border border-gray-300 px-2 py-1.5 dark:border-gray-600 dark:bg-gray-800"
                        >
                            {Object.entries(PLACAS).map(([value, label]) => (
                                <option key={value} value={value}>
                                    {label}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
                <span className="text-xs text-gray-500">
                    La clave está en la hoja Config de la planilla “Registro de pendants CNC Cuyo”. No se guarda en esta PC.
                </span>

                <div className="flex items-center justify-between">
                    <span className="font-semibold">Puertos USB</span>
                    <button type="button" className={ghost} onClick={refresh} disabled={Boolean(busy)}>
                        <LuRefreshCw /> Actualizar
                    </button>
                </div>

                {ports.length === 0 && (
                    <span className="text-sm text-gray-500">No hay ninguna pantalla enchufada.</span>
                )}

                {ports.map((port) => {
                    const working = busy === port.path;
                    const esPendant = port.tipo === 'pendant';
                    const esMaquina = port.tipo === 'maquina';
                    return (
                        <div
                            key={port.path}
                            className="flex flex-col gap-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700"
                        >
                            <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="font-bold">{port.path}</div>
                                    <div className="truncate text-sm text-gray-600 dark:text-gray-300">
                                        {estadoTexto(port)}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className={ghost}
                                    disabled={Boolean(busy)}
                                    onClick={() => revisar(port.path)}
                                >
                                    Revisar
                                </button>
                            </div>

                            {!esMaquina && (
                                <div className="flex flex-wrap gap-2">
                                    {!esPendant && confirmar !== port.path && (
                                        <button
                                            type="button"
                                            className={primary}
                                            disabled={Boolean(busy) || sinClave}
                                            onClick={() => setConfirmar(port.path)}
                                        >
                                            Preparar pendant nuevo
                                        </button>
                                    )}
                                    {!esPendant && confirmar === port.path && (
                                        <>
                                            <span className="self-center text-sm font-semibold text-[#991B1B]">
                                                ¿Seguro que {port.path} es la pantalla y no la máquina?
                                            </span>
                                            <button
                                                type="button"
                                                className={primary}
                                                onClick={() => preparar(port.path)}
                                            >
                                                Sí, grabar y registrar
                                            </button>
                                            <button type="button" className={ghost} onClick={() => setConfirmar('')}>
                                                Cancelar
                                            </button>
                                        </>
                                    )}
                                    {esPendant && (
                                        <>
                                            <button
                                                type="button"
                                                className={primary}
                                                disabled={Boolean(busy) || sinClave}
                                                onClick={() => registrar(port.path)}
                                            >
                                                {port.id?.clave ? 'Registrar de nuevo' : 'Registrar'}
                                            </button>
                                            <button
                                                type="button"
                                                className={ghost}
                                                disabled={Boolean(busy) || sinClave}
                                                onClick={() => grabar(port.path)}
                                            >
                                                Grabar última versión
                                            </button>
                                        </>
                                    )}
                                </div>
                            )}

                            {working && progress?.path === port.path && (
                                <div className="flex flex-col gap-1">
                                    <ProgressBar percent={progress.percent} />
                                    <span className="text-xs text-gray-500">
                                        {progress.etapa === 'grabando'
                                            ? `Grabando… ${progress.percent}%`
                                            : progress.etapa === 'reiniciando'
                                              ? 'Reiniciando…'
                                              : 'Descargando…'}
                                    </span>
                                </div>
                            )}
                            {working && progress?.path !== port.path && (
                                <span className="text-xs text-gray-500">Trabajando…</span>
                            )}
                        </div>
                    );
                })}

                {mensaje && (
                    <span
                        className={
                            mensaje.ok
                                ? 'rounded-md bg-[#ECFDF5] px-3 py-2 text-sm text-[#065F46]'
                                : 'rounded-md bg-[#FEF2F2] px-3 py-2 text-sm text-[#991B1B]'
                        }
                    >
                        {mensaje.texto}
                    </span>
                )}
            </div>
        </div>,
        document.body,
    );
}
