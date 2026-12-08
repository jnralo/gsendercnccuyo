import { useEffect, useState, useRef } from 'react';
import cn from 'classnames';
import { connect } from 'react-redux';
import get from 'lodash/get';
import { usePostHog } from '@posthog/react';

import controller from 'app/lib/controller';
import store from 'app/store';
import { GRBL } from 'app/constants';
import { isIPv4 } from 'app/lib/utils';
import { toast } from 'app/lib/toaster';

import { ConnectionStateIndicator } from './components/ConnectionStateIndicator';
import { ConnectionInfo } from './components/ConnectionInfo';
import { refreshPorts, refreshPortsOnParentEntry } from './utils/connection';
import { PortListings } from './components/PortListings';
import { DisconnectButton } from './components/DisconnectButton';
import { Port } from './definitions';
import { findMachinePort } from 'app/features/Drivers/drivers';
import { SmartConnectTabs } from 'app/features/Smart/EntryPoints';
import WidgetConfig from '../WidgetConfig/WidgetConfig';
import pubsub from 'pubsub-js';
import {
    Popover,
    PopoverTrigger,
    PopoverContent,
} from 'app/components/shadcn/Popover';

export enum ConnectionState {
    DISCONNECTED,
    CONNECTED,
    CONNECTING,
    ERROR,
}

export enum ConnectionType {
    DISCONNECTED = 'DISCONNECTED',
    ETHERNET = 'ETHERNET',
    USB = 'USB',
    REMOTE = 'REMOTE',
}

export interface ConnectionProps {
    ports: Port[];
    unrecognizedPorts: Port[];
    reportedFirmware: FirmwareFlavour;
}

export type FirmwareFlavour = 'Grbl' | 'grblHAL' | '';

