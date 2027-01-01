<script setup>
import ImporteInput from '@/components/ImporteInput.vue';
import { SavService } from '@/service/SavService';
import { useEnvioUnico } from '@/composables/useEnvioUnico';
import { usePrivacidad } from '@/composables/usePrivacidad';
import { getApiErrorMessage } from '@/utils/apiError';
import { construirCsv } from '@/utils/csv';
import { fechaIsoDeCalendario } from '@/utils/fechasFormulario';
import { formatearImporteEditable } from '@/utils/importeFormato';
import { capitalizar, errorIdentificativo, errorLongitud } from '@/utils/texto';
import { useToast } from 'primevue/usetoast';
import { computed, getCurrentInstance, onMounted, ref, watch } from 'vue';

// Espejo de IMPORTE_MAXIMO_AHORRO en backend/src/utils/validacionAhorros.mjs (DECIMAL(10,2), F-66, U-35)
const IMPORTE_MAXIMO_AHORRO = 99999999.99;

const savings = ref([]);
const selectedSavings = ref([]);
const toast = useToast();

const { appContext } = getCurrentInstance();
const formatDate = appContext.config.globalProperties.$formatDate; // Obtener la función global

const saving = ref({
    id: null,
    concepto: '',
    descripcion: '',
    ahorrado: 0,
    fecha_objetivo: null,
    periodicidad: '',
    importe_periodico: 0,
    activo: 1,
    es_privado: 0,
    propietario_id: null
});

// DC-75: el control de privacidad se renderiza solo para el propietario del registro o un admin
const { puedeCambiarPrivacidad } = usePrivacidad();
const mostrarPrivacidad = computed(() => puedeCambiarPrivacidad(saving.value, { esAlta: !saving.value.id }));

const savingDialog = ref(false);
const ahorradoInputRef = ref(null);
const importePeriodicoInputRef = ref(null);
const movimientoImporteInputRef = ref(null);
const ahorradoInvalido = ref(false);
const importePeriodicoInvalido = ref(false);
const movimientoImporteInvalido = ref(false);

// DC-30: copia del ahorro al abrir el diálogo de edición, para avisar si se guarda sin cambios
const savingOriginal = ref(null);
const snapshotSaving = (s) => ({
    concepto: (s.concepto ?? '').trim(),
    descripcion: s.descripcion ?? '',
    ahorrado: Number(s.ahorrado ?? 0),
    fecha_objetivo: s.fecha_objetivo ? new Date(s.fecha_objetivo).getTime() : null,
    periodicidad: s.periodicidad || null,
    importe_periodico: Number(s.importe_periodico ?? 0),
    activo: s.activo,
    es_privado: Number(s.es_privado ?? 0)
});
const deleteSavingDialog = ref(false);
const deleteSelectedSavingsDialog = ref(false);

const periodicidades = ref([{ label: '', value: '' }]); // Inicializar con una entrada vacía

const fetchSavings = async () => {
    try {
        const data = await SavService.getSavings();
        savings.value = data.map((sav) => ({
            ...sav,
            concepto: capitalizar(sav.concepto),
            fecha_objetivo: sav.fecha_objetivo ? new Date(sav.fecha_objetivo) : null // Convertir fecha_objetivo a objeto Date
        }));
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al actualizar los ahorros: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al actualizar los ahorros:', error);
    }
};

const fetchPeriodicidades = async () => {
    try {
        const data = await SavService.getPeriodicidades();
        periodicidades.value = [
            { label: '', value: '' },
            ...data.map((periodicidad) => ({
                label: capitalizar(periodicidad),
                value: periodicidad
            }))
        ];
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al obtener las periodicidades: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al obtener las periodicidades:', error);
    }
};

function updateSavings() {
    fetchSavings();
    toast.add({ severity: 'success', summary: 'Actualizado', detail: 'Ahorros actualizados.', life: 3000 });
}

const confirmDeleteSelectedSavings = () => {
    deleteSelectedSavingsDialog.value = true;
};

