/*
 * Aviso de versiones nuevas de CNCuyo Control (solo Windows).
 *
 * Consulta la ultima version publicada en GitHub Releases del repositorio,
 * avisa a la pantalla si hay una mas nueva y, cuando el usuario lo pide, baja el
 * instalador con su progreso, lo verifica y lo abre. El instalador pide permiso
 * de administrador y el programa se cierra para que pueda reemplazarlo.
 *
 * Mensajes a la pantalla (webContents.send):
 *   cncuyo:update-available  { current, version, notes, publishedAt, size, pageUrl }
 *   cncuyo:update-progress   { percent, received, total }
 *   cncuyo:update-downloaded { version }
 *   cncuyo:update-error      { message, pageUrl }
 * Pedidos de la pantalla (ipcMain.handle):
 *   cncuyo:update-check, cncuyo:update-download, cncuyo:update-cancel,
 *   cncuyo:update-install, cncuyo:update-open-page
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export const REPO_OWNER = 'jnralo';
export const REPO_NAME = 'gsendercnccuyo';
const API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
// Archivo que publica CI con cada version: no pasa por la API de GitHub, que limita
// las consultas sin cuenta por conexion (muchas conexiones comparten la misma IP)
const MANIFEST_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest/download/latest.json`;

const FIRST_CHECK_MS = 15 * 1000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** "v1.6.10" -> [1, 6, 10]. Lo que no sea numero cuenta como 0. */
const parts = (version) =>
    String(version || '')
        .trim()
        .replace(/^v/i, '')
        .split(/[.+-]/)
        .slice(0, 3)
        .map((n) => Number.parseInt(n, 10) || 0);

/** >0 si a es mas nueva que b, <0 si es mas vieja, 0 si son iguales. */
export const compareVersions = (a, b) => {
    const x = parts(a);
    const y = parts(b);
    for (let i = 0; i < 3; i++) {
        if ((x[i] || 0) !== (y[i] || 0)) {
            return (x[i] || 0) - (y[i] || 0);
        }
    }
    return 0;
};

/** Elige el instalador de Windows x64 entre los archivos de la version. */
export const pickInstaller = (assets = []) =>
    assets.find((asset) => /setup.*x64\.exe$/i.test(asset.name)) ||
    assets.find((asset) => /\.exe$/i.test(asset.name)) ||
    null;

/** Pasa la respuesta de GitHub a los datos que usa la pantalla. */
/** latest.json (lo genera CI al publicar) -> los mismos datos que parseRelease. */
export const parseManifest = (manifest, currentVersion) => {
    if (!manifest || !manifest.version || !manifest.asset || !manifest.asset.url) {
        return null;
    }
    if (compareVersions(manifest.version, currentVersion) <= 0) {
        return null;
    }
    return {
        current: currentVersion,
        version: String(manifest.version).replace(/^v/i, ''),
        notes: String(manifest.notes || ''),
        publishedAt: manifest.publishedAt || '',
        pageUrl: manifest.pageUrl || RELEASES_PAGE,
        assetName: manifest.asset.name,
        assetUrl: manifest.asset.url,
        size: Number(manifest.asset.size) || 0,
        sha256: String(manifest.asset.sha256 || '').toLowerCase(),
    };
};

export const parseRelease = (release, currentVersion) => {
    if (!release || release.draft || release.prerelease) {
        return null;
    }
    const version = String(release.tag_name || '').replace(/^v/i, '');
    const asset = pickInstaller(release.assets);
    if (!version || !asset || compareVersions(version, currentVersion) <= 0) {
        return null;
    }
    const digest = String(asset.digest || '');
    return {
        current: currentVersion,
        version,
        notes: String(release.body || '').trim(),
        publishedAt: release.published_at || '',
        pageUrl: release.html_url || RELEASES_PAGE,
        assetName: asset.name,
        assetUrl: asset.browser_download_url,
        size: Number(asset.size) || 0,
        sha256: digest.startsWith('sha256:') ? digest.slice(7).toLowerCase() : '',
    };
};

