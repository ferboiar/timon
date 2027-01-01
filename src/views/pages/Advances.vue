<script setup>
import ImporteInput from '@/components/ImporteInput.vue';
import { AccService } from '@/service/AccService'; // Importar AccService
import { AdvService } from '@/service/AdvService';
import { useEnvioUnico } from '@/composables/useEnvioUnico';
import { usePrivacidad } from '@/composables/usePrivacidad';
import { getApiErrorMessage } from '@/utils/apiError';
import { construirCsv } from '@/utils/csv';
import { fechaIsoDeCalendario } from '@/utils/fechasFormulario';
import { cargarZonaHoraria, fechaDeCalendario, hoyEnZona } from '@/composables/useZonaHoraria';
import { mesesDePeriodicidad, sumarMesAnclado } from '@/utils/fechasAnticipos';
import { formatearImporteEditable } from '@/utils/importeFormato';
import { capitalizar, errorIdentificativo, errorLongitud } from '@/utils/texto';
import { resumirPlanPago } from './resumenPlanPago';
import { useToast } from 'primevue/usetoast';
import { computed, getCurrentInstance, onMounted, ref, watch } from 'vue';

// Espejo de IMPORTE_MAXIMO_ANTICIPO en backend/src/utils/validacionAnticipos.mjs (DECIMAL(10,2), F-76, U-35)
const IMPORTE_MAXIMO_ANTICIPO = 99999999.99;

const advances = ref([]);

// U-11: por defecto solo se ven los anticipos activos; el botón muestra u oculta pausados, cancelados y completados
const showInactive = ref(false);
const visibleAdvances = computed(() => (showInactive.value ? advances.value : advances.value.filter((a) => a.estado === 'activo')));
const hasInactiveAdvances = computed(() => advances.value.some((a) => a.estado !== 'activo'));
const toggleShowInactive = () => {
    showInactive.value = !showInactive.value;
};

// U-11: los anticipos que dejan de verse salen de la selección (F-08 en Ahorros)
watch(visibleAdvances, (visibles) => {
    const ids = new Set(visibles.map((a) => a.id));
    selectedAdvances.value = selectedAdvances.value.filter((a) => ids.has(a.id));
});
const selectedAdvances = ref([]);
const toast = useToast();

const { appContext } = getCurrentInstance();
const formatDate = appContext.config.globalProperties.$formatDate;

const advance = ref({
    id: null,
    concepto: '',
    importe_original: 0,
    pago_sugerido: 0,
    fecha_inicio: null,
    fecha_fin_prevista: null,
    descripcion: '',
    estado: 'activo',
    cuenta_origen_id: null,
    periodicidad: '',
    es_privado: 0,
    propietario_id: null
});

// DC-75: el control de privacidad se renderiza solo para el propietario del registro o un admin
const { puedeCambiarPrivacidad } = usePrivacidad();
const mostrarPrivacidad = computed(() => puedeCambiarPrivacidad(advance.value, { esAlta: !advance.value.id }));

const advanceDialog = ref(false);
const importeOriginalInputRef = ref(null);
const pagoSugeridoInputRef = ref(null);
const pagoImporteInputRef = ref(null);
const importeOriginalInvalido = ref(false);
const pagoSugeridoInvalido = ref(false);
const pagoImporteInvalido = ref(false);
// ImporteInput da por válido el vacío; si ya muestra un error propio, no se añade otro
const faltaImporteOriginal = computed(() => !importeOriginalInvalido.value && advance.value.importe_original === null);
const faltaImportePago = computed(() => !pagoImporteInvalido.value && !(Number(pago.value.importe) > 0));

// DC-30: copia del anticipo al abrir el diálogo de edición, para avisar si se guarda sin cambios
const advanceOriginal = ref(null);
const snapshotAdvance = (a) => JSON.parse(JSON.stringify(a));
const deleteAdvanceDialog = ref(false);
const deleteSelectedAdvancesDialog = ref(false);
const periodicidades = ref([{ label: '', value: '' }]);
const cuentas = ref([]); // Lista de cuentas para el desplegable

const fetchAdvances = async () => {
    try {
        const data = await AdvService.getAdvances();
        advances.value = data.map((adv) => ({
            ...adv,
            concepto: capitalizar(adv.concepto),
            fecha_inicio: adv.fecha_inicio ? fechaDeCalendario(adv.fecha_inicio) : null,
            fecha_fin_prevista: adv.fecha_fin_prevista ? fechaDeCalendario(adv.fecha_fin_prevista) : null
        }));
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al actualizar los anticipos: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error en fetchAdvances:', error);
    }
};

const fetchPeriodicidades = async () => {
    try {
        const data = await AdvService.getPeriodicidades();
        periodicidades.value = [
            { label: '', value: '' },
            ...data.map((p) => ({
                label: capitalizar(p),
                value: p
            }))
        ];
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al obtener las periodicidades: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error en fetchPeriodicidades:', error);
    }
};

const fetchCuentas = async () => {
    try {
        const data = await AccService.getAccounts();
        cuentas.value = data.map((cuenta) => ({
            label: cuenta.nombre,
            value: cuenta.id
        }));
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al obtener las cuentas: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error en fetchCuentas:', error);
    }
};

function updateAdvances() {
    fetchAdvances();
    toast.add({ severity: 'success', summary: 'Actualizado', detail: 'Anticipos actualizados.', life: 3000 });
}

function openNewAdvance() {
    advance.value = {
        id: null,
        concepto: '',
        importe_original: 0,
        pago_sugerido: 0,
        fecha_inicio: hoyEnZona(), // Hoy en la zona horaria de los ajustes (DC-25)
        fecha_fin_prevista: null,
        descripcion: '',
        estado: 'activo',
        cuenta_origen_id: null,
        periodicidad: '',
        es_privado: 0,
        propietario_id: null
    };
    advanceOriginal.value = null;
    importeOriginalInvalido.value = false;
    pagoSugeridoInvalido.value = false;
    advanceDialog.value = true;
}

function hideDialog() {
    advanceDialog.value = false;
    deleteAdvanceDialog.value = false;
    deleteSelectedAdvancesDialog.value = false;
}

