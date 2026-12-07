import { useEffect, useRef, useState } from 'react';
import pubsub from 'pubsub-js';
import { LuGraduationCap, LuRefreshCw } from 'react-icons/lu';

import { appUpdate } from 'app/features/AppUpdate';
import { toast } from 'app/lib/toaster';

const ITEMS = [
    {
        label: 'Primeros pasos',
        description: 'Elegir modelo, conectar y probar la máquina',
        action: () => pubsub.publish('cncuyo:setup:open'),
    },
    {
        label: 'Conocer la pantalla',
        description: 'Para qué sirve cada botón',
        action: () => pubsub.publish('cncuyo:tour:start', 'interface'),
    },
    {
        label: 'Hacer mi primer trabajo',
        description: 'Del archivo a la pieza cortada, paso a paso',
        action: () => pubsub.publish('cncuyo:tour:start', 'first-job'),
    },
];

/** Boton "Tutorial" de la barra superior, con las guias disponibles. */
export function TutorialMenu({ buttonClass }: { buttonClass: string }) {
    const [open, setOpen] = useState(false);
    const [checking, setChecking] = useState(false);
    const ref = useRef<HTMLDivElement>(null);

    const checkUpdates = async () => {
        setChecking(true);
        try {
            const result = await appUpdate.checkNow();
            if (result.error === 'offline') {
                toast.error('No hay conexión a internet. Revisala y probá de nuevo.', {
                    position: 'bottom-right',
                });
            } else if (result.error === 'server') {
                // Hay internet pero GitHub no contesto: no se puede saber si hay version nueva
                toast.info(
                    'Tenés internet, pero el servidor de actualizaciones no respondió. Probá de nuevo en unos minutos.',
                    { position: 'bottom-right' },
                );
            } else if (!result.latest) {
                // Version de prueba (1.6.7-N): se muestra como se ve el aviso, sin descargar
                if (/-\d+$/.test(String(result.current || ''))) {
                    appUpdate.preview(result.current);
                    toast.info(
                        `Versión de prueba ${result.current}: no hay una publicada más nueva. Te muestro cómo se ve el aviso.`,
                        { position: 'bottom-right' },
                    );
                } else {
                    toast.success(`No hay actualizaciones nuevas: tenés la última versión (${result.current}).`, {
                        position: 'bottom-right',
                    });
                }
            }
            setOpen(false);
        } catch (err) {
            toast.error(
                'No se pudo buscar actualizaciones. Revisá la conexión a internet.',
                { position: 'bottom-right' },
            );
        } finally {
            setChecking(false);
        }
    };

    useEffect(() => {
        if (!open) {
            return;
        }
        const onClick = (event: MouseEvent) => {
            if (ref.current && !ref.current.contains(event.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener('mousedown', onClick);
        return () => document.removeEventListener('mousedown', onClick);
    }, [open]);

    return (
        <div className="relative" ref={ref}>
            <button
                type="button"
                className={`${buttonClass} gap-1`}
                title="Tutoriales"
                data-tour="tutorial"
                onClick={() => setOpen(!open)}
            >
                <LuGraduationCap />
                <span className="max-2xl:hidden">Tutorial</span>
            </button>
            {open && (
                <div className="absolute right-0 top-10 w-72 rounded-lg border border-gray-300 bg-white shadow-xl dark:bg-dark dark:border-gray-600 z-50 overflow-hidden">
                    {ITEMS.map((item) => (
                        <button
                            type="button"
                            key={item.label}
                            className="w-full text-left px-3 py-2 hover:bg-orange-50 dark:hover:bg-gray-700 border-b last:border-b-0 border-gray-200 dark:border-gray-700"
                            onClick={() => {
                                setOpen(false);
                                item.action();
                            }}
                        >
                            <span className="block text-sm font-semibold text-gray-900 dark:text-white">
                                {item.label}
                            </span>
                            <span className="block text-xs text-gray-500 dark:text-gray-400">
                                {item.description}
                            </span>
                        </button>
                    ))}
                    {appUpdate.isAvailable() && (
                        <button
                            type="button"
                            className="flex w-full items-center gap-2 bg-gray-50 px-3 py-2 text-left text-sm font-semibold text-gray-700 hover:bg-orange-50 disabled:opacity-60 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
                            disabled={checking}
                            onClick={checkUpdates}
                        >
                            <LuRefreshCw className={checking ? 'animate-spin' : undefined} />
                            {checking ? 'Buscando…' : 'Buscar actualizaciones'}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}
