import type { Config } from 'tailwindcss';
import defaultTheme from 'tailwindcss/defaultTheme';

const { screens } = defaultTheme;
const screensWithoutXl = { sm: screens.sm, md: screens.md, lg: screens.lg, '2xl': screens['2xl'] };


// Colores que cambian con el tema (interfaz nueva / clasica): ver src/tema/paleta.css
const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
const themed = (family: string) =>
    Object.fromEntries(
        SHADES.map((shade) => [shade, `rgb(var(--c-${family}-${shade}) / <alpha-value>)`]),
    );

function customScreenVariants({
    addVariant,
}: {
    addVariant: (name: string, value: string | string[]) => void;
}) {
    addVariant('xl', '@media (min-width: 1280px) { & }');
    addVariant('max-xl', '@media (max-width: 1280px), (max-height: 880px) { & }');
    addVariant('short', '@media (max-height: 820px) { & }');
}

export default {
    content: [
        './src/**/*.{js,ts,jsx,tsx,html}',
        './index.html',
        '!**/node_modules/**',
    ],
    important: true,
    darkMode: 'class',
    /*
  purge: {
    enabled: false,
  },
  safelist: [
    {
      pattern: /./, // the "." means "everything"
    },
  ],*/
    theme: {
        screens: {
            ...screensWithoutXl,
        },
        extend: {
            transitionProperty: {
                width: 'width',
            },
            height: {
                'content-area': 'calc(100vh-64px)',
            },
            colors: {
                gray: themed('gray'),
                slate: themed('slate'),
                sky: themed('sky'),
                dark: {
                    DEFAULT: 'rgb(var(--c-dark-DEFAULT) / <alpha-value>)',
                    darker: 'rgb(var(--c-dark-darker) / <alpha-value>)',
                    lighter: 'rgb(var(--c-dark-lighter) / <alpha-value>)',
                },
                robin: themed('robin'),
                blue: themed('blue'),
                red: {
                    50: '#ee9393',
                    100: '#ea7d7d',
                    200: '#e76767',
                    300: '#e35151',
                    400: '#e03c3c',
                    500: '#dc2626',
                    600: '#c62222',
                    700: '#b01e1e',
                    800: '#9a1b1b',
                    900: '#841717',
                    950: '#6e1313',
                },
                green: {
                    50: '#82cbb4',
                    100: '#69c0a5',
                    200: '#50b696',
                    300: '#37ab87',
                    400: '#1ea178',
                    500: '#059669',
                    600: '#05875f',
                    700: '#047854',
                    800: '#04694a',
                    900: '#035a3f',
                    950: '#034b35',
                },
                orange: themed('orange'),
            },
            keyframes: {
                attention: {
                    '0%': { transform: 'translate(0, 0) rotate(0deg)' },
                    '25%': { transform: 'translate(5px, 5px) rotate(5deg)' },
                    '50%': { transform: 'translate(0, 0) rotate(0eg)' },
                    '75%': { transform: 'translate(-5px, 5px) rotate(-5deg)' },
                    '100%': { transform: 'translate(0, 0) rotate(0deg)' },
                },
                rotate: {
                    '0%': { transform: 'rotate(0deg) scale(10)' },
                    '100%': { transform: 'rotate(-360deg) scale(10)' },
                },
                rotatef: {
                    '0%': { transform: 'rotate(0deg) scale(10)' },
                    '100%': { transform: 'rotate(360deg) scale(10)' },
                },
                rotater: {
                    '0%': { transform: 'rotate(0deg) scale(10)' },
                    '100%': { transform: 'rotate(-360deg) scale(10)' },
                },
                glowPulse: {
                    '0%, 100%': {
                        boxShadow: '0 0 5px rgba(104, 154, 201, 0.5)',
                    },
                    '50%': {
                        boxShadow: '0 0 10px rgba(104, 154, 201, 1)',
                    },
                },
                glowPacity: {
                    '0%, 100%': {
                        opacity: '0.5',
                    },
                    '50%': {
                        opacity: '1',
                    },
                },
            },
            animation: {
                attention: 'attention 1s ease-in-out infinite',
                gradient: 'gradient-shift 15s ease infinite',
                rotate: 'rotate 1s linear infinite',
                rotatef: 'rotatef 1s linear infinite',
                rotater: 'rotater 1s linear infinite',
                glowPulse: 'glowPulse 1.5s ease-in-out infinite',
                glowPacity: 'glowPacity 1.5s ease-in-out infinite',
            },
        },
    },
    plugins: [require('tailwindcss-animate'), customScreenVariants],
} satisfies Config;
