<script setup>
import ImporteInput from '@/components/ImporteInput.vue';
import { useEnvioUnico } from '@/composables/useEnvioUnico';
import { AccService } from '@/service/AccService';
import { getApiErrorMessage } from '@/utils/apiError';
import { construirCsv, ibanSeguro } from '@/utils/csv';
import { formatearImporteEditable } from '@/utils/importeFormato';
import { capitalizar, errorBytes, errorIdentificativo, errorLongitud } from '@/utils/texto';
import { useToast } from 'primevue/usetoast';
import { computed, onMounted, ref } from 'vue';

// Espejo de IMPORTE_MAXIMO_CUENTA en backend/src/utils/validacionCuentas.mjs (DECIMAL(12,2), F-74, U-33)
const IMPORTE_MAXIMO_CUENTA = 9999999999.99;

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
const saldoInvalido = ref(false);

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
            nombre: capitalizar(acc.nombre)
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
            label: capitalizar(tipo),
            value: tipo
        }));
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al obtener los tipos: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al obtener los tipos:', error);
    }
};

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
    saldoInvalido.value = false;
    accountDialog.value = true;
}

function hideDialog() {
    accountDialog.value = false;
    deleteAccountDialog.value = false;
    deleteSelectedAccountsDialog.value = false;
}

async function saveAccount() {
    if (saldoInputRef.value && !saldoInputRef.value.confirmar()) return;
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

// U-49: un segundo clic mientras guarda crearía otro registro
const [guardandoCuenta, guardarCuenta] = useEnvioUnico(saveAccount);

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
    saldoInvalido.value = false;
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

// Los límites de backend/src/utils/validacionCuentas.mjs; la descripción es TEXT y se mide en bytes
const errorNombre = computed(() => errorIdentificativo('El nombre', account.value.nombre, 50));
const errorIban = computed(() => errorLongitud('El IBAN', account.value.iban?.trim(), 34));
const errorDescripcion = computed(() => errorBytes('La descripción es demasiado larga.', account.value.descripcion));

const isFormValid = computed(() => {
    return account.value.nombre.trim() !== '' && account.value.tipo !== '' && !saldoInvalido.value && !errorNombre.value && !errorIban.value && !errorDescripcion.value;
});

// F-19: exportación con escape CSV y neutralización de fórmulas (src/utils/csv.js)
const COLUMNAS_CSV = ['Nombre', 'Tipo', 'IBAN', 'Saldo Actual', 'Descripción'];

const exportCSV = () => {
    const exportData = (data, filename) => {
        // Formateo para CSV:
        // - IBAN: ibanSeguro lo mantiene como fórmula de texto (`="<valor>"`) para forzar a Excel
        //   a tratarlo como texto y evitar la notación científica en números largos.
        // - Saldo Actual: dos decimales con coma, o vacío si no tiene valor (U-47).
        const csvContent = construirCsv(
            COLUMNAS_CSV,
            data.map((item) => [item.nombre, item.tipo, ibanSeguro(item.iban), formatearImporteEditable(item.saldo_actual), item.descripcion])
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
                        {{ capitalizar(slotProps.data.tipo) }}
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
                <small v-else-if="errorNombre" class="text-red-500">{{ errorNombre }}</small>
            </div>
            <div>
                <label for="iban" class="block font-bold mb-3">IBAN</label>
                <InputText id="iban" v-model.trim="account.iban" fluid />
                <small v-if="errorIban" class="text-red-500">{{ errorIban }}</small>
                <small v-else class="text-gray-500">Opcional. Si se deja vacío, la cuenta se guarda sin IBAN.</small>
            </div>
            <div class="flex gap-6">
                <div class="flex-1">
                    <label for="tipo" class="block font-bold mb-3">Tipo</label>
                    <Select id="tipo" v-model="account.tipo" :options="tipos" optionValue="value" optionLabel="label" fluid />
                    <small v-if="account.tipo === ''" class="text-red-500">El tipo es obligatorio</small>
                </div>
                <div class="flex-1">
                    <label for="saldo_actual" class="block font-bold mb-3">Saldo actual</label>
                    <ImporteInput
                        id="saldo_actual"
                        ref="saldoInputRef"
                        v-model="account.saldo_actual"
                        :min="-IMPORTE_MAXIMO_CUENTA"
                        :max="IMPORTE_MAXIMO_CUENTA"
                        mensajeRango="El saldo actual debe estar entre -9.999.999.999,99 € y 9.999.999.999,99 €."
                        @update:invalid="saldoInvalido = $event"
                    />
                </div>
            </div>
            <div>
                <label for="descripcion" class="block font-bold mb-3">Descripción</label>
                <Textarea id="descripcion" v-model="account.descripcion" rows="3" cols="20" fluid />
                <small v-if="errorDescripcion" class="text-red-500">{{ errorDescripcion }}</small>
            </div>
        </div>

        <template #footer>
            <Button label="Cancelar" icon="pi pi-times" text @click="hideDialog" />
            <Button label="Guardar" icon="pi pi-check" @click="guardarCuenta" :disabled="!isFormValid || guardandoCuenta" :loading="guardandoCuenta" />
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
