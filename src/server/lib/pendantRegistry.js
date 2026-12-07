/*
 * Pendant CNC Cuyo: puertos USB compartidos entre el proceso principal y el server.
 *
 * El proceso principal (electron-app/pendant.js) identifica que puertos son
 * pendants y los abre un momento para hablar con ellos. El server no tiene que
 * ofrecerlos como maquina ni intentar abrirlos mientras estan ocupados. Los dos
 * corren en el mismo proceso pero salen de bundles distintos, por eso el estado
 * vive en un objeto global y no en variables del modulo.
 */

const registry = () => {
    if (!global.__cncuyoPendant) {
        global.__cncuyoPendant = { pendants: new Set(), busy: new Map() };
    }
    return global.__cncuyoPendant;
};

const key = (port) => String(port || '').toUpperCase();

/** true si el puerto es un pendant CNC Cuyo identificado. */
export const isPendantPort = (port) => registry().pendants.has(key(port));

export const setPendantPort = (port, isPendant) => {
    if (isPendant) {
        registry().pendants.add(key(port));
    } else {
        registry().pendants.delete(key(port));
    }
};

/**
 * Marca el puerto como ocupado por el proceso principal. Devuelve la funcion que
 * lo libera (se puede llamar mas de una vez).
 */
export const markBusy = (port) => {
    const { busy } = registry();
    const id = key(port);
    let released = false;
    let done;
    const freed = new Promise((resolve) => {
        done = resolve;
    });
    busy.set(id, freed);
    return () => {
        if (released) {
            return;
        }
        released = true;
        if (busy.get(id) === freed) {
            busy.delete(id);
        }
        done();
    };
};

export const isBusy = (port) => registry().busy.has(key(port));

/** Espera a que el proceso principal suelte el puerto (como mucho `ms`). */
export const waitUntilFree = async (port, ms = 6000) => {
    const { busy } = registry();
    const limit = Date.now() + ms;
    while (busy.has(key(port)) && Date.now() < limit) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.race([
            busy.get(key(port)),
            new Promise((resolve) => setTimeout(resolve, Math.max(0, limit - Date.now()))),
        ]);
    }
    return !busy.has(key(port));
};