async function saveAdvance() {
    const originalOk = !importeOriginalInputRef.value || importeOriginalInputRef.value.confirmar();
    const sugeridoOk = !pagoSugeridoInputRef.value || pagoSugeridoInputRef.value.confirmar();
    if (!originalOk || !sugeridoOk) return;
    try {
        // DC-30: guardar sin haber tocado nada no envía nada: avisa y cierra el diálogo
        if (advance.value.id && advanceOriginal.value && JSON.stringify(advance.value) === JSON.stringify(advanceOriginal.value)) {
            toast.add({ severity: 'success', summary: 'Sin cambios', detail: 'No se ha cambiado nada.', life: 3000 });
            hideDialog();
            return;
        }
        // F-16: el payload se prepara sin mutar el formulario; un error permite reintentar
        const payload = {
            ...advance.value,
            fecha_inicio: fechaIsoDeCalendario(advance.value.fecha_inicio),
            fecha_fin_prevista: fechaIsoDeCalendario(advance.value.fecha_fin_prevista),
            periodicidad: advance.value.periodicidad || null
        };

        // DC-75: sin control renderizado, la privacidad no viaja (ni 0 por defecto): el servidor conserva.
        delete payload.propietario_id;
        if (!mostrarPrivacidad.value) delete payload.es_privado;

        await AdvService.saveAdvance(payload);
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Anticipo guardado!', life: 5000 });
        await fetchAdvances(); // Actualizar la lista de anticipos
        await fetchAllPagos(); // Actualizar los pagos relacionados
        hideDialog();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error al guardar el anticipo', detail: getApiErrorMessage(error), life: 5000 });
        console.error('Error en saveAdvance:', error);
    }
}

function editAdvance(adv) {
    advance.value = { ...adv, estado: adv.estado === 'completado' ? 'activo' : adv.estado }; // DC-38: completado se deduce del importe pendiente y no se elige
    advanceOriginal.value = snapshotAdvance(advance.value);
    importeOriginalInvalido.value = false;
    pagoSugeridoInvalido.value = false;
    advanceDialog.value = true;
}

function confirmDeleteAdvance(adv) {
    // Verificar si el anticipo tiene un ID válido
    if (!adv || !adv.id) {
        console.error('El anticipo seleccionado no tiene un ID válido:', adv);
        return;
    }
    // Convertir el objeto Proxy en un objeto plano
    advance.value = JSON.parse(JSON.stringify(adv));
    deleteAdvanceDialog.value = true;
}

async function deleteAdvance() {
    try {
        await AdvService.deleteAdvances([advance.value.id]);
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Anticipo eliminado', life: 3000 });
        await fetchAdvances(); // Actualizar la lista de anticipos
        await fetchAllPagos(); // Actualizar los pagos relacionados
        hideDialog();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error al eliminar el anticipo', detail: getApiErrorMessage(error), life: 5000 });
        console.error('deleteAdvance - Error al eliminar el anticipo:', error);
    }
}

// F-39: borrado múltiple desde la barra; la API ya admite IDs en lote (DELETE /api/anticipos)
async function deleteSelectedAdvances() {
    try {
        const ids = selectedAdvances.value.map((adv) => adv.id);
        await AdvService.deleteAdvances(ids);
        selectedAdvances.value = [];
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Anticipos eliminados', life: 3000 });
        await fetchAdvances(); // Actualizar la lista de anticipos
        await fetchAllPagos(); // Actualizar los pagos relacionados
        deleteSelectedAdvancesDialog.value = false;
    } catch (error) {
        // El diálogo sigue abierto para poder reintentar; las filas no se tocan
        toast.add({ severity: 'error', summary: 'Error', detail: getApiErrorMessage(error), life: 5000 });
        console.error('deleteSelectedAdvances - Error al eliminar los anticipos:', error);
    }
}

// Gestión de pagos asociados al anticipo
const advancePagoDialog = ref(false);
const pago = ref({
    id: null,
    anticipo_id: null,
    importe: 0,
    fecha: null,
    tipo: 'regular',
    descripcion: '',
    estado: 'pendiente',
    cuenta_destino_id: null
});

const originalImporte = ref(0); // Almacenar el importe original para comparar
const pagoEstabaPagado = ref(false); // DC-38: un pago que estaba pagado no se puede cancelar
const pagoEstabaCancelado = ref(false);

const isImporteModificado = computed(() => {
    return pago.value.id && Math.abs(pago.value.importe - originalImporte.value) > 0.001;
});

// DC-98: se avisa solo cuando el servidor va a conciliar el plan; un pago que sigue cancelado no lo cambia
const avisoPrevioPago = computed(() => {
    if (!pago.value.id) return '';

    const cancelado = pago.value.estado === 'cancelado';

    if (cancelado && pagoEstabaCancelado.value) return '';
    if (cancelado) return '¡Atención! Cancelar este pago lo aplaza, no perdona deuda: su importe pasará a otras cuotas o a una nueva.';
    if (pagoEstabaCancelado.value) return '¡Atención! Al recuperar este pago, su importe vuelve a contar en el plan: pueden bajar o eliminarse otras cuotas pendientes.';
    if (!isImporteModificado.value) return '';
    if (pago.value.estado === 'pagado') return '¡Atención! Este pago está pagado: al cambiar su importe cambia el saldo pendiente del anticipo y el plan se ajustará. Pueden cambiar, crearse o eliminarse pagos pendientes.';

    return '¡Atención! Al modificar el importe del pago, el plan se ajustará. Pueden cambiar, crearse o eliminarse pagos pendientes.';
});

// F-82, U-36: las advertencias van en un grupo propio para retirar la anterior sin cerrar otros avisos
const GRUPO_ADVERTENCIA_PLAN = 'plan-anticipo';

function mostrarResumenPlan(plan, anticipo) {
    toast.removeGroup(GRUPO_ADVERTENCIA_PLAN);

    const resumen = resumirPlanPago(plan, anticipo);
    if (!resumen) return;

    if (resumen.advertencia) toast.add({ group: GRUPO_ADVERTENCIA_PLAN, severity: 'warn', summary: 'Aviso', detail: resumen.texto });
    else toast.add({ severity: 'info', summary: 'Aviso', detail: resumen.texto, life: 10000 });
}

const pagos = ref({});
// DC-94, F-81: los importes se suman y comparan en céntimos enteros; en euros, 0.30 - 0.10 < 0.20
const aCentimos = (importe) => Math.round(Number(importe || 0) * 100);

const fetchPagos = async (anticipoId) => {
    try {
        const data = await AdvService.getPagos(anticipoId);
        pagos.value[anticipoId] = data;
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al obtener pagos: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error en fetchPagos:', error);
        pagos.value[anticipoId] = [];
    }
};