const deleteSelectedSavings = async () => {
    try {
        const savingIds = selectedSavings.value.map((sav) => sav.id);
        await SavService.deleteSavings(savingIds);
        fetchSavings(); // Refresh the list after deletion
        toast.add({ severity: 'success', summary: 'Borrado', detail: 'Ahorros borrados con éxito.', life: 3000 });
        deleteSelectedSavingsDialog.value = false;
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al borrar los ahorros: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al borrar los ahorros:', error);
    }
};

function openNewSaving() {
    saving.value = {
        id: null,
        concepto: '',
        descripcion: '',
        ahorrado: 0,
        fecha_objetivo: null,
        periodicidad: '',
        importe_periodico: 0,
        activo: 1,
        es_privado: 0,
        propietario_id: null
    };
    savingOriginal.value = null;
    ahorradoInvalido.value = false;
    importePeriodicoInvalido.value = false;
    savingDialog.value = true;
}

function hideDialog() {
    savingDialog.value = false;
    deleteSavingDialog.value = false;
    deleteSelectedSavingsDialog.value = false;
}

async function saveSaving() {
    const ahorradoOk = !ahorradoInputRef.value || ahorradoInputRef.value.confirmar();
    const periodicoOk = !importePeriodicoInputRef.value || importePeriodicoInputRef.value.confirmar();
    if (!ahorradoOk || !periodicoOk) return;
    try {
        // DC-30: guardar sin haber tocado nada no envía nada: avisa y cierra el diálogo
        if (saving.value.id && savingOriginal.value && JSON.stringify(snapshotSaving(saving.value)) === JSON.stringify(savingOriginal.value)) {
            toast.add({ severity: 'success', summary: 'Sin cambios', detail: 'No se ha cambiado nada.', life: 3000 });
            hideDialog();
            return;
        }
        // F-16: el payload se prepara sin mutar el formulario; un error permite reintentar
        const payload = {
            ...saving.value,
            fecha_objetivo: fechaIsoDeCalendario(saving.value.fecha_objetivo),
            periodicidad: saving.value.periodicidad || null
        };

        // DC-75: sin control renderizado, la privacidad no viaja (ni 0 por defecto): el servidor conserva.
        delete payload.propietario_id;
        if (!mostrarPrivacidad.value) delete payload.es_privado;

        await SavService.saveSaving(payload);
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Ahorro guardado!', life: 5000 });
        fetchSavings();
        hideDialog();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al guardar el ahorro: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al guardar el ahorro:', error);
    }
}

// U-49: un segundo clic mientras guarda crearía otro registro
const [guardandoAhorro, guardarAhorro] = useEnvioUnico(saveSaving);

function editSaving(sav) {
    saving.value = {
        id: sav.id,
        concepto: sav.concepto,
        descripcion: sav.descripcion,
        ahorrado: sav.ahorrado,
        fecha_objetivo: sav.fecha_objetivo ? new Date(sav.fecha_objetivo) : null, // Convertir fecha_objetivo a objeto Date
        periodicidad: sav.periodicidad,
        importe_periodico: sav.importe_periodico,
        activo: sav.activo,
        es_privado: Number(sav.es_privado) === 1 ? 1 : 0,
        propietario_id: sav.propietario_id
    };
    savingOriginal.value = snapshotSaving(saving.value);
    ahorradoInvalido.value = false;
    importePeriodicoInvalido.value = false;
    savingDialog.value = true;
}

function confirmDeleteSaving(sav) {
    saving.value = sav;
    deleteSavingDialog.value = true;
}

async function deleteSaving() {
    try {
        await SavService.deleteSavings([saving.value.id]);
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Ahorro eliminado', life: 3000 });
        fetchSavings();
        hideDialog();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al eliminar el ahorro: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al eliminar el ahorro:', error);
    }
}

// Los límites de backend/src/utils/validacionAhorros.mjs
const errorConcepto = computed(() => errorIdentificativo('El concepto', saving.value.concepto, 30));
const errorDescripcion = computed(() => errorLongitud('La descripción', saving.value.descripcion, 255));

