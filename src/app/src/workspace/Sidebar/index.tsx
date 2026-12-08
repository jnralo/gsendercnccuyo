import cx from 'classnames';
import { LuPanelLeftClose, LuPanelLeftOpen } from 'react-icons/lu';

import store from 'app/store';
import { useMenuConNombres, useTemaNuevo } from 'app/hooks/useTema';

import { NavBar } from 'app/features/navbar';
import { HelperToggle } from 'app/features/Helper/components/HelperToggle.tsx';

import { ModelButton } from './ModelButton';
import { FirstRunWizard } from 'app/features/FirstRunWizard';
import { TourHost } from 'app/features/Tutorial/TourHost';
import { ConsoleDock } from 'app/features/ConsoleDock';
import { SmartHost } from 'app/features/Smart/SmartViews';
import { AppUpdateNotice } from 'app/features/AppUpdate';
import { PendantContextSync, PendantUpdateNotice } from 'app/features/PendantUpdate';
import { PendantTaller } from 'app/features/PendantUpdate/Taller';
import { MachineWaitNotice } from 'app/features/MachineWait';
import { ControllerNotice } from 'app/features/Connection/ControllerNotice';
import { SpindleDelayNotice } from 'app/features/Smart/SpindleDelayNotice';

/** Avisos y ventanas que cuelgan del menu lateral (iguales en las dos interfaces) */
const SidebarHosts = () => (
    <>
        <FirstRunWizard />
        <TourHost />
        <ConsoleDock />
        <SmartHost />
        <AppUpdateNotice />
        <PendantUpdateNotice />
        <PendantContextSync />
        <PendantTaller />
        <MachineWaitNotice />
        <ControllerNotice />
        <SpindleDelayNotice />
    </>
);

/** Menu lateral de la interfaz nueva: iconos de linea, con o sin nombres. */
const SidebarNueva = () => {
    const nombres = useMenuConNombres();
    return (
        <div
            className={cx('cn-menu max-sm:hidden', nombres ? 'cn-menu-ancho' : 'cn-menu-angosto')}
            aria-label="Main Navigation"
            data-cn="menu"
        >
            <button
                type="button"
                className="cn-menu-toggle"
                title={nombres ? 'Ocultar nombres' : 'Mostrar nombres'}
                onClick={() => store.set('workspace.cncuyoMenuNombres', !nombres)}
                data-no-translate
            >
                {nombres ? <LuPanelLeftClose aria-hidden /> : <LuPanelLeftOpen aria-hidden />}
                {nombres && <span>Ocultar nombres</span>}
            </button>
            <ModelButton nuevo={{ nombres }} />
            <div className="cn-menu-sep" />
            <NavBar nuevo={{ nombres }} />
            <div className="flex-1" />
            <div className="cn-menu-helper">
                <HelperToggle minimized={!nombres} />
            </div>
            <SidebarHosts />
        </div>
    );
};

export const Sidebar = () => {
    const nuevo = useTemaNuevo();
    if (nuevo) {
        return <SidebarNueva />;
    }
    return (
        <div
            className={cx(
                'flex flex-col justify-around box-border transition-width ease-out duration-1000 min-w-14 w-[5%] max-w-[70px] visible max-sm:hidden',
            )}
            aria-label="Main Navigation"
        >
            <div className="border-r-2 border-gray-400 dark:border-gray-700 flex flex-col no-padding no-margin justify-between flex-grow self-stretch">
                <ModelButton />
                <HelperToggle minimized={false} />
            </div>
            <NavBar />
            <FirstRunWizard />
            <TourHost />
            <ConsoleDock />
            <SmartHost />
            <AppUpdateNotice />
            <PendantUpdateNotice />
            <PendantContextSync />
            <PendantTaller />
            <MachineWaitNotice />
            <ControllerNotice />
            <SpindleDelayNotice />
        </div>
    );
};
