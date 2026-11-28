import { useEffect, useRef, useState } from 'react';
import cx from 'classnames';
import { LuCable, LuFileCode, LuRefreshCw, LuUpload, LuWifi, LuX } from 'react-icons/lu';

import { Confirm } from 'app/components/ConfirmationDialog/ConfirmationDialogLib';

import { formatSize, parseSize, useMachineConnection } from './hooks';
import { smartActions, useSmartState } from './store';
import { Notice, SmartButton, Spinner } from './ui';

const ACCEPT = '.nc,.gcode,.gc,.ngc,.tap,.cnc,.txt';

/** Archivos de la tarjeta SD de la placa, con zona para arrastrar archivos. */
export function SdSection({ compact }: { compact?: boolean }) {
    const smart = useSmartState();
    const { isConnected, isNetwork } = useMachineConnection();
    const [dragging, setDragging] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);
    const info = smart.info;
    const ready = isConnected && Boolean(info?.detected);
    const busy = Boolean(info?.busy);
    const copying = smart.uploads.some((u) => u.state === 'progress');

    // Lee la tarjeta al mostrarse (una vez por conexion)
    useEffect(() => {
        if (ready && !smart.sdLoaded && !smart.sdLoading) {
            smartActions.sdList();
        }
    }, [ready, smart.sdLoaded]);

    const viaWifi = isNetwork || (info?.mode === 'STA' && info.connected);

    const onFiles = (files: FileList | null) => {
        if (!ready || !files || files.length === 0) {
            return;
        }
        smartActions.upload(files);
    };

    const deleteFile = (path: string, name: string) => {
        Confirm({
            title: 'Borrar archivo',
            content: `¿Borrar "${name}" de la tarjeta SD? No se puede deshacer.`,
            confirmLabel: 'Borrar',
            cancelLabel: 'Cancelar',
            onConfirm: () => smartActions.sdDelete(path),
        });
    };

    const used = parseSize(smart.space?.used);
    const total = parseSize(smart.space?.total);
    const usedPercent = total > 0 ? Math.min(100, Math.max(1, (used / total) * 100)) : 0;

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5" data-no-translate>
            <button
                type="button"
                aria-disabled={!ready}
                onClick={() => {
                    if (ready) {
                        inputRef.current?.click();
                    }
                }}
                onDragOver={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (ready) {
                        setDragging(true);
                    }
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setDragging(false);
                    onFiles(event.dataTransfer.files);
                }}
                className={cx(
                    'flex shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-3 text-center text-sm font-bold transition-colors',
                    compact ? 'py-3' : 'py-5',
                    ready
                        ? 'border-[#F47B20] text-[#9A3412] dark:text-[#FDBA74]'
                        : 'cursor-not-allowed border-gray-300 text-gray-400 dark:border-gray-600',
                    ready && (dragging ? 'bg-[#FFE3CC] dark:bg-[#4a2c12]' : 'bg-[#FFF4EB] dark:bg-[#3a2412]'),
                )}
            >
                <LuUpload className="h-6 w-6" style={{ color: ready ? '#F47B20' : undefined }} />
                {ready
                    ? compact
                        ? 'Arrastrá acá los archivos .nc / .gcode'
                        : 'Arrastrá acá los archivos .nc / .gcode para copiarlos a la tarjeta SD'
                    : 'Conectá la máquina (USB o Wi-Fi) para usar la tarjeta SD'}
                {ready && (
                    <span className="text-xs font-normal text-gray-600 dark:text-gray-300">
                        o tocá para elegirlos · se copian por{' '}
                        {viaWifi ? 'Wi-Fi (rápido)' : 'cable (lento: ~1 MB cada 2 min)'}
                    </span>
                )}
            </button>
            <input
                ref={inputRef}
                type="file"
                multiple
                accept={ACCEPT}
                className="hidden"
                onChange={(event) => {
                    onFiles(event.target.files);
                    event.target.value = '';
                }}
            />

            {isConnected && !info?.detected && (
                <Notice tone="amber">
                    Esperando que la placa se identifique… Si no aparece nada,
                    esta placa no tiene FluidNC (no es Smart).
                </Notice>
            )}

            {smart.uploads.length > 0 && (
                <div className="flex flex-col gap-1">
                    {smart.uploads.map((upload) => (
                        <div
                            key={upload.key}
                            className="flex items-center gap-2 rounded-lg border border-gray-200 px-2.5 py-1.5 text-sm dark:border-gray-700"
                        >
                            {upload.method === 'usb' ? (
                                <LuCable className="shrink-0 text-gray-500" title="Por cable" />
                            ) : (
                                <LuWifi className="shrink-0 text-gray-500" title="Por Wi-Fi" />
                            )}
                            <span className="w-2/5 min-w-0 truncate font-semibold">{upload.name}</span>
                            {upload.state === 'error' ? (
                                <span className="flex-1 text-xs text-[#DC2626] dark:text-[#fca5a5]">
                                    {upload.error}
                                </span>
                            ) : (
                                <div className="flex flex-1 items-center gap-2">
                                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                                        <div
                                            className={cx(
                                                'h-full rounded-full transition-all',
                                                upload.state === 'done' ? 'bg-[#22C55E]' : 'bg-[#F47B20]',
                                            )}
                                            style={{ width: `${upload.progress}%` }}
                                        />
                                    </div>
                                    <span className="w-16 text-right text-xs text-gray-600 dark:text-gray-300">
                                        {upload.state === 'done' ? 'Copiado' : `${upload.progress}%`}
                                    </span>
                                </div>
                            )}
                            {upload.state !== 'progress' && (
                                <button
                                    type="button"
                                    title="Quitar de la lista"
                                    className="text-gray-400 hover:text-gray-700"
                                    onClick={() => smartActions.clearUpload(upload.key)}
                                >
                                    <LuX />
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {ready && (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700">
                    <div className="flex items-center bg-gray-50 px-2.5 py-1.5 text-xs font-semibold text-gray-500 dark:bg-gray-800 dark:text-gray-400">
                        <span className="flex-1">Archivo</span>
                        <span className="w-20">Tamaño</span>
                        <span className="flex w-[8.5rem] items-center justify-end gap-1">
                            Acciones
                            <button
                                type="button"
                                title="Volver a leer la tarjeta"
                                disabled={smart.sdLoading || busy}
                                onClick={() => smartActions.sdList()}
                                className="ml-1 rounded p-0.5 hover:bg-gray-200 dark:hover:bg-gray-700"
                            >
                                {smart.sdLoading ? <Spinner /> : <LuRefreshCw />}
                            </button>
                        </span>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto">
                        {smart.sdError && (
                            <div className="px-2.5 py-2">
                                <Notice tone="red">{smart.sdError}</Notice>
                            </div>
                        )}
                        {!smart.sdError && smart.sdLoaded && smart.files.length === 0 && (
                            <p className="px-2.5 py-3 text-sm text-gray-500 dark:text-gray-400">
                                La tarjeta está vacía. Arrastrá archivos acá arriba.
                            </p>
                        )}
                        {!smart.sdLoaded && smart.sdLoading && (
                            <p className="flex items-center gap-2 px-2.5 py-3 text-sm text-gray-500">
                                <Spinner /> Leyendo la tarjeta…
                            </p>
                        )}
                        {smart.files.map((file, index) => {
                            const folder = file.path.split('/').slice(1, -1).join('/');
                            const opening = smart.opening === file.path;
                            return (
                                <div
                                    key={file.path}
                                    className={cx(
                                        'flex items-center px-2.5 py-1.5 text-sm',
                                        index > 0 && 'border-t border-gray-100 dark:border-gray-800',
                                    )}
                                >
                                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                        <LuFileCode className="shrink-0 text-gray-400" />
                                        <span className="truncate font-semibold" title={file.path}>
                                            {folder && (
                                                <span className="font-normal text-gray-500">{folder}/</span>
                                            )}
                                            {file.name}
                                        </span>
                                    </span>
                                    <span className="w-20 text-gray-600 dark:text-gray-300">
                                        {formatSize(file.size)}
                                    </span>
                                    <span className="flex w-[8.5rem] justify-end gap-1">
                                        <SmartButton
                                            kind="blue"
                                            small
                                            title="Abrir en el programa para verlo o cortarlo desde la PC"
                                            disabled={busy || copying || Boolean(smart.opening)}
                                            onClick={() => smartActions.sdOpen(file.path)}
                                        >
                                            {opening ? <Spinner /> : null}
                                            Abrir
                                        </SmartButton>
                                        <SmartButton
                                            kind="danger"
                                            small
                                            disabled={busy || copying}
                                            onClick={() => deleteFile(file.path, file.name)}
                                        >
                                            Borrar
                                        </SmartButton>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {ready && smart.space && (
                <div className="flex shrink-0 items-center gap-2">
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                        <div className="h-full bg-[#F47B20]" style={{ width: `${usedPercent}%` }} />
                    </div>
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                        Tarjeta SD: {smart.space.used.replace('.', ',')} usados de{' '}
                        {smart.space.total.replace('.', ',')}
                    </span>
                </div>
            )}
        </div>
    );
}