function Connection(props: ConnectionProps) {
    const connectionConfig = new WidgetConfig('connection');
    const posthog = usePostHog();

    // Add listener for reconnect request
    useEffect(() => {
        pubsub.subscribe('reconnect', () => {
            attemptAutoConnect(true);
        });

        return () => {
            pubsub.unsubscribe('reconnect');
        };
    }, []);

    const [connectionState, setConnectionState] = useState(
        ConnectionState.DISCONNECTED,
    );
    const [connectionType, setConnectionType] = useState(
        ConnectionType.DISCONNECTED,
    );

    const [firmware, setFirmware] = useState<FirmwareFlavour>('Grbl');

    const [activePort, setActivePort] = useState('');
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);

    // Conectar y desconectar desde las funciones Smart (por IP, sin pasar por este menu)
    const handlersRef = useRef<{
        connect: (port: string, type: ConnectionType) => void;
        disconnect: () => void;
    } | null>(null);
    useEffect(() => {
        const connectToken = pubsub.subscribe(
            'cncuyo:connect',
            (_msg: string, data: { port: string; type: keyof typeof ConnectionType }) => {
                handlersRef.current?.connect(
                    data.port,
                    ConnectionType[data.type] || ConnectionType.ETHERNET,
                );
            },
        );
        const disconnectToken = pubsub.subscribe('cncuyo:disconnect', () => {
            handlersRef.current?.disconnect();
        });
        return () => {
            pubsub.unsubscribe(connectToken);
            pubsub.unsubscribe(disconnectToken);
        };
    }, []);

    const [isOpen, setIsOpen] = useState(false);

    const closeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const connectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const isHoveringRef = useRef(false);

    useEffect(() => {
        controller.addListener('serialport:close', () => {
            onControllerDisconnect();
        });

        const preferredFirmware = store.get(
            'widgets.connection.controller.type',
            'grbl',
        );
        setFirmware(preferredFirmware);

        refreshPorts();
        // No se conecta solo al abrir: si hay una placa enchufada aparece el aviso
        // "Controladora detectada" para conectarse con un clic (ControllerNotice).

        return () => {
            if (closeTimeoutRef.current) {
                clearTimeout(closeTimeoutRef.current);
            }
            if (connectTimeoutRef.current) {
                clearTimeout(connectTimeoutRef.current);
            }
        };
    }, []);

    useEffect(() => {
        setFirmware(props.reportedFirmware);
    }, [props.reportedFirmware]);

    function handleConnect(port: string, type: ConnectionType) {
        if (!port) {
            console.error('Connect called with empty port');
        }

        const network = type === ConnectionType.ETHERNET;
        const baud = Number(store.get('widgets.connection.baudrate'));
        const defaultFirmware = store.get('workspace.defaultFirmware', GRBL);

        let ethernetPort = store.get('widgets.connection.ethernetPort', 23);

        // workflow - set element to connecting state, attempt to connect, and use callback to update state on end
        setConnectionState(ConnectionState.CONNECTING);
        setConnectionType(type);
        setIsDropdownOpen(false);

        // Safety net: if the backend callback never fires (e.g. silent hang),
        // reset the UI to ERROR after 15 seconds for network connections.
        if (connectTimeoutRef.current) {
            clearTimeout(connectTimeoutRef.current);
            connectTimeoutRef.current = null;
        }
        if (type === ConnectionType.ETHERNET) {
            connectTimeoutRef.current = setTimeout(() => {
                connectTimeoutRef.current = null;
                setConnectionState(ConnectionState.ERROR);
            }, 6000);
        } else {
            // USB: si la placa no contesta, no queda trabado en "Conectando"
            connectTimeoutRef.current = setTimeout(() => {
                connectTimeoutRef.current = null;
                setConnectionState(ConnectionState.ERROR);
                controller.closePort(port, () => {});
                toast.error(
                    `La placa en ${port} no respondió. Desenchufá el cable USB, esperá unos segundos, volvé a enchufarlo y tocá Conectar.`,
                    { position: 'top-center' },
                );
            }, 20000);
        }

        // Attempt connect with callback
        controller.openPort(
            port,
            // firmware,
            {
                baudrate: baud,
                network,
                defaultFirmware,
                ethernetPort,
            },
            (err: string) => {
                if (connectTimeoutRef.current) {
                    clearTimeout(connectTimeoutRef.current);
                    connectTimeoutRef.current = null;
                }
                if (err) {
                    setConnectionState(ConnectionState.ERROR);
                    posthog?.capture('connection_failed', {
                        port,
                        connection_type: type,
                        error: err,
                    });
                    return;
                }

                setConnectionState(ConnectionState.CONNECTED);
                setActivePort(port);

                // Version isn't available until firmware startup arrives after port open
                setTimeout(() => {
                    const version = get(controller.settings, 'version');
                    const firmwareVersion = get(version, 'version', 'Unknown');
                    const firmwareVersionSemver = get(
                        version,
                        'semver',
                        'Unknown',
                    );

                    const payload = {
                        port,
                        connection_type: type,
                        baudrate: baud,
                        firmware: controller.type || defaultFirmware,
                        firmware_version: firmwareVersion,
                        firmware_version_semver: firmwareVersionSemver,
                    };

                    posthog?.capture('machine_connected', payload);
                }, 1500);
            },
        );

        connectionConfig.set('port', port);
        connectionConfig.set('baudrate', baud);
    }

    function onControllerDisconnect() {
        setConnectionState(ConnectionState.DISCONNECTED);
        setConnectionType(ConnectionType.DISCONNECTED);
        setActivePort('');
    }

    function onDisconnectClick() {
        posthog?.capture('machine_disconnected', {
            port: activePort,
            connection_type: connectionType,
        });
        setConnectionState(ConnectionState.DISCONNECTED);
        setConnectionType(ConnectionType.DISCONNECTED);

        controller.closePort(activePort, (err: string) => {
            if (err) {
                console.error(err);
            }
            refreshPorts();
        });
    }

    handlersRef.current = {
        connect: (port, type) => {
            if (
                connectionState === ConnectionState.CONNECTED ||
                connectionState === ConnectionState.CONNECTING
            ) {
                return;
            }
            handleConnect(port, type);
        },
        disconnect: () => {
            if (connectionState === ConnectionState.CONNECTED) {
                onDisconnectClick();
            }
        },
    };

    // Solo cuando el usuario lo pide (asistente de primer uso): nunca al abrir el programa
    function attemptAutoConnect(force = false) {
        const port = connectionConfig.get('port', null);

        if (connectionState !== ConnectionState.DISCONNECTED || !force || !port) {
            return;
        }

        // TODO: Add autoconnect for ethernet
        if (isIPv4(port)) {
            handleConnect(port, ConnectionType.ETHERNET);
            return;
        }

        handleConnect(port, ConnectionType.USB);
    }

    const handleMouseEnter = () => {
        // Cancel any pending close timeout
        if (closeTimeoutRef.current) {
            clearTimeout(closeTimeoutRef.current);
            closeTimeoutRef.current = null;
        }
        isHoveringRef.current = true;
        setIsOpen(true);
    };

    const handleMouseLeave = () => {
        // Debounce popover close - only set flag to false after delay
        closeTimeoutRef.current = setTimeout(() => {
            isHoveringRef.current = false;
            setIsOpen(false);
        }, 250);
    };

    const handleClick = () => {
        // Un clic conecta directo si hay un unico puerto de una placa conocida.
        // La lista de puertos sigue disponible al pasar el mouse, para elegir otro.
        if (
            connectionState === ConnectionState.DISCONNECTED ||
            connectionState === ConnectionState.ERROR
        ) {
            const machinePort = findMachinePort(props.ports);
            if (machinePort) {
                handleConnect(machinePort.port, ConnectionType.USB);
                setIsOpen(false);
                return;
            }
        }
        setIsOpen((prev) => !prev);
    };

    const toggleDropdown = (e: React.MouseEvent | React.KeyboardEvent) => {
        if (
            connectionState === ConnectionState.DISCONNECTED ||
            connectionState === ConnectionState.ERROR
        ) {
            e.stopPropagation();
            refreshPorts();
            setIsDropdownOpen(!isDropdownOpen);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleDropdown(e);
        } else if (e.key === 'Escape') {
            setIsDropdownOpen(false);
        }
    };

    return (
        <Popover open={isOpen} onOpenChange={setIsOpen}>
            <div
                className="relative group z-50"
                data-tour="connect"
                onMouseEnter={() => {
                    refreshPortsOnParentEntry();
                    handleMouseEnter();
                }}
                onMouseLeave={handleMouseLeave}
                role="button"
                aria-haspopup="true"
                aria-expanded={isDropdownOpen}
                aria-label="Connection menu"
                tabIndex={0}
            >
                {connectionState !== ConnectionState.CONNECTED && (
                    <div
                        className={cn(
                            'absolute -inset-0.5 bg-gradient-to-r from-blue-300 to-blue-800 rounded-lg blur opacity-70 group-hover:opacity-100 transition duration-1000 group-hover:duration-200',
                        )}
                    />
                )}
                <PopoverTrigger asChild>
                    <button
                        data-cn="conexion"
                        data-cn-estado={connectionState}
                        className="h-12 max-xl:h-10 relative border border-gray-400 bg-gray-100 font-bold px-4 py-2 max-sm:p-1 ring-1 ring-gray-900/5 gap-4 justify-between items-center rounded-lg leading-none flex flex-row items-top portrait:min-w-[170px] portrait:max-sm:min-w-max min-w-[250px] max-xl:min-w-[180px] max-sm:min-w-0 dark:bg-dark text-black dark:text-white cursor-pointer"
                        onClick={handleClick}
                    >
                        <ConnectionStateIndicator
                            state={connectionState}
                            type={connectionType}
                        />
                        {connectionState === ConnectionState.DISCONNECTED && (
                            <span className="max-sm:hidden portrait:hidden animate-pulse">
                                Connect to CNC
                            </span>
                        )}
                        {connectionState === ConnectionState.DISCONNECTED && (
                            <span className="max-sm:hidden landscape:hidden animate-pulse">
                                Connect
                            </span>
                        )}
                        {connectionState === ConnectionState.CONNECTING && (
                            <span className="max-sm:hidden">Connecting...</span>
                        )}
                        {connectionState === ConnectionState.ERROR && (
                            <span className="max-sm:hidden">
                                Unable to connect.
                            </span>
                        )}
                        {connectionState == ConnectionState.CONNECTED && (
                            <ConnectionInfo
                                port={activePort}
                                firmwareType={firmware}
                            />
                        )}
                        {connectionState == ConnectionState.CONNECTED && (
                            <DisconnectButton
                                disconnectHandler={onDisconnectClick}
                            />
                        )}
                    </button>
                </PopoverTrigger>
                {(connectionState == ConnectionState.DISCONNECTED ||
                    connectionState === ConnectionState.ERROR) && (
                    <PopoverContent
                        align="start"
                        sideOffset={0}
                        className="w-auto p-0 min-w-[250px] mt-1"
                        onOpenAutoFocus={(e) => e.preventDefault()}
                    >
                        <SmartConnectTabs
                            usb={
                                <PortListings
                                    connectHandler={(port, type) => {
                                        handleConnect(port, type);
                                        setIsOpen(false);
                                    }}
                                    unrecognizedPorts={props.unrecognizedPorts}
                                    ports={props.ports}
                                />
                            }
                        />
                    </PopoverContent>
                )}
            </div>
        </Popover>
    );
}

export default connect((store) => {
    const connection = get(store, 'connection', {});
    const ports: Port[] = get(connection, 'ports', []);
    const unrecognizedPorts: Port[] = get(connection, 'unrecognizedPorts', []);
    const reportedFirmware: FirmwareFlavour = get(
        store,
        'controller.type',
        'Grbl',
    );

    return {
        ports,
        unrecognizedPorts,
        reportedFirmware,
    };
})(Connection);
