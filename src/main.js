/*
 * Copyright (C) 2021 Sienci Labs Inc.
 *
 * This file is part of gSender.
 *
 * gSender is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, under version 3 of the License.
 *
 * gSender is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with gSender.  If not, see <https://www.gnu.org/licenses/>.
 *
 * Contact for information regarding this program and its license
 * can be sent through gSender@sienci.com or mailed to the main office
 * of Sienci Labs Inc. in Waterloo, Ontario, Canada.
 *
 */

import {
    app,
    ipcMain,
    dialog,
    powerSaveBlocker,
    powerMonitor,
    screen,
    session,
    clipboard,
    net,
    shell,
} from 'electron';
import { autoUpdater } from 'electron-updater';
import Store from 'electron-store';
import chalk from 'chalk';
import mkdirp from 'mkdirp';
import isOnline from 'is-online';
import log from 'electron-log';
import path from 'path';
import fs from 'fs';
import { execFile } from 'child_process';
import * as pcWifi from './electron-app/pcWifi';
import WinReg from 'winreg';
import WindowManager from './electron-app/WindowManager';
import launchServer from './server-cli';
import pkg from './package.json';
import { parseAndReturnGCode } from './electron-app/RecentFiles';
import { asyncCallWithTimeout } from './electron-app/AsyncTimeout';
import { getGRBLLog } from './electron-app/grblLogs';
import { createUpdater } from './electron-app/updater';
import { createPendantManager } from './electron-app/pendant';
import { SerialPort } from 'serialport';

// Hot reload in development
if (process.env.NODE_ENV === 'development') {
    try {
        require('electron-reloader')(module, {
            debug: false,
            watchRenderer: false, // Vite handles frontend
            ignore: [
                /node_modules/,
                /output\/app/,
                /\.map$/,
            ],
        });
    } catch (err) {
        // electron-reloader not available, continue without it
    }
}

let windowManager = null;
let hostInformation = {};
let grblLog = log.create('grbl');
let logPath;
let powerBlockerNum = 0;
const externalRendererUrl = process.env.NODE_ENV === 'development'
    ? process.env.ELECTRON_RENDERER_URL
    : '';

// Reporte de errores a Sentry DESACTIVADO (antes enviaba datos a Sienci Labs).
// El actualizador de gSender (electron-updater) queda apagado: CNCuyo Control usa su
// propio aviso de versiones nuevas (electron-app/updater.js) con GitHub Releases.
const AUTO_UPDATE_ENABLED = false;

// Carpeta con los drivers USB incluidos (electron-build/drivers al compilar)
const driversFolder = () =>
    app.isPackaged
        ? path.join(process.resourcesPath, 'drivers')
        : path.join(__dirname, '..', '..', 'electron-build', 'drivers');

