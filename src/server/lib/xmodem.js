/*
 * Envio de archivos por XModem-1K (CRC) a placas FluidNC por cable USB.
 *
 * FluidNC recibe con "$Xmodem/Receive=/sd/nombre.nc": espera 1 s, pide los
 * paquetes mandando 'C' y confirma cada uno con ACK. El ultimo paquete se rellena
 * con Ctrl-Z, que FluidNC quita al guardar.
 *
 * Durante la transferencia el puerto se lee byte a byte: hay que sacar el lector
 * de lineas antes de empezar y volver a ponerlo al terminar (lo hace quien llama).
 */

const STX = 0x02;
const EOT = 0x04;
const ACK = 0x06;
const NAK = 0x15;
const CAN = 0x18;
const CTRLZ = 0x1a;
const C = 0x43;

const BLOCK = 1024;
const MAX_RETRIES = 10;

export const crc16xmodem = (buffer) => {
    let crc = 0;
    for (let i = 0; i < buffer.length; i++) {
        crc ^= buffer[i] << 8;
        for (let bit = 0; bit < 8; bit++) {
            crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
        }
    }
    return crc;
};

export const buildPacket = (number, chunk) => {
    const data = Buffer.alloc(BLOCK, CTRLZ);
    chunk.copy(data);
    const crc = crc16xmodem(data);
    const seq = number & 0xff;
    return Buffer.concat([
        Buffer.from([STX, seq, 0xff - seq]),
        data,
        Buffer.from([(crc >> 8) & 0xff, crc & 0xff]),
    ]);
};

/**
 * Manda `data` por `stream` (puerto serie) usando XModem-1K.
 * @param {object} stream Puerto ya abierto (write, on/off 'data').
 * @param {Buffer} data Contenido del archivo.
 * @param {object} options command: linea que inicia la recepcion; onProgress(0-100).
 */
export function xmodemSend(stream, data, options = {}) {
    const { command, onProgress = () => {}, startTimeout = 8000, ackTimeout = 6000 } = options;
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const blocks = Math.max(1, Math.ceil(buffer.length / BLOCK));

    return new Promise((resolve, reject) => {
        let incoming = [];
        let waiter = null;
        let ignoreUntil = 0;
        let finished = false;

        const onData = (chunk) => {
            if (Date.now() < ignoreUntil) {
                return;
            }
            for (const byte of chunk) {
                incoming.push(byte);
            }
            if (waiter) {
                waiter();
            }
        };

        const cleanup = () => {
            finished = true;
            stream.removeListener('data', onData);
            waiter = null;
        };

        const fail = (message) => {
            if (finished) {
                return;
            }
            cleanup();
            try {
                stream.write(Buffer.from([CAN, CAN, CAN]));
            } catch (e) {
                // el puerto puede haberse cerrado
            }
            reject(new Error(message));
        };

        // Espera alguno de los bytes de control pedidos y descarta el resto
        const waitFor = (wanted, timeoutMs) =>
            new Promise((resolveWait) => {
                const check = () => {
                    while (incoming.length > 0) {
                        const byte = incoming.shift();
                        if (wanted.includes(byte)) {
                            clearTimeout(timer);
                            waiter = null;
                            resolveWait(byte);
                            return;
                        }
                    }
                };
                const timer = setTimeout(() => {
                    waiter = null;
                    resolveWait(null);
                }, timeoutMs);
                waiter = check;
                check();
            });

        const run = async () => {
            // Saca el lector de lineas: desde aca se leen bytes sueltos
            if (typeof stream.unpipe === 'function') {
                stream.unpipe();
            }
            stream.removeAllListeners('data');
            stream.on('data', onData);
            // unpipe() deja el puerto en pausa: hay que reanudarlo para leer
            if (typeof stream.resume === 'function') {
                stream.resume();
            }

            incoming = [];
            // Lo que llegue enseguida son restos de respuestas anteriores
            ignoreUntil = Date.now() + 700;
            if (command) {
                stream.write(Buffer.from(command));
            }

            const start = await waitFor([C, NAK, CAN], startTimeout);
            if (start !== C) {
                fail(
                    start === CAN
                        ? 'La placa canceló la copia (¿hay tarjeta SD?).'
                        : 'La placa no respondió para recibir el archivo.',
                );
                return;
            }

            for (let n = 1; n <= blocks; n++) {
                const chunk = buffer.subarray((n - 1) * BLOCK, n * BLOCK);
                const packet = buildPacket(n, chunk);
                let reply = null;
                for (let attempt = 0; attempt < MAX_RETRIES && reply !== ACK; attempt++) {
                    stream.write(packet);
                    // eslint-disable-next-line no-await-in-loop
                    reply = await waitFor([ACK, NAK, CAN], ackTimeout);
                    if (reply === CAN) {
                        fail('La placa canceló la copia (¿tarjeta SD llena o sin tarjeta?).');
                        return;
                    }
                }
                if (reply !== ACK) {
                    fail('Se perdió la comunicación durante la copia.');
                    return;
                }
                onProgress(Math.round((n / blocks) * 100));
            }

            let done = null;
            for (let attempt = 0; attempt < 3 && done !== ACK; attempt++) {
                stream.write(Buffer.from([EOT]));
                // eslint-disable-next-line no-await-in-loop
                done = await waitFor([ACK, NAK], 3000);
            }
            if (done !== ACK) {
                fail('La placa no confirmó el final de la copia.');
                return;
            }
            cleanup();
            resolve(buffer.length);
        };

        run().catch((err) => fail(err.message || String(err)));
    });
}
