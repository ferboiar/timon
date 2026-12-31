# Estado del proyecto Timón

Relevo mínimo (DC-69). Guarda el estado vigente, las decisiones y el mapa. No copia números de PR,
SHA, ramas ni backlog: eso lo dan `git log`, `gh pr list` y los issues del Project (DC-61). Se edita
solo si cambia una decisión vigente o el mapa. El histórico está en el
[registro](./registro-hallazgos.md), que se consulta por ID.

## 0. Estado
- Migraciones aplicadas en `conta_hogar`: 0005 (principal de anticipos y pendiente derivado; consta
  aplicada según el esquema observado en el PR #53, sin evidencia documental de los bytes aplicados ni
  de la copia previa), 0006 (trazabilidad e índice único de categorías), 0007 (objetos reproducibles y
  `DEFINER`), 0008 (`users.token_version`) y 0009 (`fechas_cargo.estado` admite `rechazado`; no exige
  re-login). La 0010 (trazabilidad por fila en cinco tablas) se aplicó el 2026-11-22 sobre el esquema
  actual (36 s, exit 0), con copia previa `conta_hogar_pre_0010_20261122T101717Z.sql` (58 212 B,
  SHA-256 `7ce6fced…28d2`) y ensayo en una base `_test`; no se aplicó desde cero, eso lo cubre la suite.
  La 0008 exige iniciar sesión de nuevo: los tokens anteriores no llevan `ver`.
  La 0011 (bloqueo compartido del recibo de origen en `generar_recibos_anio`, F-63) se aplicó el
  2026-11-26 sobre el esquema actual (exit 0), con copia previa
  `conta_hogar_pre_0011_20261126T200713Z.sql` (60 156 B, SHA-256 `244c6e70…c0bb`) y ensayo de
  restauración y doble aplicación en una base `_test`; el procedimiento queda con 8 326 B y
  `LOCK IN SHARE MODE`, a nombre de `timon_admin`.
  La 0012 (`generar_recibos_anio` sin recibos inactivos ni importes a 0 €, F-90, F-88 y F-95) se aplicó el
  2026-12-29 a las 04:47 sobre el esquema actual (exit 0), con copia previa
  `conta_hogar_pre_0012_20261229T034613Z.sql` (66 082 B, SHA-256 `0834008b…2256`) y ensayo de
  restauración y doble aplicación en una base `_test`; el procedimiento queda con 8 761 B, a nombre de
  `timon_admin`, y los datos no cambian.
  La 0013 (un cargo por recibo y día, F-98) se aplicó el 2026-12-30 a las 21:17 sobre el esquema actual (exit 0),
  con copia previa y ensayo de restauración y doble aplicación en una base `_test`; solo añade el índice y los
  datos no cambian. Restaurar una copia anterior lo elimina sin avisar (`doc/db/db_maintenance.md`).
  La 0014 (`activo` pasa del cargo al recibo, F-97) se aplicó el 2026-12-31 a las 12:13 sobre el esquema actual
  (exit 0), con copia previa y ensayo de restauración y doble aplicación en una base `_test`; los 44 recibos y los
  139 cargos no cambian, salvo dónde se guarda `activo`. Con una copia anterior restaurada, Recibos da error hasta
  aplicarla de nuevo (`doc/db/db_maintenance.md`).
