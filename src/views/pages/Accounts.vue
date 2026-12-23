<script setup>
import { AccService } from '@/service/AccService';
import { getApiErrorMessage } from '@/utils/apiError';
import { construirCsv, ibanSeguro } from '@/utils/csv';
import { useToast } from 'primevue/usetoast';
import { computed, onMounted, ref, watch } from 'vue';

// Espejo de IMPORTE_MAXIMO_CUENTA en backend/src/utils/validacionCuentas.mjs (DECIMAL(12,2), F-74, U-33)
const IMPORTE_MAXIMO_CUENTA = 9999999999.99;
const SALDO_ARIA_PT = {
    pcInputText: {
        root: {
            'aria-valuemin': String(-IMPORTE_MAXIMO_CUENTA),
            'aria-valuemax': String(IMPORTE_MAXIMO_CUENTA)
        }
    }
};

const accounts = ref([]);
const selectedAccounts = ref([]);
const toast = useToast();

const account = ref({
    id: null,
    nombre: '',
    tipo: '',
    iban: '',
    saldo_actual: 0,
    descripcion: '',
    activa: 1
});

const accountDialog = ref(false);
const saldoInputRef = ref(null);
const saldoActualEnEdicion = ref(0);

watch(
    () => account.value.saldo_actual,
    (valor) => {
        saldoActualEnEdicion.value = valor;
    }
);

function onSaldoInput({ value }) {
    saldoActualEnEdicion.value = value;
}

const saldoFueraDeRango = computed(() => {
    const valor = saldoActualEnEdicion.value;
    if (valor === null || valor === undefined || valor === '' || valor === '-') return false;
    const numero = Number(valor);
    return Number.isFinite(numero) && Math.abs(numero) > IMPORTE_MAXIMO_CUENTA;
});

// Evita pasar :invalid reactivo a InputNumber: al cambiar una prop durante la escritura, PrimeVue
// re-renderiza InputText con :defaultValue="formattedValue" y pisa lo tecleado antes del blur.
watch(
    saldoFueraDeRango,
    (invalido) => {
        const inputEl = saldoInputRef.value?.$el?.querySelector('input');
        if (!inputEl) return;
        if (invalido) {
            inputEl.setAttribute('aria-invalid', 'true');
            inputEl.classList.add('p-invalid');
        } else {
            inputEl.removeAttribute('aria-invalid');
            inputEl.classList.remove('p-invalid');
        }
    },
    { flush: 'post' }
);

// DC-30: copia de la cuenta al abrir el diálogo de edición, para avisar si se guarda sin cambios
const accountOriginal = ref(null);
const snapshotAccount = (a) => JSON.parse(JSON.stringify(a));
const deleteAccountDialog = ref(false);
const deleteSelectedAccountsDialog = ref(false);

const tipos = ref([]); // Inicializar como un array vacío

const fetchAccounts = async () => {
    try {
        const data = await AccService.getAccounts();
        accounts.value = data.map((acc) => ({
            ...acc,
            nombre: acc.nombre.charAt(0).toUpperCase() + acc.nombre.slice(1)
        }));
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al actualizar las cuentas: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al actualizar las cuentas:', error);
    }
};

const fetchTipos = async () => {
    try {
        const data = await AccService.getTipos();
        tipos.value = data.map((tipo) => ({
            label: capitalizeFirstLetter(tipo),
            value: tipo
        }));
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al obtener los tipos: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al obtener los tipos:', error);
    }
};

function capitalizeFirstLetter(string) {
    return string.charAt(0).toUpperCase() + string.slice(1);
}

function updateAccounts() {
    fetchAccounts();
    toast.add({ severity: 'success', summary: 'Actualizado', detail: 'Cuentas actualizadas.', life: 3000 });
}

const confirmDeleteSelectedAccounts = () => {
    deleteSelectedAccountsDialog.value = true;
};

const deleteSelectedAccounts = async () => {
    try {
        const accountIds = selectedAccounts.value.map((acc) => acc.id);
        await AccService.deleteAccounts(accountIds);
        fetchAccounts(); // Refresh the list after deletion
        toast.add({ severity: 'success', summary: 'Borrada', detail: 'Cuentas borradas con exito.', life: 3000 });
        deleteSelectedAccountsDialog.value = false;
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al borrar las cuentas: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al borrar las cuentas:', error);
    }
};

function openNewAccount() {
    account.value = {
        id: null,
        nombre: '',
        tipo: '',
        iban: '',
        saldo_actual: 0,
        descripcion: '',
        activa: 1
    };
    accountOriginal.value = null;
    saldoActualEnEdicion.value = 0;
    accountDialog.value = true;
}

