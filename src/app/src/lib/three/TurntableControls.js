/*
 * CNCuyo Control: navegación del visualizador tipo "tocadiscos", igual que en la
 * app de diseño CNC Cuyo CAD (estilo Shapr3D).
 *
 * - Arrastrar con el botón derecho: gira. En horizontal gira alrededor del eje Z
 *   (vertical del mundo) y en vertical inclina la vista. El piso queda siempre
 *   horizontal: la vista nunca se "tuerce" como con el trackball, y bajando hasta
 *   el tope se vuelve justo a la vista desde arriba.
 * - Arrastrar con el botón izquierdo o la rueda apretada (o Shift + derecho): desplaza.
 * - Rueda: zoom hacia donde apunta el mouse.
 * - Doble clic: llama a onDoubleClick (el visualizador vuelve a la vista desde arriba).
 * - Táctil: un dedo gira, dos dedos acercan/alejan y desplazan.
 *
 * Mantiene la misma interfaz que oldTrackballControls (target, reset, update,
 * zoomIn/zoomOut, handleResize, dispose y los eventos start/change/end), así el
 * visualizador la usa sin cambios.
 */
import * as THREE from 'three';

const STATE = { NONE: -1, ORBIT: 0, PAN: 2, TOUCH_ORBIT: 3, TOUCH_ZOOM_PAN: 4 };
const WORLD_Z = new THREE.Vector3(0, 0, 1);
const DOWN = new THREE.Vector3(0, 0, -1);
const EPS = 0.000001;
// Mismo factor que la app CAD (radianes por pixel)
const ORBIT_PER_PIXEL = 0.0085;
// Zoom por "muesca" de la rueda (100 px): ~12 %
const ZOOM_PER_PIXEL = 0.0012;

const rotateAround = (point, pivot, quaternion) => {
    point.sub(pivot).applyQuaternion(quaternion).add(pivot);
};

class TurntableControls extends THREE.EventDispatcher {
    constructor(object, domElement) {
        super();
        this.object = object;
        this.domElement = domElement !== undefined ? domElement : document;

        // API (la misma que el trackball)
        this.enabled = true;
        this.screen = { left: 0, top: 0, width: 0, height: 0 };
        this.rotateSpeed = 1.0;
        this.zoomSpeed = 1.0;
        this.panSpeed = 1.0;
        this.noRotate = false;
        this.noZoom = false;
        this.noPan = false;
        this.staticMoving = true;
        this.dynamicDampingFactor = 0.2;
        this.minDistance = 0;
        this.maxDistance = Infinity;
        this.keys = [];
        this.target = new THREE.Vector3();

        /** Punto (del mundo) alrededor del que se gira; si no hay, el centro de la vista. */
        this.getPivot = null;
        /** Doble clic con el botón izquierdo. */
        this.onDoubleClick = null;

        this.target0 = this.target.clone();
        this.position0 = this.object.position.clone();
        this.up0 = this.object.up.clone();

        this._state = STATE.NONE;
        this._last = { x: 0, y: 0 };
        this._pivot = new THREE.Vector3();
        this._touch = { distance: 0, x: 0, y: 0 };
        this._lastPosition = new THREE.Vector3();
        this._moved = false;

        this._onContextMenu = (event) => event.preventDefault();
        this._onMouseDown = this.onMouseDown.bind(this);
        this._onMouseMove = this.onMouseMove.bind(this);
        this._onMouseUp = this.onMouseUp.bind(this);
        this._onWheel = this.onWheel.bind(this);
        this._onDblClick = this.onDblClick.bind(this);
        this._onTouchStart = this.onTouchStart.bind(this);
        this._onTouchMove = this.onTouchMove.bind(this);
        this._onTouchEnd = this.onTouchEnd.bind(this);

        const el = this.domElement;
        el.addEventListener('contextmenu', this._onContextMenu, false);
        el.addEventListener('mousedown', this._onMouseDown, false);
        el.addEventListener('wheel', this._onWheel, { passive: false });
        el.addEventListener('dblclick', this._onDblClick, false);
        el.addEventListener('touchstart', this._onTouchStart, { passive: false });
        el.addEventListener('touchmove', this._onTouchMove, { passive: false });
        el.addEventListener('touchend', this._onTouchEnd, false);

        this.handleResize();
        this.update();
    }

