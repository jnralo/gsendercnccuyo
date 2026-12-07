/*
 * Ordenes mandadas a la placa que todavia no confirmo (ok / error), en orden.
 *
 * Sirve para no mandar movimientos mientras la placa sigue ocupada con una orden
 * anterior (por ejemplo encender la fresadora). Si se mandan igual, quedan en la
 * cola de la placa y la maquina se mueve tarde, cuando el boton ya se solto: la
 * orden de frenar (0x85) llega antes que el movimiento y no lo frena.
 */

export const isJogLine = (line) => /^\s*\$J=/i.test(String(line || ''));

// Ordenes que pueden tardar mucho sin que haya un problema de comunicacion
const LONG_COMMAND = /^\s*(\$H|G0?4\b|G28|G30|G38|\$SD\/|\$Xmodem|\$CD|\$RST)/i;

export const isLongCommand = (line) => LONG_COMMAND.test(String(line || ''));

export default class AckWatch {
    constructor({ now = () => Date.now() } = {}) {
        this.now = now;
        this.pending = [];
        this.cancelJog = false;
    }

    sent(line) {
        const text = String(line || '').trim();
        if (!text) {
            return;
        }
        this.pending.push({ line: text, at: this.now(), jog: isJogLine(text) });
    }

    /**
     * La placa confirmo la orden mas vieja. Devuelve la orden, cuanto tardo y si
     * hay que frenar el movimiento (se solto el boton antes de que arrancara).
     */
    acked() {
        const entry = this.pending.shift();
        if (!entry) {
            return null;
        }
        let cancel = false;
        if (entry.jog && this.cancelJog) {
            cancel = true;
            if (!this.pending.some((p) => p.jog)) {
                this.cancelJog = false;
            }
        }
        return { ...entry, ms: this.now() - entry.at, cancel };
    }

    clear() {
        this.pending = [];
        this.cancelJog = false;
    }

    /** Orden (que no es un movimiento manual) sin confirmar hace mas de `minMs`. */
    busy(minMs = 150) {
        const entry = this.pending.find((p) => !p.jog);
        if (!entry) {
            return null;
        }
        const ms = this.now() - entry.at;
        return ms >= minMs ? { line: entry.line, ms } : null;
    }

    /** Se solto el boton: si queda un movimiento sin confirmar, se frena apenas arranque. */
    stopJog() {
        if (this.pending.some((p) => p.jog)) {
            this.cancelJog = true;
        }
    }

    oldest() {
        const entry = this.pending[0];
        return entry ? { line: entry.line, ms: this.now() - entry.at, jog: entry.jog } : null;
    }

    size() {
        return this.pending.length;
    }
}
