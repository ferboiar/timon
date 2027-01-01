# Componente Accounts

Este documento proporciona documentación detallada sobre el componente `Accounts.vue`, encargado de gestionar las cuentas financieras en la aplicación Timon.

## Descripción General

El componente `Accounts` permite la administración completa de cuentas bancarias y otros tipos de cuentas financieras. Proporciona funcionalidad para:
- Crear, editar y eliminar cuentas
- Visualizar la lista completa de cuentas
- Gestionar diferentes tipos de cuentas (corriente, ahorro, etc.)
- Exportar datos de cuentas

## Datos y Propiedades

### Estados Principales

| Propiedad | Tipo | Descripción |
|-----------|------|-------------|
| `accounts` | `ref([])` | Lista de cuentas recuperadas de la base de datos |
| `selectedAccounts` | `ref([])` | Cuentas seleccionadas en la tabla para operaciones en lote |
| `account` | `ref({})` | Objeto que almacena los datos de la cuenta en edición |
| `tipos` | `ref([])` | Lista de tipos de cuentas permitidos en el sistema |

### Estados de Diálogos

| Propiedad | Tipo | Descripción |
|-----------|------|-------------|
| `accountDialog` | `ref(false)` | Controla la visibilidad del diálogo de edición de cuentas |
| `deleteAccountDialog` | `ref(false)` | Controla la visibilidad del diálogo de confirmación para eliminar una cuenta |
| `deleteSelectedAccountsDialog` | `ref(false)` | Controla la visibilidad del diálogo de confirmación para eliminar múltiples cuentas |

### Propiedades Computadas

| Propiedad | Descripción |
|-----------|-------------|
| `isFormValid` | Valida si el formulario de cuenta tiene todos los campos requeridos completados |

## Funciones Principales

### Gestión de Cuentas

| Función | Descripción |
|---------|-------------|
| `fetchAccounts()` | Recupera la lista de cuentas desde el servidor |
| `fetchTipos()` | Obtiene los tipos de cuentas permitidos en el sistema |
| `openNewAccount()` | Inicializa un nuevo objeto cuenta y abre el diálogo de creación |
| `editAccount(acc)` | Carga los datos de una cuenta existente para su edición y guarda una copia (`accountOriginal`, con `snapshotAccount`) para detectar «guardar sin cambios» (DC-30) |
| `saveAccount()` | Si se edita una cuenta y no se ha cambiado nada, avisa «No se ha cambiado nada.» y cierra sin enviar nada (DC-30). Si no, guarda una cuenta nueva o actualiza una existente. Envía el IBAN vacío como NULL sin modificar el formulario (F-06). El servidor guarda el nombre en minúsculas (DC-31) y la pantalla lo capitaliza al mostrarlo |
| `deleteAccount()` | Elimina una cuenta seleccionada |
| `deleteSelectedAccounts()` | Elimina todas las cuentas seleccionadas en la tabla |

### Utilidades

| Función | Descripción |
|---------|-------------|
| `updateAccounts()` | Actualiza la lista de cuentas y muestra un mensaje de confirmación |
| `hideDialog()` | Cierra cualquier diálogo abierto |
| `guardarCuenta()` | `saveAccount()` con envío único. Mientras guarda, el botón queda desactivado: un doble clic no lo duplica (`useEnvioUnico`, U-49) |
| `exportCSV()` | Exporta las cuentas a `accounts.csv` con la utilidad común ([utils/csv](../utils/csv.md)): BOM, separador `;`, escape y neutralización de fórmulas (F-19). El IBAN se escribe con `ibanSeguro` como fórmula de texto (`="…"`) para que Excel no lo convierta a notación científica ni pierda ceros iniciales, y queda vacío si la cuenta no tiene IBAN; como el campo contiene comillas, en el fichero aparece entrecomillado (`"=""…"""`) |

## Saldo de la cuenta

`saldo_actual` se introduce y se edita a mano en el diálogo de la cuenta. Ninguna operación lo recalcula a partir de recibos, anticipos, ahorros o movimientos: la conciliación automática depende del modelo común de movimientos (R-02) y no está implementada ni prometida (F-21, DC-43).

### Formato y etiqueta (DC-72)

La columna de la tabla y la etiqueta del diálogo se llaman igual, «Saldo actual». El importe se pinta con `Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })` y con `?? 0`, porque `saldo_actual` es `decimal(12,2) DEFAULT '0.00'` **y admite nulos**: un valor nulo se muestra como `0,00 €` y nunca como `NaN €`. La exportación no cambia: el CSV sigue escribiendo el saldo como número con coma decimal y conserva su cabecera `Saldo Actual`.

## Ciclo de Vida

En el evento `onMounted`, el componente:
1. Carga la lista de cuentas mediante `fetchAccounts()`
2. Obtiene los tipos de cuentas disponibles mediante `fetchTipos()`

## Estructura del Template

El template está estructurado en varias secciones:

1. **Barra de herramientas superior**: Con botones para crear, eliminar y actualizar cuentas
2. **Tabla principal de cuentas**: Muestra las cuentas con sus datos principales
3. **Diálogos**:
   - Diálogo de edición de cuentas
   - Diálogo de confirmación para eliminar una cuenta
   - Diálogo de confirmación para eliminar múltiples cuentas

## Validaciones

El componente implementa las siguientes validaciones:
- El nombre de la cuenta es obligatorio
- El tipo de cuenta es obligatorio
- El saldo actual (`DECIMAL(12,2)`) usa [ImporteInput](./ImporteInput.md) (`DC-93`, `U-34`, `U-33`), admite negativos y valida al confirmar (sin clamp ni parpadeo al teclear) el rango simétrico `±9 999 999 999,99 €` (`IMPORTE_MAXIMO_CUENTA = 9999999999.99`): muestra error en `<small role="alert">`, marca `aria-invalid="true"` + `aria-describedby` y deshabilita `Guardar` en `isFormValid` (confirmando también en `saveAccount()`); `backend/test/validacionCuentas.test.mjs` comprueba la paridad estática con `backend/src/utils/validacionCuentas.mjs`
- El nombre admite 50 caracteres y el IBAN, 34; la descripción, 65 535 bytes, el límite de la columna y del servidor. Los campos no llevan `maxlength`: si el texto se pasa, se avisa y no se puede guardar (`src/utils/texto.js`, U-31)
- En el CSV, un saldo sin valor sale vacío (U-47)
- El IBAN es opcional: si se deja vacío se envía NULL, así que puede haber varias cuentas sin IBAN; un IBAN repetido lo rechaza el servidor
- Los avisos de error muestran el mensaje que envía el servidor (`getApiErrorMessage`, ver [apiError](../utils/apiError.md)) y no el texto genérico de axios

## Dependencias

El componente depende del servicio `AccService` para realizar todas las operaciones CRUD relacionadas con las cuentas bancarias.
