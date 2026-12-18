import { useEffect, useState } from 'react';
import cx from 'classnames';
import { LuRefreshCw, LuWifi, LuX, LuExternalLink } from 'react-icons/lu';

import { useWorkspaceState } from 'app/hooks/useWorkspaceState';

import { useMachineConnection } from './hooks';
import { FoundBoard, getKnownBoards, forgetBoard, smartActions, useSmartState } from './store';
import { Chip, Notice, SmartButton, Spinner } from './ui';
import { DirectSection, SpeedSection } from './DirectSection';

const IP = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

let autoScanned = false;

/** Estado de la conexion, maquinas encontradas en la red y conexion por IP. */
export function ConnectionSection({ compact }: { compact?: boolean }) {
    const smart = useSmartState();
    const { isConnected, port, isNetwork } = useMachineConnection();
    const workspace = useWorkspaceState() as { smartBoards?: FoundBoard[] };
    const [ip, setIp] = useState('');
    const info = smart.info;

    // La primera vez que se muestra, busca maquinas en la red
    useEffect(() => {
        if (!autoScanned && !isConnected) {
            autoScanned = true;
            smartActions.scanBoards();
        }
    }, []);

    const known = Array.isArray(workspace.smartBoards) ? workspace.smartBoards : getKnownBoards();
    const boards: FoundBoard[] = [...smart.scanned];
    known.forEach((board) => {
        if (!boards.some((b) => b.ip === board.ip)) {
            boards.push({ ...board, found: false });
        }
    });

    const connectTo = (address: string) => {
        if (isConnected) {
            smartActions.switchToWifi(address);
        } else {
            smartActions.connectByIp(address);
        }
    };

    const boardIp = info?.mode === 'STA' && info.connected ? info.ip : '';
    const canSwitchToWifi = isConnected && !isNetwork && Boolean(boardIp);

    return (
        <div className="flex flex-col gap-2.5" data-no-translate>
            <div className="flex flex-wrap items-center gap-2">
                {isConnected ? (
                    <Chip tone="green">● Conectada por {isNetwork ? 'Wi-Fi' : 'USB'}</Chip>
                ) : (
                    <Chip tone="gray">○ Desconectada</Chip>
                )}
                {isConnected && (
                    <span className="text-sm text-gray-600 dark:text-gray-300">
                        {info?.version ? `FluidNC ${info.version}` : ''}
                        {isNetwork ? ` · ${port}` : boardIp ? ` · IP ${boardIp}` : ''}
                    </span>
                )}
            </div>

            {canSwitchToWifi && (
                <Notice tone="blue">
                    <div className="flex items-center justify-between gap-2">
                        <span>
                            La placa también está en tu Wi-Fi ({boardIp}). Podés
                            manejarla sin cable.
                        </span>
                        <SmartButton kind="primary" small onClick={() => smartActions.switchToWifi(boardIp)}>
                            <LuWifi /> Pasar a Wi-Fi
                        </SmartButton>
                    </div>
                </Notice>
            )}

            <div className="flex flex-col gap-2 rounded-lg border border-[#FFD3B0] bg-[#FFF8F2] p-2.5 dark:border-[#4a2c12] dark:bg-[#22160c]">
                <span className="text-sm font-bold">Red propia de la máquina</span>
                <DirectSection compact={compact} />
            </div>

            <div className="flex items-center justify-between">
                <span className="text-sm text-gray-600 dark:text-gray-300">
                    Máquinas en tu Wi-Fi:
                </span>
                <SmartButton
                    small
                    onClick={() => smartActions.scanBoards()}
                    disabled={smart.boardsScanning}
                >
                    {smart.boardsScanning ? <Spinner /> : <LuRefreshCw />}
                    {smart.boardsScanning ? 'Buscando…' : 'Buscar'}
                </SmartButton>
            </div>

            <div className="flex flex-col gap-1.5">
                {boards.length === 0 && (
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                        {smart.boardsScanning
                            ? 'Buscando placas Smart en tu red…'
                            : 'No se encontró ninguna. Revisá que la máquina esté prendida y en el mismo Wi-Fi que la PC. Si la conectás una vez por USB, el programa aprende su IP y la encuentra la próxima vez; también podés escribirla abajo.'}
                    </p>
                )}
                {boards.slice(0, compact ? 3 : 6).map((board) => {
                    const active = isNetwork && port === board.ip;
                    return (
                        <div
                            key={board.ip}
                            className={cx(
                                'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5',
                                active
                                    ? 'border-[#F47B20] bg-[#FFF4EB] dark:bg-[#3a2412]'
                                    : 'border-gray-200 dark:border-gray-700',
                            )}
                        >
                            <div className="min-w-0 text-sm">
                                <div className="truncate font-bold">{board.name}</div>
                                <div className="text-xs text-gray-500 dark:text-gray-400">
                                    {board.ip}
                                    {active ? ' · conectada ahora' : board.found ? ' · en la red' : ' · usada antes'}
                                    {board.version ? ` · ${board.version}` : ''}
                                </div>
                            </div>
                            <div className="flex items-center gap-1">
                                {(board.found || active) && (
                                    <SmartButton
                                        small
                                        title="Abrir la página propia de la placa en el navegador"
                                        onClick={() => smartActions.abrirWebPlaca(board.ip)}
                                    >
                                        <LuExternalLink />
                                        Web
                                    </SmartButton>
                                )}
                                {active ? (
                                    <SmartButton onClick={() => smartActions.disconnect()}>
                                        Desconectar
                                    </SmartButton>
                                ) : (
                                    <SmartButton kind="primary" onClick={() => connectTo(board.ip)}>
                                        Conectar
                                    </SmartButton>
                                )}
                                {!board.found && !active && (
                                    <button
                                        type="button"
                                        title="Olvidar esta máquina"
                                        className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700"
                                        onClick={() => forgetBoard(board.ip)}
                                    >
                                        <LuX />
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>

            <form
                className="flex items-center gap-1.5"
                onSubmit={(event) => {
                    event.preventDefault();
                    if (IP.test(ip.trim())) {
                        connectTo(ip.trim());
                    }
                }}
            >
                <input
                    value={ip}
                    onChange={(event) => setIp(event.target.value)}
                    placeholder="Escribir IP: 192.168.0.___"
                    inputMode="decimal"
                    className="min-w-0 flex-1 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-900 outline-none focus:border-[#F47B20] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                />
                <SmartButton type="submit" disabled={!IP.test(ip.trim())}>
                    Conectar por IP
                </SmartButton>
            </form>
            <SpeedSection />
            {!compact && (
                <p className="text-xs text-gray-500 dark:text-gray-400">
                    La PC y la máquina tienen que estar en la misma red Wi-Fi.
                    Para darle Wi-Fi a la placa, conectala una vez por USB y
                    elegí la red en "Wi-Fi de la placa".
                </p>
            )}
        </div>
    );
}