function hideDialog() {
    accountDialog.value = false;
    deleteAccountDialog.value = false;
    deleteSelectedAccountsDialog.value = false;
}

async function saveAccount() {
    try {
        // DC-30: guardar sin haber tocado nada no envía nada: avisa y cierra el diálogo
        if (account.value.id && accountOriginal.value && JSON.stringify(account.value) === JSON.stringify(accountOriginal.value)) {
            toast.add({ severity: 'success', summary: 'Sin cambios', detail: 'No se ha cambiado nada.', life: 3000 });
            hideDialog();
            return;
        }
        // El IBAN es opcional: se envía NULL cuando está vacío (F-06)
        await AccService.saveAccount({ ...account.value, iban: account.value.iban?.trim() || null });
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Cuenta guardada!', life: 5000 });
        fetchAccounts();
        hideDialog();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al guardar la cuenta: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al guardar la cuenta:', error);
    }
}

function editAccount(acc) {
    console.log('editAccount(). Tipo de cuenta inicial:', acc.tipo);
    account.value = {
        id: acc.id,
        nombre: acc.nombre,
        tipo: acc.tipo,
        iban: acc.iban,
        saldo_actual: acc.saldo_actual,
        descripcion: acc.descripcion || '',
        activa: acc.activa
    };
    accountOriginal.value = snapshotAccount(account.value);
    saldoActualEnEdicion.value = account.value.saldo_actual;
    accountDialog.value = true;
    console.log('editAccount(). Tipo de cuenta final:', account.value.tipo);
}

function confirmDeleteAccount(acc) {
    account.value = acc;
    deleteAccountDialog.value = true;
}

async function deleteAccount() {
    try {
        await AccService.deleteAccounts([account.value.id]);
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Cuenta eliminada', life: 3000 });
        fetchAccounts();
        hideDialog();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al eliminar la cuenta: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al eliminar la cuenta:', error);
    }
}

const isFormValid = computed(() => {
    return account.value.nombre.trim() !== '' && account.value.tipo !== '' && !saldoFueraDeRango.value;
});

// F-19: exportación con escape CSV y neutralización de fórmulas (src/utils/csv.js)
const COLUMNAS_CSV = ['Nombre', 'Tipo', 'IBAN', 'Saldo Actual', 'Descripción'];

