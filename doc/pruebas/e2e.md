# Suite E2E con Playwright

Suite de pruebas de extremo a extremo de Timón. Vive en la carpeta `e2e/` del repositorio y se
ejecuta aparte del frontend y del backend: tiene su propio `package.json` y no forma parte
del despliegue.

## Qué prueba

| Spec | Qué valida |
|---|---|
| `tests/auth.spec.mjs` | Login incorrecto (401 y mensaje del servidor), login correcto (200, `/dashboard`, pie con el usuario, token de sesión y fuente de los iconos cargada, S-43) y cierre de sesión desde el menú de perfil; tras el logout, el token anterior responde 401 (S-04a). Y que `useAuth` es único por aplicación: un solo intervalo de verificación compartido y un único `currentUser` entre invocaciones (F-54) |
| `tests/cambioPasswordPropia.spec.mjs` | Cambio de la propia contraseña (S-04a): crea un administrador desechable por API, inicia sesión en un contexto aislado, cambia la contraseña desde Ajustes › Usuarios, comprueba que el token guardado cambia, que `/api/auth/verify` con el token nuevo responde 200, que el token anterior responde 401 contra `/api/users` y que la sesión sigue activa; borra el usuario en `afterAll` |
| `tests/loginLimite.spec.mjs` | Límite de intentos (S-04b, DC-63): cinco fallos con un usuario inexistente y respuesta 429 con el mensaje en pantalla, también si se escribe con acentos o un carácter invisible (S-39); el usuario legítimo de la suite sigue pudiendo entrar. No crea datos |
| `tests/categorias.spec.mjs` | Listado y detección de categorías E2E de ejecuciones anteriores, alta, presencia en la tabla tras recargar, rechazo de duplicado, rechazo de un nombre de más de 30 caracteres en la pantalla y en el servidor (F-55), edición de la descripción, borrado, y borrado múltiple con una sola petición (O-61) |
| `tests/smoke.spec.mjs` | Que Timón carga en el navegador real y que el layout autenticado se pinta |
| `tests/erroresConexion.spec.mjs` | Pestaña Base de Datos: una prueba de conexión con una dirección inalcanzable (`127.0.0.1` y un puerto sin escuchar) muestra el mensaje de usuario completo, sin código del sistema, y no guarda nada |
| `tests/usuarios.spec.mjs` | Pestaña Usuarios: alta de un usuario `e2e_` y rechazo del nombre duplicado con el mensaje completo del servidor (409, `USUARIO_DUPLICADO`) |
| `tests/recibosBorrado.spec.mjs` | Recibos: el diálogo de borrado muestra el concepto del recibo y no un nombre vacío (F-31; no crea ni borra datos: abre el diálogo y cancela) y la selección independiente de las tablas de anuales y mensuales con el borrado múltiple desde la barra (U-22): cancelar no envía peticiones y confirmar borra los dos recibos; y qué se borra, qué se impide y qué queda en pantalla en «Inactivos», Anuales y los recibos agrupados, con y sin el interruptor de DC-21 (U-38, U-39); y el borrado conjunto de un recibo y el de su año siguiente (U-41); y limpiar lo no pagado de un recibo inactivo, con un pago entre medias, y reactivarlo (F-89); y mover un cargo a la fecha de otro, que se rechaza con su motivo, o a una libre (F-98). Datos `e2e_*` y limpieza por API |
| `tests/recibosHistoricoPagado.spec.mjs` | Recibos y Calendario: los cargos pagados inactivos se ven y se suman, y los demás inactivos no (U-40, DC-99); y lo que deja de verse deja de estar seleccionado (U-42); y que un recibo solo se activa o se desactiva con el interruptor, también con un diálogo abierto antes de que otro lo desactive (U-37, U-44, F-97); y que un pagado cerrado no se cambia desde «Inactivos» ni con un diálogo antiguo, salvo con el interruptor de DC-21 (F-91); y que de un año anterior no se crean ni se editan los datos, pero se pagan y se desactivan (F-92); y el número de inactivos de cada tarjeta y el botón «Mostrar inactivos» (U-43, U-45). Datos `e2e_*` y limpieza por API |
| `tests/anticiposConciliacion.spec.mjs` | Anticipos: qué se ve al editar o cancelar un pago (F-82, U-36, DC-98). Resumen con cuotas creadas, eliminadas y ajustadas; pendiente y fecha fin actualizados sin recargar la página; advertencias de importe sin planificar y de sobrante; avisos previos al cancelar y al recuperar; los cuatro 400 con su mensaje y el diálogo abierto, incluido lo pagado por encima del importe del anticipo (F-101); y guardado normal si `plan` es `null` o falta. Datos `e2e_f82_ant_*` |
| `tests/recibosTrimestrales.spec.mjs` | Recibos: crea un `e2e_trimestral_…` y siempre un `e2e_bimestral_…` de apoyo, comprueba que la selección de trimestrales es propia frente a la de bimestrales (F-30) y que el diálogo muestra el concepto (F-31), y los borra por la interfaz; limpieza por API si el test falla |
| `tests/anticiposBorradoMultiple.spec.mjs` | Anticipos: borrado múltiple desde la barra (F-39). «No» no envía ninguna petición y conserva la selección; «Sí» borra los dos anticipos (uno con pago) con un único `DELETE /api/anticipos` y avisa «Éxito»; un 500 avisa «Error» y conserva las filas. Datos `e2e_f39_ant_*` |
| `tests/anticiposFechaPropuesta.spec.mjs` | Anticipos: la fecha propuesta de un pago manual respeta la periodicidad (F-40); un trimestral con `fecha_inicio` 2027-01-31 y un pago del 2027-03-31 propone 2027-06-30 (anclaje en el día 31). Datos `e2e_f40_ant_*` |
| `tests/recibosCargaYCapitalizacion.spec.mjs` | Recibos: un fallo de carga y un cambio de año no pierden lo escrito en el formulario (U-27) y la capitalización del pendiente de un anticipo al guardar (U-29) |
| `tests/guardadoYNormalizacion.spec.mjs` | Guardar sin cambios y normalización (U-21), edición de ahorro con `descripcion` `NULL` (F-67), límite de 30 caracteres en `#concepto` y mínimo `0` en `#importe_periodico` (U-30) y edición de anticipo con `descripcion` `NULL` (F-79): cuenta las peticiones con `page.route` y comprueba que guardar un recibo o un ahorro sin tocar nada no envía ninguna (DC-30) y que pasar solo el modo de fechas a automático sí envía una con `modoFechas: auto` (F-45); edita un concepto a mayúsculas y da de alta un ahorro en mayúsculas y exige minúsculas exactas en la API, comparando la pantalla sin distinguir mayúsculas (F-44); edita un ahorro con `descripcion` `NULL` sin `pageerror` y conserva `NULL` en BD (F-67); comprueba que un concepto de más de 30 caracteres avisa y no se recorta (U-31), `aria-valuemin="0"` en `#importe_periodico` sin envío de negativos y, sin aserción de atributo, que teclear `-25` en `#importe_periodico` no muestra el signo menos (U-30); edita un anticipo con `descripcion` `NULL` sin `pageerror`, manteniendo DC-30 y conservando `NULL` en BD al editar `#estado` (F-79); da de alta un solo movimiento con doble clic o Enter mantenido y reactiva «Guardar» tras un error (F-104). Datos `e2e_f45_rec_*`, `e2e_f44_rec_*`, `e2e_dc30_aho_*`, `e2e_f44_aho_*` y `e2e_f16_ant_*` |
| `tests/formularios.spec.mjs` | Formularios: un doble clic en Guardar crea un solo registro en Ahorros, Anticipos, pagos, Recibos, Cuentas, Categorías y Usuarios (U-49), y la zona horaria se guarda una vez (U-48); límites de texto medidos como en el servidor, sin recortar lo pegado (U-31); un nombre que empieza por «ß» no cambia al editar (U-32); y un importe sin valor sale vacío en el CSV (U-47). Crea y borra datos `e2e_*` |
| `tests/verificacionesPendientesO10.spec.mjs` | Verificaciones pendientes (O-10): un 500 simulado en Ahorros y Anticipos deja el diálogo y sus fechas intactos y el segundo guardado envía la misma fecha (F-16); el borrado de un recibo con cargos pagados muestra el 409 y no borra (DC-18, DC-21); la ejecución real desde Ajustes (vista previa de hoy, «Generar ahora», 200) exige que la base en uso termine en `_test` (U-13, S-27/S-29). Datos `e2e_f16_aho_*`, `e2e_f16_ant_*`, `e2e_pag_rec_*` y `e2e_gen_rec_*` |
| `tests/autorizacion.spec.mjs` | Autorización de interfaz (DC-48): con `USER_A` (no administrador), `/tech-docs` y `/documentation` redirigen a `/auth/access` y `/manual` queda accesible; en `/settings`, `ADMIN` ve las pestañas Usuarios y Base de Datos, `LIMITED` no las ve, y el pie muestra el usuario. La matriz completa de roles está en el banco HTTP |
| `tests/autorizacionSubrecursos.spec.mjs` | Subrecursos y permisos mixtos (S-18, U-18, DC-49): un `limited_user` no guarda desde la pantalla un pago ni un movimiento ajenos (403, toast de error y el importe y el saldo no cambian) y un usuario con `perm_recibos = escritura` pero sin permisos de cuentas ni categorías carga los catálogos, abre Recibos y crea un recibo; el 403 con el padre propio sigue en el banco |
| `tests/privacidad.spec.mjs` | Privacidad (`es_privado`, F-49, DC-75): marca y desmarca desde el diálogo en Recibos, Anticipos y Ahorros; visibilidad entre roles (propietario, otro user, reader y admin); el control no existe en el DOM para quien no puede cambiarla; el admin cambia registros ajenos; 403 `PRIVACIDAD_NO_PERMITIDA` en la API; candado en las siete tablas y `es_privado_tb` en el diálogo agrupado; DC-30; ayuda con un solo tooltip en ratón, teclado y clic; diálogo en 1366×768. Datos `e2e_priv_*` |
| `tests/documentacionVisor.spec.mjs` | Documentación: el diagrama nomnoml de `doc/db/schema/presupuestos.md` se dibuja y se vuelve a pintar al cambiar de tema (U-24, DC-56). No crea ni borra datos: solo lee el DOM |
| `tests/configuracionBd.spec.mjs` | Pestaña Base de Datos (S-02, S-03, DC-06): valores guardados con las contraseñas vacías, obligatorios y puerto, tooltip del usuario de mantenimiento, dos columnas y una sola en pantalla pequeña, guardado sin cambiar la contraseña, respaldo descargable, 413 por encima de 100 MB, restauración con copia previa, CA TLS (g1-g3) usuario de mantenimiento (h1-h3) y motivo del 429 real al agotar las copias (l, S-36). 15 casos; solo sobre la réplica con `DB_CONFIG_PATH` (DC-59). Desde S-27 los casos que guardan o restauran configuración (b, e, g3 y h3) se omiten si la base en uso no termina en `_test`, y el volcado de f) se queda en memoria y no llega a disco. Desde S-29 la guarda es `exigirBaseDePrueba` (`e2e/tests/helpers/timon.mjs`), compartida con U-13, y falla si la API no devuelve la base en vez de omitirse; la discrepancia entre pantalla y API se sigue omitiendo |
| `tests/sesionCaducada.spec.mjs` | Sesión caducada (S-17, U-16, U-19): un token caducado lleva al login con el aviso de caducidad, limpia los dos almacenes y el servidor responde 401; el interceptor de `apiClient` avisa al recibir un 401 (S-07), también si se pedía un fichero con «Respaldar» (U-46); el aviso de caducidad se consume una sola vez (U-16, U-19) y un 500 de `/api/auth/verify` conserva la sesión, el token y muestra el error (F-56). No crea ni borra datos |