const fetchAllPagos = async () => {
    try {
        const ids = advances.value.map((a) => a.id);
        const pagosPromises = ids.map((id) => AdvService.getPagos(id));
        const pagosResults = await Promise.all(pagosPromises);
        ids.forEach((id, index) => {
            pagos.value[id] = pagosResults[index];
        });
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al obtener todos los pagos: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error en fetchAllPagos:', error);
    }
};

async function createPaymentPlan(anticipoId) {
    try {
        // Obtener el anticipo relacionado
        const anticipo = advances.value.find((a) => a.id === anticipoId);
        if (!anticipo) {
            toast.add({ severity: 'error', summary: 'Error', detail: 'Anticipo no encontrado.', life: 5000 });
            return;
        }

        // Verificar si el pago sugerido es 0
        if (!(Number(anticipo.pago_sugerido) > 0)) {
            toast.add({ severity: 'error', summary: 'Error', detail: 'Imposible generar plan de pagos mientras pago sugerido sea 0.', life: 5000 });
            return;
        }

        await AdvService.recalculatePaymentPlan(anticipoId);
        await fetchAdvances();
        await fetchAllPagos();
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Plan de pagos creado correctamente.', life: 3000 });
    } catch (error) {
        console.error('Error en createPaymentPlan:', error);
        toast.add({ severity: 'error', summary: 'Error al crear el plan de pagos', detail: getApiErrorMessage(error), life: 5000 });
    }
}

function openNewPago(anticipoId) {
    isReplacingPayment.value = false; // Una alta nueva nunca es una sustitución
    pagoEstabaPagado.value = false;
    // Obtener el anticipo relacionado
    const anticipo = advances.value.find((a) => a.id === anticipoId);
    if (!anticipo) {
        toast.add({ severity: 'error', summary: 'Error', detail: 'Anticipo no encontrado.', life: 5000 });
        return;
    }

    // Obtener los pagos existentes del anticipo
    const pagosAnticipo = pagos.value[anticipoId] || [];

    // Calcular la fecha del nuevo pago (siguiente a la última fecha de los pagos existentes)
    const ultimaFechaPago = pagosAnticipo.length > 0 ? new Date(Math.max(...pagosAnticipo.map((p) => fechaDeCalendario(p.fecha).getTime()))) : hoyEnZona();
    const diaAnclaNuevoPago = anticipo.fecha_inicio ? fechaDeCalendario(anticipo.fecha_inicio).getDate() : ultimaFechaPago.getDate();
    let fechaNuevoPago;
    try {
        fechaNuevoPago = sumarMesAnclado(ultimaFechaPago, diaAnclaNuevoPago, mesesDePeriodicidad(anticipo.periodicidad));
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `No se puede proponer la fecha del nuevo pago: ${error.message}`, life: 5000 });
        return;
    }

    // Precargar los datos del nuevo pago
    pago.value = {
        id: null,
        anticipo_id: anticipoId,
        importe: anticipo.pago_sugerido,
        fecha: fechaNuevoPago,
        tipo: 'regular',
        descripcion: '',
        estado: 'pendiente',
        cuenta_destino_id: anticipo.cuenta_origen_id
    };

    pagoImporteInvalido.value = false;
    advancePagoDialog.value = true; // Abrir el cuadro de diálogo para añadir el nuevo pago
}

function editPago(p) {
    pago.value = { ...p, fecha: fechaDeCalendario(p.fecha) };
    originalImporte.value = parseFloat(p.importe); // Guardar el importe original
    pagoEstabaPagado.value = p.estado === 'pagado';
    pagoEstabaCancelado.value = p.estado === 'cancelado';
    pagoImporteInvalido.value = false;
    advancePagoDialog.value = true;
}

// U-49: un segundo clic mientras guarda crearía otro registro
const [guardandoAnticipo, guardarAnticipo] = useEnvioUnico(saveAdvance);
const [guardandoPago, guardarPago] = useEnvioUnico(savePago);

const isReplacingPayment = ref(false); // Bandera para indicar si se está reemplazando un pago

async function savePago() {
    if (pagoImporteInputRef.value && !pagoImporteInputRef.value.confirmar()) return;
    try {
        // F-16: la fecha del payload se prepara sin mutar el formulario
        const fechaPago = fechaIsoDeCalendario(pago.value.fecha);

        // Verificar si se está editando un pago existente
        if (pago.value.id) {
            const respuesta = await AdvService.savePago({ ...pago.value, fecha: fechaPago });
            toast.add({ severity: 'success', summary: 'Pago actualizado', detail: 'El pago ha sido actualizado correctamente.', life: 3000 });
            // Antes de recargar: el resumen compara con la fecha fin que tenía el anticipo
            mostrarResumenPlan(
                respuesta?.plan,
                advances.value.find((a) => a.id === pago.value.anticipo_id)
            );

            // Actualizar los anticipos y pagos relacionados
            await fetchAdvances();
            await fetchAllPagos();
            advancePagoDialog.value = false; // Cerrar el cuadro de diálogo y salir
            return;
        }

        // Obtener el anticipo relacionado
        const anticipo = advances.value.find((a) => a.id === pago.value.anticipo_id);
        if (!anticipo) {
            console.error('savePago - Anticipo no encontrado para el ID:', pago.value.anticipo_id);
            toast.add({ severity: 'error', summary: 'Error', detail: 'Anticipo no encontrado.', life: 5000 });
            return;
        }

        console.log('savePago - Anticipo relacionado encontrado:', anticipo);

        // Calcular la suma de los pagos pendientes
        const idReemplazado = isReplacingPayment.value ? selectedPayment.value?.id : null;
        const pagosPendientes = pagos.value[pago.value.anticipo_id]?.filter((p) => p.estado === 'pendiente' && p.id !== idReemplazado) || [];
        const sumaPendientesCentimos = pagosPendientes.reduce((total, p) => total + aCentimos(p.importe), 0);

        console.log('savePago - Suma de pagos pendientes:', sumaPendientesCentimos / 100);

        // Verificar si los pagos pendientes ya cubren el anticipo
        const faltaCentimos = aCentimos(anticipo.pendiente) - sumaPendientesCentimos;
        if (faltaCentimos <= 0) {
            console.warn('savePago - Los pagos pendientes ya cubren el anticipo');
            toast.add({ severity: 'error', summary: 'Error', detail: 'Los pagos pendientes incluidos ya cubren el anticipo.', life: 5000 });
            advancePagoDialog.value = false; // Cerrar el cuadro de diálogo
            return;
        }

        // Ajustar el importe del nuevo pago si excede el importe pendiente
        const importePendiente = faltaCentimos / 100;
        const excede = aCentimos(pago.value.importe) > faltaCentimos;
        const importePago = excede ? importePendiente : pago.value.importe;
        if (excede) {
            console.warn('savePago - Ajustando el importe del pago a:', importePendiente);
            toast.add({ severity: 'warn', summary: 'Ajuste de Importe', detail: `El importe del pago se ajustó a ${importePendiente.toFixed(2)}€ para cubrir el anticipo.`, life: 5000 });
        }

        // Guardar el nuevo pago
        console.log('savePago - Guardando el nuevo pago');
        const payloadPago = { ...pago.value, fecha: fechaPago, importe: importePago };
        if (isReplacingPayment.value && selectedPayment.value) {
            // F-27, DC-39: la sustitución es una sola petición: el servidor crea el pago nuevo y borra el antiguo en la misma transacción
            console.log('savePago - Sustitución del pago ID:', selectedPayment.value.id);
            await AdvService.replacePago(selectedPayment.value.id, payloadPago);
        } else {
            await AdvService.savePago(payloadPago);
        }
        toast.add({ severity: 'success', summary: 'Pago guardado', detail: 'El pago ha sido guardado correctamente.', life: 3000 });

        // Actualizar los anticipos y pagos relacionados
        console.log('savePago - Actualizando anticipos y pagos relacionados después de guardar el nuevo pago');
        await fetchAdvances();
        await fetchAllPagos();

        // Cerrar el cuadro de diálogo
        console.log('savePago - Cerrando el cuadro de diálogo');
        advancePagoDialog.value = false;
        isReplacingPayment.value = false; // Restablecer la bandera
    } catch (error) {
        console.error('savePago - Error:', error);
        toast.add({ severity: 'error', summary: 'Error al guardar el pago', detail: getApiErrorMessage(error), life: 5000 });
    }
}