export function createUpdater({
    net,
    shell,
    app,
    ipcMain,
    getWindow,
    log,
    currentVersion,
    apiUrl = process.env.CNCUYO_UPDATE_API || API_URL,
    manifestUrl = process.env.CNCUYO_UPDATE_MANIFEST || MANIFEST_URL,
    downloadDir,
}) {
    let latest = null;
    let downloadedFile = null;
    let controller = null;
    let timer = null;

    const send = (channel, payload) => {
        const window = getWindow();
        if (window && !window.isDestroyed()) {
            window.webContents.send(channel, payload);
        }
    };

    const publicInfo = (info) => {
        if (!info) {
            return null;
        }
        const { assetUrl, sha256, ...rest } = info;
        return rest;
    };

    /** latest.json de la ultima version; undefined si esa version no lo tiene. */
    const fromManifest = async () => {
        const response = await net.fetch(manifestUrl, {
            headers: { 'User-Agent': `CNCuyo-Control/${currentVersion}` },
            cache: 'no-store',
        });
        if (response.status === 404) {
            return undefined;
        }
        if (!response.ok) {
            throw new Error(`GitHub respondió ${response.status}`);
        }
        return parseManifest(await response.json(), currentVersion);
    };

    const fromApi = async () => {
        const response = await net.fetch(apiUrl, {
            headers: {
                Accept: 'application/vnd.github+json',
                'User-Agent': `CNCuyo-Control/${currentVersion}`,
            },
            cache: 'no-store',
        });
        if (response.status === 404) {
            // Todavia no hay versiones publicadas
            return null;
        }
        if (!response.ok) {
            throw new Error(`GitHub respondió ${response.status}`);
        }
        return parseRelease(await response.json(), currentVersion);
    };

    /** Consulta GitHub. Devuelve los datos si hay una version mas nueva. */
    const check = async ({ notify = true } = {}) => {
        let info;
        try {
            info = await fromManifest();
        } catch (err) {
            log.info(`No se pudo leer latest.json: ${err.message || err}`);
        }
        if (info === undefined) {
            info = await fromApi();
        }
        if (info && (!latest || latest.version !== info.version)) {
            downloadedFile = null;
        }
        latest = info;
        if (info && notify) {
            log.info(`Hay una version nueva de CNCuyo Control: ${info.version}`);
            send('cncuyo:update-available', publicInfo(info));
        }
        return info;
    };

    /** Para el pedido manual: si falla, distingue "sin internet" de "sin novedades". */
    const manualCheck = async () => {
        try {
            const info = await check({ notify: false });
            return { current: currentVersion, latest: publicInfo(info) };
        } catch (err) {
            const message = String(err?.message || err);
            const offline =
                (typeof net.isOnline === 'function' && !net.isOnline()) ||
                /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_ADDRESS_UNREACHABLE|ERR_CONNECTION_(REFUSED|TIMED_OUT|RESET|CLOSED)|ERR_TIMED_OUT/.test(
                    message,
                );
            log.info(`No se pudo buscar actualizaciones: ${message}`);
            return { current: currentVersion, latest: null, error: offline ? 'offline' : 'server' };
        }
    };

    const quietCheck = () =>
        check().catch((err) => {
            log.info(`No se pudo buscar actualizaciones: ${err.message || err}`);
        });

    const sha256Of = (file) =>
        new Promise((resolve, reject) => {
            const hash = crypto.createHash('sha256');
            fs.createReadStream(file)
                .on('data', (chunk) => hash.update(chunk))
                .on('end', () => resolve(hash.digest('hex')))
                .on('error', reject);
        });

    /** Baja el instalador a la carpeta temporal, avisando el progreso. */
    const download = async () => {
        if (!latest) {
            await check({ notify: false });
        }
        if (!latest) {
            throw new Error('No hay una versión nueva para descargar.');
        }
        if (downloadedFile && fs.existsSync(downloadedFile)) {
            send('cncuyo:update-downloaded', { version: latest.version });
            return;
        }
        if (controller) {
            return;
        }
        const info = latest;
        const dir = downloadDir || app.getPath('temp');
        const target = path.join(dir, info.assetName);
        const partial = `${target}.part`;
        controller = new AbortController();
        let out = null;
        try {
            const response = await net.fetch(info.assetUrl, {
                signal: controller.signal,
                headers: { 'User-Agent': `CNCuyo-Control/${currentVersion}` },
            });
            if (!response.ok || !response.body) {
                throw new Error(`La descarga respondió ${response.status}`);
            }
            const total = Number(response.headers.get('content-length')) || info.size;
            out = fs.createWriteStream(partial);
            const reader = response.body.getReader();
            let received = 0;
            let lastPercent = -1;
            for (;;) {
                // eslint-disable-next-line no-await-in-loop
                const { done, value } = await reader.read();
                if (done) {
                    break;
                }
                received += value.length;
                if (!out.write(Buffer.from(value))) {
                    // eslint-disable-next-line no-await-in-loop
                    await new Promise((resolve) => out.once('drain', resolve));
                }
                const percent = total ? Math.floor((received / total) * 100) : 0;
                if (percent !== lastPercent) {
                    lastPercent = percent;
                    send('cncuyo:update-progress', { percent, received, total });
                }
            }
            await new Promise((resolve, reject) => {
                out.end((err) => (err ? reject(err) : resolve()));
            });
            out = null;

            if (info.size && fs.statSync(partial).size !== info.size) {
                throw new Error('El archivo descargado está incompleto.');
            }
            if (info.sha256 && (await sha256Of(partial)) !== info.sha256) {
                throw new Error('El archivo descargado no coincide con el publicado.');
            }
            fs.renameSync(partial, target);
            downloadedFile = target;
            log.info(`Instalador descargado: ${target}`);
            send('cncuyo:update-downloaded', { version: info.version });
        } catch (err) {
            if (out) {
                out.destroy();
            }
            fs.rmSync(partial, { force: true });
            const cancelled = controller?.signal.aborted;
            if (!cancelled) {
                log.error(`Error al descargar la actualizacion: ${err.message || err}`);
                send('cncuyo:update-error', {
                    message: err.message || String(err),
                    pageUrl: info.pageUrl,
                });
            }
        } finally {
            controller = null;
        }
    };

    /** Abre el instalador descargado y cierra el programa. */
    const install = async () => {
        if (!downloadedFile || !fs.existsSync(downloadedFile)) {
            throw new Error('Primero hay que descargar la versión nueva.');
        }
        const error = await shell.openPath(downloadedFile);
        if (error) {
            throw new Error(error);
        }
        log.info('Se abrio el instalador; se cierra el programa');
        setTimeout(() => app.quit(), 800);
    };

    const register = () => {
        ipcMain.handle('cncuyo:update-check', () => manualCheck());
        ipcMain.handle('cncuyo:update-download', () => {
            download().catch((err) => {
                send('cncuyo:update-error', {
                    message: err.message || String(err),
                    pageUrl: latest?.pageUrl || RELEASES_PAGE,
                });
            });
            return true;
        });
        ipcMain.handle('cncuyo:update-cancel', () => {
            controller?.abort();
            return true;
        });
        ipcMain.handle('cncuyo:update-install', () => install());
        ipcMain.handle('cncuyo:update-open-page', () =>
            shell.openExternal(latest?.pageUrl || RELEASES_PAGE),
        );
    };

    /** Primera consulta al rato de abrir y despues cada 6 horas. */
    const start = () => {
        setTimeout(quietCheck, FIRST_CHECK_MS);
        timer = setInterval(quietCheck, CHECK_EVERY_MS);
    };

    const stop = () => {
        if (timer) {
            clearInterval(timer);
        }
        controller?.abort();
    };

    return { register, start, stop, check, download, install };
}
