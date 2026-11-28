import { ReactNode } from 'react';
import cx from 'classnames';
import { useLocation, useNavigate } from 'react-router';
import { LuLoaderCircle } from 'react-icons/lu';

import store from 'app/store';

import { SMART_LAYOUTS, SmartLayout, useSmartLayout } from './hooks';
import { smartActions } from './store';

export const ORANGE = '#F47B20';

export function SignalBars({ signal, color }: { signal: number; color?: string }) {
    const level = signal >= 75 ? 4 : signal >= 50 ? 3 : signal >= 25 ? 2 : 1;
    return (
        <svg width="18" height="14" viewBox="0 0 18 14" aria-label={`Señal ${signal}%`}>
            {[0, 1, 2, 3].map((i) => (
                <rect
                    key={i}
                    x={i * 4.5}
                    y={10 - i * 3}
                    width="3"
                    height={4 + i * 3}
                    rx="1"
                    className={i < level ? undefined : 'fill-gray-300 dark:fill-gray-600'}
                    fill={i < level ? color || 'currentColor' : undefined}
                />
            ))}
        </svg>
    );
}

export function Spinner({ className }: { className?: string }) {
    return <LuLoaderCircle className={cx('animate-spin', className)} />;
}

type ButtonKind = 'primary' | 'ghost' | 'blue' | 'danger';

const KIND: Record<ButtonKind, string> = {
    primary:
        'bg-[#F47B20] border-[#F47B20] text-white hover:bg-[#E06A10] disabled:bg-[#F9B98A] disabled:border-[#F9B98A]',
    ghost: 'bg-white border-gray-300 text-gray-700 hover:bg-gray-100 dark:bg-dark dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700',
    blue: 'bg-blue-600 border-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300 disabled:border-blue-300',
    danger: 'bg-white border-[#FCA5A5] text-[#B91C1C] hover:bg-[#FEF2F2] dark:bg-dark dark:border-[#7f1d1d] dark:text-[#fca5a5]',
};

export function SmartButton({
    kind = 'ghost',
    small,
    className,
    children,
    ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    kind?: ButtonKind;
    small?: boolean;
}) {
    return (
        <button
            type="button"
            className={cx(
                'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                small ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm',
                KIND[kind],
                className,
            )}
            {...rest}
        >
            {children}
        </button>
    );
}

export function Chip({
    tone,
    children,
}: {
    tone: 'green' | 'orange' | 'gray' | 'blue' | 'amber';
    children: ReactNode;
}) {
    const tones = {
        green: 'bg-[#DCFCE7] text-[#166534] dark:bg-[#073b22] dark:text-[#86efac]',
        orange: 'bg-[#FFE3CC] text-[#9A3412] dark:bg-[#4a2c12] dark:text-[#FDBA74]',
        gray: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
        blue: 'bg-[#DBEAFE] text-[#1E40AF] dark:bg-[#0f2a52] dark:text-[#93c5fd]',
        amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
    };
    return (
        <span
            className={cx(
                'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold',
                tones[tone],
            )}
        >
            {children}
        </span>
    );
}

/** Tarjeta con titulo e icono, como en las maquetas. */
export function SmartCard({
    title,
    icon,
    action,
    children,
    className,
}: {
    title: string;
    icon: ReactNode;
    action?: ReactNode;
    children: ReactNode;
    className?: string;
}) {
    return (
        <section
            className={cx(
                'flex min-h-0 flex-col gap-2.5 rounded-xl border border-gray-200 bg-white p-4 text-gray-900 dark:border-gray-700 dark:bg-dark dark:text-gray-100',
                className,
            )}
        >
            <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-base font-extrabold">
                    {icon}
                    {title}
                </h3>
                {action}
            </div>
            {children}
        </section>
    );
}

export function Notice({
    tone = 'gray',
    children,
}: {
    tone?: 'gray' | 'amber' | 'red' | 'green' | 'blue';
    children: ReactNode;
}) {
    const tones = {
        gray: 'border-gray-200 bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200',
        amber: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200',
        red: 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7f1d1d] dark:bg-[#3b0d0d] dark:text-[#fca5a5]',
        green: 'border-[#BBF7D0] bg-[#ECFDF3] text-[#166534] dark:border-[#14532d] dark:bg-[#052e1a] dark:text-[#86efac]',
        blue: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1E40AF] dark:border-[#1e3a8a] dark:bg-[#0c1f3d] dark:text-[#93c5fd]',
    };
    return (
        <div className={cx('rounded-lg border px-3 py-2 text-sm', tones[tone])}>
            {children}
        </div>
    );
}

/**
 * Botones 1 a 4 para elegir donde se muestran las funciones Smart, como los de la
 * consola. La eleccion se guarda y se abre enseguida en la vista nueva.
 */
export function LayoutPicker({ dark }: { dark?: boolean }) {
    const layout = useSmartLayout();
    const navigate = useNavigate();
    const location = useLocation();

    const choose = (id: SmartLayout) => {
        store.set('workspace.smartLayout', id);
        if (id === 1) {
            smartActions.close();
            navigate('/smart');
            return;
        }
        if (location.pathname.includes('smart')) {
            navigate('/');
        }
        smartActions.open();
    };

    return (
        <div className="flex items-center gap-1" data-tour="smart-layout">
            <span
                className={cx(
                    'mr-1 text-xs max-xl:hidden',
                    dark ? 'text-gray-300' : 'text-gray-500 dark:text-gray-400',
                )}
            >
                Vista
            </span>
            {SMART_LAYOUTS.map((item) => (
                <button
                    type="button"
                    key={item.id}
                    title={item.title}
                    onClick={() => choose(item.id)}
                    className={cx(
                        'h-7 w-7 rounded border text-sm font-bold',
                        layout === item.id
                            ? 'border-transparent text-white'
                            : dark
                              ? 'border-gray-600 text-gray-200 hover:bg-gray-700'
                              : 'border-gray-300 text-gray-600 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700',
                    )}
                    style={layout === item.id ? { backgroundColor: ORANGE } : undefined}
                >
                    {item.id}
                </button>
            ))}
        </div>
    );
}
