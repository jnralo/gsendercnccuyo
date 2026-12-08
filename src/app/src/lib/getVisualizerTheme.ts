import store from 'app/store';
import {
    LIGHT_THEME,
    DARK_THEME,
    CUSTOMIZABLE_THEMES,
    LIGHT_THEME_VALUES,
    DARK_THEME_VALUES,
    PARTS_LIST,
} from 'app/features/Visualizer/constants';
import { THEMES_T } from 'app/features/Visualizer/definitions';

// Tema oscuro del visualizador en la interfaz nueva de CNC Cuyo: azul oscuro,
// recorrido en azul claro y lo ya cortado en naranja.
const CNCUYO_DARK_VALUES = new Map<string, string>(
    DARK_THEME_VALUES as Map<string, string>,
);
CNCUYO_DARK_VALUES.set('Background', '#0c1427');
CNCUYO_DARK_VALUES.set('Grid', '#4ba3f5');
CNCUYO_DARK_VALUES.set('X Axis', '#f2777a');
CNCUYO_DARK_VALUES.set('Y Axis', '#5bd48a');
CNCUYO_DARK_VALUES.set('Z Axis', '#4ba3f5');
CNCUYO_DARK_VALUES.set('Limit', '#2f8be6');
CNCUYO_DARK_VALUES.set('Planned Cutting Lines', '#f47b20');
CNCUYO_DARK_VALUES.set('G0', '#8b98ae');
CNCUYO_DARK_VALUES.set('G1', '#4ba3f5');
CNCUYO_DARK_VALUES.set('G2', '#4ba3f5');
CNCUYO_DARK_VALUES.set('G3', '#4ba3f5');

const temaNuevo = () => !store.get('workspace.cncuyoInterfazClasica', false);

export function getVisualizerTheme(themeType?: THEMES_T): Map<string, string> {
    const theme = themeType || store.get('widgets.visualizer.theme');
    if (theme === LIGHT_THEME) {
        return LIGHT_THEME_VALUES as Map<string, string>;
    }
    if (theme === DARK_THEME) {
        return temaNuevo()
            ? CNCUYO_DARK_VALUES
            : (DARK_THEME_VALUES as Map<string, string>);
    }
    if ((CUSTOMIZABLE_THEMES as string[]).includes(theme)) {
        const colourMap = new Map<string, string>();
        (PARTS_LIST as string[]).forEach((part) =>
            colourMap.set(
                part,
                store.get(
                    'widgets.visualizer.' + theme + ' ' + part,
                    (DARK_THEME_VALUES as Map<string, string>).get(part),
                ),
            ),
        );
        return colourMap;
    }
    return temaNuevo() ? CNCUYO_DARK_VALUES : (DARK_THEME_VALUES as Map<string, string>);
}