- Siguiente trabajo y bloqueos: hoja de ruta activa en la issue [#401](https://github.com/ferboiar/timon/issues/401) (`DC-77`). O-36 queda en observación.
- Límites de Recibos vistos en `F-75`, sin ID ni issue:
  - Medido: una petición de más de 100 KB responde `500` antes de llegar a la ruta. Es el límite de Express, común
    a toda la API.
  - Medido: editar un cargo por la API con `fecha` y sin `comentario` lo borra; sin `fecha` lo conserva. La
    pantalla siempre lo envía. En un pagado fuera de su mes ya no se pierde: `409` (`DC-100`). Anotado en `F-99` ([#405](https://github.com/ferboiar/timon/issues/405)).
- Recibos: resuelto el orden acordado el 2026-12-26 (`U-40`, `F-91`, `F-89`, `F-90`, `F-88` y `F-93`; `DC-99` a `DC-103`). También resueltos `F-96` (`DC-104`) y `F-86` (`DC-105`). También `F-98` (`DC-117`), `F-97` (`DC-118`) y `F-92` (`DC-119`), dentro de #401 (`DC-106`, `DC-111`). La migración 0012 (`generar_recibos_anio`) ya está aplicada en `conta_hogar` (`DC-73`). Las dependencias se intercalan.
- Método: antes de afirmar que no queda nada en ejecución, comprobar los procesos (`ps`) y las tareas en segundo
  plano. En `F-75` un comando de medición esperó casi dos horas una entrada que no iba a llegar y se informó de
  que no había ninguno.
- E2E: las pruebas se ralentizan a medida que avanza una misma ejecución (`O-55`, [#403](https://github.com/ferboiar/timon/issues/403)); la suite completa se
  ejecuta en tres tandas (`DC-108`).
- E2E: dos pruebas de Anticipos son inestables (`O-51`, [#383](https://github.com/ferboiar/timon/issues/383)): «Anticipos: el 500 no muta la
  fecha de inicio…» y «Sin conciliación…». Repetirlas antes de buscar una regresión. La causa no está demostrada en
  ninguna.
- Dependabot: `S-38` corrigió seis de las ocho alertas del 2026-12-26 a petición del propietario. Las dos de
  `minimatch`, solo de desarrollo, constan como S-24 y quedan aplazadas a la release 1.0; su issue, #155, se
  cerró el 2026-11-20 como no planificada. No se abren hallazgos por avisos sueltos.
- Identificadores: `npm run iter:ids` da el último de cada familia antes de asignar uno nuevo.

## 1. Decisiones vigentes
Texto completo en el registro §2; aquí solo el resumen.

| ID | Qué fija |
|---|---|
| DC-03 | Precedencia: Excel del usuario, documentación de diseño, BD viva y código. |
| DC-06 | Usuarios de BD: `timon_app` (DML), `timon_admin` (ALL) y `timon_test` solo sobre bases `_test`. |
| DC-09 | Log de toda operación con el formato «módulo - acción: datos». |
| DC-13 | El esquema se define solo en `backend/src/db/migrations`. |
| DC-27 | Documentación al día en el mismo PR; documento nuevo en `doc/index.md` y `docNavigation`. En nivel ligero basta el `doc/` afectado (DC-69). |
| DC-28 | El registro de hallazgos se divide en partes por secciones completas; repartirlo de otro modo es una iteración de proceso aprobada. |
| DC-39 | Escrituras de varias filas con transacción y bloqueo. |
| DC-45 | git-crypt en las rutas cifradas; nada sensible en claro en el remoto. |
| DC-46 | `backend/test/.env.test` cifrado y `npm run test:backend:local`. |
| DC-47 | Edición con la herramienta normal; `dev/utils/ayudas.mjs` solo para varios ficheros, cambios repetidos o ancla ambigua, con verificación posterior (modificada por DC-69). |
| DC-48 / DC-49 | Matriz de autorización; cuentas y categorías se leen con sesión. |
| DC-55 | Lo que quede «Pendiente» en un PR se registra en el registro y en su issue; en nivel ligero no hay registro (DC-69). |
| DC-58 | Un hallazgo viable se corrige en el mismo PR; si no, ID nuevo e issue. |
| DC-60 | Copia y restauración fieles; objetos sin `DEFINER` explícito. |
| DC-61 | Backlog en issues del Project; el relevo no lo copia. |
| DC-62 | Sesión revocable con `users.token_version`. |
| DC-63 | Límite de intentos de login por IP+usuario y por IP. «Usuario» es lo que la base considera el mismo nombre, exista o no; las peticiones simultáneas también cuentan (`S-39`). |
| DC-64 | Reglas en `.cline/rules/`, skills de proceso, autorización por prompt y sin cadena de SHA. El modo autónomo añade dos aprobaciones (DC-69). |
| DC-65 | Umbrales: 13 500 B de reglas, 9 000 B incondicionales (ampliados desde 12 000 / 7 000 B por DC-89) y 12 000 B por cuerpo de skill. |
| DC-66 | Cierre completo: sin flecos en otro PR; lo no cerrado se registra con ID e issue. El relevo ya no copia PR ni SHA (DC-69). |
| DC-67 | CORS restringido por `CORS_ALLOWED_ORIGINS` (nombres) y `CORS_ALLOWED_NETWORKS` (CIDR, IPs literales); validado al arrancar y cerrado por defecto. |
| DC-68 | Actualización de dependencias solo de lo gobernado por `package.json` y `package-lock.json`; Node, npm e imagen no se actualizan desde el repositorio. |
| DC-69 | Proceso ligero: relevo mínimo sin PR, SHA ni ramas; registro por ID y no entero; niveles ligero y completo con modo autónomo; edición con la herramienta normal; umbral de reglas 12 000 B (ampliado en DC-89). |
| DC-70 | Lint y formato: `e2e/` se analiza con la configuración raíz de ESLint y sus 33 avisos `prettier/prettier` se aceptan; `dev/utils/` se formatea con `.prettierrc.json` y no se exceptúa. *(Completada por DC-71 y matizada por DC-76: `e2e/` está formateado y `lint:frontend` ya no usa `--fix`.)* |
| DC-71 | Estabilidad de la E2E: calentamiento en `globalSetup` con `retries` en 0; `eliminarCuenta` espera la fila; `e2e/` formateado con Prettier; el `--fix` de `lint:frontend` lo sustituye `format:frontend` (DC-76). |
| DC-72 | Vocabulario de interfaz (`Guardar`/`Cancelar`/`Sí`/`No`, `Confirmar`, resúmenes `Éxito`/`Aviso`/`Error`) e importes de tabla con `Intl.NumberFormat('es-ES', …, EUR)` tolerando `null`; «Ahorro sugerido» en Ahorros; `Reset` suelto se conserva en inglés. |
| DC-73 | El código que depende de una migración no se fusiona antes de que esté aplicada, o se escribe para tolerar el esquema anterior. Acordado el 2026-11-21. |
| DC-74 | Autor por fila en subrecursos y catálogos (migración 0010, F-53): escritura directa con usuario, filas derivadas a NULL; sin backfill y con el id en la API. |
| DC-75 | Privacidad de recibos, anticipos y ahorros: solo el propietario con escritura o un administrador; el control no se renderiza para quien no cumple y el servidor responde 403; en Recibos el cambio se aplica a todos los años del mismo recibo y, tras bloquear la cadena, se releen con bloqueo los sucesores nuevos en hasta tres pasadas (F-61); el procedimiento anual lee el origen con bloqueo compartido antes de copiarlo (migración 0011, F-63). |
| DC-76 | Lint por capas y autoformato explícito: `lint:frontend` (`src`), `lint:e2e` (`e2e`) y `lint:backend` (`backend`, `scripts` y `dev`) son de solo lectura y `lint` los encadena; `format:frontend` aplica `--fix` solo a `src` y `e2e`; `prettier/prettier` se desactiva en `backend/**` y `scripts/**` y `_adjuntos/**` queda fuera del lint y de Prettier. Sustituye el alcance de `lint:frontend` descrito en DC-70 y DC-71. |
| DC-77 | Hoja de ruta activa en el relevo §0: cuando una serie ordenada de iteraciones se agrupa en una issue padre con sub-issues nativas en el Project, §0 puede enlazar únicamente a esa issue padre —sin copiar su tabla, estados, ramas ni PRs—; se edita solo al activarla y al cerrarla para poner o retirar ese enlace, y el avance intermedio lo marcan los `Closes` de cada PR (precisa DC-61 y DC-69). |
| DC-78 | Guardas E2E con señal obligatoria: solo las pruebas destructivas (restauran, escriben configuración o generan datos fuera de `e2e_`) exigen base `*_test` antes de escribir. Fallan si la API no devuelve la base; se omiten, con el motivo visible, si el nombre no termina en `_test` o si la pantalla discrepa de ella. La señal es la configuración guardada y la pantalla solo contrasta (límite: S-30, severidad Medio). Sustituye el criterio de S-27. |
| DC-79 | Medición de la E2E por prueba: reporter `list` y top-10 desde el JSON de Playwright, sin `reportSlowTests`; todo script propio imprime su duración, también al fallar; `.last-green.json` solo con la suite completa y sin filtros (F1). |
| DC-82 | Bases de pruebas: lo nuevo conserva la base por defecto (con opción documentada para no hacerlo); la réplica E2E se borra y los tests existentes no se tocan (O-26; ampliada en DC-90). |
| DC-84 | Respaldo de la URL del front en la E2E (conmuta si la principal no responde; si ninguna, avisa y sigue) y `API_BASE_URL` deducida del host de la página solo en desarrollo; en producción `VITE_API_URL` es obligatoria y sin ella falla (O-33, O-01). |
| DC-85 | Logs y resultados de la E2E: se conservan siempre los 5 últimos logs del servidor ordenados por nombre de creación (runtime 700, logs 600) y el JSON de resultados se copia a `os.tmpdir()/timon-e2e-tiempos/` antes de vaciar `tmp/`, también con `--reporter` y salvo `--list` (S-34, O-32). |
| DC-86 | Medición de líneas de la serie E2E (O-30, O-31): líneas físicas de los `.mjs` versionados de `e2e/` en un commit (C1), con código efectivo (C1b) como complemento; las pruebas de backend del lanzador no cuentan. |
| DC-87 | Datos E2E en `datos.mjs`, lista cerrada, protección por entorno (`E2E_USER` y `E2E_ROL_*_USER`), barrido §C.4 con guarda `_test`, restos nuevos en `teardown`, `replica.mjs restos` y suelo descriptivo `6.373` sobre código de pruebas con infraestructura aparte (F6; nota F7: actualizado a `6.149` C1 tras `#269`). |
| DC-88 | Umbrales globales E2E en `60/20/30/30 s` (`timeout 60 s`, `expect 20 s`, `action 30 s`, `navigation 30 s`), `privacidad` Test 2 en `120 s`, `0` `describe.configure({timeout})` y sin literales redundantes (F7, `#269`). |
| DC-89 | Memoria persistente Engram solo conocimiento transversal duradero y con autorización expresa en el prompt (sin `mem_session_summary` al cerrar; prevalece sobre protocolos globales); lectura obligatoria en sesión de `cierre-iteracion`/`limpieza-ramas` con desglose de pasos; fusión oficial `gh pr merge <n> --merge` sin `--squash`/`--rebase`/`--admin`/`--delete-branch`; umbrales de reglas DC-65 ampliados a 13 500 B totales y 9 000 B incondicionales (`#271`). |
| DC-90 | Conservación de bases en tests de backend (`scripts/basePruebas.mjs`, `TEST_DB_CONSERVAR=1`, alias prioritario `HTTP_BANCO_CONSERVAR`): 9 tests del Grupo A + `bancoHttp` conservan y reutilizan su base; quedan exceptuados los tests de esquema desde cero o transición (`fase0`, `migracionEstadoRechazado`, `migracionTrazabilidadFilas`, `privacidadRegistros`) y los de bases transitorias (`mantenimientoEsquema`, `mantenimientoVolcado`); `ejecutarMigracion()` unificada en `scripts/basePruebas.mjs` (O-29, `#253`). |
| DC-91 | Política de validación de texto (`validacionTexto.mjs`): longitudes `VARCHAR` medidas en puntos de código Unicode sobre el valor exacto persistido (DC-31 en campos identificativos; descripciones sin transformar), tipo estricto sin coerción `String()` y rechazo `400` de sustitutos sueltos (`isWellFormed`), validación en un único punto al inicio de la función de escritura de `db_utils*`, dentro de su `try` y antes de `enTransaccion` (precede a las comprobaciones internas de existencia y `PADRE_INCORRECTO`; por HTTP decide la ruta), `409` con rollback para conflictos de estado y `catalogoErrores.mjs` solo para `500` técnico (incluida `campoDemasiadoLargo`, que se conserva como red genérica, `O-45`) (`#297`, `O-44`, `F-73`, `F-74`, `F-76`; aplicada en Categorías, Cuentas, Recibos, Anticipos y Ahorros; Cuentas con validación completa en ruta desde `F-74` e `id` inexistente `404` en `F-73`; Recibos con validación completa en ruta desde `F-75`; Usuarios desde `F-70`, con validación en ruta). |
| DC-92 | Selección de pruebas focalizada por impacto: solo lo que toca `iter:pruebas`; suite backend completa solo con `NUCLEO_BACKEND` o petición del prompt; E2E completa solo con `NUCLEO_FRONTEND` o petición del prompt; el PR justifica cada prueba; repeticiones, mutaciones, trazas y simulaciones las fija el prompt. Sustituye al «cuando proceda» de `30-tests`. |
| DC-93 | Entrada de importes monetarios con `ImporteInput` (`InputText` + `src/utils/importeFormato.js`, `es-ES`): cable canónico numérico (`≤ 2` decimales); gramática `D6` con validación al confirmar (`blur`/`Enter`/guardado), corrección inmediata en `input` tras error y bloqueo de `Guardar`; límites simétricos no-clamp espejados del servidor con guarda estática; prohibido `<InputNumber mode="currency">` fuera del componente (`O7`). Presentación de tablas duplicada hasta `O-48`. |
| DC-94 | Aritmética en céntimos enteros en Anticipos (`backend/src/utils/repartoAnticipos.mjs`, `db_utilsAdv.mjs`): cambio mínimo `0,01 €` y límite de `1200` cuotas nuevas por producto entero al planificar (`F-80`). El cuadre, el residuo y el mínimo por cuota los sustituye DC-98. |
| DC-95 | Fuente única de reglas y skills para Cline, Antigravity (`.agents/`) y Claude Code (`CLAUDE.md`, `.claude/skills/`, `.claude/settings.json`, `.claude/hooks/guardas.mjs`); control principal por `DC-64`/`DC-89` + prompt (`ask` sobre MCP es ayuda adicional no garantizada), Engram local `--tools=agent --project timon` y test de deriva `reglasClaude.test.mjs` en `iter:pruebas`. |
| DC-96 | Rango único de años 1000-9999 para toda fecha validada con `esFechaCalendarioISO`, y primitivas de fecha y decimal solo en `backend/src/utils/validacionFechaDecimal.mjs` (`validarDecimal`: máximo, obligatoriedad, signo y mensajes por campo), sin copias por dominio. |
| DC-97 | Importes: más de dos decimales se rechazan con `400` (política común con `mensajeDecimales` en Anticipos, Ahorros, Cuentas y Recibos) y alrededor del importe solo se admiten cuatro espacios ASCII. Anticipos y Pagos: se guarda el número validado, pago `> 0`, principal y sugerido `>= 0`, `ENUM` sin distinguir mayúsculas salvo el `tipo` de la sustitución, y validación en la ruta antes de consultar el registro. |
| DC-98 | Al cambiar el importe de un pago de Anticipos, o al cancelarlo o recuperarlo, el plan se concilia siempre: absorben los posteriores hasta 1,5 × sugerido o se crean cuotas; lo que sobra se recorta y las cuotas a cero se eliminan; un importe mayor que lo que queda da `400`; tope de 1200 pagos en total. Sustituye a DC-40 y a los puntos 2, 3 y 4 de DC-94. La pantalla avisa antes de cancelar o recuperar un pago y resume después lo que ha cambiado. Borrado (DC-12), sustitución, alta y cambio del principal quedan fuera (`F-82`). |
| DC-99 | En Recibos y en el calendario, un cargo pagado se ve y se suma siempre, aunque esté inactivo; los inactivos sin pagar solo se ven con «Mostrar inactivos» (`src/views/pages/visibilidadRecibos.js`). Modifica DC-34. |
| DC-100 | El servidor protege los cargos pagados: solo cambian o se borran durante el mes en que vencen, salvo con el interruptor de DC-21 de un administrador; fuera de él, `409` (`doc/routes/recibos.md`). |
| DC-101 | Limpiar un recibo inactivo borra lo no pagado y conserva siempre los pagados; deja de replicarse hasta que se reactiva en su año (`doc/routes/recibos.md`). |
| DC-102 | Un recibo inactivo no se copia al año siguiente ni admite «Generar nuevas fechas». Reactivarlo lo devuelve a la copia anual solo si es del año en curso o posterior. Modifica DC-17 y DC-101 (`doc/db/generar_recibos_anio.md`). |
| DC-103 | El recibo del año nuevo toma el importe del último cargo pagado mayor que 0 o, si no hay, el del recibo. Modifica DC-15. |
| DC-105 | Un alta de recibo que no sea automática necesita al menos una fecha de cargo: `400`. |
| DC-106 | Hoja de ruta de los inactivos, dentro de #401 (`DC-111`): fecha única (`DC-117`) y `activo` del recibo (`DC-118`), y `DC-20` en el servidor (`DC-119`), hechas. |
| DC-107 | Cada unidad de #279 empieza con un mapa de invariantes; con ella abierta, un P3 que incumpla una regla mapeada se anota en su issue. El relevo enlaza una sola issue padre cada vez. |
| DC-108 | La E2E completa son tres tandas (`--shard=1/3`, `2/3` y `3/3`) en verde sobre el mismo commit y con el árbol limpio salvo cambios locales ajenos a la aplicación, mientras `O-55` esté abierto. Una tanda en rojo se repite entera una sola vez y el PR cuenta las dos pasadas. Precisa DC-79 y DC-92. |
| DC-109 | Al editar por la API, omitir un campo opcional conserva lo guardado; para borrarlo se envía vacío, según el tipo de campo. Aplicada en Cuentas y Anticipos (`DC-110`); los demás dominios, con `F-99`. |
| DC-110 | Anticipos: `400` si lo pagado pasa a superar el principal o aumenta un exceso; la fecha fin es la del último pago no cancelado tras cualquier cambio de los pagos; omitir un campo al editar lo conserva, también `estado`. |
| DC-111 | #401 es el seguimiento vivo: su tabla se actualiza con cada cambio, y no se abre ninguna unidad de #279 hasta cerrarla. Modifica DC-77 y DC-106. |
| DC-112 | 10 copias y 10 restauraciones de la base cada 15 minutos por IP, contadas después de comprobar que es administrador. Quienes comparten IP comparten cupo. |
| DC-113 | Copia y restauración: credenciales por descriptor, sin fichero duradero (modifica S-02); copia, 4 min 30 s; restauración, aviso a los 10 min y corte a los 30; `409` si hay una en curso, en memoria de un solo proceso; limpieza al parar y al arrancar, salvo las copias previas. |
| DC-114 | El gancho de commit rechaza los fallos de ESLint y Prettier, además de los secretos en claro. Automático en el contenedor de desarrollo; un clon fuera de él hay que activarlo. CI, aplazado. |
| DC-115 | Ningún agente se salta ni desactiva los ganchos de git sin petición expresa (regla 00). En Claude Code lo bloquea además la guarda. |
| DC-116 | El gancho de envío revisa lo que se publica y rechaza los envíos forzados, salvo `PERMITIR_FORZADO=1`, reservado al propietario. Los dos ganchos reconocen más nombres y detectan claves privadas y contraseñas de MariaDB dentro de los ficheros. |
| DC-117 | Un recibo no puede tener dos cargos el mismo día, en ningún estado: índice único (migración 0013) y `400` al guardar. |
| DC-118 | `activo` es del recibo (`recibos.activo`, migración 0014), no de cada cargo. Solo lo cambia el del primer elemento de `cargo`. Sustituye a DC-104 y retira la excepción de DC-74 (`doc/routes/recibos.md`). |
| DC-119 | Un recibo de un año anterior no se crea ni se edita, tampoco un administrador: solo cambian sus cargos sin pagar, el activo y la privacidad (`409`; el alta, `400`). La E2E prepara los suyos escribiendo en la base `_test` (`doc/routes/recibos.md`, `e2e/README.md`). |




## 2. Entorno y mapa
- Frontend: Vue 3 + PrimeVue; vistas en `src/views/pages`, componentes en `src/components`, servicios
  en `src/service` y composables en `src/composables` y `src/layout/composables`.
- Backend: Express con módulos `.mjs`; `routes`, `db`, `middleware`, `utils`. JWT y bcrypt.
- BD: MariaDB 11.8; `conta_hogar` en `mariadb01`. El esquema se define solo en migraciones (DC-13).
- Pruebas: `backend/test/README.md` y `e2e/README.md`; destructivas solo contra bases `_test`.
- Agentes de IA: fuente única en `.cline/rules/`, `.clinerules/` y `.cline/skills/`; envoltorios
  de Antigravity en `.agents/`; configuración de Claude Code en `CLAUDE.md` y `.claude/`. Detalle,
  registro de Engram y barreras en [README.md](./README.md).
- Dónde mirar por módulo:
  - Recibos: `doc/components/ListBills.md`, `doc/services/BillService.md`, `doc/routes/recibos.md`,
    `doc/db/db_utilsBill.md`.
  - Anticipos: `doc/components/Advances.md`, `doc/services/AdvService.md`, `doc/routes/anticipos.md`,
    `doc/db/db_utilsAdv.md`.
  - Ahorros: `doc/components/Savings.md`, `doc/services/SavService.md`, `doc/routes/ahorros.md`,
    `doc/db/db_utilsSav.md`.
  - Cuentas: `doc/components/Accounts.md`, `doc/services/AccService.md`, `doc/routes/cuentas.md`,
    `doc/db/db_utilsAcc.md`.
  - Categorías: `doc/components/Categories.md`, `doc/services/CatsService.md`,
    `doc/routes/categorias.md` y `doc/db/db_utilsCats.md`.
  - Resto: `doc/index.md`.
