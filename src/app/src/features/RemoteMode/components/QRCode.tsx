import QRCode from 'react-qr-code';
import { FaCopy } from 'react-icons/fa';

import Button from 'app/components/Button';
import { toast } from 'app/lib/toaster';

import { copyToClipboard } from '../utils';

export function QRCodeDisplay({ address = '192.168.0.10:8000' }) {
    const handleCopy = async (address: string) => {
        const { success } = await copyToClipboard(address);

        if (success) {
            toast.success('Dirección copiada');
            return;
        }

        toast.error(
            'No se pudo copiar, copiala a mano.',
        );
    };

    const webAddress = `${address}`;
    const phoneAddress = `http://${address}/#/remote`;

    return (
        <div className="flex flex-col items-center text-sm text-gray-600 gap-4 px-4 justify-center dark:text-white">
            <h1 className="text-blue-500 text-2xl">Escaneá el código</h1>
            <p>Con la cámara del celular, para manejar la máquina</p>
            <div className="border-8 border-gray-900 dark:border-white rounded-md bg-white p-2">
                <QRCode size={200} value={phoneAddress} viewBox="0 0 200 200" />
            </div>
            <p>
                O escribí esta dirección en el navegador de otro equipo:
            </p>
            <div className="flex flex-row items-center gap-2  text-xs font-semibold text-blue-500 bg-gray-100 border border-gray-200 rounded-lg dark:bg-dark dark:border-gray-700 dark:text-white">
                <div className="px-2 select-text">{webAddress}</div>
                <Button
                    size="sm"
                    variant="secondary"
                    type="button"
                    className="flex flex-row items-center justify-center gap-1"
                    onClick={() => handleCopy(webAddress)}
                    text="Copiar"
                    icon={<FaCopy />}
                />
            </div>
        </div>
    );
}