    // --- Compatibilidad con el trackball ---------------------------------------

    setMouseButtonState() {
        // Los botones son fijos (como en la app CAD)
    }

    getMouseButtonState() {
        return STATE.NONE;
    }

    handleResize() {
        if (this.domElement === document) {
            this.screen = { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
            return;
        }
        const box = this.domElement.getBoundingClientRect();
        const d = this.domElement.ownerDocument.documentElement;
        this.screen = {
            left: box.left + window.pageXOffset - d.clientLeft,
            top: box.top + window.pageYOffset - d.clientTop,
            width: box.width,
            height: box.height,
        };
    }

    update() {
        this.checkDistances();
        this.object.lookAt(this.target);
        if (this._lastPosition.distanceToSquared(this.object.position) > EPS) {
            this.dispatchEvent({ type: 'change' });
            this._lastPosition.copy(this.object.position);
        }
    }

    reset() {
        this._state = STATE.NONE;
        this.target.copy(this.target0);
        this.object.position.copy(this.position0);
        this.object.up.copy(this.up0);
        this.object.lookAt(this.target);
        this.dispatchEvent({ type: 'change' });
        this._lastPosition.copy(this.object.position);
    }

    checkDistances() {
        const eye = this.object.position.clone().sub(this.target);
        const length = eye.length();
        if (length > this.maxDistance) {
            this.object.position.copy(this.target).add(eye.setLength(this.maxDistance));
        } else if (length < this.minDistance && length > 0) {
            this.object.position.copy(this.target).add(eye.setLength(this.minDistance));
        }
    }

    /** Giro con el teclado (radianes), alrededor del mismo punto que con el mouse. */
    rotateLeft(angle) {
        this.startOrbit();
        this.orbitBy(-angle / (ORBIT_PER_PIXEL * this.rotateSpeed), 0);
    }

    rotateUp(angle) {
        this.startOrbit();
        this.orbitBy(0, angle / (ORBIT_PER_PIXEL * this.rotateSpeed));
    }

    /** Botones de zoom del visualizador (acercan al centro de la vista). */
    zoomIn(delta) {
        if (delta) {
            this.zoomBy(1 / (1 + delta * this.zoomSpeed));
        }
    }

    zoomOut(delta) {
        if (delta) {
            this.zoomBy(1 + delta * this.zoomSpeed);
        }
    }

    dispose() {
        const el = this.domElement;
        el.removeEventListener('contextmenu', this._onContextMenu, false);
        el.removeEventListener('mousedown', this._onMouseDown, false);
        el.removeEventListener('wheel', this._onWheel, { passive: false });
        el.removeEventListener('dblclick', this._onDblClick, false);
        el.removeEventListener('touchstart', this._onTouchStart, { passive: false });
        el.removeEventListener('touchmove', this._onTouchMove, { passive: false });
        el.removeEventListener('touchend', this._onTouchEnd, false);
        document.removeEventListener('mousemove', this._onMouseMove, false);
        document.removeEventListener('mouseup', this._onMouseUp, false);
    }

    // --- Movimientos -----------------------------------------------------------

    /** Mitad del alto visible (en unidades del mundo) a la distancia del centro de la vista. */
    halfHeight() {
        const cam = this.object;
        if (cam.inOrthographicMode && cam.cameraO) {
            return Math.abs(cam.cameraO.top);
        }
        const fov = cam.cameraP ? cam.cameraP.fov : cam.fov;
        const distance = cam.position.distanceTo(this.target);
        return distance * Math.tan((fov * Math.PI) / 360);
    }

    axes() {
        this.object.updateMatrixWorld();
        const right = new THREE.Vector3().setFromMatrixColumn(this.object.matrixWorld, 0).normalize();
        const up = new THREE.Vector3().setFromMatrixColumn(this.object.matrixWorld, 1).normalize();
        return { right, up };
    }

    /** Giro tipo tocadiscos (copia de ViewerWidget::orbitBy de la app CAD). */
    orbitBy(dx, dy) {
        if (this.noRotate) {
            return;
        }
        const k = ORBIT_PER_PIXEL * this.rotateSpeed;
        const cam = this.object;
        const pivot = this._pivot;
        const eye = cam.position.clone();
        const center = this.target.clone();
        const up = cam.up.clone();

        // Horizontal: alrededor del eje Z del mundo
        const yaw = new THREE.Quaternion().setFromAxisAngle(WORLD_Z, -dx * k);
        rotateAround(eye, pivot, yaw);
        rotateAround(center, pivot, yaw);
        up.applyQuaternion(yaw);

        // Vertical: alrededor del eje "derecha" de la cámara, entre la vista
        // desde arriba (0) y desde abajo (180°)
        const dir = center.clone().sub(eye).normalize();
        const theta = dir.angleTo(DOWN);
        const wanted = THREE.MathUtils.clamp(theta - dy * k, 0, Math.PI);
        const angle = wanted - theta;
        let right = dir.clone().cross(up);
        if (right.lengthSq() < 1e-12) {
            right = this.axes().right;
        }
        right.normalize();
        if (Math.abs(angle) > 1e-12) {
            const pitch = new THREE.Quaternion().setFromAxisAngle(right, angle);
            rotateAround(eye, pivot, pitch);
            rotateAround(center, pivot, pitch);
            up.applyQuaternion(pitch);
        }

        // "Arriba" perpendicular a la mirada (el piso sigue horizontal)
        const newDir = center.clone().sub(eye).normalize();
        const side = newDir.clone().cross(up);
        if (side.lengthSq() > 1e-12) {
            up.copy(side.cross(newDir).normalize());
        }

        cam.position.copy(eye);
        cam.up.copy(up);
        this.target.copy(center);
        this.update();
    }

    /** Desplaza la vista: lo que está bajo el mouse acompaña al mouse. */
    panBy(dx, dy) {
        if (this.noPan || !this.screen.height) {
            return;
        }
        const perPixel = ((2 * this.halfHeight()) / this.screen.height) * this.panSpeed;
        const { right, up } = this.axes();
        const offset = right.multiplyScalar(-dx * perPixel).add(up.multiplyScalar(dy * perPixel));
        this.object.position.add(offset);
        this.target.add(offset);
        this.update();
    }

    /**
     * Zoom por un factor (menor que 1 acerca). Si se da un punto de la pantalla
     * (en pixeles dentro del visualizador), ese punto queda quieto.
     */
    zoomBy(factor, screenX, screenY) {
        if (this.noZoom || !(factor > 0) || factor === 1) {
            return;
        }
        const cam = this.object;
        let f = factor;
        if (!cam.inOrthographicMode) {
            const distance = cam.position.distanceTo(this.target);
            const next = THREE.MathUtils.clamp(distance * f, Math.max(this.minDistance, 0.01), this.maxDistance);
            f = next / distance;
        }

        // Corrimiento para que el punto bajo el mouse no se mueva
        const shift = new THREE.Vector3();
        if (screenX !== undefined && screenY !== undefined && this.screen.width && this.screen.height) {
            const ndcX = (screenX / this.screen.width) * 2 - 1;
            const ndcY = 1 - (screenY / this.screen.height) * 2;
            const halfH = this.halfHeight();
            const halfW = halfH * (this.screen.width / this.screen.height);
            const { right, up } = this.axes();
            shift
                .add(right.multiplyScalar(ndcX * halfW))
                .add(up.multiplyScalar(ndcY * halfH))
                .multiplyScalar(1 - f);
        }

        if (cam.inOrthographicMode) {
            cam.setZoom(Math.max(0.05, cam.zoom / f));
            this.target.add(shift);
            cam.position.add(shift);
        } else {
            this.target.add(shift);
            const eye = cam.position.clone().add(shift).sub(this.target).multiplyScalar(f);
            cam.position.copy(this.target).add(eye);
        }
        this.update();
        this.dispatchEvent({ type: 'change' });
    }

    startOrbit() {
        const pivot = typeof this.getPivot === 'function' ? this.getPivot() : null;
        this._pivot.copy(pivot instanceof THREE.Vector3 ? pivot : this.target);
    }

    // --- Mouse -------------------------------------------------------------------

    onMouseDown(event) {
        if (!this.enabled) {
            return;
        }
        event.preventDefault();
        if (event.button === 2 && !event.shiftKey) {
            this._state = STATE.ORBIT;
            this.startOrbit();
        } else if (event.button === 0 || event.button === 1 || event.button === 2) {
            this._state = STATE.PAN;
        } else {
            return;
        }
        this.handleResize();
        this._last = { x: event.clientX, y: event.clientY };
        this._moved = false;
        document.addEventListener('mousemove', this._onMouseMove, false);
        document.addEventListener('mouseup', this._onMouseUp, false);
        this.dispatchEvent({ type: 'start' });
    }

    onMouseMove(event) {
        if (!this.enabled) {
            return;
        }
        event.preventDefault();
        const dx = event.clientX - this._last.x;
        const dy = event.clientY - this._last.y;
        this._last = { x: event.clientX, y: event.clientY };
        if (!dx && !dy) {
            return;
        }
        this._moved = true;
        if (this._state === STATE.ORBIT) {
            this.orbitBy(dx, dy);
        } else if (this._state === STATE.PAN) {
            this.panBy(dx, dy);
        }
    }

    onMouseUp(event) {
        event.preventDefault();
        this._state = STATE.NONE;
        document.removeEventListener('mousemove', this._onMouseMove, false);
        document.removeEventListener('mouseup', this._onMouseUp, false);
        this.dispatchEvent({ type: 'end', moved: this._moved });
    }

    onWheel(event) {
        if (!this.enabled) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        let delta = event.deltaY;
        if (event.deltaMode === 1) {
            delta *= 33;
        } else if (event.deltaMode === 2) {
            delta *= 400;
        }
        // Pellizco del touchpad (llega como Ctrl + rueda con saltos chicos)
        if (event.ctrlKey) {
            delta *= 3;
        }
        this.handleResize();
        const factor = Math.exp(delta * ZOOM_PER_PIXEL * this.zoomSpeed);
        this.dispatchEvent({ type: 'start' });
        this.zoomBy(factor, event.clientX - this.screen.left + window.pageXOffset, event.clientY - this.screen.top + window.pageYOffset);
        this.dispatchEvent({ type: 'end', moved: true });
    }

    onDblClick(event) {
        if (!this.enabled || event.button !== 0) {
            return;
        }
        event.preventDefault();
        if (typeof this.onDoubleClick === 'function') {
            this.onDoubleClick();
        }
    }

    // --- Táctil ------------------------------------------------------------------

    touchMiddle(event) {
        const [a, b] = event.touches;
        return {
            x: (a.clientX + b.clientX) / 2,
            y: (a.clientY + b.clientY) / 2,
            distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        };
    }

    onTouchStart(event) {
        if (!this.enabled) {
            return;
        }
        event.preventDefault();
        this.handleResize();
        if (event.touches.length === 1) {
            this._state = STATE.TOUCH_ORBIT;
            this.startOrbit();
            this._last = { x: event.touches[0].clientX, y: event.touches[0].clientY };
        } else {
            this._state = STATE.TOUCH_ZOOM_PAN;
            this._touch = this.touchMiddle(event);
        }
        this.dispatchEvent({ type: 'start' });
    }

    onTouchMove(event) {
        if (!this.enabled) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (event.touches.length === 1 && this._state === STATE.TOUCH_ORBIT) {
            const t = event.touches[0];
            this.orbitBy(t.clientX - this._last.x, t.clientY - this._last.y);
            this._last = { x: t.clientX, y: t.clientY };
        } else if (event.touches.length >= 2) {
            const now = this.touchMiddle(event);
            if (this._state !== STATE.TOUCH_ZOOM_PAN) {
                this._state = STATE.TOUCH_ZOOM_PAN;
                this._touch = now;
                return;
            }
            this.panBy(now.x - this._touch.x, now.y - this._touch.y);
            if (now.distance > 0 && this._touch.distance > 0) {
                this.zoomBy(
                    this._touch.distance / now.distance,
                    now.x - this.screen.left + window.pageXOffset,
                    now.y - this.screen.top + window.pageYOffset,
                );
            }
            this._touch = now;
        }
    }

    onTouchEnd(event) {
        if (!this.enabled) {
            return;
        }
        if (event.touches.length === 0) {
            this._state = STATE.NONE;
        } else if (event.touches.length === 1) {
            this._state = STATE.TOUCH_ORBIT;
            this.startOrbit();
            this._last = { x: event.touches[0].clientX, y: event.touches[0].clientY };
        }
        this.dispatchEvent({ type: 'end', moved: true });
    }
}

export default TurntableControls;
