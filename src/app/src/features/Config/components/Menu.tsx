import cn from 'classnames';
import { MouseEventHandler } from 'react';
import { SettingsMenuSection } from '../assets/SettingsMenu';
import { useSettings } from 'app/features/Config/utils/SettingsContext.tsx';
import React from 'react';
import { Link } from 'react-router';
import { PiEngine } from 'react-icons/pi';
import { TbRulerMeasure } from 'react-icons/tb';
import { MdSquareFoot } from 'react-icons/md';

interface MenuProps {
    menu: SettingsMenuSection[];
    onClick?: (
        e: React.MouseEventHandler<HTMLButtonElement>,
        n: number,
    ) => void;
    activeSection: string;
}

interface MenuItemProps {
    label: string;
    active?: boolean;
    onClick?: (e: MouseEventHandler<HTMLButtonElement>, n: number) => void;
    icon: (p) => JSX.Element;
    available: number;
}

export function tallySettings(settings: SettingsMenuSection) {
    return settings.settings.reduce((a, b) => a + b.settings.length, 0);
}

function MenuItem({ label, active, onClick, icon, available }: MenuItemProps) {
    return (
        <button
            className={cn(
                'flex min-h-8 max-h-14 items-center justify-start gap-2 px-4 max-xl:px-1 max-xl:font-sm max-xl:gap-1 flex-1 border-l-2 border-transparent hover:border-l-blue-500 hover:text-blue-500 hover:fill-blue-500 border-b-border-b-2 border-b-gray-50 font-sans group group-hover:text-blue-500',
                {
                    'text-blue-500 font-italic bg-blue-200 bg-opacity-30 border-l-blue-400':
                        active,
                },
                {
                    hidden: available === 0,
                },
            )}
            onClick={onClick}
        >
            <span
                className={cn(
                    'text-gray-600 text-2xl max-xl:text-xl group-hover:text-blue-500',
                    {
                        'text-blue-500 fill-blue-500': active,
                    },
                )}
            >
                {icon({
                    className: active
                        ? 'text-blue-500'
                        : 'text-gray-600 group-hover:text-blue-500 hover:text-blue-500 dark:text-white',
                })}
            </span>
            <span>{label}</span>
        </button>
    );
}

export function Menu({ menu, onClick, activeSection }: MenuProps) {
    const { settingsFilter } = useSettings();

    const originalMenuLength = menu.length;

    const filteredSettings = menu.map((section) => {
        const newSection = { ...section };
        newSection.settings = section.settings.map((ss) => {
            const fs = { ...ss };
            fs.settings = fs.settings.filter((o) => settingsFilter(o));
            return fs;
        });
        return newSection;
    });

    return (
        //
        <div
            className="flex flex-col w-1/5 border border-gray-200 border-l-0 pl-1 divide-y bg-white max-sm:hidden dark:bg-dark dark:border-gray-700 dark:text-white"
            style={
                {
                    '--menu-col-length': originalMenuLength,
                } as React.CSSProperties
            }
        >
            <MotorShortcuts
                onMotors={(e) => {
                    const motors = menu.findIndex((item) => item.label === 'Motors');
                    if (motors >= 0) {
                        onClick?.(e, motors);
                    }
                }}
            />
            {filteredSettings.map((item, index) => {
                // Motores siempre a mano, aunque el filtro no deje ajustes a la vista
                const availableSettings =
                    item.label === 'Motors' ? Math.max(1, tallySettings(item)) : tallySettings(item);
                let active = `h-section-${index}` === activeSection;
                return (
                    <MenuItem
                        key={`menu-item-${index}`}
                        available={availableSettings}
                        label={item.label}
                        active={active}
                        icon={item.icon}
                        onClick={(
                            e: MouseEventHandler<HTMLButtonElement>,
                            i: number,
                        ) => onClick(e, index)}
                    />
                );
            })}
        </div>
    );
}

/** Atajos de motores al costado: siempre a la vista, sin bajar hasta la seccion. */
function MotorShortcuts({ onMotors }: { onMotors: (e: any) => void }) {
    const linkClass =
        'flex items-center gap-2 rounded px-2 py-1.5 text-sm text-gray-700 hover:bg-orange-50 hover:text-[#F47B20] dark:text-gray-200 dark:hover:bg-dark-lighter';
    return (
        <div className="flex flex-col gap-0.5 px-2 py-2" data-no-translate>
            <span className="px-2 pb-1 text-xs font-bold uppercase tracking-wide text-[#F47B20]">
                Atajos de motores
            </span>
            <button type="button" className={linkClass} onClick={onMotors}>
                <PiEngine className="shrink-0 text-lg" /> Ajustes de motores
            </button>
            <Link to="/tools/movement-tuning" className={linkClass}>
                <TbRulerMeasure className="shrink-0 text-lg" /> Calibrar pasos por mm
            </Link>
            <Link to="/tools/squaring" className={linkClass}>
                <MdSquareFoot className="shrink-0 text-lg" /> Escuadrar X/Y
            </Link>
        </div>
    );
}
