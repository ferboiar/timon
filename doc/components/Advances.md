# Componente Advances

Fuente: `src/views/pages/Advances.vue`. Revisión estática completa: 2026-10-23.

## Alcance

Gestiona anticipos y sus pagos: alta, edición, borrado individual y borrado múltiple desde la barra, generación o ampliación del plan, edición de pagos y borrado con tres alternativas. La tabla muestra «Importe» (el principal, `importe_original`) y «Pendiente» (el importe pendiente, calculado por el servidor); el formulario edita el importe (DC-38). El estado «completado» se deduce del importe pendiente y no se elige. Exporta anticipos, no sus pagos, a CSV.

## Estado y carga

`advances`, `selectedAdvances` y `advance` contienen la lista, la selección y el formulario. `pagos` relaciona cada ID de anticipo con sus pagos; `pago` es el formulario de pago. `originalImporte` e `isImporteModificado` detectan cambios de importe. `selectedPayment`, `isReplacingPayment`, `puedeRecalcular`, `dialogMessage` y `pagosPendientesCount` controlan el diálogo de borrado. `saldoRestante` se retiró por no usarse (F-17 ampliado).

Los diálogos son `advanceDialog`, `advancePagoDialog`, `deleteAdvanceDialog`, `deleteSelectedAdvancesDialog`, `deletePaymentDialog` y `confirmPaymentPlanDialog`. El borrado múltiple abre `deleteSelectedAdvancesDialog` desde el botón «Borrar» de la barra, que está deshabilitado mientras `selectedAdvances` esté vacía.

Al montar: `cargarZonaHoraria`, `fetchAdvances`, `fetchPeriodicidades`, `fetchAllPagos` y `fetchCuentas`, en ese orden. Las periodicidades proceden del servidor; la lista añade una opción vacía. Las fechas de anticipos y pagos se convierten con `fechaDeCalendario`; «Nuevo» usa `hoyEnZona` (DC-25). `updateAdvances` solo recarga los anticipos.

## Operaciones de anticipos

| Función | Comportamiento actual |
|---|---|
| `openNewAdvance()` | Inicializa el formulario con fecha de hoy y valores vacíos o cero |
| `editAdvance(adv)` | Copia el anticipo al formulario y guarda una copia (`advanceOriginal`, con `snapshotAdvance`) para detectar «guardar sin cambios» (DC-30) |
| `saveAdvance()` | Si se edita un anticipo y no se ha cambiado nada, avisa «No se ha cambiado nada.» y cierra sin enviar nada (DC-30). Si no, convierte las fechas del formulario a texto, convierte periodicidad vacía a NULL y llama a `AdvService.saveAdvance`; después recarga anticipos y pagos. El servidor guarda el concepto en minúsculas (DC-31) y la pantalla lo capitaliza al mostrarlo |
| `confirmDeleteAdvance(adv)` / `deleteAdvance()` | Preparan y ejecutan el borrado individual; si el anticipo no tiene ID válido, `confirmDeleteAdvance` registra el error en consola y termina con `return` sin abrir el diálogo (F-17 corregido) |
| `deleteSelectedAdvances()` | Borra en una sola petición los anticipos seleccionados con `AdvService.deleteAdvances`; el servidor elimina también sus pagos en la misma transacción. Limpia la selección, recarga anticipos y pagos, cierra el diálogo y avisa con «Éxito»; si falla avisa con «Error» y `getApiErrorMessage`, conserva las filas y deja el diálogo abierto para reintentar (F-39) |
| `confirmCreatePaymentPlan(id)` / `handleCreatePaymentPlan()` | Piden confirmación y llaman a `createPaymentPlan` |
| `createPaymentPlan(id)` | Exige anticipo existente y pago sugerido numérico mayor que cero, llama a `recalculatePaymentPlan` del servicio y recarga listas |