const exportCSV = () => {
    const exportData = (data, filename) => {
        // Formateo para CSV:
        // - IBAN: ibanSeguro lo mantiene como fórmula de texto (`="<valor>"`) para forzar a Excel
        //   a tratarlo como texto y evitar la notación científica en números largos.
        // - Saldo Actual: Se formatea a 2 decimales y se reemplaza el punto por una coma para compatibilidad con formatos regionales.
        const csvContent = construirCsv(
            COLUMNAS_CSV,
            data.map((item) => [item.nombre, item.tipo, ibanSeguro(item.iban), parseFloat(item.saldo_actual).toFixed(2).replace('.', ','), item.descripcion])
        );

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

    exportData(accounts.value, 'accounts.csv');
};

onMounted(() => {
    fetchAccounts();
    fetchTipos(); // Llamar a fetchTipos para cargar las opciones de tipo
});
</script>

<template>
    <div class="flex flex-col">
        <div class="card">
            <div class="font-semibold text-xl mb-4"></div>
            <Toolbar class="mb-6">
                <template #start>
                    <Button label="Nueva" icon="pi pi-plus" severity="secondary" class="mr-2" @click="openNewAccount" />
                    <Button label="Borrar" icon="pi pi-trash" severity="secondary" class="mr-2" @click="confirmDeleteSelectedAccounts" :disabled="!selectedAccounts.length" />
                    <Button label="Actualizar" icon="pi pi-refresh" severity="secondary" class="mr-2" @click="updateAccounts" />
                </template>
                <template #end>
                    <Button label="Exportar" icon="pi pi-upload" severity="secondary" @click="exportCSV" />
                </template>
            </Toolbar>
        </div>

        <div class="card">
            <div class="font-semibold text-xl mb-4">Cuentas</div>
            <DataTable ref="dt_cuentas" v-model:selection="selectedAccounts" :value="accounts" dataKey="id" responsiveLayout="scroll" selectionMode="multiple" sortMode="multiple" removableSort stripedRows>
                <template #empty>
                    <div class="text-center p-4">No hay cuentas a mostrar.</div>
                </template>
                <Column field="nombre" header="Nombre" sortable style="min-width: 4rem"></Column>
                <Column field="tipo" header="Tipo" sortable style="min-width: 4rem">
                    <template #body="slotProps">
                        {{ capitalizeFirstLetter(slotProps.data.tipo) }}
                    </template>
                </Column>
                <Column field="iban" header="IBAN" sortable style="min-width: 12rem"></Column>
                <Column field="saldo_actual" header="Saldo actual" sortable style="min-width: 4rem">
                    <template #body="slotProps">
                        {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(slotProps.data.saldo_actual ?? 0) }}
                    </template>
                </Column>
                <Column field="descripcion" header="Descripción" sortable style="min-width: 12rem"></Column>
                <Column :exportable="false">
                    <template #body="accountsSlotProps">
                        <Button icon="pi pi-pencil" outlined rounded class="mr-2" @click="editAccount(accountsSlotProps.data)" />
                        <Button icon="pi pi-trash" outlined rounded severity="danger" @click="confirmDeleteAccount(accountsSlotProps.data)" />
                    </template>
                </Column>
            </DataTable>
        </div>
    </div>

    <Dialog v-model:visible="accountDialog" :style="{ width: '450px' }" header="Detalle de la cuenta" :modal="true">
        <div class="flex flex-col gap-6">
            <div>
                <label for="nombre" class="block font-bold mb-3">Nombre</label>
                <InputText id="nombre" v-model.trim="account.nombre" required="true" autofocus fluid />
                <small v-if="account.nombre.trim() === ''" class="text-red-500">El nombre es obligatorio</small>
            </div>
            <div>
                <label for="iban" class="block font-bold mb-3">IBAN</label>
                <InputText id="iban" v-model.trim="account.iban" fluid />
                <small class="text-gray-500">Opcional. Si se deja vacío, la cuenta se guarda sin IBAN.</small>
            </div>
            <div class="flex gap-6">
                <div class="flex-1">
                    <label for="tipo" class="block font-bold mb-3">Tipo</label>
                    <Select id="tipo" v-model="account.tipo" :options="tipos" optionValue="value" optionLabel="label" fluid />
                    <small v-if="account.tipo === ''" class="text-red-500">El tipo es obligatorio</small>
                </div>
                <div class="flex-1">
                    <label for="saldo_actual" class="block font-bold mb-3">Saldo actual</label>
                    <InputNumber ref="saldoInputRef" id="saldo_actual" v-model="account.saldo_actual" mode="currency" currency="EUR" locale="es-ES" :pt="SALDO_ARIA_PT" fluid @input="onSaldoInput" />
                    <small v-if="saldoFueraDeRango" class="text-red-500">El saldo actual debe estar entre -9.999.999.999,99 € y 9.999.999.999,99 €.</small>
                </div>
            </div>
            <div>
                <label for="descripcion" class="block font-bold mb-3">Descripción</label>
                <Textarea id="descripcion" v-model="account.descripcion" rows="3" cols="20" :maxlength="255" fluid />
                <small v-if="account.descripcion.length > 255" class="text-red-500">La descripción no puede tener más de 255 caracteres.</small>
                <small v-else-if="account.descripcion.length >= 254" class="text-red-500">La descripción no puede tener más de 255 caracteres</small>
            </div>
        </div>

        <template #footer>
            <Button label="Cancelar" icon="pi pi-times" text @click="hideDialog" />
            <Button label="Guardar" icon="pi pi-check" @click="saveAccount" :disabled="!isFormValid" />
        </template>
    </Dialog>

    <Dialog v-model:visible="deleteAccountDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
        <div class="flex items-center gap-4">
            <i class="pi pi-exclamation-triangle !text-3xl" />
            <span v-if="account"
                >¿Seguro que quieres borrar la cuenta <b>{{ account.nombre }}</b
                >?</span
            >
        </div>
        <template #footer>
            <Button label="No" icon="pi pi-times" autofocus text @click="deleteAccountDialog = false" />
            <Button label="Sí" icon="pi pi-check" @click="deleteAccount" />
        </template>
    </Dialog>

    <Dialog v-model:visible="deleteSelectedAccountsDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
        <div class="flex items-center gap-4">
            <i class="pi pi-exclamation-triangle !text-3xl" />
            <span v-if="selectedAccounts.length">¿Seguro que quieres borrar las cuentas seleccionadas?</span>
        </div>
        <template #footer>
            <Button label="No" icon="pi pi-times" autofocus text @click="deleteSelectedAccountsDialog = false" />
            <Button label="Sí" icon="pi pi-check" text @click="deleteSelectedAccounts" />
        </template>
    </Dialog>
</template>
