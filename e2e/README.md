# Suite E2E de Timón

Suite de extremo a extremo de Timón con Playwright. Conduce el Microsoft Edge real de
un equipo remoto a través de CDP: no lanza ni cierra navegadores locales.

Vive dentro del repositorio (`e2e/`) pero **no forma parte del despliegue**: se instala y
se ejecuta aparte, con su propio `package.json`.

## Requisitos

1. Edge arrancado con depuración remota y accesible desde donde se ejecuta la suite
   (`E2E_CDP_URL`, por ejemplo `http://<IP-del-portátil>:9222`).
2. La aplicación accesible **desde ese Edge** (`E2E_BASE_URL`). En el contenedor conviene
   comprobar `http://localhost:5173` y `http://localhost:3000`, porque la IP del host da
   *Empty reply* desde dentro.
3. Un usuario de la base de datos de desarrollo y su contraseña (`E2E_USER`,
   `E2E_PASSWORD`).
4. Node 20 y `npm ci` en `e2e/`. **No** hace falta `npx playwright install`: los tests se
   conectan a Edge, no lanzan un Chromium local.

## Configuración

```bash
cd e2e
cp .env.example .env
chmod 600 .env
# rellenar E2E_CDP_URL, E2E_BASE_URL, E2E_USER y E2E_PASSWORD
```

`dotenv` no sobrescribe variables ya definidas: si el portátil exporta `E2E_CDP_URL` y
`E2E_BASE_URL` antes de ejecutar, esas tienen prioridad sobre el fichero.

`E2E_BASE_URL_BACKUP` (opcional, O-33): URL de respaldo del front tal como la ve el Edge. Al
empezar, el calentamiento comprueba desde el navegador que llega a `E2E_BASE_URL`; si no llega y la
de respaldo responde, fija la de respaldo para el resto de la ejecución (los workers heredan
`process.env`) y lo avisa con `[base-url]` sin imprimir las URLs. Si ninguna de las dos responde,
avisa y se sigue con `E2E_BASE_URL` como hasta ahora. Sin la variable, el comportamiento no cambia.

Esas direcciones son para el navegador: desde el contenedor pueden llevar a otro servicio (O-53). Un spec que llame a la
API desde Node usa `urlDeApi()`, y uno que intercepte una petición, `reenviarALocal(ruta)` en lugar de `ruta.fetch()`.

## Ejecución

