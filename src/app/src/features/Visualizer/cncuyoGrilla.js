/*
 * Grilla del visualizador en la interfaz nueva de CNC Cuyo.
 *
 * Tres vistas (se eligen con los botones de arriba a la izquierda del visualizador):
 *  - 'mesa':    grilla solo del tamaño de la mesa del modelo elegido (0..ancho x 0..fondo),
 *               líneas finas cada 50 mm y números cada 100 mm, sin negativos.
 *  - 'trabajo': grilla solo alrededor del archivo cargado, con las medidas del trabajo
 *               en vez de números. Sin archivo, se comporta como 'mesa'.
 *  - 'reglas':  vista desde arriba con reglas en los bordes (las dibuja Visualizer.jsx);
 *               en la escena queda una grilla muy suave del tamaño de la mesa.
 * La interfaz clásica no usa este archivo.
 */
import * as THREE from 'three';

import store from 'app/store';

import TextSprite from './TextSprite';

export const VISTAS = ['mesa', 'trabajo', 'reglas'];

export const temaNuevo = () => !store.get('workspace.cncuyoInterfazClasica', false);

/** Vista elegida en la interfaz nueva, o 'clasica' si se usa la interfaz de antes. */
export const vistaGrilla = () => {
    if (!temaNuevo()) {
        return 'clasica';
    }
    const vista = store.get('widgets.visualizer.cncuyoVista', 'mesa');
    return VISTAS.includes(vista) ? vista : 'mesa';
};

const lineas = (vertices, color, opacity) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices), 3));
    const material = new THREE.LineBasicMaterial({
        color: new THREE.Color(color),
        transparent: true,
        opacity,
        depthWrite: false,
    });
    return new THREE.LineSegments(geometry, material);
};

const grilla = (x0, x1, y0, y1, step, color, opacity) => {
    const v = [];
    for (let x = Math.ceil(x0 / step) * step; x <= x1 + 1e-6; x += step) {
        v.push(x, y0, 0, x, y1, 0);
    }
    for (let y = Math.ceil(y0 / step) * step; y <= y1 + 1e-6; y += step) {
        v.push(x0, y, 0, x1, y, 0);
    }
    return lineas(v, color, opacity);
};

const borde = (x0, x1, y0, y1, color, opacity) =>
    lineas(
        [x0, y0, 0, x1, y0, 0, x1, y0, 0, x1, y1, 0, x1, y1, 0, x0, y1, 0, x0, y1, 0, x0, y0, 0],
        color,
        opacity,
    );

const ejes = (largo, alto, colores, letras = true) => {
    const g = new THREE.Group();
    g.add(lineas([0, 0, 0, largo, 0, 0], colores.x, 0.95));
    g.add(lineas([0, 0, 0, 0, largo, 0], colores.y, 0.95));
    g.add(lineas([0, 0, 0, 0, 0, alto], colores.z, 0.95));
    if (!letras) {
        // Las letras las dibuja la capa 2D (tamaño fijo en pantalla)
        return g;
    }
    const size = 12;
    const etiqueta = (text, x, y, z, color) =>
        new TextSprite({ x, y, z, size, text, color, opacity: 0.9 });
    g.add(etiqueta('X', largo + size, 0, 0, colores.x));
    g.add(etiqueta('Y', 0, largo + size, 0, colores.y));
    g.add(etiqueta('Z', 0, 0, alto + size, colores.z));
    return g;
};

