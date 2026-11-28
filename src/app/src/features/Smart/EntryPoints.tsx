// Accesos a las funciones Smart segun la vista elegida:
// 1 item "Smart" del menu lateral (en navbar), 2 boton arriba a la derecha,
// 3 pestaña Wi-Fi en Conectar + boton SD junto a Cargar archivo,
// 4 indicador "Smart · IP" junto a Conectar.

import { ReactNode, useState } from 'react';
import cx from 'classnames';
import { LuCable, LuWifi } from 'react-icons/lu';
import { MdSdCard } from 'react-icons/md';

import { ConnectionSection } from './ConnectionSection';
import { useIsSmart, useMachineConnection, useSmartLayout } from './hooks';
import { smartActions, useSmartState } from './store';
import { ORANGE } from './ui';

/** Verde si la maquina se maneja o puede manejarse por Wi-Fi. */
function useWifiOnline() {
    const { info } = useSmartState();
    const { isNetwork } = useMachineConnection();
    return isNetwork || Boolean(info?.mode === 'STA' && info.connected);
}

/** Vista 2: boton "Smart" en los accesos rapidos de arriba. */
export function SmartTopButton({ buttonClass }: { buttonClass: string }) {
    const isSmart = useIsSmart();
    const layout = useSmartLayout();
    const smart = useSmartState();
    const online = useWifiOnline();
    if (!isSmart || layout !== 2) {
        return null;
    }
    return (
        <button
            type="button"
            className={cx(buttonClass, 'gap-1', {
                '!border-[#F47B20] !bg-[#FFF4EB] !text-[#9A3412] dark:!bg-orange-950 dark:!text-orange-300':
                    smart.open,
            })}
            title="Máquina Smart: Wi-Fi y tarjeta SD"
            data-tour="smart-button"
            onClick={() => (smart.open ? smartActions.close() : smartActions.open())}
        >
            <LuWifi className={online ? 'text-[#16A34A]' : undefined} />
            <span className="max-2xl:hidden">Smart</span>
            <span
                className={cx(
                    'h-2 w-2 rounded-full max-2xl:hidden',
                    online ? 'bg-[#22C55E]' : 'bg-gray-400',
                )}
            />
        </button>
    );
}

/** Vista 4: indicador junto a Conectar que abre la ventana. */
export function SmartChip() {
    const isSmart = useIsSmart();
    const layout = useSmartLayout();
    const { info } = useSmartState();
    const { isNetwork, port } = useMachineConnection();
    const online = useWifiOnline();
    if (!isSmart || layout !== 4) {
        return null;
    }
    const ip = isNetwork ? port : info?.mode === 'STA' && info.connected ? info.ip : '';
    return (
        <button
            type="button"
            title="Máquina Smart: Wi-Fi y tarjeta SD"
            data-tour="smart-button"
            data-no-translate
            onClick={() => smartActions.open()}
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border-2 bg-[#FFF4EB] px-3 text-sm font-bold text-[#9A3412] hover:bg-[#FFE3CC] max-sm:hidden dark:bg-[#3a2412] dark:text-[#FDBA74]"
            style={{ borderColor: ORANGE }}
        >
            <LuWifi className={online ? 'text-[#16A34A]' : 'text-gray-400'} />
            Smart
            {ip && <span className="font-semibold max-xl:hidden">· {ip}</span>}
        </button>
    );
}

/** Vista 3: boton "SD" al lado de Cargar archivo. */
export function SmartSdButton() {
    const isSmart = useIsSmart();
    const layout = useSmartLayout();
    const smart = useSmartState();
    if (!isSmart || layout !== 3) {
        return null;
    }
    const active = smart.open;
    return (
        <>
            <div className="w-0.5 bg-blue-500" />
            <button
                type="button"
                title="Tarjeta SD de la máquina"
                data-tour="smart-button"
                data-no-translate
                onClick={() => (active ? smartActions.close() : smartActions.open('sd'))}
                className={cx(
                    'flex h-full items-center gap-1.5 px-3 text-sm font-extrabold',
                    active
                        ? 'bg-[#FFE3CC] text-[#9A3412] dark:bg-[#4a2c12] dark:text-[#FDBA74]'
                        : 'text-[#9A3412] hover:bg-[#FFF4EB] dark:text-[#FDBA74] dark:hover:bg-[#3a2412]',
                )}
            >
                <MdSdCard className="h-5 w-5" />
                SD
            </button>
        </>
    );
}

/** Vista 3: pestañas USB / Wi-Fi dentro del menu de Conectar. */
export function SmartConnectTabs({ usb }: { usb: ReactNode }) {
    const isSmart = useIsSmart();
    const layout = useSmartLayout();
    const [tab, setTab] = useState<'usb' | 'wifi'>('usb');
    if (!isSmart || layout !== 3) {
        return <>{usb}</>;
    }
    return (
        <div className="flex w-[360px] flex-col bg-white dark:bg-dark" data-no-translate>
            <div className="m-2 flex rounded-lg bg-gray-100 p-0.5 dark:bg-gray-800">
                {(
                    [
                        ['usb', 'USB (cable)', <LuCable key="i" />],
                        ['wifi', 'Wi-Fi', <LuWifi key="i" />],
                    ] as const
                ).map(([id, label, icon]) => (
                    <button
                        type="button"
                        key={id}
                        onClick={(event) => {
                            event.stopPropagation();
                            setTab(id);
                        }}
                        className={cx(
                            'flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-sm font-bold',
                            tab === id
                                ? 'bg-white text-[#F47B20] shadow dark:bg-dark'
                                : 'text-gray-500 hover:text-gray-800 dark:text-gray-400',
                        )}
                    >
                        {icon}
                        {label}
                    </button>
                ))}
            </div>
            {tab === 'usb' ? (
                usb
            ) : (
                <div className="px-3 pb-3 text-gray-900 dark:text-gray-100">
                    <ConnectionSection compact />
                </div>
            )}
        </div>
    );
}