Las aserciones se apoyan en roles accesibles, etiquetas, textos únicos y estructura DOM estable
de la interfaz; cada spec documenta en comentarios de qué fichero de Timón sale cada selector.

## Specs de la Fase A (F-50, F-42, F-10, F-43)

| Spec | Qué valida |
|---|---|
| tests/usuariosValidacion.spec.mjs | Validación de usuarios en pantalla y API, edición sin contraseña y con contraseña inválida, y contraseña pegada demasiado larga, que no se recorta (F-42, F-70, DC-51) |
| tests/borradosEnUso.spec.mjs | Categoría y cuenta en uso responden 409; cuerpos de borrado inválidos responden 400 (F-10, F-43) |

Los dos usan datos e2e_ y limpieza en afterAll/afterEach. Se ejecutan con npm run e2e:validacionUsuarios y npm run e2e:borrados.

## Cómo se ejecuta

- Navegador: el Microsoft Edge real de un equipo remoto, gobernado por CDP
  (`chromium.connectOverCDP`). No se instalan navegadores en el contenedor y no se cierra Edge.
- Aislamiento: un contexto propio por ejecución (`browser.newContext`) con `viewport: null`; la
  ventana se maximiza por CDP y se restaura al terminar. `auth.spec.mjs` usa un contexto por test y
  cierra sesión con `e2e_usuario_sesion`: el token de `E2E_USER` **no se revoca nunca** (F4).
