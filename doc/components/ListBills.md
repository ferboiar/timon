# Componente ListBills

Este documento proporciona documentación detallada sobre el componente `ListBills.vue`, encargado de gestionar los recibos periódicos y sus fechas de cargo en la aplicación Timon.

## Descripción General

El componente `ListBills` permite la administración completa de recibos periódicos, que representan pagos regulares con fechas de cargo asociadas. Proporciona funcionalidad para:
- Crear, editar y eliminar recibos
- Gestionar fechas de cargo asociadas a cada recibo
- Buscar texto en cada tabla, mostrar u ocultar inactivos y cambiar el año; las periodicidades se muestran en tablas separadas. El botón «Mostrar/Ocultar inactivos» queda deshabilitado si no hay ningún cargo oculto (U-10, DC-34, U-45); los inactivos se muestran siempre en la tarjeta «Inactivos» y los cargos pagados, también en su periodicidad (DC-99)
- Visualizar el estado de los recibos y sus fechas de cargo

## Características principales
- Listado de recibos organizados por periodicidad (anual, trimestral, bimestral, mensual)
- Creación y edición de recibos mediante diálogos modales específicos según periodicidad
- Eliminación individual de recibos completos o fechas de cargo específicas
- Visualización expandible de fechas de cargo asociadas a cada recibo trimestral, bimestral o mensual
- Búsqueda de texto por tabla y filtro de actividad; no hay un selector específico del estado de pago
- Selector de año en la barra superior: se muestran los cargos del año elegido (por defecto el actual) y, en el año en curso, los cargos pendientes de años anteriores marcados como «Atrasado» (DC-18)
- Importe propio en cada fecha de cargo, editable desde el lápiz de la fecha (DC-15)
- Ejercicio cerrado (recibo de un año anterior al actual): no se puede crear ni editar el recibo, y solo se pueden editar los cargos sin pagar, el activo y la privacidad (DC-20, DC-119). Cuenta el año del recibo, también si se ve como atrasado desde el año en curso
- Un cargo pagado solo se puede editar o borrar durante el mes en que vence; fuera de él está cerrado, con el lápiz y la papelera deshabilitados (DC-21). El servidor aplica la misma regla (DC-100)
- Al añadir fechas, generarlas o actualizar la lista se conservan los recibos expandidos; solo el cambio de año los contrae
- Un fallo al cargar los recibos muestra un aviso con resumen «Error» y el mensaje del servidor (DC-72): con la carga inicial las tarjetas quedan vacías y, con la recarga de un cambio de año, no se conservan las filas del año anterior (U-27)
- El concepto se muestra con la inicial en mayúscula (DC-31) en la columna «Concepto» de las cuatro tarjetas y de Inactivos y en la etiqueta del desplegable de cuentas del formulario, sin cambiar el valor guardado ni el filtro (U-29)
- «+» está activo si al recibo le falta cualquier fecha del año en curso (incluso una ya pasada, para añadirla a mano); «Generar nuevas fechas» solo si faltan fechas posteriores al último cargo o huecos cuya fecha aún no ha llegado (DC-22). En un recibo inactivo están deshabilitados y la ayuda dice «Reactívalo para añadir fechas» (DC-101)
- Gestión diferenciada según la periodicidad del recibo (anual, trimestral, bimestral, mensual)
- Selección de cuenta bancaria asociada al recibo
- Exportación de datos a formato CSV
- Vocabulario de interfaz (DC-72): pies de diálogo «Cancelar»/«Guardar» y «No»/«Sí», título de confirmación «Confirmar» y avisos con resumen «Éxito», «Aviso» o «Error»
- «Hoy», el año y el mes en curso se calculan en la zona horaria de Ajustes (`useZonaHoraria`, DC-25)
- El flujo global «Actualizar fechas» (`updateAllDates`) se retiró el 2026-10-27 (F-11/F-23/F-32); «Generar nuevas fechas» (`generateDates`) sigue activo (DC-22)

## Datos y Propiedades

### Estados Principales