const deletePaymentDialog = ref(false);
const selectedPayment = ref(null);
const pagosPendientesCount = ref(0); // Contador de pagos pendientes
const puedeRecalcular = ref(false); // El anticipo tiene pago sugerido y periodicidad (F-33, DC-12)
const dialogMessage = ref(''); // Mensaje dinámico para el cuadro de diálogo

const deletePago = (pago) => {
    selectedPayment.value = pago;

    // Obtener el anticipo relacionado
    const anticipo = advances.value.find((a) => a.id === pago.anticipo_id);
    console.log('deletePago - Anticipo relacionado:', anticipo);

    // Obtener todos los pagos del anticipo
    const pagosAnticipo = pagos.value[pago.anticipo_id] || [];

    // Excluir el pago que se está eliminando de los cálculos
    const pagosPendientes = pagosAnticipo.filter((p) => p.estado === 'pendiente' && p.id !== pago.id);
    const pagosPagados = pagosAnticipo.filter((p) => p.estado === 'pagado' && p.id !== pago.id);

    // Calcular suma de pagos pagados y pendientes (excluyendo el pago a eliminar)
    const sumaPagosPagados = pagosPagados.reduce((total, p) => total + parseFloat(p.importe || 0), 0);
    const sumaPagosPendientes = pagosPendientes.reduce((total, p) => total + parseFloat(p.importe || 0), 0);

    // Calcular el importe inicial del anticipo
    const importeOriginal = Number(anticipo?.importe_original || 0); // DC-38: el principal lo guarda el servidor
    const importeInicial = importeOriginal.toFixed(2); // Redondear a 2 decimales
    console.log('deletePago - Importe inicial del anticipo:', importeInicial);

    // Calcular el importe pendiente de planificar
    const importePendientePlanificar = Math.max((importeInicial - sumaPagosPagados - sumaPagosPendientes).toFixed(2), 0);
    console.log('deletePago - Importe pendiente de planificar:', importePendientePlanificar);

    // Actualizar el mensaje del cuadro de diálogo
    dialogMessage.value = `Si se borra este pago habrá únicamente ${sumaPagosPendientes.toFixed(2)}€ en el plan de pagos y ${importePendientePlanificar.toFixed(2)}€ pendientes de planificar. ¿Qué deseas hacer con este importe?`;

    // Actualizar contador de pagos pendientes
    pagosPendientesCount.value = pagosPendientes.length;

    // «Recalcular pagos» puede crear pagos nuevos, así que exige pago sugerido y periodicidad (F-33, DC-12)
    puedeRecalcular.value = Number(anticipo?.pago_sugerido) > 0 && !!anticipo?.periodicidad;
    if (!puedeRecalcular.value) {
        dialogMessage.value += ' «Recalcular pagos» no está disponible: el anticipo necesita un pago sugerido y una periodicidad.';
    }
    console.log('deletePago - Número de pagos pendientes (excluyendo el pago a eliminar):', pagosPendientesCount.value);

    // Mostrar el cuadro de diálogo
    deletePaymentDialog.value = true;
};

const confirmDeletePago = async () => {
    try {
        // Eliminar el pago sin realizar ninguna acción adicional
        await AdvService.handlePaymentDeletion(selectedPayment.value.id);
        toast.add({ severity: 'success', summary: 'Pago eliminado', detail: 'El pago ha sido eliminado.', life: 3000 });

        await fetchAdvances(); // Actualizar la lista de anticipos
        await fetchAllPagos(); // Actualizar los pagos relacionados
        deletePaymentDialog.value = false; // Cerrar el cuadro de diálogo
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error al eliminar el pago', detail: getApiErrorMessage(error), life: 5000 });
    }
};

const recalculatePayments = async () => {
    try {
        // Eliminar el pago y recalcular los pagos restantes
        const resultado = await AdvService.handlePaymentDeletion(selectedPayment.value.id, true);
        console.log('recalculatePayments - Resultado del reparto:', resultado);

        toast.add({
            severity: resultado.redistribuido ? 'success' : 'warn',
            summary: resultado.redistribuido ? 'Éxito' : 'Sin cambios',
            detail: resultado.redistribuido
                ? `Pagos recalculados: ${resultado.pagosAjustados} ajustados hasta el pago sugerido y ${resultado.pagosCreados} nuevos.`
                : 'No había importe que colocar: el plan de pagos ya cubre el importe pendiente del anticipo.',
            life: 5000
        });
        await fetchAdvances(); // Actualizar la lista de anticipos
        await fetchAllPagos(); // Actualizar los pagos relacionados
        deletePaymentDialog.value = false; // Cerrar el cuadro de diálogo
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error al recalcular los pagos', detail: getApiErrorMessage(error), life: 5000 });
    }
};

