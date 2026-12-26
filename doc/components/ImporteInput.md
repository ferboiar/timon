# Componente ImporteInput

Fuente: `src/components/ImporteInput.vue` y `src/utils/importeFormato.js`. Revisión estática completa: 2026-12-23.

## Alcance

Sustituye a `InputNumber` de PrimeVue por `<InputText type="text" inputmode="decimal">` con interpretación pura al confirmar (`DC-93`, `U-34`, `U-33`, `U-35`).

- Una guarda estática (`backend/test/importeFormato.test.mjs`) impide usar `<InputNumber mode="currency">` fuera de las páginas de plantilla excluidas (`Crud.vue`, `views/uikit/TableDoc.vue`).
- **Nota sobre pegado en pruebas E2E:** en HTTP no seguro (`navigator.clipboard` no disponible) el pegado real del portapapeles no es verificable desde Playwright; en la suite E2E se cubre la entrada sin eventos de teclado mediante `page.keyboard.insertText()` (`beforeinput` + `input`).

## Gramática (`src/utils/importeFormato.js`, D6)

- Vacío o solo espacios → `null`; signo `-` solo al inicio; acepta espacio/`€` al final para permitir reedición.
- Enteros sin miles (`25`), con coma decimal opcional de 1 o 2 dígitos (`25,5`, `25,50`, `0,5`), coma final (`25,`), punto final (`25.` → `25`), coma inicial (`,5` → `0,50`) y grupos de miles exactos de 3 cifras cuyo primer grupo no empieza por `0` (`1.000`, `12.345`, `1.234,56`; rechaza `0.500`, `00.500`, `01.000`).
- Rechaza sin conversión ni recorte silencioso:
  - Punto decimal seguido de 1 o 2 dígitos (`25.5`, `25.50`, `1.0`, `.5`) → mensaje específico (`punto_decimal`).
  - Más de 2 decimales (`25,555`) → mensaje específico (`mas_de_dos_decimales`).
  - Formatos mixtos (`1,234.56`, `1.23.45`, `1,2,3`) o texto no numérico (`formato`).
- `formatearImporte()` usa `Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always', minimumFractionDigits: 2, maximumFractionDigits: 2 })` para garantizar el punto de miles también en 4 dígitos (`1.234,56 €`).

## Comportamiento (`D1-A`, `D-A`, `D-B`, `D-L`, `D-N`)

1. **Al enfocar (`D1-A`):** si el campo no tiene error, pasa a formato editable sin `€` ni puntos de miles (`1234,56`) y selecciona el texto; si está inválido conserva exactamente lo tecleado.
2. **Al teclear (`D-N`, `O1`):** `NumpadDecimal` con `key === '.'` se traduce a `,` mediante `preventDefault()`, `setRangeText(',')` y evento `input` nativo. Antes de la primera confirmación no se muestran errores en vivo; si el texto es válido se emite `update:modelValue` solo cuando cambia el número (preserva `DC-30` con cadenas `DECIMAL` de la API).
3. **Al confirmar (`blur`, `Enter` o `confirmar()`):** valida gramática y límites `[min, max]` sin recortar ni clampar (`D-L`). Si es válido formatea a `1.234,56 €`; si es inválido conserva el texto, muestra el error en `<small role="alert">` con altura reservada (`min-h-5`, `0 px` de desplazamiento), marca `aria-invalid="true"` + `aria-describedby` y emite `update:invalid(true)` para bloquear `Guardar` (`D-B`). Una vez mostrado un error, cada `input` revalida para limpiarlo en el acto cuando el texto vuelve a ser válido. Al desmontarse (`onBeforeUnmount`), si había error visible emite `update:invalid(false)` como defensa.

## Props y eventos

| Prop / Método | Tipo | Por defecto | Qué hace |
|---|---|---|---|
| `modelValue` | `Number \| String` | `null` | Importe numérico en euros (tolera cadenas `DECIMAL` de la API) |
| `id` | `String` | `undefined` | `id` asignado directamente al `<InputText>` (`<label for>` nativo, `D4-A`) |
| `disabled` | `Boolean` | `false` | Deshabilita la entrada |
| `autofocus` | `Boolean` | `false` | Foco inicial en el `<InputText>` |
| `invalid` | `Boolean` | `false` | Estado inválido externo |
| `min` / `max` | `Number` | `null` | Límites que validan sin clampar (`D-L`) |
| `mensajeRango` / `mensajeMinimo` | `String` | `null` | Mensajes personalizados de rango o mínimo `0` |
| `confirmar()` *(expuesto)* | `() => boolean` | — | Valida y confirma el campo desde el guardado de la vista |

Emite `update:modelValue`, `update:invalid`, `input`, `focus` y `blur`.

## Dónde se usa

Las 10 instancias en vistas de producción:
- [Accounts.vue](./Accounts.md): `#saldo_actual` (`±9 999 999 999,99 €`)
- [Savings.vue](./Savings.md): `#importe`, `#ahorrado` (`±99 999 999,99 €`), `#importe_periodico` (`[0, 99 999 999,99 €]`)
- [Advances.vue](./Advances.md): `#importe_original`, `#pago_sugerido` (`[0, 99 999 999,99 €]`), `#pago_importe` (`[0,01, 99 999 999,99 €]`)
- [ListBills.vue](./ListBills.md): `#importe` (diálogos anual y agrupado) e `#importe_cargo` (`[0, 99 999 999,99 €]`; la vista exige que `#importe` sea mayor que 0)

El componente da por válido el vacío. Si el campo es obligatorio, lo comprueba la vista.

Excluidos (plantilla/demo, `U-08`/`U-03`): `Crud.vue` y `views/uikit/*`.

## Referencias

- [Decisión DC-93](../mantenimiento/registro-hallazgos_1de3.md) · [Registro U-34, U-33, U-35](../mantenimiento/registro-hallazgos_3de3.md)
