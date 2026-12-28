# BillService

## Descripción General

El servicio `BillService` actúa como intermediario entre la interfaz de usuario (componentes Vue) y el backend de la aplicación para todo lo relacionado con recibos y sus fechas de cargo. Este servicio encapsula las llamadas API necesarias para gestionar el ciclo de vida completo de los recibos.

## Métodos Principales

### Gestión de Recibos

| Método | Descripción | Endpoint |
|--------|-------------|----------|
| `getBills()` | Obtiene todos los recibos disponibles | `GET /api/recibos` |
| `saveBill(bill)` | Crea o actualiza un recibo; el servidor guarda el concepto en minúsculas (DC-31). Si responde con un error, como el 409 de un pagado fuera de su mes (DC-100), lanza uno con su mensaje | `POST /api/recibos` |
| `deleteBill(id, fecha, periodicidad, permitirPagados = false)` | Elimina un recibo o una fecha de cargo específica. Con `permitirPagados` envía `permitirPagados=1`, que el servidor solo acepta de un administrador (DC-21). Si el servidor responde 409 (cargos pagados o recibo con sucesor) o 404 (el cargo ya no existe, F-87), lanza un error con el mensaje del servidor | `DELETE /api/recibos/:id` |
| `limpiarSinPagar(id, cargos)` | Borra los cargos sin pagar de un recibo inactivo y conserva los pagados (F-89, DC-101). `cargos` son todos los del recibo, con `id`, `estado` y `fecha` | `POST /api/recibos/:id/limpiar-sin-pagar` |
| `generateBillDates(id)` | Añade a un recibo las fechas generables que le faltan (botón «Generar nuevas fechas», DC-22) | `POST /api/recibos/:id/generar-fechas` |

### Filtrado de Recibos

| Método | Descripción | Endpoint |
|--------|-------------|----------|
| `getBillsByPeriodicity(periodicity, year)` | Obtiene recibos filtrados por periodicidad y, si se indica, por el año de sus fechas de cargo | `GET /api/recibos?periodicidad=:periodicity&año=:year` |
| `getOverdueBills(periodicity, year)` | Obtiene los cargos pendientes y rechazados de años anteriores al indicado (atrasados); un rechazado sigue debiéndose (DC-01) | `GET /api/recibos?periodicidad=:periodicity&estado=pendiente,rechazado&fecha=1900-01-01a:año-1-12-31` |
| `getBillsByYear(year)` | Obtiene recibos filtrados por año | `GET /api/recibos?año=:year` |
| `getInactiveBills()` | Obtiene recibos inactivos | `GET /api/recibos?activo=0` |

## Características Principales

- Gestión completa de recibos y sus fechas de cargo
- Soporte para filtrado avanzado por diversos criterios
- Manejo detallado de errores con mensajes descriptivos en consola
- Operaciones asíncronas utilizando Promises/async-await
- Usa `apiClient`: el interceptor añade el token y centraliza el cierre de sesión ante un 401 (S-07)

## Uso Común

### Ejemplo de obtención de recibos

```javascript
import { BillService } from '@/service/BillService';

// Obtener todos los recibos
const bills = await BillService.getBills();

// Obtener recibos mensuales
const monthlyBills = await BillService.getBillsByPeriodicity('mensual');

// Obtener recibos de un año específico
const bills2024 = await BillService.getBillsByYear(2024);
```

### Ejemplo de creación de un recibo

```javascript
import { BillService } from '@/service/BillService';

const newBill = {
  concepto: 'Electricidad',
  periodicidad: 'mensual',
  importe: 95.50,
  categoria: 'Suministros',
  cuenta_id: 1, // ID de la cuenta bancaria asociada
  cargo: [
    {
      fecha: '2025-05-01',
      estado: 'pendiente',
      comentario: 'Domiciliación bancaria',
      activo: true
    }
  ]
};

// Crear un nuevo recibo
await BillService.saveBill(newBill);
```

### Ejemplo de eliminación de un recibo

```javascript
import { BillService } from '@/service/BillService';

// Eliminar un recibo mensual completo
await BillService.deleteBill(1, null, 'mensual');

// Eliminar una fecha específica de un recibo trimestral
await BillService.deleteBill(2, '2025-07-15', 'trimestral');
```

## Manejo de errores

El servicio captura y registra en consola todos los errores que ocurren durante las llamadas a la API, incluyendo:
- Errores de red
- Errores de validación de datos
- Errores de servidor

Cada método relanza el error después de registrarlo para que pueda ser manejado por el componente que utiliza el servicio.

## Referencias

- [Documentación del API de Recibos](../routes/recibos.md) - Detalles sobre los endpoints del backend
- [Utilidades de Base de Datos para Recibos](../db/db_utilsBill.md) - Funciones de base de datos utilizadas por el backend
- [Componente ListBills](../components/ListBills.md) - Interfaz de usuario que utiliza este servicio