| Propiedad | Tipo | Descripción |
|-----------|------|-------------|
| `annualBills` | `ref([])` | Lista de recibos anuales recuperados de la base de datos |
| `quarterlyBills` | `ref([])` | Lista de recibos trimestrales recuperados de la base de datos |
| `bimonthlyBills` | `ref([])` | Lista de recibos bimestrales recuperados de la base de datos |
| `monthlyBills` | `ref([])` | Lista de cargos mensuales recuperados de la base de datos, agrupados por recibo en la tabla |
| `expandedRowsMensual` | `ref([])` | Filas expandidas de la tabla de mensuales |
| `selectedYear` | `ref(año actual)` | Año cuyos cargos se muestran; los atrasados solo aparecen si es el año en curso |
| `inactiveBills` | `ref([])` | Lista de recibos inactivos recuperados de la base de datos |
| `billOriginal` | `ref(null)` | Copia del recibo al abrir el diálogo de edición; permite detectar «guardar sin cambios» (DC-30) |
| `bill` | `ref({})` | Objeto que almacena los datos del recibo en edición |
| `categorias` | `ref([])` | Lista de categorías disponibles para asignar a los recibos |
| `cuentas` | `ref([])` | Lista de cuentas bancarias disponibles para asociar a los recibos |
| `modoFechas` | `ref('manual')` | Modo de programación de fechas del recibo en edición: `manual` (el usuario fija cada fecha) o `auto` (se generan desde `fecha_inicial`) |
| `anioReciboGuardado` | `ref(null)` | Año natural del recibo en edición, el de su `fecha_inicial` guardada (la fija `editBill`); `null` en un alta (DC-14) |

### Estados de Diálogos

| Propiedad | Tipo | Descripción |
|-----------|------|-------------|
| `billDialog` | `ref(false)` | Controla la visibilidad del diálogo principal de edición de recibos |
| `billDialogTB` | `ref(false)` | Controla la visibilidad del diálogo del recibo trimestral, bimestral o mensual |
| `billDialogTB_FC` | `ref(false)` | Controla la visibilidad del diálogo de una fecha de cargo (fecha, estado, comentario e importe) de trimestrales, bimestrales y mensuales, y de un anual de un ejercicio cerrado, que añade los interruptores de activo y privacidad (DC-119) |
| `deleteBillDialog` | `ref(false)` | Controla la visibilidad del diálogo de confirmación para eliminar recibos |
| `deleteSelectedBillsDialog` | `ref(false)` | Controla la visibilidad del diálogo para eliminar recibos seleccionados |

### Propiedades Principales del Objeto Recibo

| Propiedad | Tipo | Descripción |
|-----------|------|-------------|
| `concepto` | String | Nombre o descripción del recibo |
| `periodicidad` | String | Frecuencia del recibo (mensual, bimestral, trimestral o anual) |
| `importe` | Number | Importe del recibo |
| `categoria` | String | Nombre de categoría enviado por el formulario; el servidor resuelve su ID. No confundir con categoria_id de la tabla recibos |
| `cuenta_id` | Number | ID de la cuenta bancaria asociada al recibo |
| `cargo` | Array | Lista de fechas de cargo asociadas al recibo |
| `fecha_inicial` | Date / String / null | En el formulario puede ser Date; la API devuelve DATE como texto YYYY-MM-DD (DC-05). El payload se normaliza antes de enviar |

## Funciones Principales

### Gestión de Recibos

