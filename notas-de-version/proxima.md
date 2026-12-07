<!-- Cambios en prueba para la próxima versión pública. Al publicarla, renombrar a <versión>.md -->
## Novedades
- **Wi-Fi de la placa (Smart / FluidNC):** después de elegir la red, el programa espera a que la placa se reinicie y vuelve a leer su estado. Muestra "Conectándose…" y después la IP. Si no pudo entrar, explica por qué (contraseña o red que no encuentra) en vez de quedarse en "Leyendo el estado del Wi-Fi…".
- Compatible con FluidNC 4.
- Si la placa no puede entrar a la red, el programa lee su registro de arranque y muestra el motivo: contraseña rechazada, red que no encuentra, seguridad del router (WPA3) o señal débil o red en malla. También muestra el detalle que dio la placa.
- **Aviso de versión nueva siempre a la vista:** en la barra superior, entre el candado y Consola, aparece en naranja "✱ Nueva actualización disponible". Tocándolo se abre la tarjeta para descargar e instalar. Si la pantalla es chica, se achica a "Actualizar" o solo al asterisco.
- **Buscar actualizaciones** ya no dice "sin internet" cuando sí hay conexión: si no hay versión nueva, dice que tenés la última, y si el que no responde es el servidor, lo dice aparte. El aviso de versión nueva ahora lee un archivo de la versión publicada y no depende del límite de consultas de GitHub.