const cota = (desde, hasta, texto, color, size) => {
    const g = new THREE.Group();
    const [x1, y1] = desde;
    const [x2, y2] = hasta;
    g.add(lineas([x1, y1, 0, x2, y2, 0], color, 0.85));
    const horizontal = Math.abs(y2 - y1) < Math.abs(x2 - x1);
    const t = size * 0.6;
    const marcas = horizontal
        ? [x1, y1 - t, 0, x1, y1 + t, 0, x2, y2 - t, 0, x2, y2 + t, 0]
        : [x1 - t, y1, 0, x1 + t, y1, 0, x2 - t, y2, 0, x2 + t, y2, 0];
    g.add(lineas(marcas, color, 0.85));
    g.add(
        new TextSprite({
            x: (x1 + x2) / 2 + (horizontal ? 0 : -size * 0.4),
            y: (y1 + y2) / 2 + (horizontal ? -size * 0.4 : 0),
            z: 0,
            size,
            text: texto,
            color,
            opacity: 1,
            textAlign: horizontal ? 'center' : 'right',
            textBaseline: horizontal ? 'top' : 'middle',
        }),
    );
    return g;
};

const redondear = (n) => Math.round(n * 10) / 10;

/** En la vista 'mesa' los números van en la capa 2D (ver dibujarNumerosMesa). */
const NUMEROS_EN_PANTALLA = true;

/** Color de three.js (número o texto) como color de CSS. */
const colorCss = (color) => {
    try {
        return `#${new THREE.Color(color).getHexString()}`;
    } catch (e) {
        return String(color);
    }
};

const prepararCapa = (canvas, ancho, alto) => {
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(ancho * dpr) || canvas.height !== Math.round(alto * dpr)) {
        canvas.width = Math.round(ancho * dpr);
        canvas.height = Math.round(alto * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, ancho, alto);
    return ctx;
};

/**
 * Vista 'mesa': números de los bordes y letras de los ejes con tamaño fijo en
 * pantalla, en cualquier ángulo. proyectar(x, y, z) devuelve { x, y, visible } en px.
 */
export function dibujarNumerosMesa(canvas, { ancho, alto, proyectar, mesa, imperial, colores, largoEjes, altoEjes }) {
    const css = { x: colorCss(colores.x), y: colorCss(colores.y), z: colorCss(colores.z) };
    const ctx = prepararCapa(canvas, ancho, alto);
    const unidad = imperial ? 25.4 : 1;
    const base = imperial ? 25.4 * 4 : 100;
    const dentro = (p) => p.visible && p.x > -20 && p.x < ancho + 20 && p.y > -20 && p.y < alto + 20;
    const largoPx = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

    ctx.font = '600 11px "Inter CNCuyo", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Paso de los números según el zoom, para que no se amontonen
    const paso = (largo, minimo, a, b) => {
        const pa = proyectar(...a);
        const pb = proyectar(...b);
        if (!pa.visible || !pb.visible) {
            return base;
        }
        const porPaso = (largoPx(pa, pb) / largo) * base;
        const k = [1, 2, 5, 10, 20, 50].find((m) => porPaso * m >= minimo) || 50;
        return base * k;
    };

    // Rótulo a un costado del borde, alejándose de la mesa
    const rotulo = (texto, punto, afuera, color) => {
        const p = proyectar(...punto);
        const q = proyectar(...afuera);
        if (!dentro(p) || !q.visible) {
            return;
        }
        const d = largoPx(p, q) || 1;
        const sep = 11 + Math.abs((q.x - p.x) / d) * ctx.measureText(texto).width * 0.5;
        ctx.fillStyle = color;
        ctx.fillText(texto, p.x + ((q.x - p.x) / d) * sep, p.y + ((q.y - p.y) / d) * sep);
    };

    const texto = (v) => String(Math.round((v / unidad) * 100) / 100);
    ctx.globalAlpha = 0.8;
    const pasoX = paso(mesa.ancho, 42, [0, 0, 0], [mesa.ancho, 0, 0]);
    for (let x = pasoX; x <= mesa.ancho + 1e-6; x += pasoX) {
        rotulo(texto(x), [x, 0, 0], [x, -10, 0], css.x);
    }
    const pasoY = paso(mesa.fondo, 26, [0, 0, 0], [0, mesa.fondo, 0]);
    for (let y = pasoY; y <= mesa.fondo + 1e-6; y += pasoY) {
        rotulo(texto(y), [0, y, 0], [-10, y, 0], css.y);
    }

    // Letras de los ejes, en la punta de cada eje
    ctx.globalAlpha = 0.95;
    ctx.font = '700 12px "Inter CNCuyo", "Segoe UI", sans-serif';
    const letra = (nombre, punta, color) => {
        const o = proyectar(0, 0, 0);
        const p = proyectar(...punta);
        if (!dentro(p) || !o.visible) {
            return;
        }
        const d = largoPx(o, p);
        const ux = d > 1 ? (p.x - o.x) / d : 0;
        const uy = d > 1 ? (p.y - o.y) / d : -1;
        ctx.fillStyle = color;
        ctx.fillText(nombre, p.x + ux * 9, p.y + uy * 9);
    };
    letra('X', [largoEjes, 0, 0], css.x);
    letra('Y', [0, largoEjes, 0], css.y);
    letra('Z', [0, 0, altoEjes], css.z);
    ctx.globalAlpha = 1;
    return true;
}