| Función | Descripción |
|---------|-------------|
| `updateBills(periodicity)` | Actualiza los recibos de la periodicidad especificada |
| `fetchBills(periodicity)` | Carga los cargos de una periodicidad para el año elegido y, en el año en curso, añade los atrasados marcados con `atrasado` |
| `reloadBills()` | Recarga en silencio todas las periodicidades (la usan los botones de año). Por defecto conserva los recibos expandidos; `changeYear` y `resetYear` la llaman con `conservarExpansion: false`, que contrae las filas y, si la recarga falla, vacía las cuatro listas para no dejar las filas del año anterior bajo la etiqueta del año nuevo (U-27) |
| `changeYear(delta)` / `resetYear()` | Cambian el año mostrado o vuelven al año en curso |
| `puedeEditarCargo(cargo)` | Indica si el lápiz y la papelera de un cargo están activos: siempre si está pendiente; si está pagado, solo durante su mes o con la opción de sesión «Permitir editar/borrar recibos pagados» de Ajustes (DC-21) |
| `puedeAnadirFecha(grupo)` / `puedeGenerarFechas(grupo)` | Activan el «+» (falta cualquier fecha) y «Generar nuevas fechas» (faltan fechas generables); replican `fechasFaltantes` del backend. Siempre falsos en un recibo inactivo; `ayudaFechas` lo explica (DC-101) |
| `openNew(periodicity)` | Inicializa un nuevo objeto recibo para la periodicidad indicada, en modo manual y sin fecha inicial (F-18) |
| `guardarRecibo()` | Guarda un recibo nuevo o actualiza uno existente; si no ha cambiado nada y `modoFechas` sigue en manual, avisa «No se ha cambiado nada.» y no envía la petición (DC-30); elegir el modo automático cuenta como cambio (F-45). El concepto admite 30 caracteres y el comentario, 65 535 bytes; si se pasan, se avisa y no se puede guardar (U-31). Los tres diálogos lo llaman con `enviarRecibo()`. Mientras guarda, el botón queda desactivado: un doble clic no lo duplica (`useEnvioUnico`, U-49). Antes de enviar comprueba que todas las fechas sean del año del recibo (DC-14) y envía `permitirFueraDeAnio` (DC-29) y `permitirPagados` (DC-21, DC-100). El servidor guarda el concepto en minúsculas (DC-31) y la pantalla lo capitaliza al mostrarlo |
| `editBill(prod, openFCDialog)` | Carga los datos de un recibo existente para su edición, siempre en modo de fechas manual (F-04); guarda el año de su `fecha_inicial` en `anioReciboGuardado` (DC-14) y, en `cargoProtegido`, si el cargo está pagado y no se puede cambiar (DC-100) |
| `confirmDeleteBill(prod, { inactivo, entero })` | Pregunta por el cargo si la fila lleva `fecha`; si no, o en «Inactivos», consulta antes el recibo entero (`BillService.getBills`) y pregunta por él o explica por qué no se puede borrar (U-38). En «Inactivos» pregunta por la limpieza si hay pagados, salvo con `entero` (F-89) |
| `deleteBill()` | Elimina el cargo o el recibo de `borrado`, o lo limpia si `borrado` lleva `cargos`, y recarga, también si falla (U-39, F-89) |
| `recargarTrasBorrar()` | Recarga las cuatro tarjetas e «Inactivos» (U-39) |
| `confirmDeleteSelected()` | Abre el diálogo de la selección; con el interruptor de DC-21, consulta antes qué pagados se perderían |
| `deleteSelectedBills()` | Elimina los seleccionados con una petición por recibo y fecha, por años y del más reciente al más antiguo (U-41), cuenta los borrados y los fallidos y deja marcados solo estos (U-39) |

### Carga de Datos Relacionados

| Función | Descripción |
|---------|-------------|
| `onMounted` | Carga primero los recibos y después, en bloques `try/catch` separados, las categorías con `CatsService.getCategorias()` y las cuentas con `AccService.getAccounts()`. Si la carga de recibos falla, avisa con un toast «Error» y el mensaje del servidor y deja las cinco listas vacías (U-27). Si un catálogo falla al cargar, la pantalla sigue funcionando y muestra un aviso (U-18); la lectura de cuentas y categorías está disponible con cualquier sesión válida (DC-49); no existen funciones `fetchCategories` ni `fetchAccounts` |

## Asociación con Cuentas Bancarias

El componente permite asociar cada recibo a una cuenta bancaria específica mediante el campo `cuenta_id`:

1. **Selección de cuenta**: En los formularios de creación y edición de recibos, se muestra un desplegable que permite seleccionar una cuenta de la lista de cuentas disponibles.

2. **Carga de cuentas**: Al montar el componente, `onMounted` obtiene las cuentas con `AccService.getAccounts()`.

3. **Persistencia**: El campo `cuenta_id` se incluye al guardar recibos nuevos o actualizarlos:

```javascript
// Ejemplo simplificado del payload; presupone el modelo validado y normalizado.
// No sustituye las validaciones ni el tratamiento del diálogo de un cargo individual.
await BillService.saveBill({
  ...bill.value,
  cuenta_id: bill.value.cuenta_id,
  modoFechas: modoFechas.value,
  permitirFueraDeAnio: permitirFechasFueraDeAnio.value
});
```

## Modo de programación de fechas

Los diálogos de recibo ofrecen dos modos para las fechas de cargo (`modoFechas`):

