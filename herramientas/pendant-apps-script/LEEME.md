# Portero del firmware del pendant (Google Apps Script)

El firmware del pendant CNC Cuyo no se publica. Vive en una carpeta privada de
Google Drive ("CNCuyo Control - Firmware del pendant (privado)") y solo este
script puede leerla. CNCuyo Control le pide la versión nueva en nombre de un
pendant conectado por USB, y el script la entrega solo si el pendant está
registrado y demuestra tener su clave.

- `Codigo.gs`: el script (web app).
- Planilla "Registro de pendants CNC Cuyo" (misma carpeta): hojas Pendants,
  Descargas y Config. Ahí se ve cada pendant dado de alta, su cliente, la versión
  que tiene y cuándo consultó. Poniendo `NO` en la columna Activo se le corta la
  actualización a ese pendant.

## Instalación (una sola vez)

1. Abrir la planilla "Registro de pendants CNC Cuyo" → Extensiones → Apps Script.
2. Borrar lo que haya, pegar `Codigo.gs` y guardar.
3. Elegir la función `configurar` → Ejecutar → autorizar con la cuenta de Google
   (si avisa "Google no verificó esta app": Configuración avanzada → Ir a … ).
   Crea las hojas y la clave del taller (queda en la hoja Config).
4. Implementar → Nueva implementación → tipo "Aplicación web":
   Ejecutar como **Yo**, Quién tiene acceso **Cualquier persona** → Implementar.
5. La URL que termina en `/exec` es la que usa CNCuyo Control.

Al cambiar el código: Implementar → Gestionar implementaciones → editar → Versión
nueva (así la URL no cambia).

## Publicar una versión del firmware

Subir a la carpeta los `.bin` y un manifiesto `pendant-<placa>-<versión>.json`:

```json
{
  "placa": "cyd28",
  "version": "2.3.3-cnccuyo11",
  "notas": "- Lo que cambió",
  "publicado": true,
  "archivos": [
    { "nombre": "pendant-cyd28-2.3.3-cnccuyo11-firmware.bin", "direccion": "0x10000" },
    { "nombre": "pendant-cyd28-2.3.3-cnccuyo11-littlefs.bin", "direccion": "0x290000" }
  ]
}
```

`placa`: `cyd28` (Guition 2,8") o `cyd35` (ESP32-3248S035C 3,5"). Se entrega la
versión más alta publicada de cada placa; con `"publicado": false` queda guardada
sin ofrecerse.

## Verificación

1. `desafio` → `{ nonce, ts, firma }` (firmado por el servidor, vale 10 minutos).
2. El pendant responde `HMAC-SHA256(clave, nonce + "|" + MAC)` en hex. La clave es
   un texto hex de 64 caracteres que se graba en el pendant al darlo de alta.
3. `consultar` / `descargar` con `{ mac, placa, version, nonce, ts, firma, respuesta }`.
4. `alta` (taller) con `{ claveTaller, mac, placa, cliente }` → `{ clave, nuevo }`.
