/**
 * Portero del firmware del pendant CNC Cuyo (Google Apps Script, web app).
 *
 * El firmware vive en una carpeta privada de Google Drive. Este script es lo unico
 * que puede leerla: entrega una version solo a un pendant registrado que demuestra
 * tener su clave (desafio y respuesta con HMAC-SHA256). CNCuyo Control hace de
 * intermediario por USB entre el pendant y este script.
 *
 * Pedidos (POST con JSON, campo "accion"):
 *   desafio    -> { nonce, ts, firma }
 *   consultar  -> pendant verificado: { actualizado } o { disponible: {version, notas, tamano} }
 *   descargar  -> pendant verificado: { version, notas, archivos: [{nombre, direccion, base64, sha256, tamano}] }
 *   alta       -> con la clave del taller: registra un pendant y devuelve su clave
 *   descargarTaller -> con la clave del taller: la ultima version de una placa, para
 *                 grabar un pendant nuevo que todavia no tiene el firmware CNC Cuyo
 *
 * Verificacion: respuesta = HMAC-SHA256(clave del pendant, nonce + "|" + MAC), en hex.
 * La clave del pendant es un texto hex de 64 caracteres que se usa tal cual como clave.
 *
 * Instalacion: ver LEEME.md en la misma carpeta.
 */

var CARPETA_ID = '1QOya2LU_RkuQH6ut0E5dCzAw3ZAymo4F';
var PLANILLA_ID = '1sYhmFiJ7QK33qA2FEy_vVQXJsMXQAvksT-BagQ3g3ss';

var HOJA_PENDANTS = 'Pendants';
var HOJA_DESCARGAS = 'Descargas';
var HOJA_CONFIG = 'Config';
var COLUMNAS_PENDANTS = ['MAC', 'Placa', 'Clave', 'Alta', 'Cliente', 'Versión instalada', 'Última consulta', 'Activo'];
var COLUMNAS_DESCARGAS = ['Fecha', 'MAC', 'Placa', 'De versión', 'A versión'];
var VIGENCIA_DESAFIO_MS = 10 * 60 * 1000;

// --- Configuracion inicial (se ejecuta una vez a mano) ---------------------------

function configurar() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRETO_SERVIDOR')) {
    props.setProperty('SECRETO_SERVIDOR', aleatorio_(32));
  }
  var claveTaller = props.getProperty('CLAVE_TALLER');
  if (!claveTaller) {
    claveTaller = aleatorio_(8);
    props.setProperty('CLAVE_TALLER', claveTaller);
  }

  var libro = SpreadsheetApp.openById(PLANILLA_ID);
  prepararHoja_(libro, HOJA_PENDANTS, COLUMNAS_PENDANTS);
  prepararHoja_(libro, HOJA_DESCARGAS, COLUMNAS_DESCARGAS);
  var config = libro.getSheetByName(HOJA_CONFIG) || libro.insertSheet(HOJA_CONFIG);
  config.getRange(1, 1).setValue('Clave del taller (para dar de alta pendants desde CNCuyo Control)');
  config.getRange(1, 2).setValue(claveTaller);
  config.getRange(2, 1).setValue('Carpeta de firmwares');
  config.getRange(2, 2).setValue('https://drive.google.com/drive/folders/' + CARPETA_ID);

  // Quita la hoja vacia que trae una planilla nueva
  libro.getSheets().forEach(function (hoja) {
    var nombre = hoja.getName();
    if ([HOJA_PENDANTS, HOJA_DESCARGAS, HOJA_CONFIG].indexOf(nombre) < 0 && hoja.getLastRow() === 0) {
      libro.deleteSheet(hoja);
    }
  });
  Logger.log('Listo. Clave del taller: ' + claveTaller + ' (también quedó en la hoja Config).');
}

/** Cambia la clave del taller (si alguien la vio). Despues hay que mirarla en la hoja Config. */
function nuevaClaveTaller() {
  PropertiesService.getScriptProperties().deleteProperty('CLAVE_TALLER');
  configurar();
}

// --- Web app ----------------------------------------------------------------------

function doGet() {
  return json_({ servicio: 'Pendant CNC Cuyo', ok: true });
}

function doPost(e) {
  var pedido;
  try {
    pedido = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ error: 'Pedido inválido' });
  }
  try {
    switch (pedido.accion) {
      case 'desafio':
        return json_(desafio_());
      case 'consultar':
        return json_(consultar_(pedido));
      case 'descargar':
        return json_(descargar_(pedido));
      case 'alta':
        return json_(alta_(pedido));
      case 'descargarTaller':
        return json_(descargarTaller_(pedido));
      default:
        return json_({ error: 'Acción desconocida' });
    }
  } catch (err) {
    return json_({ error: String((err && err.message) || err) });
  }
}