- Manual: el usuario fija cada fecha. Es el modo de partida al crear un recibo y siempre al editar uno (DC-11); nunca se deduce de que el recibo tenga `fecha_inicial`.
- Automático: las fechas se generan desde `fecha_inicial` según la periodicidad. Solo se activa si el usuario lo elige. Al editar un recibo existente, el diálogo avisa de que se reescribirán las fechas pendientes; las ya pagadas (estado `cargado`) se conservan.

`guardarRecibo()` envía `modoFechas` al backend; elegir el modo automático cuenta como cambio aunque no se toque ningún otro campo (F-45). El diálogo de una fecha individual (`billDialogTB_FC`) fuerza siempre el modo manual y envía solo esa fecha.

Si en modo automático se ha conservado alguna fecha pagada, el aviso de guardado pasa de «Éxito» a una advertencia que indica cuántas fechas pagadas no se han modificado y cuántas pendientes se han actualizado. Para corregir una fecha pagada hay que editarla en modo manual.

### Estado de un cargo (DC-01)

Cada cargo se marca con un desplegable de tres valores: `Pendiente`, `Cargado` y `Rechazado`. Está en el diálogo del recibo (un control por fecha de cargo) y en el diálogo de una fecha individual; antes era una casilla binaria pagado/pendiente. En las tablas, la columna «Estado» pinta un icono por valor: check verde (`Cargado`), reloj naranja (`Pendiente`) y aspa roja (`Rechazado`). Cambiar solo el estado cuenta como cambio: el diálogo envía la petición y no muestra «Sin cambios» (DC-30). Un rechazado puede volver a `Pendiente` y sigue apareciendo en los atrasados.

### El lápiz de «Inactivos» y los pagados (DC-100, F-91)

Es la única forma de reactivar un recibo inactivo, así que no se deshabilita. Si es un anual cuyo cargo está pagado y fuera de su mes, el diálogo bloquea su fecha, su estado y su comentario y lo explica con una nota; el interruptor de activo se puede cambiar, y los datos del recibo, solo si su año no está cerrado. Con el interruptor de DC-21 activado, un administrador puede cambiarlo todo. En los agrupados, el diálogo no muestra los cargos guardados.

Si otra persona paga un cargo atrasado mientras el diálogo está abierto, al guardar se ve el mensaje del servidor y el pago se conserva.

### Recibos de un ejercicio cerrado (DC-119, F-92)

| Desde | Qué se abre |
|---|---|
| El lápiz de un anual | El diálogo de su cargo, con los interruptores de activo y privacidad. El importe que se cambia es el del cargo, no el del recibo |
| El lápiz de un agrupado atrasado, visto desde el año en curso | El diálogo completo, con concepto, cuenta, categoría, importe, periodicidad y modo automático deshabilitados y una nota. Viendo su propio año, el lápiz está deshabilitado |
| El lápiz de «Inactivos» | El diálogo completo, igual que el anterior; en un anual, también su cargo |
| «Nuevo», con una fecha de un año cerrado | Avisa y no envía nada, también con el interruptor de fechas de otro año (DC-29) |