Para ejecutar la **suite completa**, la forma recomendada es usar la **réplica `_test`** (ver [Ciclo de la réplica (O-25)](#ciclo-de-la-réplica-o-25) para `replica.mjs crear`, `migrar 0011`, `sembrar-usuarios` y `eliminar`):

```bash
cd e2e
npm run e2e                        # lanzador: prepara el runtime, ejecuta y limpia
npm run e2e -- --grep categorias   # argumentos para Playwright
npx playwright test --list         # los 163 tests declarados en 26 ficheros, sin ejecutarlos
```

Mientras `O-55` esté abierto, la **suite completa** se ejecuta en tres tandas, una detrás de otra y sobre el mismo commit (`DC-108`). En una sola pasada, las pruebas del final tardan alrededor del doble:

```bash
for k in 1 2 3; do npm run e2e -- --shard=$k/3; done
```

Las tres deben terminar con código 0. No escriben `.last-green.json`, porque son ejecuciones filtradas.

> [!NOTE]
> Si no se indica la base, `npm run e2e` y las órdenes `npm run e2e:*` usan la réplica `conta_hogar_e2e_test` y su fichero `/tmp/timon-e2e-db-connection` (`O-54`); si no existe, se detienen antes de arrancar nada. También se detienen si Timón ya está en marcha con otra base. Para usar otra, indica `E2E_BASES_PERMITIDAS` y `DB_CONFIG_PATH` en el entorno, no en `e2e/.env`, y `E2E_DB_CONFIG` si se necesitan los recibos de un año anterior. `conta_hogar` solo se admite pidiéndola con `E2E_BASES_PERMITIDAS=conta_hogar` (**DC-59**): exige el plantel sembrado y **excluye** la pestaña Base de Datos.

Comprobación previa (obligatoria si el Edge es remoto):

```bash
curl -s --max-time 5 "$E2E_CDP_URL/json/version"
```

El lanzador (`lanzador.mjs`):

1. Comprueba el Edge por CDP **antes de nada**, con tres intentos; si no responde, aborta con el
   motivo en vez de pagar el arranque y fallar en la primera prueba.
2. Crea el directorio de ejecución (`/tmp/timon-e2e` por defecto, `E2E_RUNTIME_DIR`) con modo `700`.
3. Exporta `TMPDIR`, `TMP` y `TEMP` a `<runtime>/tmp` y
   `PLAYWRIGHT_TRANSFORM_CACHE_DIR` a `<runtime>/cache`.
4. Ejecuta Playwright heredando la salida y propagando el código de salida, con el reporter `list` (o el
   que pida el usuario) y un JSON de resultados añadido con `--add-reporter json`, que después se
   resume en las **10 pruebas más lentas**.
5. Al terminar siempre: para los servidores que haya arrancado la suite, conserva una copia del JSON
   de resultados, vacía `tmp/`, borra `estado/` y la carpeta de diagnóstico de esta ejecución solo si
   fue verde, rota `logs/` (siempre los 5 últimos, también tras verdes o pasadas filtradas) y guarda
   `.last-green.json` **solo si la ejecución fue la suite completa, sin filtros**.
6. Imprime la duración de la suite, de la limpieza y del total con `[tiempo]`, también cuando falla.

Ejecuciones largas (sin `E2E_DESTACADO` ni reporter propio): desacopla y sigue por el log. En entornos de agentes que cierran los procesos hijos al terminar un comando, lanza `npm run e2e` como tarea gestionada en segundo plano en lugar de usar `setsid nohup … &`.

```bash
cd e2e
setsid nohup npm run e2e > /tmp/e2e.log 2>&1 &
tail -f /tmp/e2e.log          # fases `[tiempo]`, omitidos y las 10 más lentas al final
```

### Logs y resultados

- `logs/` conserva **siempre los 5 últimos** ficheros `servidor-<marca ISO>.log` (también tras verdes,
  filtradas y fallidas): al llegar el sexto se borra el más antiguo. El orden es por nombre, que es la
  marca de creación; la pasada en curso cuenta.
- El directorio de ejecución se crea con modo `700` y los logs nuevos con `600`, porque pueden contener
  trazas sobre datos reales de la réplica.
- El JSON de resultados se escribe en `<runtime>/tmp/resultados.json` (también cuando se pasa
  `--reporter`; con `--list` no hay resultados) y, antes de vaciar `tmp/`, se copia a
  `os.tmpdir()/timon-e2e-tiempos/` (`/tmp/timon-e2e-tiempos` en Linux) como `resultados-<marca>.json`
  o `<E2E_NOMBRE_PASADA>.json` si se define. Si el usuario pide `--reporter=json`, el JSON va a ese
  fichero. Las copias no se rotan (~130 KB por pasada). Si la copia falla, se avisa y la limpieza
  continúa.
- No se admiten dos ejecuciones concurrentes: comparten `<runtime>` (logs, `tmp/resultados.json`,
  `estado/`).
- `E2E_LOG_SERVIDOR` lo publica la propia suite con la ruta del log que crea, así que `g2` de
  `configuracionBd` no depende de que se exporte a mano.

### Antes de reintentar un fallo

- Conserva las capturas y `error-context.md` de `<runtime>/artifacts/` y lo que haya en
  `<runtime>/tmp/` antes de repetir la ejecución: el siguiente intento sobrescribe `artifacts/` y
  vacía `tmp/` al terminar. En el fallo del smoke filtrado del 2026-12-15 se perdió el
  `error-context.md` así; quedaron el log del intento y el del servidor.
- El lanzador no hace esa copia automáticamente: hacerla antes de repetir es una acción manual del
  diagnóstico y evita añadir código y copias en cada pasada.

## Estructura

| Ruta | Contenido |
|---|---|
| `playwright.config.mjs` | Configuración: `testDir ./tests`, `workers: 1`, artefactos en el runtime, `screenshot: only-on-failure`, `video: off`, `trace: off` |
| `lanzador.mjs` | Lanzador de `npm run e2e` (temporales, caché, limpieza) |
| `scripts/entorno.mjs` | Raíz del repo derivada, `.env`, runtime, credenciales y flags |
| `scripts/servidores.mjs` | Preflight de base de datos, arranque y parada de front y back |
| `scripts/setup.mjs` / `scripts/teardown.mjs` | `globalSetup` y `globalTeardown` de Playwright (entorno y parada ordenada) |
| `scripts/ultimo-verde.mjs` | Guarda y compara `.last-green.json` para el triage |
| `scripts/mapa-fuentes.mjs` | Mapa spec → ficheros de Timón que justifican cada aserción |
| `scripts/lista-specs.mjs` | `npm run e2e:lista`: catálogo de los 26 specs y sus fuentes; falla si falta alguno |
| `scripts/tiempo.mjs` | `conTiempo`: duración de los scripts propios, también cuando fallan |
| `tests/fixtures.mjs` | Conexión CDP, contexto aislado de auth y contexto de sesión compartida |
| `tests/helpers/timon.mjs` | `asegurarSesion`, login, navegación y CRUD de categorías |
| `tests/helpers/ui.mjs` | Helpers de interfaz comunes (`tarjeta`, `fila`, `abrirFila`, `confirmar`, `esperarListado`, …) |
| `tests/helpers/api.mjs` | Utilidades de API (`origenApi`, `peticionApi`, `listadoApi`, `clienteDeEstado`, `idDeSesion`) |
| `tests/helpers/diagnostico.mjs` | Adjuntos de fallo (`testInfo.attach`) sin secretos |
| `tests/auth.spec.mjs` | Login incorrecto, login correcto con la fuente de los iconos cargada (S-43), cierre de sesión y revocación del token anterior (S-04a); instancia única de `useAuth` con un solo intervalo (F-54) |
| `tests/cambioPasswordPropia.spec.mjs` | Cambio de la propia contraseña: usuario desechable admin, token nuevo, sesión activa y token anterior revocado (S-04a) |
| `tests/loginLimite.spec.mjs` | Límite de intentos: cinco fallos con un usuario inexistente y 429 visible, también con acentos o un carácter invisible en el nombre (S-39); un usuario legítimo sigue entrando (S-04b, DC-63) |
| `tests/categorias.spec.mjs` | Flujo serial sobre una sola sesión, con el límite de 30 caracteres del nombre (F-55) y el borrado múltiple (O-61) |
| `tests/smoke.spec.mjs` | Timón carga en el Edge del portátil |
| `tests/erroresConexion.spec.mjs` | Base de Datos: mensaje de usuario ante una conexión inalcanzable, sin guardar nada |
| `tests/usuarios.spec.mjs` | Usuarios: alta `e2e_` y duplicado con el mensaje completo del servidor |
| `tests/recibosBorrado.spec.mjs` | Recibos: el diálogo de borrado muestra el concepto del recibo (no crea ni borra datos) y la selección independiente de anuales y mensuales con el borrado múltiple desde la barra (U-22); y el borrado en «Inactivos», Anuales y recibos agrupados, con y sin el interruptor de DC-21 (U-38, U-39), y de un recibo junto con el de su año siguiente (U-41); y limpiar lo no pagado de un inactivo y reactivarlo (F-89); y mover un cargo a la fecha de otro, que se rechaza (F-98); crea y borra sus recibos `e2e_…` |
| `tests/recibosHistoricoPagado.spec.mjs` | Recibos y Calendario: qué se ve y se suma de un recibo inactivo (U-40, DC-99) y qué queda seleccionado al ocultarlo o cambiar de año (U-42), y que un recibo solo se activa o se desactiva con el interruptor, también con un diálogo abierto antes de que otro lo desactive (U-37, U-44, F-97), y que un pagado cerrado no se cambia desde «Inactivos» ni con un diálogo antiguo, salvo con el interruptor de DC-21 (F-91); y que de un año anterior no se crean ni se editan los datos, pero se pagan y se desactivan (F-92); y el número de inactivos de cada tarjeta y el botón «Mostrar inactivos» (U-43, U-45); crea y borra sus recibos `e2e_…` |
| `tests/anticiposBorradoMultiple.spec.mjs` | Anticipos: borrado múltiple desde la barra (F-39); «No» no envía ninguna petición y conserva la selección, «Sí» borra los dos anticipos (uno con pago) con un único `DELETE /api/anticipos` y avisa «Éxito», y un 500 avisa «Error» y conserva las filas; crea y borra anticipos `e2e_f39_ant_…` |
| `tests/anticiposFechaPropuesta.spec.mjs` | Anticipos: la fecha propuesta de un pago manual respeta la periodicidad (F-40); un anticipo trimestral con `fecha_inicio` 2027-01-31 y un pago del 2027-03-31 propone 2027-06-30 (anclaje en el día 31) en «Añadir un pago» y en «Añadirlo en un nuevo»; crea y borra un `e2e_f40_ant_…` |
| `tests/anticiposConciliacion.spec.mjs` | Anticipos: resumen del plan al editar o cancelar un pago, advertencias que no caducan, avisos previos al cancelar y recuperar, y los cuatro 400 con el diálogo abierto (F-82, U-36, F-101, DC-98, DC-110); respuestas reales del servidor, salvo la que quita `plan`; crea y borra un `e2e_f82_ant_…` por prueba |
| `tests/recibosTrimestrales.spec.mjs` | Recibos: selección propia de trimestrales frente a bimestrales (F-30) y concepto en el diálogo (F-31); crea un `e2e_trimestral_…` y siempre un `e2e_bimestral_…` de apoyo, y los borra |
| `tests/guardadoYNormalizacion.spec.mjs` | Guardar sin cambios y normalización (U-21), edición de ahorro con `descripcion` `NULL` (F-67), límite de 30 caracteres en `#concepto` y mínimo `0` en `#importe_periodico` (U-30, D-U30) y edición de anticipo con `descripcion` `NULL` (F-79): sin petición al guardar sin tocar nada (DC-30) y con una al pasar a modo de fechas automático (F-45); concepto en mayúsculas guardado en minúsculas, con la API en minúsculas exactas y la pantalla comparada sin distinguir mayúsculas (F-44); edición en Ahorros y en Anticipos sin `pageerror` manteniendo DC-30 y conservando `descripcion: null` por API (F-67, F-79); aviso sin recorte a partir de 30 caracteres en `#concepto` (U-31) y `#importe_periodico` con `-25` → error visible (`role="alert"`, `aria-invalid="true"`) y `Guardar` bloqueado sin descartar `-` en silencio (D-U30); un movimiento nuevo se da de alta una sola vez con doble clic o Enter mantenido, y «Guardar» se reactiva tras un error (F-104); datos `e2e_f45_rec_…`, `e2e_f44_rec_…`, `e2e_dc30_aho_…`, `e2e_f44_aho_…` y `e2e_f16_ant_…` |
| `tests/formularios.spec.mjs` | Formularios: un doble clic en Guardar crea un solo registro en Ahorros, Anticipos, pagos, Recibos, Cuentas, Categorías y Usuarios (U-49), y la zona horaria se guarda una vez (U-48); límites de texto medidos como en el servidor, sin recortar lo pegado (U-31); un nombre que empieza por «ß» no cambia al editar (U-32); y un importe sin valor sale vacío en el CSV (U-47). Crea y borra datos `e2e_*` |
| `tests/importesEntrada.spec.mjs` | Entrada de importes en texto (`ImporteInput.vue` + `src/utils/importeFormato.js`, `DC-93`, `U-34`, `U-33`, `U-35`, `D-U30`): `O1` (`0` avisos intermedios y `0 px` de desplazamiento en `1.000`, `12.345`, `1.234,56`), edición al enfocar (`D1-A`), rechazo al confirmar (`25.5`, `25.50`, `1.0`, `.5`, `25,555`, `1,234.56`) con `Guardar` bloqueado incluso sin `Tab`, corrección inmediata en `input`, reglas `D6` (`25.`, `25,`, `,5`), `NumpadDecimal` con `.` → `,`, `insertText` (`O5`), límites simétricos sin clamp en Cuentas (`±9999999999,99`), vaciado del IBAN, la descripción y el saldo de una cuenta (F-77) y Ahorros (`±99999999,99`, `importe_periodico >= 0`), límites en Anticipos y Recibos (de 0 o `0,01` a `99999999,99`, vacío obligatorio y «Faltan datos» con 0 o vacío en el recibo), guardado `201` en las 4 vistas, `DC-30` al editar cadenas `DECIMAL` de la API y alta manual de un pago de Anticipos en céntimos enteros (`F-81`: `0,20` sobre `0,30 − 0,10` sin aviso falso, `0,21` ajustado a `0,20` con aviso y bloqueo con `0,90` cubierto por `0,29 + 0,30 + 0,31`); crea y borra datos `e2e_*` |
| `tests/recibosCargaYCapitalizacion.spec.mjs` | Recibos: fallos de carga y capitalización del concepto (U-27, U-29; DC-31, DC-72); un 500 en `GET /api/recibos` al abrir la vista avisa «Error» y deja las tarjetas vacías, un 500 solo de la petición del año anterior al cambiar de año avisa y no conserva las filas del año anterior, y el concepto se ve capitalizado en la tarjeta, en la tabla de inactivos y en el desplegable de cuentas sin cambiar el valor guardado; crea y borra `e2e_u27_rec_…` y una cuenta `e2e_u27_cta_…` |
| `tests/verificacionesPendientesO10.spec.mjs` | Verificaciones pendientes (O-10): reintento tras un 500 sin mutar el formulario en Ahorros y Anticipos (F-16), 409 al borrar un recibo con cargos pagados (DC-18, DC-21) y ejecución real desde Ajustes con la guarda de base `*_test` (U-13, S-27/S-29); datos `e2e_f16_aho_…`, `e2e_f16_ant_…`, `e2e_pag_rec_…` y `e2e_gen_rec_…` |
| `tests/autorizacion.spec.mjs` | Autorización de interfaz (S-06, DC-48): con `USER_A` (no administrador), `/tech-docs` y `/documentation` redirigen a `/auth/access` y `/manual` queda accesible; en `/settings`, `ADMIN` ve las pestañas `Usuarios` y `Base de Datos`, `LIMITED` no las ve, y en ambos casos el pie muestra el usuario autenticado; usa el plantel fijo sin crear ni borrar datos en BD (la matriz completa de roles, propiedad y privacidad está en `backend/test/httpApi.test.mjs`) |
| `tests/autorizacionSubrecursos.spec.mjs` | Subrecursos: un `limited_user` no guarda desde la pantalla un pago ni un movimiento ajenos (403, toast de error, importe y saldo sin cambiar; S-18); permisos mixtos: catálogos legibles y recibo creado (U-18, DC-49); crea y borra datos `e2e_sub_*` |
| `tests/privacidad.spec.mjs` | Privacidad (`es_privado`, F-49, DC-75): el propietario marca y desmarca desde el diálogo en Recibos, Anticipos y Ahorros; el otro user y el reader no ven el registro y el control no existe en el DOM para ellos; el admin sí lo ve y lo cambia en registros ajenos; la API responde 403 `PRIVACIDAD_NO_PERMITIDA`; el candado aparece en las cinco tarjetas de Recibos y en las tablas de Anticipos y Ahorros; DC-30 al activar solo la privacidad; la ayuda se ve con ratón, teclado y clic con un solo tooltip; diálogo completo en 1366×768. Crea y borra datos `e2e_priv_*` |
| `tests/documentacionVisor.spec.mjs` | Documentación: el diagrama nomnoml se dibuja y se repinta al cambiar de tema (U-24, DC-56), sin datos |
| `tests/sesionCaducada.spec.mjs` | Sesión caducada: redirección al login con aviso y limpieza de almacenes (S-17, U-16), incluido el interceptor de `apiClient` (S-07), «Respaldar» con el token caducado (U-46), el consumo único del aviso (U-19) y la sesión que se mantiene ante un 500 de verificación (F-56), sin datos |

## Specs de la Fase A (F-50, F-42, F-10, F-43)

- tests/usuariosValidacion.spec.mjs: la pantalla deshabilita Guardar con correo o contraseña inválidos, sin recortar una contraseña demasiado larga (F-70); la API responde 400; la edición acepta contraseña omitida y valida la que llegue (F-42, DC-51).
- tests/borradosEnUso.spec.mjs: una categoría y una cuenta usadas por un recibo responden 409 con mensaje de negocio; los cuerpos de borrado inválidos de cuentas y ahorros responden 400 (F-10, F-43).

Comandos: `npm run e2e:validacionUsuarios` y `npm run e2e:borrados`. Ambos usan el techo global de 60 s (sin `describe.configure({ timeout })` ni `serial` desde F7) y se ejecutan con `--repeat-each=2` en la verificación de la Fase A.

## Aislamiento y sesión

- Cada ejecución abre un **contexto propio** (`browser.newContext`) sobre el Edge remoto,
  con `viewport: null` (se respeta el tamaño de la ventana) y sin tocar el perfil del
  usuario. Al terminar se cierra el contexto y la pestaña; nunca se llama a
  `browser.close()`.
- `auth.spec.mjs` cierra sesión con la cuenta `usuario_sesion` del plantel, no con `E2E_USER`: el
  token del administrador **no se revoca nunca** (F4). El logout sigue incrementando
  `users.token_version` de esa cuenta (S-04a/DC-62); por eso `usuario_sesion` solo se usa ahí y en F-54.
- `paginaSesion` es un fixture de test que entrega la pestaña de `contextoSesion` (worker). Ya no
  revalida la sesión en cada uso (`asegurarSesionViva` se retiró en F4): la sesión compartida del
  administrador es la única y ningún test la revoca.
- El resto de specs comparten **una única sesión de administrador** por ejecución (`workers: 1`),
  tomada del `storageState` de la caché de sesiones (un solo login, en el primer fichero).
- `sesiones` (worker) da una sesión por perfil del plantel con `storageState`: el primer uso de
  cada perfil en la ejecución hace el único login (con «Recordarme», para que el token vaya a
  `localStorage`) y los ficheros siguientes rehidratan el estado guardado en
  `<runtime>/estado/sesiones-<marca>.json` (modo 600, nunca se imprime). Sin lanzador la clave es el
  PID del proceso de Playwright (`process.ppid`), compartido por los workers de esa ejecución: cada
  pasada usa su propio fichero y no hereda tokens de la anterior. La caché asume `workers: 1` y
  `fullyParallel` desactivado, que es lo que fija `playwright.config.mjs`: los dos tests de
  `auth.spec.mjs` que revocan `e2e_usuario_sesion` (logout y F-54) no deben ejecutarse en paralelo.
- La ventana se maximiza por CDP al empezar y se restaura al terminar.

## Datos E2E

- El módulo único `e2e/tests/helpers/datos.mjs` (sin dependencia de Playwright) centraliza las
  marcas larga (`AAAAMMDD_HHMMSS`, 15) y corta (`HHMMSS`, 6), `nombre(prefijo, limite, { marca })`,
  la lista cerrada de prefijos por entidad, la protección por valor de entorno, el registro por
  bloque (`crearRegistro().limpiar()`) y el barrido inicial (`barrerHuerfanos()`).
- Los nombres siguen las marcas exactas de `datos.mjs` y respetan los límites de columna (`30`
  en recibos, anticipos, ahorros y categorías; `50` en cuentas y usuarios), en minúsculas (DC-31).
- Cada spec registra lo que crea en `crearRegistro()` y lo limpia por API en `afterEach`/`afterAll`
  en orden topológico (§C.4: recibos hojas→padres con `permitirPagados=1` → anticipos → ahorros →
  cuentas / categorías → usuarios), comprobando siempre la desaparición real por relectura: si
  queda algún resto propio, el test falla en rojo.
- Al empezar (`setup.mjs`), `barrerHuerfanos()` informa de los restos `e2e_` en las seis entidades.
  Con `E2E_LIMPIAR_HUERFANAS=1` (por defecto) **y** base confirmada `*_test` (misma guarda que los
  casos destructivos), borra solo los prefijos listados en `datos.mjs`; si la base no termina en
  `_test` o con `E2E_LIMPIAR_HUERFANAS=0`, solo informa. Un `e2e_` no listado nunca se borra: se
  informa para revisar y ampliar la lista si procede. La línea base post-barrido queda en
  `<runtime>/estado/restos-base.json` (no versionado, reescrito en cada ejecución) y
  `teardown.mjs` falla si al terminar aparecen restos nuevos respecto a esa línea base.
- Las cuentas protegidas (`E2E_USER` y las seis `E2E_ROL_*_USER` del plantel fijo en `e2e/.env`)
  se excluyen **por valor de entorno** en `usuariosProtegidos()`, con fallo cerrado si falta
  cualquiera de esas variables. El plantel fijo (F4) —`e2e_user_a`, `e2e_user_b`, `e2e_limited`,
  `e2e_mixto`, `e2e_reader` y `e2e_usuario_sesion`— lo siembra y verifica
  `e2e/scripts/sembrar-usuarios.mjs`:
  `E2E_BASES_PERMITIDAS=<base> DB_CONFIG_PATH=<fichero> node e2e/scripts/sembrar-usuarios.mjs`.
  Arranca los servidores si hacen falta y **para solo los que arrancó él**, para que el lanzador
  los encuentre parados y publique `E2E_LOG_SERVIDOR` (lo necesita `g2` de `configuracionBd`); si ya
  estaban vivos, no los toca.

## Dónde buscar las pruebas de API y de utilidades

Las E2E prueban la interfaz: el actor es el navegador. Una comprobación que solo mira lo que responde el servidor, sin una acción de usuario en pantalla, es una prueba de backend y no vive en `e2e/tests`:

- Pruebas de API por HTTP (aplicación real y base propia `*_http_test`): `backend/test/httpApi.test.mjs`, con el arnés en `scripts/bancoHttp.mjs`.
- Utilidades de esta suite (guarda de bases, URL de respaldo, datos y barrido, lanzador y preparación de la réplica): `backend/test/basePruebasE2E.test.mjs`, `backend/test/baseUrlRespaldoE2E.test.mjs`, `backend/test/datosE2E.test.mjs`, `backend/test/lanzadorE2E.test.mjs` y `backend/test/preparaBasePruebas.test.mjs`.
- Se ejecutan con `npm run test:backend:local` desde la raíz del repositorio, no con `npm run e2e`. El porqué de no usar `e2e/tests/backend/` (Playwright recogería los `*.test.mjs` de su `testDir`) está en `doc/pruebas/e2e.md`.

## Servidores

- La base **efectiva** se resuelve como en la aplicación (`configuracionEfectiva()` de
  `backend/src/db/db_connection.mjs`): manda `DB_DATABASE` del entorno si está definida y no vacía;
  si no, la del fichero de configuración, que es `DB_CONFIG_PATH` —resuelta desde la raíz del
  repositorio, que es desde donde se arranca `npm run nas`— cuando está definida y
  `backend/src/db/.db_connection` cuando no. Si ese fichero está cifrado (cabecera de git-crypt) se
  descifra en memoria con `git-crypt smudge`, sin `unlock` y sin escribir nada. Si el entorno define
  `DB_DATABASE`, el fichero no tiene por qué existir.
- Esa base se comprueba **siempre**, antes de nada, contra `E2E_BASES_PERMITIDAS` (la réplica
  por defecto), también cuando 5173 y 3000 ya están vivos y se reutilizan. Sin fichero y sin
  `DB_DATABASE` en el entorno la suite falla aunque haya servidores vivos.
- Con la aplicación arrancada a mano (`DB_CONFIG_PATH=<ruta> npm run nas`), exporta la **misma**
  `DB_CONFIG_PATH` (o `DB_DATABASE`) al lanzar la suite; si no, la comprobación mira el fichero real
  y rechaza la ejecución.
- Antes de ejecutar se comprueba `http://localhost:5173` y `http://localhost:3000`. Si ambos
  responden (cualquier código HTTP cuenta), se reutilizan y no se tocan; si falta alguno, se arranca
  `npm run nas` en la raíz, en un grupo de procesos propio, con log en `<runtime>/logs`.
- `E2E_ARRANCAR_SERVIDORES=0` es el escape: exige que front y back ya estén vivos y no arranca nada;
  la comprobación de la base se hace igual.
- Límite (S-30, #223): la señal es la **configuración**, no la conexión viva; ninguna ruta expone la
  base del pool abierto. Además, la suite no lee `backend/.env`, que el backend carga con dotenv
  (`backend/src/config/env.mjs`): si definiera `DB_DATABASE`, la aplicación lo usaría y la
  comprobación no lo vería.
- Los specs de la pestaña **Base de Datos** necesitan una base `*_test` y un arranque manual con
  `DB_CONFIG_PATH` (ver «Base de datos de las pruebas»).
- Al terminar se para **solo** lo que arrancó la suite (`SIGTERM` y, si hace falta,
  `SIGKILL` al grupo) y se verifica que 5173 y 3000 ya no escuchan.

## Arranque en frío (O-14)

Con los servidores recién arrancados, el primer `goto` de un contexto nuevo compila la ruta en Vite y
puede agotar las esperas de la primera prueba. Por eso `scripts/setup.mjs` **calienta** el entorno
antes de la primera prueba, en un contexto desechable por CDP: carga `/auth/login`, inicia sesión con
el usuario de la suite y espera las pestañas de `/settings`. El calentamiento no crea ni modifica
datos y su contexto se cierra al terminar; nunca se cierra el navegador (con CDP cerraría Edge).

`retries` sigue en **0**: no se reintenta un test para que pase. El calentamiento sí reintenta hasta
tres veces, porque los servidores se acaban de arrancar y el primer `goto` puede llegar antes de que
Vite atienda en la dirección que ve el Edge. Si aun así no se completa, solo avisa con
`[calentamiento]` y la suite continúa; las esperas de cada test dicen qué falta.

El calentamiento **es** la espera a `E2E_BASE_URL` tal y como la ve el Edge: desde el contenedor esa
misma dirección responde `ECONNRESET` (ver «Requisitos»), así que una espera desde el proceso de la
suite no demuestra lo que ve el Edge (O-16).

## Base de datos de las pruebas (pestaña Base de Datos)

Los specs de la pestaña **Base de Datos** guardan la configuración y restauran un volcado, así
que **no pueden ejecutarse contra la base de desarrollo**. El procedimiento es:

1. `node e2e/scripts/prepara-base-pruebas.mjs [ruta]` recrea `conta_hogar_test` **de cero**
   (tolera restos de ejecuciones fallidas), crea el usuario de las E2E como administrador y
   escribe el fichero de configuración, incluidas las credenciales de mantenimiento que usa el
   caso `h1`. Sin `E2E_CLONAR`, aplica las migraciones y siembra una cuenta y una categoría. Con `E2E_CLONAR=1` replica `conta_hogar` en `conta_hogar_test`:

   ```bash
   E2E_CLONAR=1 node e2e/scripts/prepara-base-pruebas.mjs /tmp/timon-e2e-db-connection
   ```

   El volcado del origen es de solo lectura (`mariadb-dump --single-transaction`, sin
   `--routines` ni `--events`: el evento horario no debe actuar en la base de pruebas y,
   desde la migración 0007, los objetos de `conta_hogar` quedan a nombre de `timon_admin`,
   que `timon_test` no puede recrear sin `SET USER`), la
   carga va por la entrada estándar del cliente `mariadb` con un fichero de opciones 600, la
   contraseña nunca viaja en los argumentos y nunca se escribe en `conta_hogar`. El script
   comprueba que la base destino termina en `_test`. La base destino se elige con
   `E2E_TEST_DB_NAME` (por defecto `conta_hogar_test`) y el script exige que termine en `_test`; por
   ejemplo `E2E_CLONAR=1 E2E_TEST_DB_NAME=conta_hogar_e2e_test …` evita chocar con
   `npm run test:backend:local`, que borra `conta_hogar_test`.

   **`E2E_CLONAR=1` no aplica migraciones:** la réplica hereda el esquema de `conta_hogar`. Si el
   origen no tiene desplegada una migración (por ejemplo la 0008 de S-04), la réplica clonada no
   sirve para el código de la rama y el backend responde 500 `ER_BAD_FIELD_ERROR`. En ese caso,
   usa el script sin `E2E_CLONAR`, que aplica todas las migraciones.

   **`E2E_CLONAR=1` tampoco copia rutinas ni eventos**, así que la réplica no tiene
   `generar_recibos_anio` y los casos que la ejecutan (la ejecución real de U-13 desde Ajustes)
   responden 500 hasta aplicar esa migración. Para verificar U-13 en pantalla sobre la réplica,
   aplica la migración `0011_recibos_anio_bloqueo_origen.sql` con los servidores parados: es un
   `CREATE OR REPLACE` idempotente y deja el procedimiento con `LOCK IN SHARE MODE` (F-63, DC-75).
   La `0007` **no** sirve para esto: define el mismo procedimiento sin ese bloqueo y la `0011` la
   sustituye. La `0007` sí hace falta para los otros tres objetos que crea
   (`realizar_mantenimiento_indices` y los eventos `indice_mantenimiento_mensual` y
   `generar_recibos_anio_evento`), que la réplica no tiene, que el backend no invoca directamente
   (solo los llama el evento horario) y que ninguna prueba de la réplica necesita. Después arranca
   la aplicación y ejecuta la suite como siempre. La réplica se destruye al terminar.


2. Arranca la aplicación apuntando a ese fichero, nunca al real:
   `DB_CONFIG_PATH=<ruta> npm run nas`.
3. Ejecuta la suite con `E2E_DB_CONFIG=<ruta>` (lo necesitan los recibos de un año anterior y
   `g3`, que siembra y borra una CA en ese fichero) y, si se quieren cubrir las reglas de mantenimiento, `E2E_MANT_USER` y
   `E2E_MANT_PASSWORD`.
   Las variables que evitan omisiones son dos: `E2E_MANT_USER` y `E2E_MANT_PASSWORD` (casos `b`,
   `h1`, `h2` y `h3`). `E2E_LOG_SERVIDOR` ya no se exporta a mano: la suite publica la ruta del log
   que crea y `g2` lo lee de ahí (F1). Sin las de mantenimiento, esos casos de
   `configuracionBd.spec.mjs` se omiten sin fallar; el arranque imprime `[omitidos]` con lo que
   falta.
4. La suite del backend (`npm run test:backend:local`) **borra `conta_hogar_test`** al terminar (la recrea y borra `fase0`): vuelve a ejecutar el paso 1 antes de la siguiente tanda. Por el contrario, las **11 bases conservadas de DC-90** (`TEST_DB_CONSERVAR=1`: `conta_hogar_http_test` y los 10 tests del Grupo A) permanecen en el servidor para reutilizarse y **no deben borrarse**, mientras que la réplica E2E (`conta_hogar_e2e_test`) se elimina siempre al terminar cada pasada.

   **No lances la suite del backend con un servidor e2e vivo ni con un clon a medio cargar**:
   los fallos de esquema que aparecen así no son defectos del código. Para el servidor y
   vuelve a empezar por el paso 1.

Con DC-59, el resto de la suite puede ejecutarse sobre `conta_hogar` si se pide expresamente, siempre que todo lo que
cree lleve prefijo `e2e_` o sufijo `_test`; la réplica es el modo recomendado y el único
válido para los specs de la pestaña Base de Datos.

`DB_CONFIG_PATH` es una variable de entorno del backend (`db_utilsConn` y `db_connection`): si
está definida, la aplicación lee y escribe ahí su configuración. Así las E2E no tocan
`backend/src/db/.db_connection`.

### Ciclo de la réplica (O-25)

Las pasadas de control no repiten SQL suelto: `e2e/scripts/replica.mjs` envuelve el ciclo completo
sobre `conta_hogar_e2e_test` (nombre por defecto; `E2E_TEST_DB_NAME` solo se acepta si termina en
`_e2e_test` y casa `^[a-z][a-z0-9_]*_e2e_test$`, sin espacios ni mayúsculas). La guarda se aplica en
la primera línea, antes de leer `backend/test/.env.test` o abrir ninguna conexión.

```bash
node e2e/scripts/replica.mjs crear          # delega en prepara-base-pruebas.mjs con E2E_CLONAR=1 (no siembra el plantel)
node e2e/scripts/replica.mjs migrar 0011    # una migración concreta, con su DELIMITER
E2E_BASES_PERMITIDAS=conta_hogar_e2e_test DB_CONFIG_PATH=/tmp/timon-e2e-db-connection node e2e/scripts/sembrar-usuarios.mjs
node e2e/scripts/replica.mjs restos         # antes de lanzar la pasada: debe confirmar plantel 7/7
node e2e/scripts/replica.mjs estado         # solo lectura: también con una pasada en marcha
node e2e/scripts/replica.mjs eliminar       # DROP + SCHEMATA = 0 + borra el fichero de credenciales y su copia
```

- `replica.mjs crear` no siembra el plantel fijo de F4: tras `migrar 0011` hay que ejecutar `sembrar-usuarios.mjs` contra la réplica y verificar con `replica.mjs restos` que da plantel `7/7` antes de lanzar la pasada.

- `crear` escribe siempre el fichero de configuración en `/tmp/timon-e2e-db-connection`, nunca en
  `e2e/.runtime-db-connection`, y **falla si la réplica ya existe**: no machaca la de una pasada
  anterior. Tarda **28-45 s**; en entornos con límite de tiempo por comando, lánzalo con
  `setsid nohup node e2e/scripts/replica.mjs crear > /tmp/timon-e2e-crear.log 2>&1 &` y sigue el
  log (en entornos de agentes que cierran procesos hijos al terminar un comando, lánzalo como tarea gestionada en segundo plano; es un temporal de una sola creación: **bórralo al terminar** con `rm -f /tmp/timon-e2e-crear.log`). Si `crear` se interrumpe, la réplica queda a medias (tablas sin `users`) y se recupera con
  `eliminar` y volviendo a `crear`.
- `migrar <nnnn>` exige cuatro dígitos, una sola migración con ese prefijo y la réplica presente.
- `estado` informa de la existencia, las sesiones por base de `information_schema.PROCESSLIST`, los
  volcados `timon-clon-*.sql` y `*.cnf` de `os.tmpdir()`, el fichero de credenciales y 5173/3000.
  Sin privilegio `PROCESS` solo se ven las sesiones propias y lo avisa: la lista no es fiable. Si
  tu aplicación real está corriendo sobre `conta_hogar`, **sus sesiones aparecerán** aquí; lo
  relevante es que ninguna sesión sea de la suite, que apunta a la réplica.
- `eliminar` informa antes de borrar el fichero de credenciales (por eso puede decir «existe»): la
  comprobación posterior es el `estado`. No para ningún servidor; solo avisa si 5173 o 3000
  siguen en escucha. Borra también `/tmp/timon-e2e-db-connection.backup`, la copia que deja la aplicación al
  guardar la conexión (S-44). Solo conoce esa ruta: si preparaste la base con otra, borra a mano su fichero y su `.backup`.

Los casos de la pestaña Base de Datos y el resto de la receta (servidores con `DB_CONFIG_PATH`,
suite con `E2E_DB_CONFIG`) no cambian.

### Guarda de réplica (S-27, S-29)

Ni `configuracionBd.spec.mjs` ni el caso U-13 de `verificacionesPendientesO10.spec.mjs` escriben a
ciegas. Antes de escribir llaman a `exigirBaseDePrueba` (`e2e/tests/helpers/timon.mjs`), que lee la
base en uso de `GET /api/db-config` y de `#db-database` y aplica la regla pura de
`e2e/tests/helpers/bases.mjs`:

- **falla** si la API no devuelve la base: un omitido silencioso dejaría el caso sin ejecutar y sin
  rastro (S-29);
- se **omite**, con el motivo visible y la base leída, si el nombre no termina en `_test` o si
  pantalla y API no coinciden. `#db-database` solo contrasta: no es una señal independiente.

En `configuracionBd.spec.mjs` la guarda cubre los casos que guardan o restauran configuración (`b`,
`e`, `g3` y `h3`). Solo la guarda de U-13 dejó de depender de `E2E_DB_CONFIG` (S-29): su guarda no
la mira, aunque desde DC-119 el caso la necesita para preparar su recibo. `g3` sigue necesitándola para decidir si se ejecuta, porque escribe en el
fichero de configuración de las E2E, y la variable no dice sobre qué base se escribe. No llevan guarda
`d` (el 413 lo corta multer antes de restaurar), `f` (solo lee y descarga), `g1` ni `h2` (sus `PUT`
responden 400 antes de escribir).

**Recibos de un año anterior: la suite escribe en la base de pruebas (DC-119).** El servidor ya no deja crearlos, tampoco
a un administrador. Los 15 casos que los necesitan (7 de `recibosBorrado.spec.mjs`, 7 de `recibosHistoricoPagado.spec.mjs` y U-13)
crean el recibo en el año en curso por la API y `helpers/ejercicioCerrado.mjs` lo pasa al anterior con un único `UPDATE`.
Es la única escritura directa en la base de toda la suite. Lee la conexión de `E2E_DB_CONFIG`, no la copia ni crea ningún
fichero, y **falla sin conectar si la base no termina en `_test`** (lo prueba `backend/test/basePruebasE2E.test.mjs`).
Sin `E2E_DB_CONFIG`, esos 15 casos se omiten con el motivo a la vista.

Por eso la línea base de omitidos es de **22** en un entorno sin `E2E_MANT_USER`, `E2E_LOG_SERVIDOR` ni `E2E_DB_CONFIG` sobre una base que no termina en `_test` (cuando el lanzador arranca los servidores publica `E2E_LOG_SERVIDOR` automáticamente, así que `g2` solo se omite si ya estaban vivos sin exportar la variable): `b`, `e`, `g2`, `g3`, `h1`, `h2`, `h3` U-13 (`verificacionesPendientesO10.spec.mjs`, que se omite por el nombre de la base y, desde DC-119, también sin la variable) y los otros 14 de recibos de un año anterior. Sobre la **réplica `_test`** arrancada por el lanzador (sin `E2E_MANT_USER` ni `E2E_DB_CONFIG`), la pasada completa omite **20** casos (`b`, `g3`, `h1`, `h2` y `h3` de `configuracionBd.spec.mjs` y esos 15), ya que `e` supera la guarda `_test` y el lanzador publica `E2E_LOG_SERVIDOR` para `g2`.

El volcado que descarga `f)` es una copia de los datos reales y **no llega a disco**: se queda en un
`Buffer` en memoria y `e)` lo sube con `setInputFiles({ name, mimeType, buffer })`, igual que `d)` con
su fichero de 101 MB. Al terminar el bloque se suelta la referencia; no queda ninguna copia ni en
`/tmp` ni en el repositorio.

`l)` va al final porque gasta el cupo de copias del servidor (10 cada 15 minutos por IP, DC-112), que está en
memoria. El lanzador arranca servidores nuevos en cada pasada; si reutiliza unos ya vivos, repetir
`configuracionBd` antes de 15 minutos hace fallar `f)` con un `429`.

### Cuándo se ejecuta la restauración sobre la réplica

La restauración (`e`) se ejecuta **solo cuando cambia el código que la implementa**:
`backend/src/db/db_maintenance.mjs`, la pestaña «Base de Datos» de `src/views/pages/ProfileSettings.vue`
y `src/service/MaintenanceDBService.js`. Con cualquiera de los tres, `npm run iter:pruebas` propone
`configuracionBd.spec.mjs` (y la E2E completa si cambia el servicio): el mapa de
`e2e/scripts/mapa-fuentes.mjs` declara qué spec explica cada fichero y el selector lo usa también para
los ficheros del backend (O-23), además del triage y de `.last-green.json`.
Cómo se ejecuta: los pasos 1 a 3 de esta sección (réplica con `prepara-base-pruebas.mjs`, servidores
con `DB_CONFIG_PATH` y suite con `E2E_DB_CONFIG`; `E2E_MANT_USER` y `E2E_MANT_PASSWORD` si se quieren
cubrir `b`, `h1`, `h2` y `h3`). Contra una base que no termina en `_test`, `e` se omite: no hay
pasadas de la restauración sobre `conta_hogar`.


## Lint

`npx eslint e2e --ext .mjs,.js,.cjs` analiza los ficheros versionados de `e2e/` con la configuración
raíz: 0 errores y 0 avisos `prettier/prettier`, porque la suite está formateada con `.prettierrc.json`
(DC-71). `npm run lint:e2e` es el comando de solo lectura. `npm run iter:previa` analiza los `e2e/` que
cambian. El autoformato está en `npm run format:frontend`, que aplica `--fix` solo a `src` y `e2e`
(DC-76); `npm run lint:frontend` ya no recorre el árbol ni reescribe ficheros.

## Nota operativa: git y referencias (L20)

No lances dos comandos `git` que escriban referencias en paralelo (`git pull` y `git fetch`, por
ejemplo, en dos terminales). El síntoma es `unable to update local ref` y un `FETCH_HEAD` con dos
entradas, y el `git pull --ff-only` siguiente muere con «fatal: Cannot fast-forward to multiple
branches». Se arregla con `git fetch origin main` o borrando `FETCH_HEAD` antes de reintentar.

## Triage de fallos

- `.last-green.json` guarda la rama, el HEAD y el `sha256` de los ficheros de Timón
  mapeados en `scripts/mapa-fuentes.mjs` tras una ejecución verde.
- Si un test falla, antes de tocar nada: se revisa el entorno, se comparan los ficheros
  mapeados con el último verde y se adjuntan diagnósticos (URL, tamaño de ventana,
  `ariaSnapshot`, botones visibles, errores de consola y respuestas no OK).
- **Regla anti-autocuración**: no se debilita una aserción ni se cambia un test para que
  pase sin explicar el motivo; un cambio de texto o idioma puede ser una regresión.

## `e2e/.env` cifrado

`e2e/.env` está versionado y **cifrado con git-crypt** (DC-45). El clon se desbloquea con la
clave del proyecto (`git-crypt unlock`); sin clave no se puede leer y el checkout falla a
propósito (`required=true`). No se ignora: `e2e/.gitignore` solo excluye `.last-green.json` y
`node_modules`.

Antes de publicar, los hooks `pre-commit` y `pre-push` (activados con
`core.hooksPath scripts/hooks`) rechazan cualquier secreto en claro mediante
`scripts/comprobar-cifrado.mjs`.

## Fallo observado durante la migración (2026-11-06)

**Síntoma.** Con el diseño anterior (una pestaña del perfil del usuario y un `prepararLogin`
con dos `page.goto` seguidos), el test de duplicado fallaba **siempre después** del de
creación y solo en secuencia: `TimeoutError: page.waitForResponse: Timeout 15000ms` en el
`beforeEach`, con la pestaña todavía en `edge://newtab`. Ejecutado aislado, el mismo test
pasaba.

**Causa probable.** Dos navegaciones consecutivas sobre una pestaña del perfil compartido (el
guard del router redirige a `/dashboard` si hay `token` en `localStorage`, y el segundo `goto`
interrumpe esa navegación) y, sobre todo, atar la espera del `GET /api/categorias` al
`actionTimeout` de una acción: si la primera navegación de una pestaña tarda más que ese
límite, la espera de red expira antes de que el DOM exista. El diagnóstico del fallo lo
confirmó: la pestaña seguía en la página de nueva pestaña cuando expiró la espera.

**Corrección.** Contexto propio por ejecución con `viewport: null`, una sola navegación en
`asegurarSesion` y esperas sobre el DOM (`getByRole`) en lugar de esperas de red para la
carga inicial. Ver la sección «Aislamiento y sesión».

## Límites conocidos

- Si `E2E_BASE_URL` no responde, la suite falla en `page.goto`
  (`net::ERR_EMPTY_RESPONSE` / `net::ERR_CONNECTION_RESET`).
- Si el Edge remoto acumula contextos colgados o el front está frío, el primer `goto` puede agotar la
  espera (S-37, #241); antes de una pasada de control, comprueba que el Edge no tiene contextos
  colgados y que el front es accesible desde el host. El calentamiento de `scripts/setup.mjs` cubre
  el arranque en frío.
- El ancho de la ventana cambia qué disparador del menú de perfil existe: el test cubre la
  vía directa y el botón de tres puntos.
- Algunos selectores dependen de textos y de la estructura actual de Timón; el mapa de
  fuentes y los comentarios de cada test indican de dónde salen.

## Timeouts, workers y medición de líneas

- Timeouts globales en `playwright.config.mjs`: `timeout: 60_000`, `expect: { timeout: 20_000 }`, `actionTimeout: 30_000`, `navigationTimeout: 30_000` (DC-88). Sin `describe.configure({ timeout })` y con `mode: 'serial'` solo en `configuracionBd`, `categorias` y `usuarios`. Lista blanca de literales en `doc/pruebas/e2e.md` («Helpers comunes y política de timeouts (F7)»).
- **`workers: 1` (decisión de F8):** se mantiene `1` por DC-81 (la caché de sesiones `<runtime>/estado/sesiones-<marca>.json` asume `workers: 1` y `fullyParallel` desactivado, y `auth.spec.mjs` revoca `e2e_usuario_sesion`), por el único Edge remoto por CDP y la única réplica compartida (`conta_hogar_e2e_test`), por los 3 ficheros `serial` (incluida la restauración en `configuracionBd`) y porque infraestructura y hooks representaron el 6,1 % de 1.425,6 s en F6 (camino `respaldo`).
- Decisiones de la serie `#230`: **DC-79** a **DC-88** (y **DC-90** en bases de backend).
- Medición de líneas (indicador del tamaño del código, no un objetivo; criterio DC-86 y suelo descriptivo DC-87 actualizado en F7/F8 a **`6.142` C1**, que sustituye a `6.149`): al cierre de la serie (43 ficheros `.mjs` sobre `53bdf91`), **`8.098 C1 / 5.120 C1b`** totales = **`6.142 C1 / 3.844 C1b`** código de pruebas (29 `.mjs`; cumple el suelo descriptivo de `6.373` con −18,1 % respecto a `7.498` en `c82802b`) + **`1.956 C1 / 1.276 C1b`** infraestructura (14 `.mjs`). El suelo total histórico de `7.478` no se cumple (`8.098`). Neto desde `c82802b`: `−700` C1 en `.mjs` (`−500` líneas en todo `e2e/`).
- Pasada final `f8-control` (`53bdf91`): **`76 passed, 0 failed, 0 skipped, 0 flaky`** en **`1.076,1 s`** (`17,9 min`; suite `1.075,9 s`; top-10 `326,0 s`, `30,3 %`; `4` pruebas >30 s; `15` logins de formulario) sobre el camino de red **`respaldo`** (`[base-url]` conmutó a `E2E_BASE_URL_BACKUP`). Comparada exclusivamente con las pasadas completas (76/76) del mismo camino **`respaldo`** en `historico.csv`: `sesion1` (`1.248,3 s` y `1.330,6 s`, camino `respaldo`), F6 (`1.482,2 s` y `1.368,9 s`, camino `respaldo`) y F7 (`1.000,8 s`, `1.101,0 s`, `1.052,6 s`, `1.039,1 s` y `957,4 s`, camino `respaldo`); `1.076,1 s` queda dentro del rango de F7 en el mismo camino `respaldo` (sin cambio de código ni ahorro atribuible a F8).
- Métricas medidas del backend (sin relanzar): `575` pruebas en `2.698,9 s` antes de F2; `616` en `2.042,85 s` antes de O-29; `623` pruebas, `2.486,50 s` en frío y `1.202,38 s` con las 10 bases conservadas de DC-90 tras O-29. Sobre los `.mjs` versionados:

```bash
git ls-files 'e2e/*.mjs' 'e2e/**/*.mjs' | xargs wc -l | tail -1
```

## Notas de procedimiento para scripts propios (D-58)

- Los scripts propios de navegador que no pasan por el lanzador deben aplicar la conmutación a `E2E_BASE_URL_BACKUP` del setup de la E2E con `elegirBaseUrl` de `e2e/scripts/entorno.mjs` (DC-84) si la URL principal no responde desde el navegador; medido el 2026-12-22: sin la conmutación, el primer `goto` a `E2E_BASE_URL` agotó el tiempo.
- Antes de lanzar la E2E o mediciones en Edge, comprobar que `GET /json/version` del puerto CDP devuelve el JSON del navegador. Si responde `ECONNRESET` (puerto abierto pero sin respuesta HTTP), hay que reiniciar Edge con la depuración remota; la causa no se demostró en la caída del 22 de diciembre de 2026.