/**
 * Arma la grilla nueva.
 * @returns {{ grilla: THREE.Group, numeros: THREE.Group, mesa: {ancho:number, fondo:number} }}
 */
export function crearGrillaNueva({ vista, imperial, mm, bbox, colores }) {
    const ancho = Math.max(50, Number(mm?.width) || 400);
    const fondo = Math.max(50, Number(mm?.depth) || 400);
    const paso = imperial ? 25.4 : 10;
    const fina = imperial ? 25.4 * 2 : 50;
    const gruesa = imperial ? 25.4 * 4 : 100;
    const unidad = (valor) => (imperial ? `${redondear(valor / 25.4)} in` : `${redondear(valor)} mm`);

    const grupo = new THREE.Group();
    const numeros = new THREE.Group();
    const largoEjes = imperial ? 25.4 * 2.5 : 60;

    const hayTrabajo =
        bbox &&
        bbox.min &&
        bbox.max &&
        Number.isFinite(bbox.min.x) &&
        Number.isFinite(bbox.max.x) &&
        bbox.max.x - bbox.min.x > 0.01 &&
        bbox.max.y - bbox.min.y > 0.01;

    if (vista === 'trabajo' && hayTrabajo) {
        const margen = paso * 3;
        const x0 = Math.floor((Math.min(0, bbox.min.x) - margen) / paso) * paso;
        const x1 = Math.ceil((bbox.max.x + margen) / paso) * paso;
        const y0 = Math.floor((Math.min(0, bbox.min.y) - margen) / paso) * paso;
        const y1 = Math.ceil((bbox.max.y + margen) / paso) * paso;
        grupo.add(grilla(x0, x1, y0, y1, paso, colores.grilla, 0.1));
        grupo.add(grilla(x0, x1, y0, y1, paso * 5, colores.grilla, 0.22));
        grupo.add(ejes(largoEjes * 0.6, largoEjes * 0.8, colores));

        const w = bbox.max.x - bbox.min.x;
        const d = bbox.max.y - bbox.min.y;
        const size = Math.min(14, Math.max(5, Math.min(w, d) * 0.045));
        const sep = size * 1.4;
        numeros.add(cota([bbox.min.x, bbox.min.y - sep], [bbox.max.x, bbox.min.y - sep], unidad(w), colores.cota, size));
        numeros.add(cota([bbox.min.x - sep, bbox.min.y], [bbox.min.x - sep, bbox.max.y], unidad(d), colores.cota, size));
        // Profundidad del corte: lo que baja por debajo del cero
        const profundidad = -(Number(bbox.min.z) || 0);
        if (profundidad > 0.01) {
            numeros.add(
                new TextSprite({
                    x: bbox.min.x,
                    y: bbox.min.y - sep * 2.6,
                    z: 0,
                    size: size * 0.8,
                    text: `Profundidad ${unidad(profundidad)}`,
                    color: colores.texto,
                    opacity: 0.8,
                    textAlign: 'left',
                    textBaseline: 'top',
                }),
            );
        }
        return { grilla: grupo, numeros, mesa: { ancho, fondo } };
    }

    // 'mesa' y 'reglas': solo el tamaño de la mesa del modelo, sin negativos
    const suave = vista === 'reglas';
    grupo.add(grilla(0, ancho, 0, fondo, fina, colores.grilla, suave ? 0.06 : 0.1));
    grupo.add(grilla(0, ancho, 0, fondo, gruesa, colores.grilla, suave ? 0.12 : 0.22));
    grupo.add(borde(0, ancho, 0, fondo, colores.grilla, suave ? 0.3 : 0.45));
    // Números y letras de los ejes: en 'mesa' los dibuja la capa 2D con tamaño fijo
    // en pantalla (se leen igual con la mesa entera a la vista o con mucho zoom)
    grupo.add(ejes(largoEjes, largoEjes * 1.6, colores, vista !== 'mesa'));

    if (vista === 'mesa' && !NUMEROS_EN_PANTALLA) {
        const size = imperial ? 25.4 * 0.45 : 11;
        for (let x = gruesa; x <= ancho + 1e-6; x += gruesa) {
            numeros.add(
                new TextSprite({
                    x,
                    y: -size * 0.6,
                    z: 0,
                    size,
                    text: imperial ? Math.round(x / 25.4) : Math.round(x),
                    textAlign: 'center',
                    textBaseline: 'top',
                    color: colores.x,
                    opacity: 0.75,
                }),
            );
        }
        for (let y = gruesa; y <= fondo + 1e-6; y += gruesa) {
            numeros.add(
                new TextSprite({
                    x: -size * 0.6,
                    y,
                    z: 0,
                    size,
                    text: imperial ? Math.round(y / 25.4) : Math.round(y),
                    textAlign: 'right',
                    textBaseline: 'middle',
                    color: colores.y,
                    opacity: 0.75,
                }),
            );
        }
    }
    return { grilla: grupo, numeros, mesa: { ancho, fondo } };
}