const main = () => {
    // https://github.com/electron/electron/blob/master/docs/api/app.md#apprequestsingleinstancelock
    const gotSingleInstanceLock = app.requestSingleInstanceLock();
    const shouldQuitImmediately = !gotSingleInstanceLock;

    // Initialize remote main
    require('@electron/remote/main').initialize();

    let prevDirectory = '';
    let pendingFileToOpen = null;
    let isRendererReady = false;

    if (shouldQuitImmediately) {
        app.quit();
        return;
    }

    app.on('second-instance', (event, commandLine, workingDirectory) => {
    // Someone tried to run a second instance, we should focus our window.
        if (!windowManager) {
            return;
        }

        const window = windowManager.getWindow();
        if (window) {
            if (window.isMinimized()) {
                window.restore();
            }
            window.focus();
            const filePath = commandLine.find(arg =>
                /\.(gcode|gc|nc|tap|cnc)$/i.test(arg)
            );
            if (filePath) {
                loadFileAssociation(filePath, window);
            }
        }
    });

    app.on('open-file', (event, filePath) => {
        event.preventDefault();
        const window = windowManager?.getWindow();
        if (window && isRendererReady) {
            loadFileAssociation(filePath, window);
        } else {
            pendingFileToOpen = filePath;
        }
    });

    const store = new Store();

    // Increase V8 heap size of the main process
    if (process.arch === 'x64') {
        const memoryLimit = 1024 * 8; // 8GB
        app.commandLine.appendSwitch(
            '--js-flags',
            `--max-old-space-size=${memoryLimit}`,
        );
    }

    if (process.platform === 'linux') {
        app.commandLine.appendSwitch('--no-sandbox');
    }

    // Create the user data directory if it does not exist
    const userData = app.getPath('userData');
    mkdirp.sync(userData);
    // Extra logging
    logPath = path.join(app.getPath('userData'), 'logs/grbl.log');
    grblLog.transports.file.resolvePath = () => logPath;

    const loadFileAssociation = async (filePath, window) => {
        try {
            const fileMetadata = await parseAndReturnGCode({ filePath });
            window.webContents.send('returned-upload-dialog-data', {
                data: fileMetadata.result,
                size: fileMetadata.size,
                name: fileMetadata.name,
                path: fileMetadata.fullPath,
            });
        } catch (err) {
            log.error(`Error loading file association: ${err}`);
        }
    };

    app.whenReady().then(async () => {
        try {
            await session.defaultSession.clearCache();

            windowManager = new WindowManager();
            // Create and show splash before server starts
            const splashScreen = windowManager.createSplashScreen({
                width: 600,
                height: 400,
                show: false,
                frame: false,
                transparent: true,
                backgroundColor: '#00000000',
            });
            splashScreen.loadFile(
                path.join(__dirname, 'app/assets/Splashscreen.webp'),
            );
            splashScreen.webContents.on('did-finish-load', () => {
                splashScreen.show();
            });

            splashScreen.on('show', () => {
                splashScreen.focus();
            });

            let url = '';
            let kiosk = false;

            if (externalRendererUrl) {
                url = externalRendererUrl;
                try {
                    const parsedUrl = new URL(url);
                    hostInformation = {
                        address: parsedUrl.hostname,
                        port: Number(parsedUrl.port) || (parsedUrl.protocol === 'https:' ? 443 : 80),
                    };
                } catch (error) {
                    hostInformation = {};
                }
                log.info(`Using external renderer URL in development: ${url}`);
            } else if (process.env.NODE_ENV === 'development') {
                const errorMessage = 'ELECTRON_RENDERER_URL is required in development mode';
                log.error(errorMessage);
                await dialog.showMessageBox({
                    type: 'error',
                    title: 'Development Startup Error',
                    message: errorMessage,
                });
                app.exit(1);
                return;
            } else {
                let res;
                try {
                    res = await launchServer();
                } catch (error) {
                    const isBindingError = error.errData?.bindingErr ||
                        /EADDR|address not available|address already in use/i.test(error.message);

                    if (isBindingError) {
                        log.warn('Remote mode binding failed — remote config has been reset.');
                        dialog.showMessageBoxSync(null, {
                            title: 'Control desde el celular',
                            message: 'La computadora ya no tiene la dirección de red que estaba guardada para el control desde el celular (pasa cuando cambia el Wi-Fi o el router le da otra).',
                            detail: 'Se apagó el control desde el celular. Abrí CNCuyo Control de nuevo y volvé a activarlo eligiendo la dirección actual.',
                        });
                    } else {
                        log.error('Unexpected server startup error:', error);
                        dialog.showMessageBoxSync(null, {
                            title: 'Server Startup Error',
                            message: 'CNCuyo Control encountered an unexpected error while starting.',
                            detail: String(error.message),
                        });
                    }
                    app.exit(-1);
                    return;
                }

                const { address, port, kiosk: resolvedKiosk } = { ...res };
                kiosk = resolvedKiosk;

                if (res.configRestored) {
                    log.warn(`Corrupt settings file recovered — backup at ${res.configBackupPath}`);
                    dialog.showMessageBoxSync(null, {
                        title: 'Settings File Recovered',
                        message: 'Your CNCuyo Control settings file was corrupted and has been reset to defaults.',
                        detail: `A backup of the corrupted file was saved to:\n${res.configBackupPath}`,
                    });
                }

                log.info(`Returned - http://${address}:${port}`);
                hostInformation = {
                    address,
                    port,
                };
                if (!(address && port)) {
                    log.error(
                        'Unable to start the server at ' +
                chalk.cyan(`http://${address}:${port}`),
                    );
                    return;
                }

                url = `http://${address}:${port}`;
            }
            // The bounds is a rectangle object with the following properties:
            // * `x` Number - The x coordinate of the origin of the rectangle.
            // * `y` Number - The y coordinate of the origin of the rectangle.
            // * `width` Number - The width of the rectangle.
            // * `height` Number - The height of the rectangle.
            // resolution used to be 1024x768
            const bounds = {
                minWidth: 1044,
                minHeight: 768,
                ...store.get('bounds'),
            };
            const options = {
                ...bounds,
                title: `CNCuyo Control ${pkg.version}`,
                kiosk,
            };
            const window = await windowManager.openWindow(url, options, splashScreen);

            window.on("ready-to-show", () => {
                const savedScaleFactor = Number(store.get("displayScaleFactor", 1.0));

                window.webContents.setZoomFactor(savedScaleFactor);
            });

            // Check argv for file path on Windows/Linux cold start
            if (process.platform !== 'darwin') {
                const filePath = process.argv.find(arg =>
                    /\.(gcode|gc|nc|tap|cnc)$/i.test(arg)
                );
                if (filePath) {
                    pendingFileToOpen = filePath;
                }
            }

            ipcMain.on('file-association-ready', () => {
                isRendererReady = true;
                if (pendingFileToOpen) {
                    loadFileAssociation(pendingFileToOpen, window);
                    pendingFileToOpen = null;
                }
            });

            ipcMain.on('change-power-saving', (_msg, enabled) => {
                if (!enabled) {
                    // Power saver - display sleep higher precedence over app suspension
                    powerBlockerNum = powerSaveBlocker.start('prevent-display-sleep');
                    powerMonitor.on('lock-screen', () => {
                        powerSaveBlocker.start('prevent-display-sleep');
                    }),
                    powerMonitor.on('suspend', () => {
                        powerSaveBlocker.start('prevent-app-suspension');
                        log.info('Prevented suspension');
                    })
                } else {
                    if (powerSaveBlocker.isStarted(powerBlockerNum)) {
                        powerSaveBlocker.stop(powerBlockerNum);
                        powerMonitor.removeAllListeners();
                    }
                }
            });

            // Save window size and position
            window.on('close', () => {
                store.set('bounds', window.getBounds());
            });

            // Include release notes
            //autoUpdater.fullChangelog = true;

            if (process.platform === 'win32') {
                autoUpdater.on('update-available', (info) => {
                    setTimeout(() => {
                        window.webContents.send('update_available', info);
                    }, 8000);
                });

                autoUpdater.on('error', (err) => {
                    window.webContents.send('updated_error', err);
                    log.error((err));
                });

                autoUpdater.on('download-progress', (info) => {
                    window.webContents.send('update_download_progress', info.percent);
                });

                ipcMain.once('restart_app', async () => {
                    await autoUpdater.downloadUpdate();
                    autoUpdater.quitAndInstall(false, false);
                });
            }

            ipcMain.on('load-recent-file', async (msg, recentFile) => {
                try {
                    const fileMetadata = await parseAndReturnGCode(recentFile);
                    window.webContents.send('loaded-recent-file', fileMetadata);
                } catch (err) {
                    log.error(err);
                    window.webContents.send('remove-recent-file', {
                        err: err.message,
                        path: recentFile.filePath,
                    });
                }
            });

            ipcMain.on('logError:electron', (channel, error) => {
                if ('type' in error) {
                    log.transports.file.level = 'error';
                }

                if (error.type.includes('GRBL_HAL')) {
                    error.type === 'GRBL_HAL_ERROR'
                        ? grblLog.error(
                            `GRBL_HAL_ERROR:Error ${error.code} - ${error.description} Line ${error.lineNumber}: "${error.line.trim()}" Origin- ${error.origin.trim()}`,
                        )
                        : grblLog.error(
                            `GRBL_HAL_ALARM:Alarm ${error.code} - ${error.description}`,
                        );
                } else {
                    error.type === 'GRBL_ERROR'
                        ? grblLog.error(
                            `GRBL_ERROR:Error ${error.code} - ${error.description} Line ${error.lineNumber}: "${error.line.trim()}" Origin- ${error.origin.trim()}`,
                        )
                        : grblLog.error(
                            `GRBL_ALARM:Alarm ${error.code} - ${error.description}`,
                        );
                }
            });

            // Aviso de versiones nuevas (GitHub Releases de CNCuyo Control)
            const updater = createUpdater({
                net,
                shell,
                app,
                ipcMain,
                log,
                getWindow: () => windowManager?.getWindow(),
                currentVersion: pkg.version,
            });
            updater.register();
            if (
                process.platform === 'win32' &&
                (app.isPackaged || process.env.CNCUYO_UPDATE_TEST)
            ) {
                updater.start();
            }

            // Pendant CNC Cuyo: aviso y grabado de versiones nuevas del firmware
            const pendant = createPendantManager({
                SerialPort,
                ipcMain,
                log,
                getWindow: () => windowManager?.getWindow(),
                fetchImpl: (url, options) => net.fetch(url, options),
                esptoolPath: app.isPackaged
                    ? path.join(process.resourcesPath, 'esptool', 'esptool.exe')
                    : process.env.CNCUYO_ESPTOOL || '',
            });
            pendant.register();
            if (
                process.platform === 'win32' &&
                (app.isPackaged || process.env.CNCUYO_PENDANT_TEST)
            ) {
                pendant.start();
            }

            ipcMain.handle('copy-to-clipboard', (_channel, text) => {
                if (!text) {
                    return { success: false, error: 'No text to copy' };
                }

                clipboard.writeText(text);

                return { success: true };
            });

            ipcMain.handle('grblLog:fetch', async (channel) => {
                const data = await getGRBLLog(logPath);
                return data;
            });

            ipcMain.handle('check-remote-status', (channel) => {
                log.debug(hostInformation);
                return hostInformation;
            });

            // Instalador de drivers USB (solo Windows). Los archivos permitidos son una lista
            // fija: el renderer solo pasa un id, nunca una ruta.
            ipcMain.handle('drivers:install', async (channel, driverId) => {
                // exe: instalador del fabricante (con su ventana).
                // inf: paquete de driver que se instala con pnputil de Windows.
                const DRIVER_INSTALLERS = {
                    ch340: { exe: 'CH341SER.EXE' },
                    cp210x: { inf: path.join('cp210x', 'silabser.inf') },
                };

                if (process.platform !== 'win32') {
                    return { status: 'unsupported' };
                }

                const entry = DRIVER_INSTALLERS[driverId];
                if (!entry) {
                    return { status: 'missing' };
                }

                const installerPath = path.join(driversFolder(), entry.exe || entry.inf);
                if (!fs.existsSync(installerPath)) {
                    return { status: 'missing', fileName: entry.exe || entry.inf };
                }

                const q = (value) => `'${String(value).replace(/'/g, "''")}'`;
                // Start-Process con RunAs pide permiso de administrador (UAC).
                // pnputil: 259 = sin placa conectada para actualizar, 3010 = pide reiniciar.
                const command = entry.exe
                    ? `$ErrorActionPreference='Stop'; Start-Process -FilePath ${q(installerPath)} -Verb RunAs -Wait`
                    : `$ErrorActionPreference='Stop'; $pn = Join-Path $env:SystemRoot 'Sysnative\\pnputil.exe'; if (-not (Test-Path $pn)) { $pn = Join-Path $env:SystemRoot 'System32\\pnputil.exe' }; $p = Start-Process -FilePath $pn -ArgumentList @('/add-driver', ${q(`"${installerPath}"`)}, '/install') -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode`;

                return new Promise((resolve) => {
                    execFile(
                        'powershell.exe',
                        ['-NoProfile', '-NonInteractive', '-Command', command],
                        { windowsHide: true },
                        (error, stdout, stderr) => {
                            const code = error ? error.code : 0;
                            const text = `${stderr || ''} ${error?.message || ''}`;
                            if (!error || (entry.inf && (code === 259 || code === 3010))) {
                                log.info(`Driver ${driverId} instalado (código ${code}).`);
                                resolve({ status: 'ok', reboot: code === 3010 });
                                return;
                            }
                            log.error(`Driver ${driverId}: código ${code}. ${text}`);
                            if (/cancel/i.test(text)) {
                                resolve({ status: 'cancelled' });
                                return;
                            }
                            resolve({
                                status: 'error',
                                message: entry.inf
                                    ? `Windows respondió con el código ${code}.`
                                    : 'El instalador terminó con error.',
                            });
                        },
                    );
                });
            });

            // Control remoto (celular): tipo de red de Windows. En una red "Pública"
            // Windows no deja que otros equipos entren al programa.
            ipcMain.handle('remote:perfil-red', async () => {
                if (process.platform !== 'win32') {
                    return { ok: false };
                }
                return new Promise((resolve) => {
                    execFile(
                        'powershell.exe',
                        [
                            '-NoProfile',
                            '-NonInteractive',
                            '-Command',
                            '[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-NetConnectionProfile | ForEach-Object { "$($_.Name)|$($_.NetworkCategory)" }) -join "`n"',
                        ],
                        { windowsHide: true },
                        (error, stdout) => {
                            if (error) {
                                log.warn(`No se pudo leer el tipo de red: ${error.message}`);
                                resolve({ ok: false });
                                return;
                            }
                            const redes = String(stdout || '')
                                .split(/\r?\n/)
                                .map((line) => line.trim())
                                .filter(Boolean)
                                .map((line) => {
                                    const [nombre, tipo] = line.split('|');
                                    return { nombre, tipo };
                                });
                            resolve({ ok: true, redes });
                        },
                    );
                });
            });

            // Control remoto: deja entrar al programa desde la red de casa/taller
            // (perfil Privado y Dominio, nunca Público). Borra antes las reglas viejas del
            // programa, por si alguien tocó "Cancelar" en el aviso del firewall y quedó bloqueado.
            ipcMain.handle('remote:firewall', async () => {
                if (process.platform !== 'win32') {
                    return { status: 'unsupported' };
                }
                const exe = process.execPath.replace(/'/g, "''");
                const cmd = [
                    `netsh advfirewall firewall delete rule name=all dir=in program="${exe}"`,
                    `netsh advfirewall firewall add rule name="CNCuyo Control (control remoto)" dir=in action=allow program="${exe}" enable=yes profile=private,domain`,
                ].join(' & ');
                const command = `$ErrorActionPreference='Stop'; $p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c ${cmd}' -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode`;
                return new Promise((resolve) => {
                    execFile(
                        'powershell.exe',
                        ['-NoProfile', '-NonInteractive', '-Command', command],
                        { windowsHide: true },
                        (error, stdout, stderr) => {
                            if (!error) {
                                log.info('Firewall: regla del control remoto creada.');
                                resolve({ status: 'ok' });
                                return;
                            }
                            const text = `${stderr || ''} ${error.message || ''}`;
                            log.error(`Firewall: ${text}`);
                            resolve({ status: /cancel/i.test(text) ? 'cancelled' : 'error' });
                        },
                    );
                });
            });

            // Smart: abre la página propia de la placa FluidNC (http://IP) en el navegador.
            // Solo direcciones de la red local, nunca otra cosa.
            ipcMain.handle('cncuyo:abrir-web-placa', async (channel, ip) => {
                const ok =
                    typeof ip === 'string' &&
                    /^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/.test(ip) &&
                    ip.split('.').every((n) => Number(n) <= 255);
                if (!ok) {
                    return false;
                }
                await shell.openExternal(`http://${ip}/`);
                return true;
            });

            // Smart: la PC se pasa a la red propia de la placa (CNC-Cuyo-XXXX) y vuelve
            // a la suya. Solo Windows (netsh); en otros sistemas avisa que no se puede.
            ipcMain.handle('cncuyo:pc-wifi', async (channel, action, payload) =>
                pcWifi.handle(String(action || ''), payload && typeof payload === 'object' ? payload : {}),
            );

            // Abre el texto de la licencia del driver (Silicon Labs pide mostrarla)
            ipcMain.handle('drivers:license', async (channel, driverId) => {
                const LICENSES = {
                    cp210x: path.join('cp210x', 'SLAB_License_Agreement_VCP_Windows.txt'),
                };
                const file = LICENSES[driverId] && path.join(driversFolder(), LICENSES[driverId]);
                if (!file || !fs.existsSync(file)) {
                    return false;
                }
                await shell.openPath(file);
                return true;
            });

            ipcMain.handle('get-windows-registry', async (channel) => {
                if (process.platform !== 'win32') {
                    return false;
                }

                try {
                    const registry = new WinReg({
                        hive: WinReg.HKLM,
                        key: '\\Software\\SienciLabs\\gSender',
                    });

                    const isBundledValue = await new Promise((resolve, reject) => {
                        registry.get('IsBundled', (err, item) => {
                            if (err) {
                                reject(err);
                                return;
                            }
                            resolve(item.value);
                        });
                    });

                    const isBundled = isBundledValue === '0x1';

                    return isBundled;
                } catch (error) {
                    console.error(error);
                    return false;
                }
            });

            /**
            * gSender config events - move electron store changes out of renderer process
            */
            ipcMain.on('open-upload-dialog', async () => {
                try {
                    let additionalOptions = {};
                    let gSenderWindow = windowManager.getWindow();

                    if (prevDirectory) {
                        additionalOptions.defaultPath = prevDirectory;
                    }
                    const file = await dialog.showOpenDialog(gSenderWindow, {
                        properties: ['openFile'],
                        filters: [
                            {
                                name: 'G-Code Files',
                                extensions: ['gcode', 'gc', 'nc', 'tap', 'cnc'],
                            },
                            { name: 'All Files', extensions: ['*'] },
                        ],
                    });

                    if (!file) {
                        return;
                    }
                    if (file.canceled) {
                        return;
                    }

                    const FULL_FILE_PATH = file.filePaths[0];
                    const getFileInformation = (file) => {
                        const { base, dir } = path.parse(file);
                        return [dir, base];
                    };

                    const [filePath, fileName] = getFileInformation(FULL_FILE_PATH);

                    prevDirectory = filePath; // set previous directory

                    fs.readFile(FULL_FILE_PATH, 'latin1', (err, data) => {
                        if (err) {
                            log.error(`Error in readFile: ${err}`);
                            return;
                        }

                        const { size } = fs.statSync(FULL_FILE_PATH);
                        window.webContents.send('returned-upload-dialog-data', {
                            data,
                            size,
                            name: fileName,
                            path: FULL_FILE_PATH,
                        });
                    });
                } catch (e) {
                    log.error(`Caught error in listener - ${e}`);
                }
            });

            ipcMain.on('open-new-window', (msg, route) => {
                const factor = screen.getPrimaryDisplay().scaleFactor;
                const childOptions = {
                    width: 550 / factor,
                    height: 460 / factor,
                    minWidth: 550 / factor,
                    minHeight: 460 / factor,
                    useContentSize: true,
                    title: 'CNCuyo Control',
                    parent: window,
                };
                // Hash router URL should look like '{url}/#/widget/:id'
                const address = `${url}/#${route}`;
                const shouldMaximize = false;
                const isChild = true;

                windowManager.openWindow(
                    address,
                    childOptions,
                    null,
                    shouldMaximize,
                    isChild,
                );
            });

            ipcMain.on('reconnect-main', (event, options) => {
                let shouldReconnect = false;
                try {
                    if (event && event.sender && event.sender.browserWindowOptions) {
                        shouldReconnect =
              !event.sender.browserWindowOptions.parent &&
              windowManager.childWindows.length > 0;
                    }
                } catch (err) {
                    log.error(err);
                }
                if (shouldReconnect) {
                    windowManager.childWindows.forEach((window) => {
                        window.webContents.send('reconnect', options);
                    });
                }
            });

            ipcMain.on('get-data', (event, widget) => {
                window.webContents.send('get-data-' + widget);
            });

            ipcMain.on('receive-data', (event, msg) => {
                const { widget, data } = msg;
                windowManager.childWindows.forEach((window) => {
                    window.webContents.send('recieve-data-' + widget, data);
                });
            });

            ipcMain.on("save-display-scale", (_event, scaleFactor) => {
                const value = Number(scaleFactor) || 1.0;

                store.set("displayScaleFactor", value);
                window.webContents.setZoomFactor(value);
            });

            //Handle app restart with remote settings
            ipcMain.on('remoteMode-restart', (event, headlessSettings) => {
                app.relaunch(); // flags are handled in server/index.js
                app.exit(0);
            });
        } catch (err) {
            log.error(err);
            log.err(err.name);
            await dialog.showMessageBox({
                message: err,
            });
        }
        //Check for available updates at end to avoid try-catch failing to load events
        if (AUTO_UPDATE_ENABLED && process.platform === 'win32') {
            const internetConnectivity = await isOnline();
            if (internetConnectivity) {
                autoUpdater.autoDownload = false; // We don't want to force update but will prompt until it is updated
                // There may be situations where something is blocking the update check outside of internet connectivity
                // This sets a 4 second timeout on the await.
                try {
                    asyncCallWithTimeout(autoUpdater.checkForUpdates(), 5000);
                } catch (e) {
                    log.info(
                        'Unable to check for app updates, likely no internet connection.',
                    );
                }
            }
        }
    });
};

main();
