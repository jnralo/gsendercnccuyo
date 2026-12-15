import { useEffect, useState } from 'react';
import { NavLink } from 'react-router';
import pubsub from 'pubsub-js';
import cx from 'classnames';
import { LuGrid3X3, LuRuler, LuScan } from 'react-icons/lu';

import store from 'app/store';
import { useTemaNuevo } from 'app/hooks/useTema';
import { useWorkspaceState } from 'app/hooks/useWorkspaceState';

const KEY = 'widgets.visualizer.cncuyoVista';

const OPCIONES = [
    { id: 'mesa', label: 'Mesa', title: 'Grilla del tamaño de la mesa, números cada 100 mm', Icon: LuGrid3X3 },
    { id: 'trabajo', label: 'Trabajo', title: 'Grilla solo alrededor del archivo, con sus medidas', Icon: LuScan },
    { id: 'reglas', label: 'Reglas', title: 'Vista desde arriba con reglas en mm', Icon: LuRuler },
] as const;

/**
 * Interfaz nueva: botones para cambiar la grilla del visualizador y el tamaño de la
 * mesa (sale del modelo de máquina elegido; tocándolo se abre la lista de modelos).
 */
export function VistaGrilla() {
    const nuevo = useTemaNuevo();
    const workspace = useWorkspaceState() as {
        machineProfile?: { name?: string; mm?: { width?: number; depth?: number } };
    };
    const [vista, setVista] = useState<string>(() => store.get(KEY, 'mesa'));
    const medida = `${workspace.machineProfile?.mm?.width}x${workspace.machineProfile?.mm?.depth}`;

    // Al elegir otro modelo, el visualizador vuelve a dibujar la mesa con su medida
    useEffect(() => {
        if (nuevo) {
            pubsub.publish('cncuyo:mesa');
        }
    }, [medida, nuevo]);

    if (!nuevo) {
        return null;
    }

    const elegir = (id: string) => {
        if (id === vista) {
            return;
        }
        const anterior = vista;
        setVista(id);
        store.set(KEY, id);
        pubsub.publish('cncuyo:vista', { vista: id, anterior });
    };

    const mm = workspace.machineProfile?.mm;
    const ancho = Math.round(Number(mm?.width) || 0);
    const fondo = Math.round(Number(mm?.depth) || 0);

    return (
        <div
            className={cx('absolute left-3 z-10 flex flex-col items-start gap-1.5', vista === 'reglas' ? 'top-9 left-9' : 'top-3')}
            data-no-translate
        >
            <div className="cn-vistas" role="group" aria-label="Vista de la grilla">
                {OPCIONES.map(({ id, label, title, Icon }) => (
                    <button
                        key={id}
                        type="button"
                        title={title}
                        aria-pressed={vista === id}
                        className={cx('cn-vista', { 'cn-vista-on': vista === id })}
                        onClick={() => elegir(id)}
                    >
                        <Icon aria-hidden />
                        <span>{label}</span>
                    </button>
                ))}
            </div>
            {ancho > 0 && fondo > 0 && (
                <NavLink
                    to="/models"
                    className="cn-mesa"
                    title="La medida de la mesa sale del modelo de máquina. Tocá para cambiarlo."
                >
                    Mesa {ancho} × {fondo} mm
                    {workspace.machineProfile?.name ? ` · ${workspace.machineProfile.name}` : ''}
                </NavLink>
            )}
        </div>
    );
}
