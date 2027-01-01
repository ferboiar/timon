# Componente Savings

Fuente: `src/views/pages/Savings.vue`. Revisión estática completa: 2026-10-23.

## Alcance real

Gestiona ahorros y movimientos individuales: crear, editar, borrar, expandir movimientos y exportarlos. Muestra concepto, descripción, ahorrado, fecha objetivo, periodicidad y ahorro sugerido. No calcula porcentaje de progreso ni genera una planificación automática de aportaciones.

## Estado

`savings`, `selectedSavings` y `saving` contienen la lista, selección y formulario. `movimientos` relaciona IDs de ahorro con sus movimientos; `movimiento` contiene el formulario individual. Los diálogos son `savingDialog`, `deleteSavingDialog`, `deleteSelectedSavingsDialog` y `savingMovimientoDialog`.

`isFormValid` exige concepto no vacío e importes válidos; el concepto admite 30 caracteres y las descripciones, 255, medidos como en el servidor. Los campos no llevan `maxlength`: si el texto se pasa, se avisa y no se puede guardar (`src/utils/texto.js`, `U-31`). Mientras guarda, el botón queda desactivado: un doble clic no lo duplica (`useEnvioUnico`, U-49). Los tres importes (`#importe`, `#ahorrado` e `#importe_periodico`) usan [ImporteInput](./ImporteInput.md) (`DC-93`, `U-34`, `U-35`) con límite simétrico `±99 999 999,99 €` (`IMPORTE_MAXIMO_AHORRO = 99999999.99`, verificado con paridad estática en `backend/test/validacionAhorros.test.mjs` frente a `validacionAhorros.mjs`) sin clamp silencioso; `#importe_periodico` fija además `:min="0"` (error visible y `Guardar` deshabilitado si es negativo, `D-U30`, y el servidor rechaza con `400` «El ahorro sugerido no puede ser negativo.», `U-30`), mientras `ahorrado` y los movimientos siguen admitiendo negativos. `isMovimientoFormValid` exige fecha, tipo e importe válido. Las descripciones de ambos formularios están limitadas a 255 caracteres en pantalla (`saving.descripcion?.length > 255` tolera `null` sin normalizar a `''` en `editSaving`, conservando `NULL` en BD mediante `COALESCE` al editar otros campos, `F-67`). `savingHasMovimientos` impide editar Ahorrado cuando el ahorro tiene movimientos precargados; el backend vuelve a comprobar la restricción (DC-10).

## Carga y operaciones

Al montar se ejecutan `fetchSavings`, `fetchPeriodicidades` y `fetchAllMovimientos`, secuencialmente. `fetchSavings` capitaliza el concepto y convierte fecha_objetivo a Date. La capitalización es solo de pantalla, pero `editSaving` reenvía el concepto capitalizado al guardar y el servidor lo guarda en minúsculas (F-44, DC-31). `fetchAllMovimientos` usa Promise.all; `fetchMovimientos(id)` carga un ahorro y se utiliza al expandirlo.

| Función | Comportamiento actual |
|---|---|
| `openNewSaving()` / `editSaving(sav)` | Preparan el formulario; el alta propone activo=1. `editSaving` guarda una copia (`savingOriginal`, calculada con `snapshotSaving`) para detectar «guardar sin cambios» (DC-30) |
| `saveSaving()` | Si se edita un ahorro y no se ha cambiado nada, avisa «No se ha cambiado nada.» y cierra sin enviar nada (DC-30). Si no, convierte fecha_objetivo del propio formulario a texto; periodicidad vacía pasa a NULL; guarda, recarga ahorros y cierra |
| `confirmDeleteSaving` / `deleteSaving()` | Piden confirmación y borran el ahorro; tras borrar recargan la lista y cierran el diálogo, sin acceder a `getCurrentInstance().refs` (F-07). Los errores de borrado muestran el mensaje del servidor con `getApiErrorMessage` (F-10) |
| `confirmDeleteSelectedSavings` / `deleteSelectedSavings()` | Confirman y envían IDs en lote |
| `updateSavings()` | Recarga solo la lista de ahorros, no todos sus movimientos |
| `openNewMovimiento(id)` / `editMovimiento(mov)` | Preparan el movimiento nuevo o copiado |
| `saveMovimiento()` | Si se edita un movimiento y no se ha cambiado nada, avisa «No se ha cambiado nada.» y cierra sin enviar nada (DC-30). Si no, normaliza la fecha, guarda el movimiento y lanza recargas de ahorros y movimientos. Mientras guarda, `guardandoMovimiento` desactiva el botón «Guardar», así que un doble clic o mantener pulsado Enter no lo duplican; se reactiva también tras un error (F-104) |
| `deleteMovimiento(mov)` | Borra sin diálogo de confirmación y lanza recargas |

## Aportaciones periódicas o sin patrón