/**
 * Reglas en los bordes para la vista desde arriba. Dibuja en un canvas 2D encima
 * del visualizador. proyectar(x, y) devuelve la posición en pantalla (px) de un punto
 * de la mesa. Devuelve false si la vista no está de arriba (no se dibujan reglas).
 */
export function dibujarReglas(canvas, { ancho, alto, proyectar, imperial, herramienta, oscuro }) {
    const ctx = prepararCapa(canvas, ancho, alto);

    const o = proyectar(0, 0);
    const px = proyectar(100, 0);
    const py = proyectar(0, 100);
    // Solo con la cámara mirando derecho hacia abajo: X a la derecha, Y hacia arriba
    const escalaX = (px.x - o.x) / 100;
    const escalaY = (o.y - py.y) / 100;
    const torcida =
        Math.abs(px.y - o.y) > 1.5 || Math.abs(py.x - o.x) > 1.5 || escalaX <= 0 || escalaY <= 0;
    if (torcida || !Number.isFinite(escalaX) || !Number.isFinite(escalaY)) {
        return false;
    }

    const R = 24; // grosor de la regla
    const fondoRegla = oscuro ? 'rgba(17,27,48,0.94)' : 'rgba(244,247,251,0.94)';
    const borde = oscuro ? '#22314f' : '#d3dbe8';
    const raya = oscuro ? '#4a5a78' : '#8b98ae';
    const texto = oscuro ? '#aeb9cc' : '#4a5a78';
    const unidad = imperial ? 25.4 : 1;

    ctx.fillStyle = fondoRegla;
    ctx.fillRect(0, 0, ancho, R);
    ctx.fillRect(0, 0, R, alto);
    ctx.strokeStyle = borde;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, R + 0.5);
    ctx.lineTo(ancho, R + 0.5);
    ctx.moveTo(R + 0.5, 0);
    ctx.lineTo(R + 0.5, alto);
    ctx.stroke();

    // Paso de las marcas según el zoom (que no se amontonen)
    const pasos = imperial ? [0.125, 0.25, 0.5, 1, 2, 5, 10, 20] : [1, 2, 5, 10, 20, 50, 100, 200, 500];
    const pxPorUnidad = escalaX * unidad;
    const chico = pasos.find((p) => p * pxPorUnidad >= 6) || pasos[pasos.length - 1];
    const grande = pasos.find((p) => p * pxPorUnidad >= 60) || pasos[pasos.length - 1];

    ctx.font = '600 10px "Inter CNCuyo", "Segoe UI", sans-serif';
    ctx.fillStyle = texto;
    ctx.strokeStyle = raya;
    ctx.beginPath();
    const desdeX = Math.floor((R - o.x) / pxPorUnidad / chico) * chico;
    const hastaX = Math.ceil((ancho - o.x) / pxPorUnidad / chico) * chico;
    for (let v = desdeX; v <= hastaX; v += chico) {
        const x = Math.round(o.x + v * pxPorUnidad) + 0.5;
        if (x < R) {
            continue;
        }
        const esGrande = Math.abs(v / grande - Math.round(v / grande)) < 1e-6;
        const medio = Math.abs((v * 2) / grande - Math.round((v * 2) / grande)) < 1e-6;
        const h = esGrande ? 12 : medio ? 8 : 4;
        ctx.moveTo(x, R - h);
        ctx.lineTo(x, R);
        if (esGrande) {
            ctx.fillText(String(Math.round(v * 100) / 100), x + 3, 11);
        }
    }
    const pxPorUnidadY = escalaY * unidad;
    const desdeY = Math.floor((o.y - alto) / pxPorUnidadY / chico) * chico;
    const hastaY = Math.ceil((o.y - R) / pxPorUnidadY / chico) * chico;
    for (let v = desdeY; v <= hastaY; v += chico) {
        const y = Math.round(o.y - v * pxPorUnidadY) + 0.5;
        if (y < R) {
            continue;
        }
        const esGrande = Math.abs(v / grande - Math.round(v / grande)) < 1e-6;
        const medio = Math.abs((v * 2) / grande - Math.round((v * 2) / grande)) < 1e-6;
        const h = esGrande ? 12 : medio ? 8 : 4;
        ctx.moveTo(R - h, y);
        ctx.lineTo(R, y);
        if (esGrande) {
            ctx.save();
            ctx.translate(11, y - 3);
            ctx.rotate(-Math.PI / 2);
            ctx.fillText(String(Math.round(v * 100) / 100), 0, 0);
            ctx.restore();
        }
    }
    ctx.stroke();

    // Posición de la fresa marcada en naranja sobre las reglas
    if (herramienta) {
        const t = proyectar(herramienta.x, herramienta.y);
        ctx.fillStyle = '#f47b20';
        if (t.x > R && t.x < ancho) {
            ctx.beginPath();
            ctx.moveTo(t.x - 5, R - 7);
            ctx.lineTo(t.x + 5, R - 7);
            ctx.lineTo(t.x, R);
            ctx.closePath();
            ctx.fill();
        }
        if (t.y > R && t.y < alto) {
            ctx.beginPath();
            ctx.moveTo(R - 7, t.y - 5);
            ctx.lineTo(R - 7, t.y + 5);
            ctx.lineTo(R, t.y);
            ctx.closePath();
            ctx.fill();
        }
    }
    ctx.fillStyle = fondoRegla;
    ctx.fillRect(0, 0, R, R);
    ctx.fillStyle = texto;
    ctx.font = '700 9px "Inter CNCuyo", "Segoe UI", sans-serif';
    ctx.fillText(imperial ? 'in' : 'mm', 4, 15);
    return true;
}
