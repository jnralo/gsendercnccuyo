import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';

import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from 'app/components/shadcn/Dialog.tsx';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from 'app/components/shadcn/Select.tsx';
import { QRCodeDisplay } from 'app/features/RemoteMode/components/QRCode.tsx';
import Button from 'app/components/Button';
import { Switch } from 'app/components/shadcn/Switch';
import { toast } from 'app/lib/toaster';
import controller from 'app/lib/controller.ts';
import { RootState } from 'app/store/redux';
import { Confirm } from 'app/components/ConfirmationDialog/ConfirmationDialogLib.ts';
import { isIPv4 } from 'app/lib/utils';

import { actions } from './apiActions.ts';

/** Elige la dirección de la red de casa/taller (192.168.x.x, 10.x, 172.16-31.x). */
export function bestLanIp(list: string[]): string | null {
    const ips = (list || []).filter((ip) => isIPv4(ip) && !ip.startsWith('127.'));
    const score = (ip: string) => {
        if (/^192\.168\.56\./.test(ip)) return 1; // VirtualBox
        if (/^192\.168\./.test(ip)) return 4;
        if (/^10\./.test(ip)) return 3;
        if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
        return 0;
    };
    const sorted = [...ips].sort((a, b) => score(b) - score(a));
    return sorted[0] || null;
}

const ipc = () => (window as any).ipcRenderer;

type RemoteModeDialogProps = {
    showRemote: boolean;
    onClose: (open: boolean) => void;
    setHeadlessSettings: (settings: any) => void;
    remoteIp: string;
    remotePort: number;
    remoteOn: boolean;
};