function desafio_() {
  var nonce = aleatorio_(16);
  var ts = Date.now();
  return { nonce: nonce, ts: ts, firma: hmacHex_(nonce + '|' + ts, secreto_()) };
}

function consultar_(pedido) {
  verificar_(pedido);
  var ultima = ultimaVersion_(pedido.placa);
  if (!ultima || compararVersiones_(ultima.version, pedido.version) <= 0) {
    return { actualizado: true, version: String(pedido.version || '') };
  }
  return {
    disponible: { version: ultima.version, notas: ultima.notas || '', tamano: ultima.tamano },
  };
}

function descargar_(pedido) {
  verificar_(pedido);
  return entregar_(pedido);
}

function descargarTaller_(pedido) {
  verificarTaller_(pedido);
  return entregar_(pedido);
}

function entregar_(pedido) {
  var ultima = ultimaVersion_(pedido.placa);
  if (!ultima) {
    throw new Error('No hay firmware publicado para esta pantalla.');
  }
  var archivos = ultima.archivos.map(function (entrada) {
    var bytes = entrada.archivo.getBlob().getBytes();
    return {
      nombre: entrada.nombre,
      direccion: entrada.direccion,
      tamano: bytes.length,
      sha256: hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)),
      base64: Utilities.base64Encode(bytes),
    };
  });
  var descargas = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName(HOJA_DESCARGAS);
  descargas.appendRow([new Date(), normalizarMac_(pedido.mac) || 'taller', pedido.placa, pedido.version || '', ultima.version]);
  return { version: ultima.version, notas: ultima.notas || '', archivos: archivos };
}

function verificarTaller_(pedido) {
  var claveTaller = PropertiesService.getScriptProperties().getProperty('CLAVE_TALLER');
  if (!claveTaller || !igual_(String(pedido.claveTaller || ''), claveTaller)) {
    throw new Error('Clave del taller incorrecta.');
  }
}

function alta_(pedido) {
  verificarTaller_(pedido);
  var mac = normalizarMac_(pedido.mac);
  if (!mac) {
    throw new Error('MAC inválida.');
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName(HOJA_PENDANTS);
    var fila = buscarFila_(hoja, mac);
    if (fila) {
      if (pedido.cliente) {
        hoja.getRange(fila.numero, fila.col['Cliente']).setValue(pedido.cliente);
      }
      return { clave: fila.datos['Clave'], nuevo: false };
    }
    var clave = aleatorio_(32);
    var valores = {
      'MAC': mac,
      'Placa': String(pedido.placa || ''),
      'Clave': clave,
      'Alta': new Date(),
      'Cliente': String(pedido.cliente || ''),
      'Versión instalada': String(pedido.version || ''),
      'Última consulta': '',
      'Activo': 'SI',
    };
    hoja.appendRow(COLUMNAS_PENDANTS.map(function (c) { return valores[c]; }));
    return { clave: clave, nuevo: true };
  } finally {
    lock.releaseLock();
  }
}

// --- Verificacion -----------------------------------------------------------------

function verificar_(pedido) {
  var mac = normalizarMac_(pedido.mac);
  var nonce = String(pedido.nonce || '');
  var ts = Number(pedido.ts);
  if (!mac || !nonce || !ts || !pedido.firma || !pedido.respuesta) {
    throw new Error('Faltan datos del pendant.');
  }
  if (!igual_(hmacHex_(nonce + '|' + ts, secreto_()), String(pedido.firma))) {
    throw new Error('Desafío inválido.');
  }
  var ahora = Date.now();
  if (ahora - ts > VIGENCIA_DESAFIO_MS || ts - ahora > 60000) {
    throw new Error('Desafío vencido. Probá de nuevo.');
  }
  var hoja = SpreadsheetApp.openById(PLANILLA_ID).getSheetByName(HOJA_PENDANTS);
  var fila = buscarFila_(hoja, mac);
  if (!fila || String(fila.datos['Activo']).toUpperCase() === 'NO') {
    throw new Error('Pendant no registrado.');
  }
  var esperado = hmacHex_(nonce + '|' + mac, String(fila.datos['Clave']));
  if (!igual_(esperado, String(pedido.respuesta).toLowerCase())) {
    throw new Error('Pendant no reconocido.');
  }
  hoja.getRange(fila.numero, fila.col['Última consulta']).setValue(new Date());
  if (pedido.version) {
    hoja.getRange(fila.numero, fila.col['Versión instalada']).setValue(String(pedido.version));
  }
  return fila;
}