const addNewPayment = async () => {
    try {
        // Obtener el anticipo relacionado
        const anticipoId = selectedPayment.value.anticipo_id;
        const pagosAnticipo = pagos.value[anticipoId] || [];

        // Filtrar el último pago registrado distinto al que se borra
        const ultimoPago = pagosAnticipo.filter((p) => p.id !== selectedPayment.value.id).sort((a, b) => new Date(b.fecha) - new Date(a.fecha))[0];

        // Calcular la fecha del nuevo pago (mes siguiente al último pago)
        const nuevaFecha = ultimoPago ? fechaDeCalendario(ultimoPago.fecha) : hoyEnZona();
        const anticipoSustituido = advances.value.find((a) => a.id === anticipoId);
        const diaAnclaSustitucion = anticipoSustituido && anticipoSustituido.fecha_inicio ? fechaDeCalendario(anticipoSustituido.fecha_inicio).getDate() : nuevaFecha.getDate();
        const fechaSustitucion = sumarMesAnclado(nuevaFecha, diaAnclaSustitucion, mesesDePeriodicidad(anticipoSustituido?.periodicidad));

        // Precargar los datos del nuevo pago
        pago.value = {
            id: null,
            anticipo_id: anticipoId,
            importe: selectedPayment.value.importe,
            fecha: fechaSustitucion,
            tipo: selectedPayment.value.tipo,
            descripcion: selectedPayment.value.descripcion,
            estado: 'pendiente',
            cuenta_destino_id: selectedPayment.value.cuenta_destino_id
        };

        deletePaymentDialog.value = false; // Cerrar el cuadro de diálogo de borrar
        pagoImporteInvalido.value = false;
        advancePagoDialog.value = true; // Abrir el cuadro de diálogo para añadir el nuevo pago
        isReplacingPayment.value = true; // Activar la bandera de reemplazo
        pagoEstabaPagado.value = false;
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error al eliminar el pago', detail: getApiErrorMessage(error), life: 5000 });
    }
};

const expandedRows = ref({});
const isExpanded = ref(false);
const expandedCount = ref(0);
const advancesWithPayments = computed(() => advances.value.filter((a) => pagos.value[a.id] && pagos.value[a.id].length > 0).length);

const toggleExpandCollapseAll = () => {
    if (isExpanded.value) {
        expandedRows.value = {};
        expandedCount.value = 0;
    } else {
        expandedRows.value = advances.value.reduce((acc, a) => {
            acc[a.id] = true;
            return acc;
        }, {});
        expandedCount.value = advancesWithPayments.value;
    }
    isExpanded.value = !isExpanded.value;
};

const onRowExpand = async (event) => {
    await fetchPagos(event.data.id);
    expandedRows.value[event.data.id] = true;
    expandedCount.value++;
    checkGlobalExpandState();
};

const onRowCollapse = (event) => {
    delete expandedRows.value[event.data.id];
    expandedCount.value--;
    checkGlobalExpandState();
};

const checkGlobalExpandState = () => {
    isExpanded.value = expandedCount.value >= advancesWithPayments.value;
};

// Los límites de backend/src/utils/validacionAnticipos.mjs
const errorConcepto = computed(() => errorIdentificativo('El concepto', advance.value.concepto, 30));
const errorDescripcion = computed(() => errorLongitud('La descripción', advance.value.descripcion, 255));
const errorDescripcionPago = computed(() => errorLongitud('La descripción', pago.value.descripcion, 255));

const isPagoFormValid = computed(() => {
    return pago.value.fecha && pago.value.tipo && !pagoImporteInvalido.value && !faltaImportePago.value && !errorDescripcionPago.value;
});

onMounted(async () => {
    await cargarZonaHoraria(); // La zona horaria de los ajustes decide qué día es "hoy" (DC-25)
    await fetchAdvances();
    await fetchPeriodicidades();
    await fetchAllPagos();
    await fetchCuentas(); // Cargar las cuentas al montar el componente
});

// F-19: exportación con escape CSV y neutralización de fórmulas (src/utils/csv.js)
const COLUMNAS_CSV = ['Concepto', 'Descripción', 'Importe', 'Pendiente', 'Fecha Inicio', 'Fecha Fin Prevista', 'Estado', 'Cuenta Origen', 'Periodicidad', 'Pago Sugerido'];

const exportCSV = () => {
    const filas = advances.value.map((adv) => [
        adv.concepto,
        adv.descripcion || '',
        formatearImporteEditable(adv.importe_original),
        formatearImporteEditable(adv.pendiente),
        formatDate(adv.fecha_inicio),
        formatDate(adv.fecha_fin_prevista),
        adv.estado,
        cuentas.value.find((cuenta) => cuenta.value === adv.cuenta_origen_id)?.label || '',
        adv.periodicidad || '',
        formatearImporteEditable(adv.pago_sugerido) // Dos decimales con coma, o vacío si no tiene valor (U-47)
    ]);

    const csvContent = construirCsv(COLUMNAS_CSV, filas);

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', 'anticipos.csv');
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
};

const confirmPaymentPlanDialog = ref(false); // Estado del cuadro de diálogo de confirmación
const selectedAdvanceId = ref(null); // ID del anticipo seleccionado para generar el plan de pagos

function confirmCreatePaymentPlan(anticipoId) {
    selectedAdvanceId.value = anticipoId;
    confirmPaymentPlanDialog.value = true;
}

async function handleCreatePaymentPlan() {
    if (selectedAdvanceId.value) {
        await createPaymentPlan(selectedAdvanceId.value);
    }
    confirmPaymentPlanDialog.value = false;
}
</script>

