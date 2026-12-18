/*
 * Placas FluidNC en la red (CNCuyo Control): busqueda en la red local y copia de
 * archivos a la tarjeta SD por Wi-Fi (servidor web de la placa, puerto 80).
 */
import dns from 'dns';
import http from 'http';
import os from 'os';

const PROBE_PATH = '/command?plain=%5BESP800%5D';

const isPrivate = (ip) =>
    /^10\./.test(ip) ||
    /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip);

/** Redes /24 de las placas de red de la PC (solo direcciones privadas). */
export const localSubnets = () => {
    const subnets = new Set();
    const interfaces = os.networkInterfaces();
    Object.values(interfaces).forEach((list) => {
        (list || []).forEach((entry) => {
            if (entry.family !== 'IPv4' && entry.family !== 4) {
                return;
            }
            if (entry.internal || !isPrivate(entry.address)) {
                return;
            }
            subnets.add(entry.address.split('.').slice(0, 3).join('.'));
        });
    });
    // Con muchas placas de red virtuales la busqueda tardaria demasiado
    return [...subnets].slice(0, 4);
};

/** Lee el texto de una URL de la placa con un tiempo maximo. */
export const httpGet = (ip, path, timeoutMs = 1500) =>
    new Promise((resolve) => {
        const request = http.get(
            { host: ip, port: 80, path, timeout: timeoutMs },
            (response) => {
                let body = '';
                response.setEncoding('utf8');
                response.on('data', (chunk) => {
                    if (body.length < 4096) {
                        body += chunk;
                    }
                });
                response.on('end', () => resolve({ status: response.statusCode, body }));
            },
        );
        request.on('timeout', () => {
            request.destroy();
            resolve(null);
        });
        request.on('error', () => resolve(null));
    });