// --- Versiones publicadas ---------------------------------------------------------
// Cada version tiene un manifiesto "pendant-<placa>-<version>.json" en la carpeta:
// { "placa": "cyd28", "version": "2.3.3-cnccuyo11", "notas": "...", "publicado": true,
//   "archivos": [ { "nombre": "...-firmware.bin", "direccion": "0x10000" }, ... ] }

function ultimaVersion_(placa) {
  var carpeta = DriveApp.getFolderById(CARPETA_ID);
  var todos = {};
  var manifiestos = [];
  var iter = carpeta.getFiles();
  while (iter.hasNext()) {
    var archivo = iter.next();
    var nombre = archivo.getName();
    todos[nombre] = archivo;
    if (/^pendant-.*\.json$/i.test(nombre)) {
      manifiestos.push(archivo);
    }
  }
  var mejor = null;
  manifiestos.forEach(function (archivo) {
    var datos;
    try {
      datos = JSON.parse(archivo.getBlob().getDataAsString());
    } catch (err) {
      return;
    }
    if (datos.placa !== placa || datos.publicado === false || !datos.version) {
      return;
    }
    if (!mejor || compararVersiones_(datos.version, mejor.version) > 0) {
      mejor = datos;
    }
  });
  if (!mejor) {
    return null;
  }
  var tamano = 0;
  mejor.archivos = (mejor.archivos || []).map(function (entrada) {
    var archivo = todos[entrada.nombre];
    if (!archivo) {
      throw new Error('Falta el archivo ' + entrada.nombre + ' en la carpeta.');
    }
    tamano += archivo.getSize();
    return { nombre: entrada.nombre, direccion: entrada.direccion, archivo: archivo };
  });
  mejor.tamano = tamano;
  return mejor;
}

/** "2.3.3-cnccuyo11" > "2.3.3-cnccuyo10": compara los numeros en orden. */
function compararVersiones_(a, b) {
  var x = String(a || '').match(/\d+/g) || [];
  var y = String(b || '').match(/\d+/g) || [];
  for (var i = 0; i < Math.max(x.length, y.length); i++) {
    var d = (Number(x[i]) || 0) - (Number(y[i]) || 0);
    if (d !== 0) {
      return d;
    }
  }
  return 0;
}

// --- Utilidades -------------------------------------------------------------------

function buscarFila_(hoja, mac) {
  var valores = hoja.getDataRange().getValues();
  var encabezado = valores[0] || [];
  var col = {};
  encabezado.forEach(function (nombre, i) { col[nombre] = i + 1; });
  for (var r = 1; r < valores.length; r++) {
    if (normalizarMac_(valores[r][col['MAC'] - 1]) === mac) {
      var datos = {};
      encabezado.forEach(function (nombre, i) { datos[nombre] = valores[r][i]; });
      return { numero: r + 1, col: col, datos: datos };
    }
  }
  return null;
}

function prepararHoja_(libro, nombre, columnas) {
  var hoja = libro.getSheetByName(nombre) || libro.insertSheet(nombre);
  if (hoja.getLastRow() === 0) {
    hoja.appendRow(columnas);
    hoja.setFrozenRows(1);
  }
  return hoja;
}

function normalizarMac_(mac) {
  var limpio = String(mac || '').toUpperCase().replace(/[^0-9A-F]/g, '');
  if (limpio.length !== 12) {
    return '';
  }
  return limpio.match(/../g).join(':');
}

function secreto_() {
  var secreto = PropertiesService.getScriptProperties().getProperty('SECRETO_SERVIDOR');
  if (!secreto) {
    throw new Error('Falta ejecutar configurar().');
  }
  return secreto;
}

function hmacHex_(mensaje, clave) {
  return hex_(Utilities.computeHmacSha256Signature(mensaje, clave));
}

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/** n bytes al azar en hex (UUID v4 usa un generador seguro). */
function aleatorio_(n) {
  var salida = '';
  while (salida.length < n * 2) {
    salida += hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid()));
  }
  return salida.slice(0, n * 2);
}

/** Comparacion de largo fijo para no dar pistas por el tiempo de respuesta. */
function igual_(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  var diferencia = 0;
  for (var i = 0; i < a.length; i++) {
    diferencia |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diferencia === 0;
}

function json_(objeto) {
  return ContentService.createTextOutput(JSON.stringify(objeto)).setMimeType(ContentService.MimeType.JSON);
}
