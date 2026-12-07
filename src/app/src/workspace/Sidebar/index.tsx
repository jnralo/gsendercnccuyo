import cx from 'classnames';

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

export const Sidebar = () => {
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