const isFormValid = computed(() => {
    return saving.value.concepto.trim() !== '' && !ahorradoInvalido.value && !importePeriodicoInvalido.value && !errorConcepto.value && !errorDescripcion.value;
});

const expandedRows = ref({});
const showInactive = ref(false);
const visibleSavings = computed(() => (showInactive.value ? savings.value : savings.value.filter((saving) => saving.activo === 1)));

// F-08: las filas que dejan de verse (inactivos ocultos o ahorro recién desactivado) salen de la selección:
// «Borrar» no debe actuar sobre ahorros que el usuario ya no ve
watch(visibleSavings, (visibles) => {
    const ids = new Set(visibles.map((s) => s.id));
    const seleccion = selectedSavings.value.filter((s) => ids.has(s.id));
    if (seleccion.length !== selectedSavings.value.length) {
        selectedSavings.value = seleccion;
    }
});
const savingMovimientoDialog = ref(false);
const movimiento = ref({
    id: null,
    ahorro_id: null,
    importe: 0,
    fecha: null,
    tipo: 'regular',
    descripcion: ''
});

// DC-30: copia del movimiento al abrir el diálogo de edición, para avisar si se guarda sin cambios
const movimientoOriginal = ref(null);
const movimientos = ref({});

const fetchMovimientos = async (ahorroId) => {
    try {
        const data = await SavService.getMovimientos(ahorroId);
        movimientos.value[ahorroId] = data;
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al obtener los movimientos: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al obtener los movimientos:', error);
        movimientos.value[ahorroId] = [];
    }
};

const fetchAllMovimientos = async () => {
    try {
        const ahorroIds = savings.value.map((saving) => saving.id);
        const movimientosPromises = ahorroIds.map((id) => SavService.getMovimientos(id));
        const movimientosResults = await Promise.all(movimientosPromises);
        ahorroIds.forEach((id, index) => {
            movimientos.value[id] = movimientosResults[index];
        });
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al obtener los movimientos: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al obtener los movimientos:', error);
    }
};

const isExpanded = ref(false);
const expandedCount = ref(0);
const savingsWithMovements = computed(() => savings.value.filter((s) => movimientos.value[s.id]?.length > 0).length);

const toggleExpandCollapseAll = () => {
    if (isExpanded.value) {
        expandedRows.value = {};
        expandedCount.value = 0;
    } else {
        expandedRows.value = savings.value.reduce((acc, s) => {
            acc[s.id] = true;
            return acc;
        }, {});
        expandedCount.value = savingsWithMovements.value;
    }
    isExpanded.value = !isExpanded.value;
};

const onRowExpand = async (event) => {
    await fetchMovimientos(event.data.id);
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
    isExpanded.value = expandedCount.value >= savingsWithMovements.value;
};

const toggleShowInactive = () => {
    showInactive.value = !showInactive.value;
};

const openNewMovimiento = (ahorroId) => {
    movimiento.value = {
        id: null,
        ahorro_id: ahorroId,
        importe: 0,
        fecha: null,
        tipo: 'regular',
        descripcion: ''
    };
    movimientoOriginal.value = null;
    movimientoImporteInvalido.value = false;
    savingMovimientoDialog.value = true;
};

const editMovimiento = (mov) => {
    movimiento.value = { ...mov };
    movimientoOriginal.value = JSON.parse(JSON.stringify(movimiento.value));
    movimientoImporteInvalido.value = false;
    savingMovimientoDialog.value = true;
};

// También va en :disabled: con :disabled="false", :loading no bloquea el botón (F-104)
const guardandoMovimiento = ref(false);