El botón Guardar exige concepto, cuenta, fecha inicial e importes válidos; pago sugerido y periodicidad deben acompañarse. Los tres importes (`#importe_original`, `#pago_sugerido` y `#pago_importe`) usan [ImporteInput](./ImporteInput.md) (`DC-93`, `U-34`), con los límites del servidor (`F-76`, `U-35`): los dos primeros van de 0 a `99 999 999,99 €` y el del pago, de `0,01 €` a ese máximo. `#importe_original` es obligatorio; `#pago_sugerido` puede quedar vacío si no hay periodicidad. Fuera de rango o mal formado, el campo conserva lo tecleado, muestra el error y deshabilita `Guardar`. El concepto admite 30 caracteres y las descripciones, 255, medidos como en el servidor y sin `maxlength`: si el texto se pasa, se avisa y no se puede guardar (`src/utils/texto.js`, U-31). Mientras guarda, el botón queda desactivado: un doble clic no lo duplica (`useEnvioUnico`, U-49), ni el del anticipo ni el del pago. Se admite `advance.descripcion` `null` (F-79) sin normalizar a `''` en `editAdvance`, manteniendo DC-30 y conservando `NULL` en base de datos mediante `COALESCE` cuando se edita otro campo. Las fechas se preparan en un payload nuevo sin mutar el modelo; un reintento tras un error envía un payload válido (F-16, PR #57). El servidor valida todos los campos y responde 400 con un mensaje breve que la pantalla muestra con `getApiErrorMessage` (F-69, F-76, DC-91, DC-97); un concepto de solo espacios o sin texto se rechaza también en el servidor.

## Operaciones de pagos

| Función | Comportamiento actual |
|---|---|
| `fetchPagos(id)` / `fetchAllPagos()` | Cargan uno o todos los conjuntos de pagos; la segunda usa Promise.all |
| `openNewPago(id)` | Propone el sugerido, la cuenta origen como destino y la fecha siguiente según la periodicidad del anticipo (F-40; un mes si no la tiene), anclada en el día de `fecha_inicio` (F-46); sin pagos, desde hoy |
| `editPago(p)` | Copia los datos, normaliza la fecha y guarda el importe original y si el pago estaba pagado o cancelado |
| `savePago()` | Para nuevos pagos limita el importe, con un aviso, al importe pendiente no cubierto por los pagos pendientes y no crea el pago si ya lo cubren; suma y compara en céntimos enteros (`aCentimos`, DC-94, F-81); al editar envía directamente el formulario y muestra el resumen del plan (`mostrarResumenPlan`); si es una sustitución llama a `AdvService.replacePago`, una sola petición atómica (F-27, DC-39) |
| `mostrarResumenPlan(plan, anticipo)` | Retira la advertencia anterior y, si hay algo que contar, muestra el texto de `resumirPlanPago` (`src/views/pages/resumenPlanPago.js`) |
| `deletePago(p)` | Prepara el diálogo, excluye el pago elegido de los pendientes y calcula el aviso de importe no planificado |
| `confirmDeletePago()` | Borra con `handlePaymentDeletion(id)` sin reparto |
| `recalculatePayments()` | Borra con `handlePaymentDeletion(id, true)` y muestra los contadores de cuotas ajustadas y nuevas; usa `getApiErrorMessage` en su error |
| `addNewPayment()` | Prepara un pago sustituto pendiente, de igual importe y con la fecha siguiente según la periodicidad del anticipo (F-40), anclada en `fecha_inicio` y calculada desde el último pago restante; sin restantes, desde hoy |

`isPagoFormValid` comprueba fecha, tipo e importe mayor que 0 (`faltaImportePago`); Guardar exige además cuenta destino. Un pago nuevo toma el pago sugerido: si el anticipo no lo tiene, el diálogo se abre con Guardar deshabilitado y el motivo a la vista. El botón Recalcular pagos solo se deshabilita si faltan sugerido positivo o periodicidad.

La sustitución excluye el pago antiguo del cálculo de pendientes y llama a `AdvService.replacePago`: el servidor crea el pago nuevo y borra el antiguo en una sola transacción (F-25, F-27, DC-39). Los borrados usan `DELETE …/pagos/:id?redistribuir=…` a través de `AdvService.handlePaymentDeletion`. Al editar no se aplica el límite del importe pendiente que se aplica a las altas. Si el importe supera lo que queda por pagar, el servidor responde 400 con el máximo (F-82, DC-98). El desplegable de estado no permite cancelar un pago que estaba pagado.

### Avisos del plan al editar un pago (F-82, U-36, DC-98)

**Antes de guardar**, el diálogo muestra como mucho un aviso (`avisoPrevioPago`), y solo si el servidor va a conciliar el plan:

- El pago pasa a cancelado: cancelar lo aplaza, no perdona deuda; su importe pasará a otras cuotas o a una nueva.
- El pago deja de estar cancelado: su importe vuelve a contar y pueden bajar o eliminarse otras cuotas pendientes.
- Cambia el importe de un pago pendiente o pagado: el plan se ajustará y pueden cambiar, crearse o eliminarse pagos pendientes.

Un pago que sigue cancelado no avisa, aunque cambie su importe.

**Después de guardar**, además de «Pago actualizado», un aviso resume el `plan` de la respuesta. Empieza por el concepto y cuenta las cuotas creadas, eliminadas o ajustadas: con su importe y mes si es una, con el número y el rango de meses si son varias. Por ejemplo, «Se han ajustado 9 cuotas (de dic-26 a ago-27).». Añade la fecha fin prevista solo si cambia.

- **Informativo**, 10 segundos, si el plan queda cuadrado.
- **Advertencia** sin caducidad, abajo a la derecha, si queda importe sin planificar o los pagos superan el del anticipo. Usa el grupo de toast `plan-anticipo`, propio de esta vista: se retira al cerrarla a mano, al guardar otra edición de un pago o al salir de Anticipos.
- **Nada**, si `plan` es `null`, falta o no trae cambios.

Si el servidor rechaza la edición con 400, se muestra su mensaje y el diálogo sigue abierto.

## Tabla, expansión y exportación

`expandedRows`, `expandedCount`, `isExpanded` y `advancesWithPayments` controlan la expansión. `onRowExpand` carga los pagos del anticipo; `onRowCollapse` actualiza el estado; `toggleExpandCollapseAll` alterna el conjunto completo.

U-11: `showInactive` alterna entre ver solo los anticipos con `estado = 'activo'` (`visibleAdvances`) y verlos todos; `hasInactiveAdvances` deshabilita el botón cuando no hay pausados, cancelados ni completados; un `watch` sobre `visibleAdvances` retira de `selectedAdvances` las filas que dejan de verse. U-12: la ayuda de la vista es un tooltip (`QuestionCircle`) junto al título. DC-30: `editAdvance` guarda `advanceOriginal` y `saveAdvance` avisa «No se ha cambiado nada.» si no hay cambios.

Un importe sin valor sale vacío (U-47). `exportCSV` genera `anticipos.csv` con la utilidad común ([utils/csv](../utils/csv.md)): BOM UTF-8, separador `;`, coma decimal, escape RFC 4180 (entrecomilla solo lo que lo necesita, antes entrecomillaba todos los campos) y neutralización de fórmulas (F-19). No incluye filas de pagos.

## Privacidad del anticipo (DC-75, F-49)

El diálogo de anticipo muestra el control [PrivacidadToggle](./PrivacidadToggle.md) después de la fila
de periodicidad y estado. Solo lo ven el propietario del anticipo y un administrador; un `user` con un
anticipo ajeno y un `reader` no lo ven ([usePrivacidad](../composables/usePrivacidad.md)). Cuando no se
renderiza, `es_privado` no viaja en el payload y el servidor conserva el valor; `propietario_id` no se
envía nunca. El servidor responde 403 `PRIVACIDAD_NO_PERMITIDA` si un no propietario intenta cambiarla.
El indicador es un `pi-lock` delante del concepto, con un tooltip que recuerda que el resto de usuarios,
salvo los administradores, deja de verlo en su lista. Los pagos heredan la visibilidad del anticipo.

## Vocabulario de interfaz (DC-72)

Los pies de diálogo usan «Cancelar»/«Guardar» y «No»/«Sí», el título de confirmación es «Confirmar» y los avisos resumen con «Éxito», «Aviso» o «Error». Las etiquetas de importes no cambian: «Importe» y «Pendiente» en la tabla (DC-38) y «Pago sugerido» en el formulario.

## Fallos y límites documentados, no corregidos aquí

- F-14 / DC-38: el importe pendiente se deriva y es coherente; al cambiar el importe de un pago, o cancelarlo, el servidor concilia el plan (DC-98); la pantalla avisa antes de guardar y resume después lo que ha cambiado (F-82, U-36); del paso c siguen pendientes el modo automático o manual por anticipo y la vista previa. No se debe prometer conciliación automática del plan pendiente.
- F-16: las fechas del formulario se mutan antes de confirmar el éxito, y un reintento tras fallo puede fallar por tipo.
- F-27 (resuelto en el servidor, DC-39): las operaciones compuestas del backend son transaccionales y la sustitución es una sola petición.
- F-28: los avisos de guardar y borrar anticipos y pagos, generar el plan y recalcular muestran el mensaje del servidor con `getApiErrorMessage` (DC-39); el resto siguen usando `error.message`.
- F-40 (corregido): la propuesta manual de fechas usa `mesesDePeriodicidad` (`src/utils/fechasAnticipos.js`), con la tabla del servidor (mensual 1, bimestral 2, trimestral 3, anual 12 y 1 si la periodicidad está vacía). Con un valor no previsto, `openNewPago` avisa con un toast «Error» y no abre el diálogo; en `addNewPayment` avisa el `catch` existente y el diálogo de borrado sigue abierto. `getMonthsFromPeriodicidad` del servidor no está exportada y no se ha tocado.
- F-46 (DC-41, incorporado en el PR #55): las propuestas de fecha de un pago nuevo y de la sustitución usan sumarMesAnclado (`src/utils/fechasAnticipos.js`) con el día de `fecha_inicio` del anticipo, así que el 31 no desborda al mes siguiente; el plan automático del servidor usa la misma secuencia anclada. La cadencia sale de la periodicidad del anticipo (F-40) y `e2e/tests/anticiposFechaPropuesta.spec.mjs` lo comprueba en pantalla.

Las trazas `savePago` y `recalculatePayments` se escriben en consola; no acreditan atomicidad. Ver [acceso a datos](../db/db_utilsAdv.md), [AdvService](../services/AdvService.md), [AccService](../services/AccService.md) y [zona horaria](../composables/useZonaHoraria.md).

## F-16: payloads de fechas

`saveAdvance` y `savePago` preparan un payload nuevo con las fechas convertidas mediante `fechaIsoDeCalendario`; no mutan `advance.value` ni `pago.value` antes de que el servidor confirme el guardado. En una alta de pago, el importe ajustado se calcula en el payload, no en el formulario. Tras un error, el formulario conserva su estado y el reintento envía un payload válido.