- Sesión: una sola sesión de administrador por ejecución (`workers: 1`), tomada del `storageState`
  de la caché de sesiones. `paginaSesion` entrega esa pestaña y ya no revalida en cada uso
  (`asegurarSesionViva` se retiró en F4, O-21). El fixture `sesiones` da una sesión por perfil del
  plantel con `storageState`, capturada una vez por ejecución en `<runtime>/estado/sesiones-<marca>.json`.
  La caché asume `workers: 1` y `fullyParallel` desactivado: los dos tests de `auth.spec.mjs` que revocan
  `e2e_usuario_sesion` (logout y F-54) no deben ejecutarse en paralelo.
- Servidores: antes de ejecutar se comprueba `http://localhost:5173` y
  `http://localhost:3000` y, antes de nada, la base **efectiva**: manda `DB_DATABASE` del entorno si
  está definida y no vacía; si no, la del fichero de configuración (`DB_CONFIG_PATH` resuelta desde
  la raíz del repositorio o `backend/src/db/.db_connection`, descifrado en memoria), que se compara
  **siempre** con `E2E_BASES_PERMITIDAS` (la réplica por defecto), también cuando los servidores
  ya están vivos. Sin fichero y sin `DB_DATABASE` la suite falla aunque haya servidores vivos, y con
  la aplicación arrancada a mano hay que exportar la misma `DB_CONFIG_PATH` (o `DB_DATABASE`) al
  lanzar la suite. Si ya responden, se reutilizan y no se tocan; si falta alguno, se arranca
  `npm run nas` en un grupo de procesos propio, que se detiene al terminar
  (`E2E_ARRANCAR_SERVIDORES=0` exige que ya lo estén y no arranca nada). Límite (S-30, #223): la
  señal es la configuración, no la conexión viva, y la suite no lee `backend/.env` (lo carga dotenv
  en el backend, `config/env.mjs`).
- Temporales: todo va a `/tmp/timon-e2e` (`E2E_RUNTIME_DIR`), con `TMPDIR` y la caché de
  transformación de Playwright redirigidos; no se escribe en la raíz de `/tmp` ni en el repo. El
  directorio se crea con modo 700 y los logs con 600; se conservan siempre los 5 últimos logs del
  servidor (rotación por nombre de creación, también tras verdes y filtradas). El JSON de resultados
  se copia a `os.tmpdir()/timon-e2e-tiempos/` (`resultados-<marca>.json` o `$E2E_NOMBRE_PASADA.json`)
  antes de vaciar `tmp/`, también con `--reporter`; con `--list` no se genera.
- Arranque en frío (O-14): `scripts/setup.mjs` calienta Vite antes de la primera prueba en un contexto
  desechable por CDP (`/auth/login` con el formulario montado, sesión iniciada y las pestañas de
  `/settings` visibles), con hasta tres intentos porque los servidores acaban de arrancar. `retries`
  sigue en 0: la intermitencia se mitiga, no se reintenta. Ese calentamiento es la espera a
  `E2E_BASE_URL` tal como la ve el Edge: desde el contenedor esa dirección responde `ECONNRESET`,
  así que esperarla desde el proceso de la suite no es concluyente (O-16).
- Lint (O-15, DC-71, DC-76): `npx eslint e2e --ext .mjs,.js,.cjs` (0 errores y 0 avisos) y `npx prettier --check "e2e/**/*.mjs"`. `npm run lint:e2e` es la comprobación de solo lectura; el autoformato vive en `npm run format:frontend`, que aplica `--fix` a `src` y `e2e`. `lint:frontend` ya no recorre el árbol ni reescribe ficheros.

Comandos (desde `e2e/`, tras `npm ci`; forma recomendada para la suite completa sobre la réplica `_test`, siguiendo el ciclo de `replica.mjs` documentado en `e2e/README.md`):

```bash
npm run e2e                       # suite completa, sobre la réplica
npm run e2e -- tests/auth.spec.mjs
npm run e2e -- --grep categorias
npm run e2e:lista                 # catálogo: los 26 specs y sus fuentes (falla si falta alguno)
npx playwright test --list        # los 163 tests declarados en 26 ficheros, sin ejecutarlos
```

Mientras `O-55` esté abierto, la **suite completa** se ejecuta en tres tandas, una detrás de otra y sobre el mismo commit (`DC-108`). En una sola pasada, las pruebas del final tardan alrededor del doble:

```bash
for k in 1 2 3; do npm run e2e -- --shard=$k/3; done
```

Las tres deben terminar con código 0. No escriben `.last-green.json`, porque son ejecuciones filtradas.

Si no se indica la base, `npm run e2e` usa la réplica y se detiene si no existe o si Timón ya está en marcha con otra base (`O-54`). `conta_hogar` solo se admite con `E2E_BASES_PERMITIDAS=conta_hogar` (**DC-59**): exige tener sembrado el plantel fijo y excluye la pestaña Base de Datos.

## Datos de prueba

- El módulo único `e2e/tests/helpers/datos.mjs` centraliza las marcas larga (`AAAAMMDD_HHMMSS`, 15) y corta (`HHMMSS`, 6), la lista cerrada de prefijos por entidad, la protección por valor de entorno (`E2E_USER` y `E2E_ROL_*_USER`), el registro de limpieza por bloque (`crearRegistro().limpiar()`) y el barrido de arranque (`barrerHuerfanos()`).
- Todos los nombres respetan los límites de columna (`30` en recibos, anticipos, ahorros y categorías; `50` en cuentas y usuarios), en minúsculas (DC-31). La limpieza sigue el orden §C.4 (recibos hojas→padres con `permitirPagados=1` → anticipos → ahorros → cuentas/categorías → usuarios) y verifica siempre la desaparición por relectura: si queda algún resto propio, el test falla en rojo.
- En el arranque (`setup.mjs`), `barrerHuerfanos()` aplica la guarda de base `_test`: con `E2E_LIMPIAR_HUERFANAS=1` (por defecto) y base `*_test`, borra solo los prefijos de la lista cerrada; si la base no termina en `_test` o con `E2E_LIMPIAR_HUERFANAS=0`, solo informa. Un `e2e_` no listado nunca se borra (solo se informa). `teardown.mjs` compara al cierre contra la línea base `<runtime>/estado/restos-base.json` y falla si aparecen restos nuevos.
- El plantel fijo (F4) son seis cuentas —`e2e_user_a`, `e2e_user_b`, `e2e_limited`, `e2e_mixto`, `e2e_reader` y `e2e_usuario_sesion`— con correo `@e2e.invalid` y contraseñas en `e2e/.env` (`E2E_ROL_*`), creadas y verificadas por `e2e/scripts/sembrar-usuarios.mjs` y protegidas por valor de entorno (fallo cerrado si falta alguna variable).
- La comprobación de restos 0 sobre la réplica se ejecuta en solo lectura con `node e2e/scripts/replica.mjs restos` (O-25 / F6, con guarda `baseDeReplica`, inspeccionando tablas existentes en `information_schema.TABLES` y reutilizando `clasificarNombre` de `datos.mjs`).
- La prueba de conexión usa `POST /api/db-config/test`, que abre una conexión y la cierra: no escribe `.db_connection` ni crea `.db_connection.backup`, y el spec comprueba que no se emite ningún guardado ni restauración.
- Bases desechables: una base creada para una verificación puntual lleva el sufijo **`_test`** (`conta_hogar_dump_test`, `conta_hogar_test`, …) y se elimina al terminar la comprobación. Nunca se usa `conta_hogar` para una prueba destructiva (regla 30-tests). El nombre lo elige `E2E_TEST_DB_NAME` en `e2e/scripts/prepara-base-pruebas.mjs` (por defecto `conta_hogar_test`) y debe terminar en `_test`. El ciclo completo sobre la réplica (`crear`, `migrar <nnnn>`, `estado` y `eliminar`) se ejecuta con `e2e/scripts/replica.mjs` (O-25): la guarda de nombre se aplica antes de leer credenciales, `estado` es de solo lectura y `eliminar` verifica `SCHEMATA = 0`, borra el fichero de credenciales e informa de volcados y puertos. Por el contrario, las **11 bases conservadas de DC-90** en el backend (`TEST_DB_CONSERVAR=1`) permanecen en el servidor para reutilizarse y **no deben borrarse**, a diferencia de `conta_hogar_e2e_test`, que se elimina siempre al terminar cada pasada.
- **La suite escribe en la base de pruebas en un solo punto (DC-119):** 15 casos necesitan un recibo de un año anterior, que la API ya no deja crear. `e2e/tests/helpers/ejercicioCerrado.mjs` pasa a ese año uno recién creado, con un único `UPDATE`. Lee la conexión de `E2E_DB_CONFIG` sin copiarla, falla sin conectar si la base no termina en `_test`, y sin esa variable los casos se omiten con su motivo.
- El volcado de `configuracionBd.spec.mjs` es una copia de los datos reales y no pasa por el disco: se queda en memoria y `e)` lo sube con `setInputFiles` (S-27). Los casos que guardan o restauran configuración (`b`, `e`, `g3` y `h3`) y el caso U-13 se omiten si la base en uso no termina en `_test` (`exigirBaseDePrueba`, S-27/S-29) y, si `GET /api/db-config` no devuelve la base, fallan en vez de omitirse; si la pantalla discrepa de la API, el caso se omite con el motivo visible; así que la línea base de omitidos es de 22 sobre una base no `_test` sin `E2E_MANT_USER`, `E2E_LOG_SERVIDOR` (que el lanzador publica automáticamente al arrancar los servidores, así que `g2` solo se omite si ya estaban vivos sin exportar la variable) ni `E2E_DB_CONFIG`, y de **20** en la pasada completa sobre la réplica `_test` arrancada por el lanzador (los 15 de recibos de un año anterior y `b`, `g3`, `h1`, `h2` y `h3` de `configuracionBd.spec.mjs`).

## Helpers comunes y política de timeouts (F7)

- `e2e/tests/helpers/ui.mjs` agrupa los helpers de interfaz con dos o más usos reales (`tarjeta`, `filas`, `fila`, `abrirFila`, `dialogoConfirmar`, `confirmar`, `cerrarDialogos`, `filtrar`, `aviso`, `esperarListado` y envoltorios finos por módulo), sin page objects ni cambios en atributos del DOM.
- `e2e/tests/helpers/api.mjs` centraliza `origenApi`, `peticionApi`, `listadoApi`, `clienteDeEstado` e `idDeSesion`, reutilizando `clienteDePagina`, `clienteConToken` y `apiLocal` de `e2e/tests/helpers/datos.mjs`.
- `e2e/scripts/setup.mjs` guarda el `storageState` de `ADMIN` del calentamiento para reutilizarlo en los specs que solo necesitan sesión de administrador (D1=B).
- `e2e/playwright.config.mjs` fija los timeouts globales en `timeout: 60_000`, `expect: { timeout: 20_000 }`, `actionTimeout: 30_000` y `navigationTimeout: 30_000` (DC-88), con **cero** `describe.configure({ timeout })` y `mode: 'serial'` únicamente en `configuracionBd.spec.mjs`, `categorias.spec.mjs` y `usuarios.spec.mjs`.
- Lista blanca de literales explícitos: `configuracionBd.spec.mjs` (`120_000` en descarga/respuesta de respaldo, `240_000` en subida de 101 MB y `test.setTimeout(240_000)` + `180_000` en restauración `e)`), `verificacionesPendientesO10.spec.mjs` (`60_000` en `POST /api/ajustes/recibos/generar-anio`), `privacidad.spec.mjs` (`test.setTimeout(120_000)` en el caso 2 por dos logins en frío de `USER_B` y `READER`), `diagnostico.mjs` (`ariaSnapshot({ timeout: 5000 })`) y `datos.mjs` (`setTimeout(..., 1000)` en colisión de nombre).
- **`workers: 1` (decisión de F8) y marco de decisiones:** se mantiene `workers: 1` por DC-81 (caché de sesiones y `auth.spec.mjs` con `e2e_usuario_sesion`), único Edge por CDP, única réplica compartida, los 3 specs `serial` y el peso acotado de infraestructura/hooks (6,1 % de 1.425,6 s en F6, camino `respaldo`). Las decisiones de la serie `#230` son **DC-79** a **DC-88** (con **DC-90** en bases de backend).

## Dónde buscar las pruebas de API y de utilidades

Las E2E prueban la interfaz: el actor es el navegador. Una comprobación que solo mira lo que responde el servidor, sin una acción de usuario en pantalla, es una prueba de backend y no entra en `e2e/tests`. Criterio de la serie #230: la API solo prepara datos y sesiones, limpia, hace de oráculo tras una acción de interfaz y captura peticiones con `page.on('request')`.

| Qué | Dónde | Se ejecuta con |
|---|---|---|
| Pruebas de API por HTTP sobre la aplicación real (`crearApp()`) y una base propia `*_http_test` | `backend/test/httpApi.test.mjs`; arnés en `scripts/bancoHttp.mjs` | `npm run test:backend:local` |
| Utilidades de la suite E2E: guarda de bases (`e2e/tests/helpers/bases.mjs`), URL de respaldo (`e2e/scripts/servidores.mjs`), datos y barrido (`e2e/tests/helpers/datos.mjs`), preparación de la réplica (`e2e/scripts/prepara-base-pruebas.mjs`) y lanzador (`e2e/lanzador.mjs`) | `backend/test/basePruebasE2E.test.mjs`, `backend/test/baseUrlRespaldoE2E.test.mjs`, `backend/test/datosE2E.test.mjs`, `backend/test/preparaBasePruebas.test.mjs` y `backend/test/lanzadorE2E.test.mjs` | `npm run test:backend:local` |

`backend/test/` es el directorio del ejecutor `node --test` (`npm run test:backend` y `test:backend:local`); `e2e/` es un paquete aparte con Playwright. Un `e2e/tests/backend/` no es viable: Playwright recoge por defecto los ficheros `*.test.mjs` de su `testDir` (`./tests`), así que mezclaría ejecutores, contaría en `npx playwright test --list` y arrancaría servidores y Edge por CDP sin necesidad. El arnés no está en `backend/test/` porque en Node 20 `node --test` trata como prueba todo `.mjs` bajo un directorio llamado `test`. El detalle del banco HTTP está en `backend/test/README.md`.

## Triage de fallos

- `.last-green.json` (no versionado) guarda la rama, el HEAD y el `sha256` de los ficheros de
  Timón mapeados en `e2e/scripts/mapa-fuentes.mjs` tras una ejecución verde **completa y sin
  filtros**: un verde filtrado no es referencia y no lo sobrescribe (F1).
- Cada ejecución informa del drift respecto a ese registro y deja el detalle en
  `<runtime>/estado/drift.json`.
- Si un test falla, se adjuntan URL, tamaño de ventana, `ariaSnapshot` recortado, botones
  visibles, errores de consola y respuestas HTTP no OK, sin secretos.
- Regla anti-autocuración: no se debilita una aserción ni se cambia un test para que pase sin
  explicar el motivo; un cambio de texto o idioma puede ser una regresión.

## Secretos

`e2e/.env` está versionado y **cifrado con git-crypt** (DC-45), junto con `backend/.env`,
`backend/src/db/.db_connection` y `backend/src/db/.db_connection.backup`. El clon se
desbloquea en local con la clave del proyecto (`git-crypt unlock`); sin clave no se puede
leer, y el checkout de esos ficheros falla a propósito (`required=true`). `e2e/.env.example`
solo contiene nombres de variables y no se cifra.

Antes de publicar: el filtro `clean` cifra al preparar el commit y
`scripts/comprobar-cifrado.mjs` (invocado por los hooks `pre-commit` y `pre-push`) rechaza
cualquier secreto que pretenda viajar en claro: por el nombre del fichero o por llevar dentro una clave
privada, una contraseña de MariaDB o, fuera del código, un hash bcrypt (DC-116). `pre-push` revisa las referencias que se envían.

## Límites

- Necesita la aplicación arrancada o la posibilidad de arrancarla; si `E2E_BASE_URL` no
  responde, la suite falla en `page.goto`.
- El ancho de la ventana condiciona qué disparador del menú de perfil existe: el test cubre la
  vía directa y el botón de tres puntos.
- Los selectores dependen de textos y estructura actuales; si la interfaz cambia de forma
  intencionada, hay que actualizar el test y dejar constancia del cambio.

El detalle operativo (variables, comandos, rotación de logs y diagnóstico) está en
`e2e/README.md` del repositorio.

## Medición de líneas y duplicación

Las líneas de `e2e/` son un indicador del tamaño del código, no un objetivo. El objetivo de la serie
[#230](https://github.com/ferboiar/timon/issues/230) es refactorizar y simplificar los algoritmos
para que la suite haga lo mismo con menos complejidad, sin perder funcionalidad, cobertura ni
fiabilidad y sin aumentar el tiempo de ejecución. Solo se retira código cuando se ha refactorizado y
simplificado, nunca para llegar a una cifra. El suelo de 7.478 es una referencia histórica anterior a DC-87 (`6.373` en F6, actualizado en F7/F8 a **`6.142` C1** sobre código de pruebas, que sustituye a `6.149`; el suelo total histórico de `7.478` no se cumple con `8.098`, mientras que sí se cumple el descriptivo de DC-87 sobre código de pruebas). Cualquier recorte futuro mantiene las 76 pruebas y sus comprobaciones,
simplifica el algoritmo y no baja la fiabilidad ni sube el tiempo; borrar comprobaciones, comentarios
útiles o casos para llegar a una cifra no lo cumple.

### Criterio oficial C1 (DC-86)

Líneas físicas de los `.mjs` versionados bajo `e2e/` en un commit, nunca en el árbol de trabajo:
entran specs, `tests/fixtures.mjs`, `tests/helpers/*.mjs`, `scripts/*.mjs`, `lanzador.mjs` y
`playwright.config.mjs`, con blancos, comentarios, JSDoc e importaciones. Quedan fuera lo no
versionado, `node_modules`, `README.md`, `notas.md`, `.env*`, `package*.json`, `.gitignore` y los
artefactos del runtime. Las cuatro pruebas de backend del lanzador (396 líneas) no cuentan: se
ejecutan con `node --test` y pesan en el recuento del backend. En `8a16e92`: 41 ficheros y 9.002
líneas. Al cierre de la serie sobre `53bdf91` (43 ficheros `.mjs`): **`8.098 C1 / 5.120 C1b`** totales = **`6.142 C1 / 3.844 C1b`** código de pruebas (29 ficheros) + **`1.956 C1 / 1.276 C1b`** infraestructura (14 ficheros). Neto desde `c82802b`: `−700` C1 en `.mjs` (`−1.356` pruebas y `+656` infraestructura) y `−500` líneas en todo `e2e/` (`README.md`, `notas.md` y otros ficheros no `.mjs`).

- **Pasada final `f8-control` (`53bdf91`):** **`76 passed, 0 failed, 0 skipped, 0 flaky`** en **`1.076,1 s`** (`17,9 min`; suite `1.075,9 s`; top-10 `326,0 s`, `30,3 %`; `4` pruebas >30 s; `15` logins de formulario) sobre el camino de red **`respaldo`** (`[base-url]` conmutó a `E2E_BASE_URL_BACKUP`). Comparada exclusivamente con las pasadas completas (76/76) del mismo camino **`respaldo`** en `historico.csv`: `sesion1` (`1.248,3 s` y `1.330,6 s`, camino `respaldo`), F6 (`1.482,2 s` y `1.368,9 s`, camino `respaldo`) y F7 (`1.000,8 s`, `1.101,0 s`, `1.052,6 s`, `1.039,1 s` y `957,4 s`, camino `respaldo`); `1.076,1 s` queda dentro del rango de F7 en el mismo camino `respaldo` (sin cambio de código ni ahorro atribuible a F8).
- **Balance del repositorio (`c82802b..53bdf91`):** `e2e/` 48 ficheros (`+2.905/−3.405`, neto `−500`), `backend/` 25 (`+1.312/−821`, `+491`), `scripts/` 3 (`+623/−2`, `+621`), `doc/` 11 (`+201/−43`, `+158`), `src/` 1 (`+11/−2`, `+9`), otros 17 (`+152/−3`, `+149`); total **105 ficheros, `+5.204/−4.276` (neto `+928`)**.
- **Backend medido (sin relanzar):** `575` pruebas en `2.698,9 s` antes de F2; `616` en `2.042,85 s` antes de O-29; `623` pruebas, `2.486,50 s` en frío y `1.202,38 s` con las 10 bases conservadas de DC-90 tras O-29.

```bash
git ls-files 'e2e/*.mjs' 'e2e/**/*.mjs' | xargs wc -l | tail -1
```

### Complemento C1b: código efectivo

Líneas sin blancos ni comentarios; solo informativo, para no incentivar borrar comentarios. Es una
aproximación por regex: no distingue `//` ni `/*` dentro de una cadena, circunstancia que no altera
el total en estos ficheros. En `8a16e92`: 5.698 de 9.002 (el 36,7 % son blancos y comentarios).

```bash
node <<'EOF'
const { execSync } = require('node:child_process'); const fs = require('node:fs');
let cod = 0;
for (const f of execSync("git ls-files 'e2e/*.mjs' 'e2e/**/*.mjs'").toString().trim().split('\n')) {
    let blq = false;
    for (const raw of fs.readFileSync(f, 'utf8').split('\n')) {
        let l = raw.replace(/\/\/.*$/, '');
        if (blq) { const i = l.indexOf('*/'); if (i < 0) continue; l = l.slice(i + 2); blq = false; }
        if (/\/\*/.test(l)) { const i = l.indexOf('/*'); const j = l.indexOf('*/', i); if (j < 0) { blq = true; l = l.slice(0, i); } else l = l.slice(0, i) + l.slice(j + 2); }
        if (l.replace(/\s+/g, '') !== '') cod++;
    }
}
console.log('codigo', cod);
EOF
```

### Duplicación

Se mide con un único método aplicado igual a los dos commits que se comparan: líneas retirables de
las funciones locales repetidas de los specs, de sus constantes y patrones de módulo repetidos y de
los bloques de hook (`afterEach`, `beforeEach`, `afterAll`) con la misma forma normalizada; de cada
grupo se resta la copia más pequeña. El detector es también una aproximación por regex (equilibrio
de llaves y paréntesis), y se aplica igual a los dos commits, que es lo que exige la comparación.
En `c82802b` da 1.447 y en `8a16e92` 1.378 (funciones 1.157 → 1.108, constantes 74 → 59, hooks 216 →
211): 69 líneas de avance, el 4,8 % del retirable medido y el 3,9 % del techo antiguo de 1.768. Para
llegar al suelo haría falta el 91,2 % del retirable en la base (1.320 / 1.447) y el 110,6 % en HEAD
(1.524 / 1.378); es una métrica descriptiva, no una meta.

```bash
for C in c82802b HEAD; do COMMIT=$C node <<'EOF'
const { execSync } = require('node:child_process');
const c = process.env.COMMIT, N = (l) => l.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim();
const forma = (b) => b.replace(/(["'`])[\s\S]*?\1/g, 'S').replace(/\b(?!async|await|if|else|return|const|let|for|of|in|new|true|false|null|undefined|this|typeof|try|catch|finally|throw)[A-Za-z_$][\w$]*\b/g, 'I').replace(/\s+/g, ' ');
const G = { funcion: {}, constante: {}, hook: {} }, specs = execSync(`git ls-tree -r --name-only ${c} e2e/tests`).toString().trim().split('\n').filter((x) => x.endsWith('.spec.mjs'));
for (const f of specs) { const L = execSync(`git show ${c}:${f}`).toString().split('\n');
  for (let i = 0; i < L.length; i++) { const t = L[i].trim(), mf = /^(?:export )?(?:async )?function (\w+)/.exec(t), md = /^(?:const|let) (\w+)/.exec(L[i]), mh = /^test\.(?:afterEach|beforeEach|afterAll)\s*\(/.exec(t); if (!mf && !md && !mh) continue;
    let p = 0, l = 0, j = i; for (; j < L.length; j++) { for (const ch of N(L[j])) { if (ch === '(') p++; if (ch === ')') p--; if (ch === '{') l++; if (ch === '}') l--; } if (mh ? (p <= 0 && l <= 0 && j > i) : mf ? (l === 0 && j > i) : (l <= 0 && p <= 0 && N(L[j]).endsWith(';'))) break; }
    const k = mf ? 'funcion' : md ? 'constante' : 'hook'; (G[k][k === 'hook' ? forma(L.slice(i, j + 1).join('\n')) : (mf || md)[1]] ??= []).push(j - i + 1); } }
const r = {}; for (const k of Object.keys(G)) { r[k] = 0; for (const a of Object.values(G[k])) if (a.length > 1) r[k] += a.reduce((x, y) => x + y, 0) - Math.min(...a); }
console.log(c, 'retirable', JSON.stringify(r), 'total', Object.values(r).reduce((x, y) => x + y, 0));
EOF
done
```