El servidor aplica la misma regla ([API de Recibos](../routes/recibos.md#ejercicio-cerrado-dc-20-dc-119-f-92)).

## Privacidad del recibo (DC-75, F-49)

Los diálogos que editan el recibo (el anual y el agrupado de trimestrales, bimestrales y mensuales)
muestran, al final de los campos propios y antes de las rejillas de fechas de cargo, dos
interruptores apilados: primero el de **activo** («Recibo activo» / «Recibo inactivo», con el mismo
patrón que en Ahorros) y debajo el de privacidad. Hasta F-49 el de activo estaba en la cabecera de la
columna «Cuenta», que ahora solo lleva su etiqueta, alineada con «Concepto». El diálogo de una sola
fecha de cargo no tiene ninguno de los dos. El `inputId` de privacidad es `es_privado` en el anual y
`es_privado_tb` en el agrupado, para no duplicar `id` en el DOM; el de activo sigue siendo `activo`,
con la misma conversión 1/0 y la misma propagación a las fechas.

- **Quién lo ve:** el propietario del recibo y un administrador; un `user` con un recibo ajeno y un
  `reader` no lo ven ([usePrivacidad](../composables/usePrivacidad.md)). El control no se renderiza:
  no aparece deshabilitado ni oculto.
- **Qué envía:** `es_privado` (0/1) solo cuando el control se ha renderizado; si no, la clave no
  viaja y el servidor conserva el valor. `propietario_id` no se envía nunca.
- **DC-30:** la copia de edición incluye `es_privado`, así que activar solo la privacidad cuenta como
  cambio y se guarda; no avisa de «Sin cambios».
- **Alcance del cambio:** el servidor lo aplica a todos los años del mismo recibo (cadena
  `recibo_origen_id`), también a los que genere después el procedimiento anual. El tooltip de la
  ayuda lo avisa.
- **Indicador:** un `pi-lock` delante del concepto en las cinco tablas de la pantalla (Anuales,
  Trimestrales, Bimestrales, Mensuales e Inactivos). Solo lo ven el propietario y el administrador,
  que son los únicos que reciben registros privados.

## Gestión de Propiedad de Recibos

La propiedad de los recibos se maneja automáticamente a través del sistema de autenticación:

1. **Asignación automática**: El campo `propietario_id` no se maneja explícitamente en el frontend, sino que se asigna automáticamente en el backend basándose en el token JWT del usuario autenticado.

2. **Autorización en servidor**: los endpoints aplican la matriz DC-48. Un `admin` ve y edita todo; `user` ve lo que permiten sus `perm_*` y edita lo visible con escritura; `limited_user` edita solo sus registros y no borra; `reader` solo lee. `es_privado = 1` queda para su propietario y el admin (S-01 y S-12 corregidas el 2026-11-10). El **cambio** de `es_privado` tiene su propia regla (DC-75): solo el propietario del recibo o un administrador, y el servidor no escribe la privacidad de un registro ajeno ni siquiera cuando el valor pedido coincide con el leído.

3. **Propietario intacto**: editar un recibo no reasigna `propietario_id` a quien lo guarda; los dos `UPDATE` de `pushRecibo` conservan el propietario original.

## Eventos y Estados

- **Expansión/contracción**: El componente permite expandir filas individuales o todas las filas para mostrar las fechas de cargo
- **Filtrado**: búsqueda global de texto por tabla y visibilidad de los inactivos (DC-99). La periodicidad se representa mediante tarjetas separadas
- **Selección**: Permite seleccionar múltiples recibos para operaciones en lote

## Ciclo de vida

En el evento `onMounted`, el componente primero carga la zona horaria de los ajustes (`cargarZonaHoraria`) y fija el año en curso (`anioEnCurso`, DC-25) y después:
1. Carga los recibos de todas las periodicidades
2. Obtiene la lista de categorías disponibles 
3. Carga la lista de cuentas bancarias disponibles
4. Configura el estado inicial de filtros y expansión

## Estructura del Template

El template está estructurado en varias secciones:

1. **Barra superior y selector de año**: no existen pestañas de periodicidad. Las vistas se muestran en tarjetas separadas
2. **Tarjetas**: Anuales, Trimestrales, Bimestrales, Mensuales e Inactivos. Las cuatro primeras tienen un menú de tres puntos; Inactivos muestra 8 filas por página cuando hay más de 8
3. **Tablas de recibos**: Muestran los recibos con sus datos principales, con la opción de expandir para ver las fechas de cargo
4. **Diálogos de edición**: Varios diálogos específicos según la periodicidad y operación (crear, editar, eliminar)
5. **Selectores de cuenta**: En los diálogos de creación/edición para asociar el recibo a una cuenta bancaria

## Validaciones

Antes de enviar, `guardarRecibo()` comprueba concepto, periodicidad, importe (mayor que 0), categoría y cuenta, y muestra un aviso con los campos que faltan. Los tres campos de importe (`#importe` en ambos diálogos principales e `#importe_cargo`) usan [ImporteInput](./ImporteInput.md) (`DC-93`, `U-34`), con los límites del servidor (`F-75`, `U-35`): `#importe` hasta `99 999 999,99 €` y `#importe_cargo` de 0 a ese máximo. Fuera de rango, el campo conserva lo tecleado, muestra el error y deshabilita `Guardar`. En `#importe`, 0 y vacío no son un error del campo: los recoge el aviso «Faltan datos» junto con lo demás que falte. `#importe_cargo` es obligatorio, porque vacío el servidor conservaría el importe anterior (`DC-15`). El servidor repite la comprobación y también nombra los que faltan. La pantalla no comprueba que un alta manual tenga alguna fecha: el servidor responde «Indica al menos una fecha de cargo.», el aviso la muestra y el diálogo sigue abierto con lo introducido (`F-75`). El propietario no se introduce: lo asigna el servidor a partir del usuario autenticado.

Antes de enviar, `guardarRecibo()` comprueba también que todas las fechas sean del mismo año (DC-14): en un recibo que se edita, el de su `fecha_inicial` guardada (`anioReciboGuardado`); en un alta, el de la primera fecha. Si alguna cae fuera, muestra un aviso con esas fechas y no envía nada. El servidor repite la comprobación, también para el modo automático, cuyas fechas la pantalla no calcula. Con el interruptor de sesión «Permitir declarar fechas fuera del año en curso» (`permitirFechasFueraDeAnio` de [useAjustesSesion](../composables/useAjustesSesion.md), DC-29) la pantalla no avisa y la petición lleva `permitirFueraDeAnio: true`; el servidor solo lo respeta si quien guarda es administrador.

## Qué se ve de un recibo inactivo (DC-99)

`cargoVisible()`, en `src/views/pages/visibilidadRecibos.js`, decide cargo a cargo en las cuatro tarjetas y en el [calendario](./Calendar.md):

| Cargo | Sin pulsar «Mostrar inactivos» | Con «Mostrar inactivos» |
|---|---|---|
| Activo | Se ve | Se ve |
| Inactivo pagado | Se ve | Se ve |
| Inactivo pendiente o rechazado, también atrasado | Oculto | Se ve |

- La etiqueta «Inactivo» acompaña al recibo inactivo y a cada uno de sus cargos: `activo` es del recibo (DC-118).
- «+» y «Generar nuevas fechas» cuentan todos los cargos, también los ocultos, para no ofrecer una fecha que ya existe.
- Las filas agrupadas guardan todos los cargos en `cargos` y los que se ven en `bills`. Ningún diálogo se construye con ellos: el del recibo no muestra ni envía sus fechas, así que los cargos ocultos no se pierden al guardar.
- **El interruptor de activo** solo se envía si se cambia (U-44). Si no se toca, la petición lleva delante un elemento vacío con `activo: null` y el recibo sigue como esté en el servidor, aunque otra persona lo haya cambiado con el diálogo abierto (F-97, [contrato](../routes/recibos.md#activo-del-recibo-f-97-dc-118)).
- **Los cargos que aún no están guardados** toman el valor del interruptor, en un alta y al añadir fechas (`conActivoDelInterruptor()`, U-37). El servidor solo usa el del primer elemento. En un alta automática la pantalla envía solo el interruptor, en un elemento sin fecha.
- **Número de cada tarjeta**, «Recibos con cargos inactivos» (`recibosConInactivos()`, U-43): recibos inactivos distintos entre los que carga la tarjeta, que son los del año elegido y, en el actual, los atrasados. Cuentan también los que solo tienen pagados. «Inactivos» reúne todos los años, así que los totales pueden no coincidir.
- **«Mostrar inactivos»** se habilita solo si alguna de las cuatro tarjetas tiene un cargo oculto (`hayOcultos()`, U-45). Con un único inactivo pagado el número lo cuenta y el botón queda deshabilitado, porque ya se ve.
- La exportación CSV incluye también los que no se ven.

Las reglas se prueban en `backend/test/visibilidadRecibos.test.mjs` y en pantalla, junto con la selección (U-42), en `e2e/tests/recibosHistoricoPagado.spec.mjs`.

## Selección y borrado (F-30, F-31)

Cada tabla de periodicidad mantiene **su propia** selección: `selectedAnualBills`, `selectedQuarterlyBills`, `selectedBimonthlyBills` y `selectedMonthlyBills`. La de trimestrales usa `selectedQuarterlyBills` desde F-30; antes compartía el estado de bimestrales, de modo que seleccionar en una tabla afectaba a la otra. El botón «Borrar» de la barra reúne las cuatro selecciones.

Lo que deja de verse en su tarjeta (al ocultar los inactivos, cambiar de año o recargar) deja de estar seleccionado (U-42). No se aplica a lo que oculta el buscador ni a otras páginas de la tabla: sigue seleccionado.

### Limpiar un recibo inactivo (F-89, DC-101)

En «Inactivos», los botones dependen de lo que tenga el recibo:

| Contenido | Sin interruptor | Administrador con el interruptor de DC-21 |
|---|---|---|
| Sin pagados | «Borrar recibo» | Igual |
| Pagados y sin pagar | «Limpiar cargos sin pagar» | Los dos |
| Solo pagados | Ninguno; lleva la etiqueta «Solo pagados» | «Borrar recibo» |

- **Ruta:** «Limpiar» y «Borrar recibo» sin pagados usan `BillService.limpiarSinPagar` con los cargos que contó la pregunta. Si han cambiado, el servidor no escribe nada, el diálogo se cierra y la lista se recarga. «Borrar recibo» con pagados usa el borrado de siempre.
- **Después de limpiar**, el recibo sigue en «Inactivos», porque es donde se reactiva, y en su año con la etiqueta «Inactivo» (DC-99).
- **Al reactivarlo**, un aviso dice si volverá a crearse cada año, según la respuesta del servidor (`replica`).
- **Las demás tarjetas y la selección múltiple** no limpian: el mensaje del servidor remite a «Inactivos».

### Qué se borra y qué se avisa (U-38, U-39)

Los textos y las comprobaciones están en `src/views/pages/borradoRecibos.js`, funciones puras probadas en `backend/test/borradoRecibos.test.mjs`.

| Papelera | Qué borra | Pregunta |
|---|---|---|
| De un cargo, incluida una fila de Anuales | Ese cargo | «…borrar el cargo del 10/11/26 del recibo «X»?» |
| De un recibo agrupado, o de «Inactivos» sin pagados | El recibo entero | «…borrar el recibo «X» (2025) con sus 3 cargos?» |

- **«Inactivos»** tiene una fila por recibo, con el año de su `fecha_inicial`, y no depende del selector de año. Antes de preguntar comprueba el recibo y, si no se puede borrar, dice por qué y no envía nada: alguien lo ha reactivado o, si no tiene pagados, hay un recibo de un año posterior.
- **Interruptor de DC-21:** si se van a perder cargos pagados, el diálogo lo avisa en rojo con su número y sus meses. Vale para «Inactivos», los recibos agrupados, un cargo pagado suelto y la selección múltiple.
- **Rechazados:** al limpiar o borrar desde «Inactivos», el diálogo los nombra en rojo, porque siguen debiéndose (DC-01).
- **Si la consulta previa falla**, se muestra el error y no se pregunta.
- **Anuales** usa el cargo (`fc_id`) como clave de fila, así que se marca solo el pulsado.
- **La selección se borra por años (U-41)**, del más reciente al más antiguo, esperando a cada uno; los de un mismo año, a la vez. El servidor no borra un recibo mientras exista el de un año posterior. Si el reciente no se puede borrar, el antiguo tampoco, y el aviso da los dos motivos.
- **Tras borrar se recarga todo**, también si falla. Un fallo en un borrado suelto deja el diálogo abierto; en uno múltiple se ve «Borrados 1 de 2» con el motivo.

El diálogo de confirmación muestra el **concepto** del recibo. Hasta F-31 usaba `bill.name`, un campo que no existe en los datos, así que el nombre salía vacío. Lo cubren la guarda estática `backend/test/plantillasRecibos.test.mjs` y el spec `e2e/tests/recibosBorrado.spec.mjs`, que abre el diálogo de un recibo real y cancela sin borrar nada.

U-22 amplía la cobertura del mismo spec: crea un `e2e_anual_…` y un `e2e_mensual_…`, activa la multiselección de las dos tarjetas, comprueba que las selecciones son independientes (`selectedAnualBills` frente a `selectedMonthlyBills`), que cancelar el borrado múltiple no envía ninguna petición y que confirmarlo borra los dos recibos. `e2e/tests/recibosTrimestrales.spec.mjs` crea siempre su `e2e_bimestral_…` de apoyo y filtra las tarjetas por el buscador. El guardado sin cambios y el paso a modo de fechas automático (F-45, DC-30) y la normalización a minúsculas (F-44) se cubren en `e2e/tests/guardadoYNormalizacion.spec.mjs`, que cuenta las peticiones con `page.route`.

## Carga, fallos y capitalización (U-27, U-29)

- **Fallos de carga (U-27).** `onMounted` y `reloadBills` avisan con un toast `severity: 'error'`, resumen `Error` y `getApiErrorMessage(error)` (DC-72). Un fallo de la carga inicial deja las cinco listas vacías; un fallo de la recarga de un cambio de año (`conservarExpansion` en falso) vacía las cuatro listas de periodicidad, así que nunca se ven filas del año anterior bajo la etiqueta del año nuevo. Las recargas que conservan la expansión (después de guardar o de generar fechas) no vacían nada y `inactiveBills` no se toca al cambiar de año.
- **Capitalización (U-29, DC-31).** `capitalizar(texto)` (`src/utils/texto.js`, la misma para todas las vistas) pone la inicial en mayúscula, salvo que al guardarla diera otro texto, como «ß» (U-32), **solo en la plantilla**: columna «Concepto» de Anuales, Trimestrales, Bimestrales, Mensuales e Inactivos y etiqueta del desplegable de cuentas, con el mismo criterio que `Accounts.vue`. Los datos no se mapean: el valor guardado, el filtro global, la exportación CSV y la comparación de DC-30 siguen viendo el concepto en minúsculas.
- **No hay subheader de grupo.** En Trimestrales, Bimestrales y Mensuales el concepto lo muestra solo la columna «Concepto», capitalizada con `capitalizar()`: `rowGroupMode="subheader"` y `groupField="concepto"` son atributos inertes, porque `groupField` no es un prop de PrimeVue 4 (el real es `groupRowsBy`) y falta una plantilla `#groupheader`, que PrimeVue exige para pintar la fila de grupo. Si alguien añade agrupación real, debe aplicar `capitalizar()` también al subheader.
- **Observaciones (fuera de este cambio).** El diálogo de borrado («¿Seguro que quieres borrar el recibo …?»), los campos `#concepto` de los formularios y la exportación CSV siguen mostrando el concepto guardado.
- **Cobertura.** `e2e/tests/recibosCargaYCapitalizacion.spec.mjs` intercepta `GET /api/recibos` con 500 en la carga inicial y solo en la petición del año anterior al cambiar de año, y comprueba la capitalización en la tarjeta Anuales, en Inactivos y en el desplegable de cuentas; las tres tarjetas agrupadas usan el mismo `capitalizar()` en la columna y no tienen aserción propia.

## Referencias

- [BillService](../services/BillService.md) - Servicio que gestiona la comunicación con la API de recibos
- [API de Recibos](../routes/recibos.md) - Endpoints del backend para la gestión de recibos
- [Utilidades de Base de Datos](../db/db_utilsBill.md) - Funciones de acceso a datos de recibos
- [Composable useZonaHoraria](../composables/useZonaHoraria.md) - Zona horaria de la aplicación
- [Composable useAjustesSesion](../composables/useAjustesSesion.md) - Opción de sesión para recibos pagados

## Comportamiento auxiliar de la pantalla

- toggleCardMenu construye las opciones Añadir, Actualizar, Multiselección y Exportar; en trimestrales, bimestrales y mensuales añade Expandir y Contraer.
- La plantilla monta un único `<Menu id="config_menu" ref="menuRef">` para las cuatro tarjetas (U-17); antes había uno por tarjeta con el mismo `id` y el mismo `ref`.
- showSelector alterna la columna de selección múltiple. Las tablas trimestral y bimestral mantienen selecciones independientes (F-30).
- agruparPorRecibo agrupa filas por ID, con todos los cargos en `cargos` y los que se ven en `bills`, y omite los recibos sin ninguno visible; groupedInactiveBills agrupa también por ID, con los datos del primer cargo inactivo, que son los que usa su lápiz.
- copiarExpansion y restaurarExpansion conservan las filas abiertas al recargar; el cambio de año las contrae.
- expandir, contraer, toggleExpandCollapseAll y checkGlobalExpandState controlan la expansión global y por tabla.
- toggleComment, saveComment y hideComment gestionan las ventanas emergentes de comentarios.
- exportCSV admite una periodicidad o all; el botón superior exporta todas a allBills.csv. Usa el importe del cargo si existe, BOM UTF-8, separador punto y coma y coma decimal. Desde F-19 construye el fichero con la utilidad común ([utils/csv](../utils/csv.md)): escape de `;`, comillas y saltos de línea, neutralización de fórmulas y `null`/`undefined` como campo vacío.
- El botón Actualizar fechas y el botón Cargar están comentados en la plantilla.
- El diálogo de borrado muestra el concepto guardado (F-31).
