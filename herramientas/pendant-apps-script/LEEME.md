# Portero del firmware del pendant (Google Apps Script)

El firmware del pendant CNC Cuyo no se publica. Vive en una carpeta privada de
Google Drive ("CNCuyo Control - Firmware del pendant (privado)", cuenta
nralo93@gmail.com) y solo este script puede leerla. CNCuyo Control le pide la
versión nueva en nombre de un pendant conectado por USB, y el script la entrega
solo si el pendant está registrado y demuestra tener su clave.

- `Codigo.gs`: el script (web app). Está instalado en el proyecto de Apps Script
  "Portero firmware pendant CNC Cuyo", vinculado a la planilla.
- Planilla "Registro de pendants CNC Cuyo" (misma cuenta): hojas Pendants,
  Descargas y Config. Ahí se ve cada pendant dado de alta, su cliente, la versión
  que tiene y cuándo consultó. Poniendo `NO` en la columna Activo se le corta la
  actualización a ese pendant. La clave del taller está en la hoja Config.
- URL publicada (la usa `src/electron-app/pendant.js`):
  `https://script.google.com/macros/s/AKfycbxRCRRdMLtgVjrAsugQ0OG8-ggin8Kt58Q2FAafjrEA7ENqoqFP-bC98pP_UT1SWvEJRA/exec`

## Instalación (ya hecha el 7/12/2026)

1. Abrir la planilla → Extensiones → Apps Script (o
   `script.google.com/u/1/home/projects/create?parent=<id de la planilla>`).
2. Pegar `Codigo.gs` y guardar.
3. Ejecutar `configurar` y autorizar con la cuenta nralo93 (si avisa "Google no
   verificó esta app": Configuración avanzada → Ir a …). Crea las hojas y la clave
   del taller.
4. Implementar → Nueva implementación → "App web": Ejecutar como **Yo**, acceso
   **Cualquiera** → Implementar.

Al cambiar el código: Implementar → Administrar las implementaciones → editar
(lápiz) → Versión: **Nueva versión** → Implementar. Así la URL no cambia y los
programas ya instalados siguen funcionando.

Si alguien llega a ver la clave del taller: ejecutar `nuevaClaveTaller` y mirar la
nueva en la hoja Config.

## Publicar una versión del firmware

Subir a la carpeta los `.bin` y, **al final**, el manifiesto
`pendant-<placa>-<versión>.json` (si el manifiesto llega antes que los archivos,
el portero contesta que falta un archivo):

```json
{
  "placa": "cyd28",
  "version": "2.3.3-cnccuyo14",
  "notas": "Lo que cambió, en una o dos líneas",
  "publicado": true,
  "archivos": [
    { "nombre": "pendant-cyd28-2.3.3-cnccuyo14-bootloader.bin", "direccion": "0x1000" },
    { "nombre": "pendant-cyd28-2.3.3-cnccuyo14-partitions.bin", "direccion": "0x8000" },
    { "nombre": "pendant-cyd28-2.3.3-cnccuyo14-boot_app0.bin", "direccion": "0xe000" },
    { "nombre": "pendant-cyd28-2.3.3-cnccuyo14-firmware.bin", "direccion": "0x10000" },
    { "nombre": "pendant-cyd28-2.3.3-cnccuyo14-littlefs.bin", "direccion": "0x290000" }
  ]
}
```

Son los mismos archivos y direcciones que `1_ACTUALIZAR_PENDANT.bat`: no se toca
la NVS (0x9000), así que el pendant conserva el emparejamiento ESP-NOW y su clave.

`placa`: `cyd28` (Guition 2,8") o `cyd35` (3,5"). Se entrega la versión más alta
publicada de cada placa; con `"publicado": false` queda guardada sin ofrecerse
(sirve para volver atrás: se despublica la mala y vuelve a ofrecerse la anterior
a los que no la instalaron).

## En CNCuyo Control

- **Cliente**: al enchufar un pendant registrado por USB, el programa lo detecta,
  consulta al portero y, si hay versión nueva, muestra un aviso abajo a la
  izquierda con el botón "Actualizar pendant". No hay ninguna opción visible si
  no hay pendant o no hay versión nueva.
- **Taller** (oculto): `Ctrl+Alt+Shift+P` abre "Taller · Pendants CNC Cuyo". Con
  la clave del taller:
  - *Preparar pendant nuevo*: graba la última versión en una pantalla sin firmware
    CNC Cuyo (o con uno viejo) y la registra con el nombre del cliente.
  - *Registrar*: da de alta un pendant que ya tiene el firmware y le graba su
    clave.
  - *Grabar última versión*: vuelve a grabar el firmware publicado.

## Verificación

1. `desafio` → `{ nonce, ts, firma }` (firmado por el servidor, vale 10 minutos).
2. El pendant responde `HMAC-SHA256(clave, nonce + "|" + MAC)` en hex. La clave es
   un texto hex de 64 caracteres que se graba en el pendant al darlo de alta.
3. `consultar` / `descargar` con `{ mac, placa, version, nonce, ts, firma, respuesta }`.
4. Taller, con la clave del taller: `alta` `{ claveTaller, mac, placa, cliente }`
   → `{ clave, nuevo }`, y `descargarTaller` `{ claveTaller, placa }` → la última
   versión de esa placa.

Pruebas: `node herramientas/pendant-pruebas/test.js` corre el módulo del programa
contra este mismo `Codigo.gs` con puertos, esptool y servicios de Google simulados.
