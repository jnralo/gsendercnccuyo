import { useWorkspaceState } from './useWorkspaceState';

/**
 * Interfaz nueva de CNC Cuyo (true) o la clásica de antes (false).
 * Solo cambia la apariencia; el comportamiento es el mismo en las dos.
 */
export const useTemaNuevo = () => {
    const { cncuyoInterfazClasica = false } = useWorkspaceState();
    return !cncuyoInterfazClasica;
};

/** Menú lateral de la interfaz nueva: true = con nombres, false = solo íconos. */
export const useMenuConNombres = () => {
    const { cncuyoMenuNombres = true } = useWorkspaceState();
    return cncuyoMenuNombres !== false;
};