export function RemoteModeDialog({
    showRemote,
    onClose,
    setHeadlessSettings,
    remoteIp,
    remotePort,
    remoteOn,
}: RemoteModeDialogProps) {
    const [port, setPort] = useState(8000);
    const [ip, setIp] = useState('127.0.0.1');
    const [remoteEnabled, setRemoteEnabled] = useState(false);
    const [dirty, setDirty] = useState(false);

    const ipList = useSelector((state: RootState) => state.preferences.ipList);
    const [redes, setRedes] = useState<{ nombre: string; tipo: string }[]>([]);
    const [firewallBusy, setFirewallBusy] = useState(false);

    useEffect(() => {
        remoteIp && setIp(remoteIp);
        remotePort && setPort(remotePort);
        remoteOn && setRemoteEnabled(remoteOn);
    }, [remoteIp, remotePort, remoteOn]);

    // Si todavía no se eligió una dirección de la red, proponer la mejor
    useEffect(() => {
        if (!remoteOn && (!ip || ip === '127.0.0.1' || ip === '0.0.0.0')) {
            const best = bestLanIp(ipList);
            best && setIp(best);
        }
    }, [ipList, remoteOn]);

    // Tipo de red de Windows (en una red "Pública" el celular no puede entrar)
    useEffect(() => {
        if (showRemote && ipc()) {
            ipc()
                .invoke('remote:perfil-red')
                .then((res: any) => res?.ok && setRedes(res.redes || []))
                .catch(() => {});
        }
    }, [showRemote]);

    // Activo de verdad = el programa ya está escuchando en esa dirección y puerto
    const activo =
        remoteOn &&
        window.location.hostname === remoteIp &&
        Number(window.location.port) === Number(remotePort);
    const redPublica = redes.find((r) => /public/i.test(r.tipo));

    async function permitirFirewall() {
        setFirewallBusy(true);
        try {
            const res = await ipc().invoke('remote:firewall');
            if (res?.status === 'ok') {
                toast.success('Listo: Windows ya deja entrar al celular.', {
                    position: 'bottom-right',
                });
            } else if (res?.status === 'cancelled') {
                toast.info('Se canceló el permiso de administrador.', {
                    position: 'bottom-right',
                });
            } else {
                toast.error('No se pudo cambiar el firewall de Windows.', {
                    position: 'bottom-right',
                });
            }
        } finally {
            setFirewallBusy(false);
        }
    }

    useEffect(() => {
        controller.listAllIps();
    }, [showRemote]);

    function toggleRemoteMode() {
        setDirty(true);
        setRemoteEnabled(!remoteEnabled);
    }

    function updatePort(e: React.ChangeEvent<HTMLInputElement>) {
        setDirty(true);
        e.preventDefault();
        setPort(Number(e.target.value));
    }

    function onIPSelect(v: string) {
        setDirty(true);
        setIp(v);
    }

    function onConfirmUpdate() {
        const payload = {
            ip,
            port,
            headlessStatus: remoteEnabled,
        };

        // Validations
        if (Number(port) < 1025 || Number(port) > 65535) {
            toast.error('El puerto tiene que estar entre 1025 y 65535.');
            return;
        }

        if (!isIPv4(ip)) {
            toast.error(`${ip} no es una dirección válida.`);
            return;
        }

        onClose(false);
        actions.saveSettings(payload);
        setHeadlessSettings(payload);
        toast.success('Guardado. El programa se reinicia para activar el control remoto.', {
            position: 'bottom-right',
        });
    }

    function saveRemotePreferences(e: React.FormEvent<HTMLButtonElement>) {
        e.preventDefault();

        Confirm({
            onConfirm: onConfirmUpdate,
            confirmLabel: 'Guardar y reiniciar',
            title: 'Control desde el celular',
            content:
                'Para aplicar el cambio, el programa se cierra y se vuelve a abrir solo. Si hay un trabajo cortando, esperá a que termine.',
        });
    }

    return (
        <Dialog open={showRemote} onOpenChange={onClose}>
            <DialogContent className="bg-white w-[780px] text-sm">
                <form>
                    <DialogHeader>
                        <DialogTitle>Control desde el celular</DialogTitle>
                    </DialogHeader>
                    <div className="grid grid-cols-2 text-gray-600 dark:text-gray-300">
                        <div className="flex flex-col gap-5 px-4">
                            <div className="flex flex-row gap-4 items-center">
                                <span className="font-bold dark:text-white">
                                    Activar el control desde el celular
                                </span>
                                <Switch
                                    onChange={toggleRemoteMode}
                                    checked={remoteEnabled}
                                />
                            </div>
                            <ol className="list-decimal ml-5 flex flex-col gap-1 dark:text-white">
                                <li>Prendé el interruptor de arriba.</li>
                                <li>
                                    Elegí la dirección de la red del taller (casi
                                    siempre empieza con 192.168).
                                </li>
                                <li>
                                    Tocá <b>Guardar</b>: el programa se reinicia solo.
                                </li>
                                <li>
                                    Con el celular en el <b>mismo Wi-Fi</b>, escaneá el
                                    código.
                                </li>
                            </ol>
                            <div className="flex flex-row w-full justify-between items-center gap-4">
                                <span className="dark:text-white">Dirección:</span>
                                <Select onValueChange={onIPSelect} value={ip}>
                                    <SelectTrigger className="">
                                        <SelectValue placeholder={ip} />
                                    </SelectTrigger>
                                    <SelectContent className="bg-white z-[10000]">
                                        {ipList.map((o) => (
                                            <SelectItem
                                                key={`${o}`}
                                                value={`${o}`}
                                            >
                                                {o}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="flex flex-row w-full justify-start items-center gap-4">
                                <span className="dark:text-white">Puerto:</span>
                                <input
                                    className="border border-gray-200 rounded p-2 focus:outline-none w-full dark:bg-dark dark:text-white"
                                    type="number"
                                    value={port}
                                    onChange={updatePort}
                                />
                            </div>
                            <Button
                                variant="primary"
                                disabled={!dirty}
                                onClick={saveRemotePreferences}
                            >
                                Guardar
                            </Button>
                            {ipc() && (
                                <div className="flex flex-col gap-2 border-t border-gray-200 dark:border-gray-700 pt-3">
                                    <span className="font-bold dark:text-white">
                                        ¿El celular no abre la página?
                                    </span>
                                    {redPublica && (
                                        <p className="text-orange-700 dark:text-orange-300">
                                            Windows tiene la red "{redPublica.nombre}"
                                            como <b>Pública</b> y así no deja entrar
                                            al celular. Cambiala a <b>Privada</b>:
                                            Configuración de Windows › Red e Internet ›
                                            tu red › Tipo de perfil de red.
                                        </p>
                                    )}
                                    <p className="dark:text-white">
                                        Dale permiso en el firewall de Windows (pide
                                        administrador, solo redes privadas):
                                    </p>
                                    <Button
                                        variant="secondary"
                                        disabled={firewallBusy}
                                        onClick={(e) => {
                                            e.preventDefault();
                                            permitirFirewall();
                                        }}
                                    >
                                        {firewallBusy
                                            ? 'Esperando permiso...'
                                            : 'Permitir en el firewall'}
                                    </Button>
                                </div>
                            )}
                        </div>

                        <div className="relative">
                            <QRCodeDisplay address={`${ip}:${port}`} />
                            {!activo && (
                                <div className="absolute inset-0 flex items-center justify-center bg-white/85 dark:bg-dark/90 px-6 text-center">
                                    <p className="font-semibold text-gray-700 dark:text-white">
                                        Todavía no está activo.
                                        <br />
                                        Prendé el interruptor, elegí la dirección y
                                        tocá Guardar. Cuando el programa se reinicie,
                                        el código va a funcionar.
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}