/** Interpreta la respuesta de [ESP800]: "FW version: FluidNC v3.9.1 # ... # hostname:fluidnc" */
export const parseFirmwareInfo = (text = '') => {
    if (!/fluidnc/i.test(text)) {
        return null;
    }
    const version = (text.match(/FluidNC\s+(v[\w.\-+]+)/i) || [])[1] || '';
    const hostname = (text.match(/hostname:\s*([^\s#()]+)/i) || [])[1] || '';
    return { version, hostname };
};

/** Pregunta a una IP si es una placa FluidNC. */
export const probeFluidNC = async (ip, timeoutMs = 900) => {
    const response = await httpGet(ip, PROBE_PATH, timeoutMs);
    if (!response || response.status !== 200) {
        return null;
    }
    const info = parseFirmwareInfo(response.body);
    return info ? { ip, ...info } : null;
};

/** Resuelve un nombre .local (mDNS, lo anuncia FluidNC) sin quedar esperando. */
export const resolveLocalName = (name, timeoutMs = 2000) =>
    new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        dns.lookup(name, { family: 4 }, (err, address) => {
            clearTimeout(timer);
            resolve(err ? null : address);
        });
    });

/**
 * Busca placas FluidNC en las redes locales de la PC.
 * 1) Las IPs conocidas (por ejemplo la que dio la placa por USB), con más paciencia.
 * 2) Los nombres cnccuyo.local (firmware CNC Cuyo) y fluidnc.local (y los conocidos) por mDNS: sirve aunque la placa
 *    esté en otra parte de la red de la casa (repetidores, mesh).
 * 3) Todas las direcciones de las redes de la PC.
 * @param {string[]} extraIps IPs conocidas que se prueban primero.
 * @param {string[]} extraNames nombres conocidos (hostname de la placa).
 */
export const scanFluidNC = async (
    extraIps = [],
    { concurrency = 64, timeoutMs = 1200, knownTimeoutMs = 2500, extraNames = [] } = {},
) => {
    const found = new Map();
    const add = (result) => {
        if (result && !found.has(result.ip)) {
            found.set(result.ip, result);
        }
    };

    const known = [...new Set(extraIps.filter(Boolean))];
    const names = [...new Set(['cnccuyo.local', 'fluidnc.local', ...extraNames.filter(Boolean).map((n) => (/\./.test(n) ? n : `${n}.local`))])];
    const resolved = (await Promise.all(names.map((n) => resolveLocalName(n)))).filter(Boolean);
    const first = [...new Set([...known, ...resolved])];
    (await Promise.all(first.map((ip) => probeFluidNC(ip, knownTimeoutMs)))).forEach(add);

    const list = [];
    localSubnets().forEach((subnet) => {
        for (let host = 1; host < 255; host++) {
            const ip = `${subnet}.${host}`;
            if (!first.includes(ip)) {
                list.push(ip);
            }
        }
    });

    let index = 0;
    const worker = async () => {
        while (index < list.length) {
            const ip = list[index++];
            // eslint-disable-next-line no-await-in-loop
            add(await probeFluidNC(ip, timeoutMs));
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
    return [...found.values()].sort((a, b) =>
        a.ip.localeCompare(b.ip, undefined, { numeric: true }),
    );
};

/**
 * Velocidad de descarga del servidor web de la placa, en KB/s. Baja un archivo
 * grande que ya esta en la placa: la interfaz completa (paquete CNC Cuyo) o la
 * pagina principal. Mismo criterio que "Medir velocidad" de la interfaz rapida.
 */
export const DOWNLOAD_PATHS = ['/flash/avanzada.html', '/'];

const downloadOnce = (ip, path, timeoutMs) =>
    new Promise((resolve) => {
        const start = process.hrtime.bigint();
        let bytes = 0;
        const request = http.get(
            {
                host: ip,
                port: 80,
                path: `${path}${path.includes('?') ? '&' : '?'}t=${Date.now()}`,
                timeout: timeoutMs,
                headers: { 'Cache-Control': 'no-store', 'Accept-Encoding': 'gzip' },
            },
            (response) => {
                if (response.statusCode !== 200) {
                    response.resume();
                    resolve(null);
                    return;
                }
                response.on('data', (chunk) => {
                    bytes += chunk.length;
                });
                response.on('end', () => {
                    const seconds = Number(process.hrtime.bigint() - start) / 1e9;
                    resolve({ bytes, seconds, path });
                });
                response.on('error', () => resolve(null));
            },
        );
        request.on('timeout', () => {
            request.destroy();
            resolve(null);
        });
        request.on('error', () => resolve(null));
    });

export const httpDownloadSpeed = async (ip, timeoutMs = 20000) => {
    for (const path of DOWNLOAD_PATHS) {
        // eslint-disable-next-line no-await-in-loop
        const result = await downloadOnce(ip, path, timeoutMs);
        // Un archivo chico no sirve para medir (lo domina el tiempo de respuesta)
        if (result && result.bytes >= 8 * 1024 && result.seconds > 0) {
            return {
                kbps: result.bytes / 1024 / result.seconds,
                bytes: result.bytes,
                seconds: result.seconds,
            };
        }
    }
    return null;
};

/**
 * Copia un archivo a la tarjeta SD por el servidor web de la placa
 * (POST /upload, el mismo que usa la WebUI de FluidNC).
 */
export const httpUploadSD = (ip, name, data, onProgress = () => {}, timeoutMs = 20000) =>
    new Promise((resolve, reject) => {
        const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
        const boundary = `----CNCuyo${Date.now().toString(16)}`;
        const fullName = `/${name}`;
        const field = (key, value) =>
            Buffer.from(
                `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
            );
        const head = Buffer.concat([
            field('path', '/'),
            field(`${fullName}S`, String(buffer.length)),
            Buffer.from(
                `--${boundary}\r\nContent-Disposition: form-data; name="myfile[]"; filename="${fullName}"\r\n` +
                    'Content-Type: application/octet-stream\r\n\r\n',
            ),
        ]);
        const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
        const total = head.length + buffer.length + tail.length;

        const request = http.request(
            {
                host: ip,
                port: 80,
                path: '/upload',
                method: 'POST',
                headers: {
                    'Content-Type': `multipart/form-data; boundary=${boundary}`,
                    'Content-Length': total,
                },
                timeout: timeoutMs,
            },
            (response) => {
                let body = '';
                response.setEncoding('utf8');
                response.on('data', (chunk) => {
                    body += chunk;
                });
                response.on('end', () => {
                    const failed =
                        response.statusCode !== 200 ||
                        /"status"\s*:\s*"[^"]*(fail|error)/i.test(body);
                    if (failed) {
                        reject(new Error(`La placa no aceptó el archivo (HTTP ${response.statusCode}).`));
                        return;
                    }
                    onProgress(100);
                    resolve(buffer.length);
                });
            },
        );
        request.on('timeout', () => {
            request.destroy(new Error('La placa no respondió por Wi-Fi.'));
        });
        request.on('error', (err) => reject(err));

        request.write(head);
        const STEP = 16 * 1024;
        let offset = 0;
        const writeMore = () => {
            while (offset < buffer.length) {
                const chunk = buffer.subarray(offset, offset + STEP);
                offset += chunk.length;
                onProgress(Math.min(99, Math.round((offset / buffer.length) * 100)));
                if (!request.write(chunk)) {
                    request.once('drain', writeMore);
                    return;
                }
            }
            request.end(tail);
        };
        writeMore();
    });
