import { useEffect } from 'react';

import pubsub from 'pubsub-js';

import store from 'app/store';

import { useWorkspaceState } from './useWorkspaceState';

/**
 * Modo oscuro y tema de la interfaz.
 * - html.dark: modo oscuro (igual que siempre).
 * - html.tema-cncuyo: interfaz nueva de CNC Cuyo. Solo cambia colores, letra e iconos;
 *   con "Interfaz clásica" en Configuración se vuelve a la de antes.
 */
export const useDarkMode = () => {
    const {
        enableDarkMode = false,
        cncuyoInterfazClasica = false,
        cncuyoTemaInicial = false,
    } = useWorkspaceState();

    // La primera vez que se ve la interfaz nueva arranca en oscuro, que es como se diseñó.
    // Después respeta lo que elija el usuario con el botón de la luna.
    useEffect(() => {
        if (!cncuyoInterfazClasica && !cncuyoTemaInicial) {
            store.set('workspace.cncuyoTemaInicial', true);
            store.set('workspace.enableDarkMode', true);
        }
    }, [cncuyoInterfazClasica, cncuyoTemaInicial]);

    useEffect(() => {
        document.documentElement.classList.toggle('tema-cncuyo', !cncuyoInterfazClasica);
        // El visualizador toma los colores del tema: avisarle que los vuelva a leer
        pubsub.publish('theme:refresh');
    }, [cncuyoInterfazClasica]);

    useEffect(() => {
        if (enableDarkMode) {
            document.documentElement.classList.add('dark');
        } else {
            document.documentElement.classList.remove('dark');
        }
    }, [enableDarkMode]);
};
