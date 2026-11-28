import { useSelector } from 'react-redux';

import { useWorkspaceState } from 'app/hooks/useWorkspaceState';
import { RootState } from 'app/store/redux';

import { useSmartState } from './store';

/** Perfiles de maquina de la linea Smart (ver MachineCatalog/catalog.ts). */
export const SMART_PROFILE_IDS = [203, 204, 205];

export type SmartLayout = 1 | 2 | 3 | 4;

export const SMART_LAYOUTS: { id: SmartLayout; title: string }[] = [
    { id: 1, title: 'Sección "Smart" en el menú de la izquierda' },
    { id: 2, title: 'Botón "Smart" arriba, con panel a la derecha' },
    { id: 3, title: 'En la pantalla de trabajo: Conectar (Wi-Fi) y botón SD' },
    { id: 4, title: 'Ventana con pestañas, desde el indicador junto a Conectar' },
];

/** Las funciones Smart se muestran con un modelo Smart elegido o una placa FluidNC conectada. */
export function useIsSmart(): boolean {
    const workspace = useWorkspaceState() as { machineProfile?: { id?: number } };
    const { info } = useSmartState();
    return (
        SMART_PROFILE_IDS.includes(Number(workspace.machineProfile?.id)) ||
        Boolean(info?.detected)
    );
}

export function useSmartLayout(): SmartLayout {
    const workspace = useWorkspaceState() as { smartLayout?: number };
    const value = Number(workspace.smartLayout);
    return ([1, 2, 3, 4].includes(value) ? value : 2) as SmartLayout;
}

export interface MachineConnection {
    isConnected: boolean;
    port: string;
    isNetwork: boolean;
}

const IP = /^\d{1,3}(\.\d{1,3}){3}$/;

export function useMachineConnection(): MachineConnection {
    const isConnected = useSelector((state: RootState) => state.connection.isConnected);
    const port = useSelector((state: RootState) => state.connection.port) || '';
    return { isConnected, port, isNetwork: isConnected && IP.test(port) };
}

/** "214 KB", "1,2 MB" */
export const formatSize = (bytes: number) => {
    if (!Number.isFinite(bytes)) {
        return '';
    }
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    const digits = value < 10 && unit > 0 ? 1 : 0;
    return `${value.toFixed(digits).replace('.', ',')} ${units[unit]}`;
};

/** Convierte "7.40 GB" en bytes (para la barra de espacio usado). */
export const parseSize = (text = '') => {
    const match = String(text).match(/([\d.,]+)\s*([KMGT]?B)/i);
    if (!match) {
        return 0;
    }
    const value = Number(match[1].replace(',', '.'));
    const power = { B: 0, KB: 1, MB: 2, GB: 3, TB: 4 }[match[2].toUpperCase()] ?? 0;
    return value * 1024 ** power;
};