<template>
    <div class="flex flex-col">
        <!-- Abajo a la derecha: arriba taparía los avisos generales de AppLayout -->
        <Toast group="plan-anticipo" position="bottom-right" />
        <div class="card">
            <Toolbar class="mb-6">
                <template #start>
                    <Button label="Nuevo" icon="pi pi-plus" severity="secondary" class="mr-2" @click="openNewAdvance" />
                    <Button label="Borrar" icon="pi pi-trash" severity="secondary" class="mr-2" @click="deleteSelectedAdvancesDialog = true" :disabled="!selectedAdvances.length" />
                    <Button label="Actualizar" icon="pi pi-refresh" severity="secondary" class="mr-2" @click="updateAdvances" />
                    <Button :label="isExpanded ? 'Contraer todo' : 'Expandir todo'" :icon="isExpanded ? 'pi pi-chevron-right' : 'pi pi-chevron-down'" severity="secondary" class="mr-2" @click="toggleExpandCollapseAll" />
                    <Button :label="showInactive ? 'Ocultar inactivos' : 'Mostrar inactivos'" :icon="showInactive ? 'pi pi-eye-slash' : 'pi pi-eye'" severity="secondary" class="mr-2" @click="toggleShowInactive" :disabled="!hasInactiveAdvances" />
                </template>
                <template #end>
                    <Button label="Exportar" icon="pi pi-upload" severity="secondary" @click="exportCSV" />
                </template>
            </Toolbar>
        </div>

        <div class="card">
            <div class="font-semibold text-xl mb-4 flex items-center gap-2">
                Anticipos <i class="pi pi-question-circle" v-tooltip.top="'Dinero adelantado que ha de ser devuelto poco a poco, normalmente por gastos grandes no asumibles desde la cuenta principal (veterinario, ropa niños, dentista)'"></i>
            </div>
            <DataTable
                ref="dt_anticipos"
                v-model:selection="selectedAdvances"
                :value="visibleAdvances"
                dataKey="id"
                responsiveLayout="scroll"
                selectionMode="multiple"
                sortMode="multiple"
                removableSort
                stripedRows
                v-model:expandedRows="expandedRows"
                @row-expand="onRowExpand"
                @row-collapse="onRowCollapse"
            >
                <template #empty>
                    <div class="text-center p-4">No hay anticipos a mostrar.</div>
                </template>
                <Column expander style="width: 5rem" />
                <Column field="concepto" header="Concepto" sortable style="min-width: 4rem">
                    <template #body="slotProps"> <i v-if="slotProps.data.es_privado === 1" class="pi pi-lock mr-2" v-tooltip.top="'Privado: solo lo ven su propietario y los administradores'"></i>{{ slotProps.data.concepto }} </template>
                </Column>
                <Column field="descripcion" header="Descripción" sortable style="min-width: 12rem" />
                <Column field="importe_original" header="Importe" sortable style="min-width: 4rem">
                    <template #body="slotProps">
                        {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(slotProps.data.importe_original) }}
                    </template>
                </Column>
                <Column field="pendiente" header="Pendiente" sortable style="min-width: 4rem">
                    <template #body="slotProps">
                        <span :class="{ 'text-green-500': slotProps.data.pendiente >= 0, 'text-red-500': slotProps.data.pendiente < 0 }">
                            {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(slotProps.data.pendiente) }}
                        </span>
                    </template>
                </Column>
                <Column field="cuenta_origen_id" header="Cuenta Origen" sortable style="min-width: 8rem">
                    <template #body="slotProps">
                        {{ cuentas.find((cuenta) => cuenta.value === slotProps.data.cuenta_origen_id)?.label || '' }}
                    </template>
                </Column>
                <Column field="fecha_inicio" header="Fecha Inicio" sortable style="min-width: 8rem">
                    <template #body="slotProps">
                        {{ slotProps.data.fecha_inicio ? $formatDate(slotProps.data.fecha_inicio) : '' }}
                    </template>
                </Column>
                <Column field="fecha_fin_prevista" header="Fecha Fin Prevista" sortable style="min-width: 8rem">
                    <template #body="slotProps">
                        {{ slotProps.data.fecha_fin_prevista ? $formatDate(slotProps.data.fecha_fin_prevista) : '' }}
                    </template>
                </Column>
                <Column field="pago_sugerido" header="Pago Sugerido" sortable style="min-width: 4rem">
                    <template #body="slotProps">
                        {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(slotProps.data.pago_sugerido) }}
                    </template>
                </Column>
                <Column field="periodicidad" header="Periodicidad" sortable style="min-width: 4rem">
                    <template #body="slotProps">
                        {{ slotProps.data.periodicidad || '' }}
                    </template>
                </Column>
                <Column field="estado" header="Estado" sortable style="min-width: 6rem">
                    <template #body="slotProps">
                        <i
                            v-tooltip="{
                                value: capitalizar(slotProps.data.estado),
                                class: 'tooltip-class'
                            }"
                            :class="{
                                'pi pi-play-circle text-cyan-500': slotProps.data.estado === 'activo',
                                'pi pi-pause-circle text-orange-500': slotProps.data.estado === 'pausado',
                                'pi pi-times-circle text-red-500': slotProps.data.estado === 'cancelado',
                                'pi pi-check-circle text-green-500': slotProps.data.estado === 'completado'
                            }"
                            class="text-xl"
                        ></i>
                    </template>
                </Column>
                <Column :exportable="false">
                    <template #body="slotProps">
                        <Button icon="pi pi-pencil" outlined rounded class="mr-2" v-tooltip="'Editar el anticipo'" @click="editAdvance(slotProps.data)" />
                        <Button icon="pi pi-plus" outlined rounded class="mr-2" v-tooltip="'Añadir un pago'" @click="openNewPago(slotProps.data.id)" />
                        <Button icon="pi pi-calendar" outlined rounded class="mr-2" v-tooltip="'Añadir o completar el plan de pagos'" @click="confirmCreatePaymentPlan(slotProps.data.id)" />
                        <Button icon="pi pi-trash" outlined rounded severity="danger" @click="confirmDeleteAdvance(slotProps.data)" />
                    </template>
                </Column>
                <template #expansion="slotProps">
                    <div class="p-4">
                        <h5>Pagos del anticipo {{ slotProps.data.concepto }}</h5>
                        <DataTable :value="pagos[slotProps.data.id]" sortField="fecha" :sortOrder="1" removableSort>
                            <Column field="fecha" header="Fecha" sortable style="min-width: 8rem">
                                <template #body="pagoProps">
                                    {{ fechaDeCalendario(pagoProps.data.fecha)?.toLocaleDateString('es-ES', { year: 'numeric', month: 'long' }) }}
                                </template>
                            </Column>
                            <Column field="tipo" header="Tipo" sortable style="min-width: 4rem" />
                            <Column field="importe" header="Importe" sortable style="min-width: 4rem">
                                <template #body="pagoProps">
                                    <span :class="{ 'text-green-500': pagoProps.data.importe >= 0, 'text-red-500': pagoProps.data.importe < 0 }">
                                        {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(pagoProps.data.importe) }}
                                    </span>
                                </template>
                            </Column>
                            <Column field="descripcion" header="Descripción" sortable style="min-width: 12rem" />
                            <Column field="cuenta_destino_id" header="Cuenta Destino" sortable style="min-width: 8rem">
                                <template #body="pagoProps">
                                    {{ cuentas.find((cuenta) => cuenta.value === pagoProps.data.cuenta_destino_id)?.label || '' }}
                                </template>
                            </Column>
                            <Column field="estado" header="Estado" sortable style="min-width: 6rem">
                                <template #body="pagoProps">
                                    <i
                                        v-tooltip="{
                                            value: capitalizar(pagoProps.data.estado),
                                            class: 'tooltip-class'
                                        }"
                                        :class="{
                                            'pi pi-clock text-orange-500': pagoProps.data.estado === 'pendiente',
                                            'pi pi-check-circle text-green-500': pagoProps.data.estado === 'pagado',
                                            'pi pi-times-circle text-red-500': pagoProps.data.estado === 'cancelado'
                                        }"
                                        class="text-xl"
                                    ></i>
                                </template>
                            </Column>
                            <Column :exportable="false" style="min-width: 12rem">
                                <template #body="pagoProps">
                                    <Button icon="pi pi-pencil" outlined rounded class="mr-2" @click="editPago(pagoProps.data)" />
                                    <Button icon="pi pi-trash" outlined rounded severity="danger" @click="deletePago(pagoProps.data)" />
                                </template>
                            </Column>
                        </DataTable>
                    </div>
                </template>
            </DataTable>
        </div>

        <Dialog v-model:visible="advanceDialog" :style="{ width: '450px' }" header="Detalle del anticipo" :modal="true">
            <div class="flex flex-col gap-6">
                <div>
                    <label for="concepto" class="block font-bold mb-3">Concepto</label>
                    <InputText id="concepto" v-model.trim="advance.concepto" required autofocus fluid />
                    <small v-if="advance.concepto.trim() === ''" class="text-red-500">El concepto es obligatorio</small>
                    <small v-else-if="errorConcepto" class="text-red-500">{{ errorConcepto }}</small>
                </div>
                <div>
                    <label for="descripcion" class="block font-bold mb-3">Descripción</label>
                    <Textarea id="descripcion" v-model="advance.descripcion" rows="3" cols="20" fluid />
                    <small v-if="errorDescripcion" class="text-red-500">{{ errorDescripcion }}</small>
                </div>
                <div class="flex gap-6">
                    <div class="flex-1">
                        <label for="cuenta_origen_id" class="block font-bold mb-3">Cuenta Origen</label>
                        <Select id="cuenta_origen_id" v-model="advance.cuenta_origen_id" :options="cuentas" optionValue="value" optionLabel="label" fluid />
                        <small v-if="!advance.cuenta_origen_id" class="text-red-500">La cuenta es obligatoria</small>
                    </div>
                    <div class="flex-1">
                        <label for="importe_original" class="block font-bold mb-3">Importe</label>
                        <ImporteInput id="importe_original" ref="importeOriginalInputRef" v-model="advance.importe_original" :min="0" :max="IMPORTE_MAXIMO_ANTICIPO" @update:invalid="importeOriginalInvalido = $event" />
                        <small v-if="faltaImporteOriginal" class="block -mt-5 text-red-500">El importe es obligatorio</small>
                    </div>
                    <div class="flex-1">
                        <label for="pago_sugerido" class="block font-bold mb-3">Pago Sugerido</label>
                        <ImporteInput id="pago_sugerido" ref="pagoSugeridoInputRef" v-model="advance.pago_sugerido" :min="0" :max="IMPORTE_MAXIMO_ANTICIPO" @update:invalid="pagoSugeridoInvalido = $event" />
                        <small v-if="advance.periodicidad && (!advance.pago_sugerido || advance.pago_sugerido <= 0)" class="text-red-500"> Obligatorio si se especifica periodicidad </small>
                    </div>
                </div>
                <div class="flex gap-6">
                    <div class="flex-1">
                        <label for="fecha_inicio" class="block font-bold mb-3">Fecha Inicio</label>
                        <DatePicker id="fecha_inicio" v-model="advance.fecha_inicio" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar fluid />
                        <small v-if="!advance.fecha_inicio" class="text-red-500">La fecha es obligatoria</small>
                    </div>
                    <div class="flex-1">
                        <label for="fecha_fin_prevista" class="block font-bold mb-3">Fecha Fin Prevista</label>
                        <DatePicker id="fecha_fin_prevista" v-model="advance.fecha_fin_prevista" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar fluid />
                    </div>
                </div>
                <div class="flex gap-6">
                    <div class="flex-1">
                        <label for="periodicidad" class="block font-bold mb-3">Periodicidad</label>
                        <Select id="periodicidad" v-model="advance.periodicidad" :options="periodicidades" optionValue="value" optionLabel="label" fluid />
                        <small v-if="advance.pago_sugerido > 0 && !advance.periodicidad" class="text-red-500"> Obligatoria si se especifica un pago sugerido </small>
                    </div>
                    <div class="flex-1">
                        <label for="estado" class="block font-bold mb-3">Estado</label>
                        <Select
                            id="estado"
                            v-model="advance.estado"
                            :options="[
                                { label: 'Activo', value: 'activo' },
                                { label: 'Pausado', value: 'pausado' },
                                { label: 'Cancelado', value: 'cancelado' }
                            ]"
                            optionValue="value"
                            optionLabel="label"
                            fluid
                        />
                    </div>
                </div>
                <PrivacidadToggle v-if="mostrarPrivacidad" v-model="advance.es_privado" input-id="es_privado" modulo="anticipos" />
            </div>
            <template #footer>
                <Button label="Cancelar" icon="pi pi-times" text @click="hideDialog" />
                <Button
                    label="Guardar"
                    icon="pi pi-check"
                    @click="guardarAnticipo"
                    :loading="guardandoAnticipo"
                    :disabled="
                        guardandoAnticipo ||
                        advance.concepto.trim() === '' ||
                        !!errorConcepto ||
                        !!errorDescripcion ||
                        !advance.cuenta_origen_id ||
                        !advance.fecha_inicio ||
                        importeOriginalInvalido ||
                        faltaImporteOriginal ||
                        pagoSugeridoInvalido ||
                        (advance.periodicidad && (!advance.pago_sugerido || advance.pago_sugerido <= 0)) ||
                        (advance.pago_sugerido > 0 && !advance.periodicidad)
                    "
                />
            </template>
        </Dialog>

        <Dialog v-model:visible="advancePagoDialog" :style="{ width: '450px' }" header="Detalle del pago" :modal="true">
            <div class="flex flex-col gap-6">
                <div class="grid grid-cols-12 gap-4">
                    <div class="col-span-3">
                        <label for="pago_importe" class="block font-bold mb-3">Importe</label>
                        <ImporteInput id="pago_importe" ref="pagoImporteInputRef" v-model="pago.importe" :min="0.01" :max="IMPORTE_MAXIMO_ANTICIPO" autofocus @update:invalid="pagoImporteInvalido = $event" />
                        <small v-if="faltaImportePago" class="block -mt-5 text-red-500">El importe debe ser mayor que 0</small>
                    </div>
                    <div class="col-span-5">
                        <label for="pago_fecha" class="block font-bold mb-3">Fecha</label>
                        <DatePicker id="pago_fecha" v-model="pago.fecha" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar fluid />
                    </div>
                    <div class="col-span-4">
                        <label for="pago_estado" class="block font-bold mb-3">Estado</label>
                        <Select
                            id="pago_estado"
                            optionDisabled="disabled"
                            v-model="pago.estado"
                            :options="[
                                { label: 'Pendiente', value: 'pendiente' },
                                { label: 'Pagado', value: 'pagado' },
                                { label: 'Cancelado', value: 'cancelado', disabled: pagoEstabaPagado }
                            ]"
                            optionValue="value"
                            optionLabel="label"
                            fluid
                        />
                    </div>
                </div>
                <div class="grid grid-cols-12 gap-4">
                    <div class="col-span-6">
                        <label for="pago_tipo" class="block font-bold mb-3">Tipo</label>
                        <Select
                            id="pago_tipo"
                            v-model="pago.tipo"
                            :options="[
                                { label: 'Regular', value: 'regular' },
                                { label: 'Extraordinario', value: 'extraordinario' }
                            ]"
                            optionValue="value"
                            optionLabel="label"
                            fluid
                        />
                    </div>
                    <div class="col-span-6">
                        <label for="cuenta_destino_id" class="block font-bold mb-3">Cuenta Destino</label>
                        <Select id="cuenta_destino_id" v-model="pago.cuenta_destino_id" :options="cuentas" optionValue="value" optionLabel="label" fluid />
                        <small v-if="!pago.cuenta_destino_id" class="text-red-500">La cuenta destino es obligatoria</small>
                    </div>
                </div>
                <div>
                    <label for="pago_descripcion" class="block font-bold mb-3">Descripción</label>
                    <Textarea id="pago_descripcion" v-model="pago.descripcion" rows="3" cols="20" fluid />
                    <small v-if="errorDescripcionPago" class="text-red-500">{{ errorDescripcionPago }}</small>
                </div>
            </div>
            <template #footer>
                <div class="w-full">
                    <p v-if="avisoPrevioPago" class="text-red-500 mb-2 font-bold text-sm">{{ avisoPrevioPago }}</p>
                    <div class="flex justify-end">
                        <Button label="Cancelar" icon="pi pi-times" text @click="advancePagoDialog = false" />
                        <Button label="Guardar" icon="pi pi-check" @click="guardarPago" :disabled="!isPagoFormValid || !pago.cuenta_destino_id || guardandoPago" :loading="guardandoPago" />
                    </div>
                </div>
            </template>
        </Dialog>
        <Dialog v-model:visible="deleteAdvanceDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
            <div class="flex items-center gap-4">
                <i class="pi pi-exclamation-triangle !text-3xl" />
                <span v-if="advance"
                    >¿Seguro que quieres borrar el anticipo <b>{{ advance.concepto }}</b
                    >?</span
                >
            </div>
            <template #footer>
                <Button label="No" icon="pi pi-times" autofocus text @click="deleteAdvanceDialog = false" />
                <Button label="Sí" icon="pi pi-check" @click="deleteAdvance" />
            </template>
        </Dialog>
        <Dialog v-model:visible="deleteSelectedAdvancesDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
            <div class="flex items-center gap-4">
                <i class="pi pi-exclamation-triangle !text-3xl" />
                <span v-if="selectedAdvances.length">¿Seguro que quieres borrar los anticipos seleccionados?</span>
            </div>
            <template #footer>
                <Button label="No" icon="pi pi-times" autofocus text @click="deleteSelectedAdvancesDialog = false" />
                <Button label="Sí" icon="pi pi-check" @click="deleteSelectedAdvances" />
            </template>
        </Dialog>
        <Dialog v-model:visible="deletePaymentDialog" :style="{ width: '450px' }" header="Eliminar Pago" :modal="true">
            <div class="flex flex-col gap-4">
                <p>{{ dialogMessage }}</p>
                <div class="flex gap-4">
                    <Button label="Recalcular pagos" class="flex-1" v-tooltip="'Completa los pagos pendientes hasta el pago sugerido y crea los que falten'" icon="pi pi-refresh" @click="recalculatePayments" :disabled="!puedeRecalcular" autofocus />
                    <Button label="Añadirlo en un nuevo" class="flex-1" v-tooltip="'Crea un nuevo pago con el total del importe pendiente'" icon="pi pi-plus" @click="addNewPayment" />
                </div>
                <div class="flex justify-center">
                    <Button label="Nada. Confirmar eliminación" icon="pi pi-trash" severity="danger" class="w-full" @click="confirmDeletePago" />
                </div>
            </div>
        </Dialog>

        <!-- Diálogo de confirmación para generar el plan de pagos -->
        <Dialog v-model:visible="confirmPaymentPlanDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
            <div class="flex items-center gap-4">
                <i class="pi pi-exclamation-triangle !text-3xl" />
                <span>¿Seguro que quieres generar o completar el plan de pagos para el anticipo '{{ advances.find((a) => a.id === selectedAdvanceId)?.concepto || '' }}'?</span>
            </div>
            <template #footer>
                <Button label="No" icon="pi pi-times" text @click="confirmPaymentPlanDialog = false" autofocus />
                <Button label="Sí" icon="pi pi-check" @click="handleCreatePaymentPlan" />
            </template>
        </Dialog>
    </div>
</template>
