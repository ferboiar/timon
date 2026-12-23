# Componente ImporteInput

Fuente: `src/components/ImporteInput.vue`. Revisión estática completa: 2026-12-23.

## Alcance

Envuelve `InputNumber` de PrimeVue (`4.3.7`) con `mode="currency" currency="EUR" locale="es-ES" fluid` para corregir el problema `U-34` (`#323`) según la decisión D1-2 refinada.

- **Alcance declarado:** escritorio (Edge/Chrome, eventos de teclado `keydown`/`keypress` y pegado `paste`). El comportamiento en teclado táctil móvil (donde algunos teclados solo emiten `beforeinput`/`input`) no está cubierto.

## Mecanismo de PrimeVue 4.3.7

Medido en Edge real vía CDP y en `node_modules/primevue/inputnumber/InputNumber.vue`:
- **Teclado (`onInputKeyPress`):** `isDecimalSign(char)` solo admite la coma `,` en `es-ES` (`.` y `,` únicamente en `fr*`). El punto `.` **no** se inserta como separador de miles al teclear: se descarta en silencio (`25.5` → `255`, `25.55` → `2555`, `1.0` → `10`).
- **Pegado (`onPaste`):** `parseValue(data)` elimina `_group` (`/[.]/g`, siempre construido con `{ useGrouping: true }` incluso si `:useGrouping="false"`).
- **Re-renderizado de `:defaultValue`:** si cambia una prop reactiva de `<InputNumber>` (como `:invalid`) mientras el usuario teclea antes del `blur`, `InputText` re-aplica `:defaultValue="formattedValue"` y sobrescribe el texto en edición. Por eso `ImporteInput` no pasa `:invalid` reactivo a `<InputNumber>` y sincroniza `aria-invalid="true"` y `p-invalid` directamente sobre el `<input>` interno.

## Comportamiento (D1-2 refinada)

1. **`NumpadDecimal` con `key === '.'`:** se traduce a `,` (tecla decimal inequívoca). Con `key === ','` conserva el comportamiento nativo.
2. **Punto del teclado principal y pegado:** no se transforman. Los patrones válidos de miles (`1.234,56`, `1.000`, `12.345`) conservan exactamente el comportamiento actual sin aviso.
3. **Aviso no silencioso:** si el punto va seguido de 1 o 2 dígitos al final del grupo (`25.5`, `25.50`, `1.0`, `.5`, patrón `/\.\d{1,2}(?:$|[^\d])/`), muestra un aviso inline (`role="status"`) y marca `aria-invalid="true"` / `p-invalid`, sin bloquear el botón Guardar ni convertir en silencio. El aviso no se oculta en el `blur` del propio campo para evitar desplazar los botones del pie del diálogo durante el clic.

## Props y eventos

| Prop | Tipo | Por defecto | Qué hace |
|---|---|---|---|
| `modelValue` | `Number` | `null` | Importe numérico en euros |
| `id` | `String` | `undefined` | `id` propagado al `<InputNumber>` interno |
| `disabled` | `Boolean` | `false` | Deshabilita la entrada |
| `autofocus` | `Boolean` | `false` | Foco inicial en el `<InputNumber>` |
| `invalid` | `Boolean` | `false` | Estado inválido externo (p. ej. rango de `U-33` en `Accounts.vue`), combinado con `avisoPunto` |
| `min` / `max` | `Number` | `null` | Límites opcionales de `InputNumber` (p. ej. `:min="0"` en `importe_periodico` de `Savings.vue`) |
| `pt` | `Object` | `undefined` | Pass-through propagado a `<InputNumber>` (p. ej. `aria-valuemin`/`aria-valuemax` en `Accounts.vue`) |

Emite `update:modelValue`, `input`, `focus` y `blur`.

## Dónde se usa

Las 10 instancias de moneda `es-ES` en vistas de producción:
- `Accounts.vue`: `#saldo_actual`
- `Savings.vue`: `#importe`, `#ahorrado`, `#importe_periodico`
- `Advances.vue`: `#importe_original`, `#pago_sugerido`, `#pago_importe`
- `ListBills.vue`: `#importe` (diálogos anual y agrupado), `#importe_cargo`

Excluidos (plantilla/demo, `U-08`/`U-03`): `Crud.vue` y `views/uikit/*`.

## Referencias

- [Componente Accounts](./Accounts.md), [Savings](./Savings.md), [Advances](./Advances.md), [ListBills](./ListBills.md)
- [Registro de hallazgos, U-34](../mantenimiento/registro-hallazgos_3de3.md)