const saveMovimiento = async () => {
    if (movimientoImporteInputRef.value && !movimientoImporteInputRef.value.confirmar()) return;
    guardandoMovimiento.value = true;
    try {
        // DC-30: guardar sin haber tocado nada no envía nada: avisa y cierra el diálogo
        if (movimiento.value.id && movimientoOriginal.value && JSON.stringify(movimiento.value) === JSON.stringify(movimientoOriginal.value)) {
            toast.add({ severity: 'success', summary: 'Sin cambios', detail: 'No se ha cambiado nada.', life: 3000 });
            savingMovimientoDialog.value = false;
            return;
        }
        // F-16: el payload se prepara sin mutar el formulario; un error permite reintentar
        const payload = {
            ...movimiento.value,
            fecha: fechaIsoDeCalendario(movimiento.value.fecha)
        };

        await SavService.saveMovimiento(payload);
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Movimiento guardado!', life: 5000 });
        fetchSavings();
        fetchAllMovimientos();
        savingMovimientoDialog.value = false;
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al guardar el movimiento: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al guardar el movimiento:', error);
    } finally {
        guardandoMovimiento.value = false;
    }
};

const deleteMovimiento = async (mov) => {
    try {
        await SavService.deleteMovimiento(mov.id);
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Movimiento eliminado', life: 3000 });
        fetchSavings();
        fetchAllMovimientos();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al eliminar el movimiento: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al eliminar el movimiento:', error);
    }
};

const hasInactiveSavings = computed(() => {
    return savings.value.some((saving) => saving.activo === 0);
});

// El ahorrado solo se edita a mano mientras el ahorro no tiene movimientos (DC-10)
const savingHasMovimientos = computed(() => !!saving.value.id && (movimientos.value[saving.value.id]?.length ?? 0) > 0);

const errorDescripcionMovimiento = computed(() => errorLongitud('La descripción', movimiento.value.descripcion, 255));

const isMovimientoFormValid = computed(() => {
    return movimiento.value.fecha && movimiento.value.tipo && !movimientoImporteInvalido.value && !errorDescripcionMovimiento.value;
});

// F-19: exportación con escape CSV y neutralización de fórmulas (src/utils/csv.js)
const COLUMNAS_CSV = ['Concepto', 'Descripción', 'Ahorrado', 'Fecha Objetivo', 'Periodicidad', 'Ahorro sugerido', 'Fecha Movimiento', 'Tipo Movimiento', 'Importe Movimiento', 'Descripción Movimiento'];

const exportCSV = () => {
    const exportData = (savings, movimientos, filename, formatDate) => {
        // Un ahorro sin movimientos genera una fila de 6 campos (las cuatro últimas columnas quedan vacías)
        const filas = savings.flatMap((saving) => {
            const savingData = [
                saving.concepto,
                saving.descripcion,
                formatearImporteEditable(saving.ahorrado), // Dos decimales con coma, o vacío si no tiene valor (U-47)
                saving.fecha_objetivo ? formatDate(saving.fecha_objetivo) : '',
                saving.periodicidad,
                formatearImporteEditable(saving.importe_periodico)
            ];
            if (movimientos[saving.id] && movimientos[saving.id].length > 0) {
                return movimientos[saving.id].map((mov) => [...savingData, formatDate(mov.fecha), mov.tipo, formatearImporteEditable(mov.importe), mov.descripcion]);
            } else {
                return [savingData];
            }
        });

        const csvContent = construirCsv(COLUMNAS_CSV, filas);

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);
        link.setAttribute('download', filename);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    exportData(savings.value, movimientos.value, 'savings.csv', formatDate);
};

onMounted(async () => {
    await fetchSavings();
    await fetchPeriodicidades(); // Llamar a fetchPeriodicidades para cargar las opciones de periodicidad
    await fetchAllMovimientos(); // Precargar todos los movimientos
});
</script>