La periodicidad y el importe sugerido son campos descriptivos: no disparan movimientos automáticos. El selector obtiene opciones del servidor y añade una vacía; esta se guarda como NULL. Ya se pueden registrar manualmente movimientos con fechas e importes arbitrarios, positivos o negativos, sin elegir una periodicidad. Las etiquetas regular/extraordinario son seleccionadas por el usuario, no comprobadas contra un calendario. El importe asociado a la periodicidad se llama «Ahorro sugerido» en la tabla, en el formulario y en el CSV (DC-72); antes el formulario decía «Importe periódico».

El requisito del usuario permite ahorros diarios, semanales, otras cadencias o puntuales. El código no los trata como recibos: las opciones explícitas disponibles dependen del esquema que consulta getPeriodicidades (F-37). No deben inferirse reglas de negocio de los registros de prueba.

## Expansión, inactivos y CSV

`expandedRows`, `expandedCount`, `isExpanded` y `savingsWithMovements` controlan la expansión; `onRowExpand`, `onRowCollapse` y `toggleExpandCollapseAll` la actualizan.

`toggleShowInactive` alterna `showInactive`; `visibleSavings` (computed) muestra solo los ahorros con `activo = 1` salvo que `showInactive` sea verdadero, y la tabla se enlaza a `visibleSavings` (F-08). `hasInactiveSavings` habilita el botón solo cuando hay algún ahorro inactivo. El diálogo de edición incluye el interruptor «Ahorro activo / inactivo», que guarda `activo` como 1 o 0. Un `watch` sobre `visibleSavings` quita de `selectedSavings` las filas que dejan de verse (inactivos ocultos o ahorro recién desactivado), para que «Borrar» no actúe sobre ellas.

Un importe sin valor sale vacío (`U-47`). `exportCSV` genera `savings.csv` con la utilidad común ([utils/csv](../utils/csv.md)): UTF-8 con BOM, separador `;`, coma decimal, escape de `;`, comillas y saltos de línea, y neutralización de fórmulas (F-19). Produce una fila por movimiento, repitiendo los datos del ahorro, o una fila de seis campos si no hay movimientos.

## Privacidad del ahorro (DC-75, F-49)

El diálogo de ahorro muestra el control [PrivacidadToggle](./PrivacidadToggle.md) en la fila siguiente
a «Ahorro activo». Solo lo ven el propietario del ahorro y un administrador; un `user` con un ahorro
ajeno y un `reader` no lo ven ([usePrivacidad](../composables/usePrivacidad.md)). Cuando no se
renderiza, `es_privado` no viaja en el payload y el servidor conserva el valor; `propietario_id` no se
envía nunca. `snapshotSaving` incluye `es_privado`, así que activar solo la privacidad cuenta como
cambio (DC-30). El servidor responde 403 `PRIVACIDAD_NO_PERMITIDA` si un no propietario intenta
cambiarla. El indicador es un `pi-lock` delante del concepto, con un tooltip que recuerda que el resto
de usuarios, salvo los administradores, deja de verlo en su lista. Los movimientos heredan la
visibilidad del ahorro.

## Limitaciones pendientes

- F-07 y F-08 corregidos el 2026-10-29 (PR #41).
- U-09 y U-10 resueltos el 2026-10-30: el diálogo de movimientos aplica DC-30 y el modelo de inactivos quedó acordado en DC-34 (Ahorros ya lo cumplía). U-12: la ayuda de la vista se muestra como tooltip de un `QuestionCircle` junto al título.
- F-16: corregido en el PR #57; `saveSaving` y `saveMovimiento` preparan un payload nuevo sin mutar el modelo y el reintento tras un error envía fechas válidas. Detalle en «F-16: payloads de fechas».
- F-28: corregido en los PR #61 y #69; los avisos muestran el mensaje del servidor mediante `getApiErrorMessage` y los servicios de F-48 usan `mensajeDeErrorApi`.
- F-10: `ahorros_movimientos` tiene ON DELETE CASCADE en 0001 (comprobado en la migración): borrar un ahorro con movimientos también borra sus movimientos y no falla por FK. La traducción de ER_ROW_IS_REFERENCED_2 a «No se puede eliminar el ahorro porque tiene registros asociados» (409) es defensiva, por si una tabla futura referencia `ahorros` sin cascada; no se ha provocado.

Ver [SavService](../services/SavService.md), [acceso a datos](../db/db_utilsSav.md) y [registro de hallazgos](../mantenimiento/registro-hallazgos.md).

## F-16: payloads de fechas

`saveSaving` y `saveMovimiento` preparan un payload nuevo con la fecha convertida mediante `fechaIsoDeCalendario`; no mutan `saving.value` ni `movimiento.value` antes de que el servidor confirme el guardado. Tras un error, el formulario conserva su estado y el reintento envía un payload válido.