<template>
    <div class="flex flex-col">
        <div class="card">
            <div class="font-semibold text-xl mb-4"></div>
            <Toolbar class="mb-6">
                <template #start>
                    <Button label="Nuevo" icon="pi pi-plus" severity="secondary" class="mr-2" @click="openNewSaving" />
                    <Button label="Borrar" icon="pi pi-trash" severity="secondary" class="mr-2" @click="confirmDeleteSelectedSavings" :disabled="!selectedSavings.length" />
                    <Button label="Actualizar" icon="pi pi-refresh" severity="secondary" class="mr-2" @click="updateSavings" />
                    <Button :label="isExpanded ? 'Contraer todo' : 'Expandir todo'" :icon="isExpanded ? 'pi pi-chevron-right' : 'pi pi-chevron-down'" severity="secondary" class="mr-2" @click="toggleExpandCollapseAll" />
                    <Button :label="showInactive ? 'Ocultar inactivos' : 'Mostrar inactivos'" :icon="showInactive ? 'pi pi-eye-slash' : 'pi pi-eye'" severity="secondary" class="mr-2" @click="toggleShowInactive" :disabled="!hasInactiveSavings" />
                </template>
                <template #end>
                    <Button label="Exportar" icon="pi pi-upload" severity="secondary" @click="exportCSV" />
                </template>
            </Toolbar>
        </div>

        <div class="card">
            <div class="font-semibold text-xl mb-4 flex items-center gap-2">Ahorros <i class="pi pi-question-circle" v-tooltip.top="'Partidas de dinero que se guardan para un fin concreto'"></i></div>
            <DataTable
                ref="dt_ahorros"
                v-model:selection="selectedSavings"
                :value="visibleSavings"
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
                    <div class="text-center p-4">No hay ahorros a mostrar.</div>
                </template>
                <Column expander style="width: 5rem" />
                <Column field="concepto" header="Concepto" sortable style="min-width: 4rem">
                    <template #body="savingsSlotProps">
                        <i v-if="savingsSlotProps.data.es_privado === 1" class="pi pi-lock mr-2" v-tooltip.top="'Privado: solo lo ven su propietario y los administradores'"></i>{{ savingsSlotProps.data.concepto }}
                    </template>
                </Column>
                <Column field="descripcion" header="Descripción" sortable style="min-width: 12rem"> </Column>
                <Column field="ahorrado" header="Ahorrado" sortable style="min-width: 4rem">
                    <template #body="savingsSlotProps">
                        <span :class="{ 'text-green-500': savingsSlotProps.data.ahorrado >= 0, 'text-red-500': savingsSlotProps.data.ahorrado < 0 }">
                            {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(savingsSlotProps.data.ahorrado) }}
                        </span>
                    </template>
                </Column>
                <Column field="fecha_objetivo" header="Fecha objetivo" sortable style="min-width: 8rem">
                    <template #body="savingsSlotProps">
                        {{ savingsSlotProps.data.fecha_objetivo ? $formatDate(savingsSlotProps.data.fecha_objetivo) : '' }}
                    </template>
                </Column>
                <Column field="periodicidad" header="Periodicidad" sortable style="min-width: 4rem">
                    <template #body="savingsSlotProps">
                        {{ capitalizar(savingsSlotProps.data.periodicidad) }}
                    </template>
                </Column>
                <Column field="importe_periodico" header="Ahorro sugerido" sortable style="min-width: 4rem">
                    <template #body="savingsSlotProps">
                        {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(savingsSlotProps.data.importe_periodico) }}
                    </template>
                </Column>
                <Column :exportable="false">
                    <template #body="savingsSlotProps">
                        <Button icon="pi pi-pencil" outlined rounded class="mr-2" @click="editSaving(savingsSlotProps.data)" />
                        <Button icon="pi pi-plus" outlined rounded class="mr-2" @click="openNewMovimiento(savingsSlotProps.data.id)" />
                        <Button icon="pi pi-trash" outlined rounded severity="danger" @click="confirmDeleteSaving(savingsSlotProps.data)" />
                    </template>
                </Column>
                <template #expansion="savingsSlotProps">
                    <div class="p-4">
                        <h5>Movimientos del ahorro {{ savingsSlotProps.data.concepto }}</h5>
                        <DataTable :value="movimientos[savingsSlotProps.data.id]" sortField="fecha" :sortOrder="1" removableSort>
                            <Column field="fecha" header="Fecha" sortable style="min-width: 8rem">
                                <template #body="movimientoSlotProps">
                                    {{ $formatDate(movimientoSlotProps.data.fecha) }}
                                </template>
                            </Column>
                            <Column field="tipo" header="Tipo" sortable style="min-width: 4rem"></Column>
                            <Column field="importe" header="Importe" sortable style="min-width: 4rem">
                                <template #body="movimientoSlotProps">
                                    <span :class="{ 'text-green-500': movimientoSlotProps.data.importe >= 0, 'text-red-500': movimientoSlotProps.data.importe < 0 }">
                                        {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(movimientoSlotProps.data.importe) }}
                                    </span>
                                </template>
                            </Column>
                            <Column field="descripcion" header="Descripción" sortable style="min-width: 12rem"></Column>
                            <Column :exportable="false" style="min-width: 12rem">
                                <template #body="movimientoSlotProps">
                                    <Button icon="pi pi-pencil" outlined rounded class="mr-2" @click="editMovimiento(movimientoSlotProps.data)" />
                                    <Button icon="pi pi-trash" outlined rounded severity="danger" @click="deleteMovimiento(movimientoSlotProps.data)" />
                                </template>
                            </Column>
                        </DataTable>
                    </div>
                </template>
            </DataTable>
        </div>
    </div>

    <Dialog v-model:visible="savingMovimientoDialog" :style="{ width: '450px' }" header="Detalle del movimiento" :modal="true">
        <div class="flex flex-col gap-6">
            <div class="grid grid-cols-12 gap-4">
                <div class="col-span-3">
                    <label for="importe" class="block font-bold mb-3">Importe</label>
                    <ImporteInput id="importe" ref="movimientoImporteInputRef" v-model="movimiento.importe" :min="-IMPORTE_MAXIMO_AHORRO" :max="IMPORTE_MAXIMO_AHORRO" autofocus @update:invalid="movimientoImporteInvalido = $event" />
                </div>
                <div class="col-span-5">
                    <label for="fecha" class="block font-bold mb-3">Fecha</label>
                    <DatePicker id="fecha" v-model="movimiento.fecha" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar fluid />
                </div>
                <div class="col-span-4">
                    <label for="tipo" class="block font-bold mb-3">Tipo</label>
                    <Select
                        id="tipo"
                        v-model="movimiento.tipo"
                        :options="[
                            { label: 'Regular', value: 'regular' },
                            { label: 'Extraordinario', value: 'extraordinario' }
                        ]"
                        optionValue="value"
                        optionLabel="label"
                        fluid
                    />
                </div>
            </div>
            <div>
                <label for="descripcion" class="block font-bold mb-3">Descripción</label>
                <Textarea id="descripcion" v-model="movimiento.descripcion" rows="3" cols="20" fluid />
                <small v-if="errorDescripcionMovimiento" class="text-red-500">{{ errorDescripcionMovimiento }}</small>
            </div>
        </div>

        <template #footer>
            <Button label="Cancelar" icon="pi pi-times" text @click="savingMovimientoDialog = false" />
            <Button label="Guardar" icon="pi pi-check" @click="saveMovimiento" :disabled="!isMovimientoFormValid || guardandoMovimiento" :loading="guardandoMovimiento" />
        </template>
    </Dialog>

    <Dialog v-model:visible="savingDialog" :style="{ width: '450px' }" header="Detalle del ahorro" :modal="true">
        <div class="flex flex-col gap-6">
            <div>
                <label for="concepto" class="block font-bold mb-3">Concepto</label>
                <InputText id="concepto" v-model.trim="saving.concepto" required="true" autofocus fluid />
                <small v-if="saving.concepto.trim() === ''" class="text-red-500">El concepto es obligatorio</small>
                <small v-else-if="errorConcepto" class="text-red-500">{{ errorConcepto }}</small>
            </div>
            <div>
                <label for="descripcion" class="block font-bold mb-3">Descripción</label>
                <Textarea id="descripcion" v-model="saving.descripcion" rows="3" cols="20" fluid />
                <small v-if="errorDescripcion" class="text-red-500">{{ errorDescripcion }}</small>
            </div>
            <div class="flex gap-6">
                <div class="flex-1">
                    <label for="ahorrado" class="block font-bold mb-3">Ahorrado</label>
                    <ImporteInput id="ahorrado" ref="ahorradoInputRef" v-model="saving.ahorrado" :min="-IMPORTE_MAXIMO_AHORRO" :max="IMPORTE_MAXIMO_AHORRO" :disabled="savingHasMovimientos" @update:invalid="ahorradoInvalido = $event" />
                    <small v-if="savingHasMovimientos" class="text-gray-500">Bloqueado: el ahorro ya tiene movimientos. Para corregirlo, añade un movimiento positivo o negativo.</small>
                </div>
                <div class="flex-1">
                    <label for="fecha_objetivo" class="block font-bold mb-3">Fecha objetivo</label>
                    <DatePicker id="fecha_objetivo" v-model="saving.fecha_objetivo" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar fluid />
                </div>
            </div>
            <div class="flex gap-6">
                <div class="flex-1">
                    <label for="periodicidad" class="block font-bold mb-3">Periodicidad</label>
                    <Select id="periodicidad" v-model="saving.periodicidad" :options="periodicidades" optionValue="value" optionLabel="label" fluid />
                </div>
                <div class="flex-1">
                    <label for="importe_periodico" class="block font-bold mb-3">Ahorro sugerido</label>
                    <ImporteInput
                        id="importe_periodico"
                        ref="importePeriodicoInputRef"
                        v-model="saving.importe_periodico"
                        :min="0"
                        :max="IMPORTE_MAXIMO_AHORRO"
                        mensajeMinimo="El ahorro sugerido no puede ser negativo."
                        @update:invalid="importePeriodicoInvalido = $event"
                    />
                </div>
            </div>
            <div class="flex items-center gap-3">
                <ToggleSwitch inputId="activo" :modelValue="saving.activo === 1" @update:modelValue="(value) => (saving.activo = value ? 1 : 0)" />
                <label for="activo" class="font-bold">{{ saving.activo === 1 ? 'Ahorro activo' : 'Ahorro inactivo' }}</label>
            </div>
            <PrivacidadToggle v-if="mostrarPrivacidad" v-model="saving.es_privado" input-id="es_privado" modulo="ahorros" />
        </div>

        <template #footer>
            <Button label="Cancelar" icon="pi pi-times" text @click="hideDialog" />
            <Button label="Guardar" icon="pi pi-check" @click="guardarAhorro" :disabled="!isFormValid || guardandoAhorro" :loading="guardandoAhorro" />
        </template>
    </Dialog>

    <Dialog v-model:visible="deleteSavingDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
        <div class="flex items-center gap-4">
            <i class="pi pi-exclamation-triangle !text-3xl" />
            <span v-if="saving"
                >¿Seguro que quieres borrar el ahorro <b>{{ saving.concepto }}</b
                >?</span
            >
        </div>
        <template #footer>
            <Button label="No" icon="pi pi-times" autofocus text @click="deleteSavingDialog = false" />
            <Button label="Sí" icon="pi pi-check" @click="deleteSaving" />
        </template>
    </Dialog>

    <Dialog v-model:visible="deleteSelectedSavingsDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
        <div class="flex items-center gap-4">
            <i class="pi pi-exclamation-triangle !text-3xl" />
            <span v-if="selectedSavings.length">¿Seguro que quieres borrar los ahorros seleccionados?</span>
        </div>
        <template #footer>
            <Button label="No" icon="pi pi-times" autofocus text @click="deleteSelectedSavingsDialog = false" />
            <Button label="Sí" icon="pi pi-check" text @click="deleteSelectedSavings" />
        </template>
    </Dialog>
</template>

<style scoped>
.expander-green {
    background-color: green !important;
}
</style>
