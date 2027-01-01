<script setup>
import { useEnvioUnico } from '@/composables/useEnvioUnico';
import { CatsService } from '@/service/CatsService';
import { getApiErrorMessage } from '@/utils/apiError';
import { construirCsv } from '@/utils/csv';
import { capitalizar, errorIdentificativo, errorLongitud, longitudCaracteres } from '@/utils/texto';
import { useToast } from 'primevue/usetoast';
import { computed, onMounted, ref } from 'vue';

const categories = ref([]);
const selectedCategories = ref([]);
const toast = useToast();

const category = ref({
    id: null,
    nombre: '',
    descripcion: ''
});

const categoryDialog = ref(false);

// DC-30: copia de la categoría al abrir el diálogo de edición, para avisar si se guarda sin cambios
// (el nombre se compara en minúsculas: en la base de datos va en minúsculas, DC-31)
const categoryOriginal = ref(null);
const snapshotCategory = (c) => ({ nombre: (c.nombre ?? '').trim().toLowerCase(), descripcion: c.descripcion ?? '' });
const deleteCategoryDialog = ref(false);
const LONGITUD_MAXIMA_NOMBRE = 30;
const LONGITUD_MAXIMA_DESCRIPCION = 255;
const deleteSelectedCategoriesDialog = ref(false);

// F-55: los límites son los de las columnas; el servidor responde 400 de negocio si se superan.
const errorNombre = computed(() => errorIdentificativo('El nombre', category.value.nombre, LONGITUD_MAXIMA_NOMBRE));
const errorDescripcion = computed(() => errorLongitud('La descripción', category.value.descripcion, LONGITUD_MAXIMA_DESCRIPCION));
const isSaveDisabled = computed(() => !category.value.nombre || !!errorNombre.value || !!errorDescripcion.value);

const fetchCategories = async () => {
    try {
        const data = await CatsService.getCategorias();
        categories.value = data.map((cat) => ({
            ...cat,
            nombre: capitalizar(cat.nombre)
        }));
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al actualizar las categorias: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al actualizar las categorias:', error);
    }
};

function updateCategories() {
    fetchCategories();
    toast.add({ severity: 'success', summary: 'Actualizado', detail: 'Categorias actualizadas.', life: 3000 });
}

const confirmDeleteSelectedCategories = () => {
    deleteSelectedCategoriesDialog.value = true;
};

const deleteSelectedCategories = async () => {
    try {
        const categoriaIds = selectedCategories.value.map((cat) => Number(cat.id));
        const categoriasInfo = selectedCategories.value.map((cat) => `${cat.nombre} (${cat.id})`).join(', ');
        console.log('VUE. Categorías a eliminar:', categoriasInfo);
        await CatsService.deleteCategorias({ categoriaIds });
        fetchCategories(); // Refresh the list after deletion
        toast.add({ severity: 'success', summary: 'Borrada', detail: 'Categorías borradas con exito.', life: 3000 });
        deleteSelectedCategoriesDialog.value = false;
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al borrar las categorias: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al borrar las categorias:', error);
    }
};

// F-19: exportación con escape CSV y neutralización de fórmulas (src/utils/csv.js)
const COLUMNAS_CSV = ['Nombre', 'Descripción'];

const exportCSV = () => {
    const exportData = (data, filename) => {
        const csvContent = construirCsv(
            COLUMNAS_CSV,
            data.map((item) => [item.nombre, item.descripcion])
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

    exportData(categories.value, 'categories.csv');
};

function openNewCategory() {
    category.value = {
        id: null,
        nombre: '',
        descripcion: ''
    };
    categoryOriginal.value = null;
    categoryDialog.value = true;
}

function hideDialog() {
    categoryDialog.value = false;
    deleteCategoryDialog.value = false;
    deleteSelectedCategoriesDialog.value = false;
}

async function saveCategory() {
    try {
        // DC-30: guardar sin haber tocado nada no envía nada: avisa y cierra el diálogo
        if (category.value.id && categoryOriginal.value && JSON.stringify(snapshotCategory(category.value)) === JSON.stringify(categoryOriginal.value)) {
            toast.add({ severity: 'success', summary: 'Sin cambios', detail: 'No se ha cambiado nada.', life: 3000 });
            hideDialog();
            return;
        }
        await CatsService.saveCategoria(category.value);
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Categoría guardada!', life: 5000 });
        fetchCategories();
        hideDialog();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al guardar la categoría: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al guardar la categoría:', error);
    }
}

// U-49: un segundo clic mientras guarda enviaría otra petición
const [guardandoCategoria, guardarCategoria] = useEnvioUnico(saveCategory);

function editCategory(cat) {
    category.value = { ...cat, descripcion: cat.descripcion || '' };
    categoryOriginal.value = snapshotCategory(category.value);
    categoryDialog.value = true;
}

function confirmDeleteCategory(cat) {
    category.value = cat;
    deleteCategoryDialog.value = true;
}

async function deleteCategory() {
    try {
        await CatsService.deleteCategorias({ categoriaIds: [Number(category.value.id)] }); // Asegurarse de que el ID sea un número
        toast.add({ severity: 'success', summary: 'Éxito', detail: 'Categoría eliminada', life: 3000 });
        fetchCategories();
        hideDialog();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al eliminar la categoría: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('Error al eliminar la categoría:', error);
    }
}

onMounted(() => {
    fetchCategories();
});
</script>

<template>
    <div class="flex flex-col">
        <div class="card">
            <div class="font-semibold text-xl mb-4"></div>
            <Toolbar class="mb-6">
                <template #start>
                    <Button label="Nueva" icon="pi pi-plus" severity="secondary" class="mr-2" @click="openNewCategory" />
                    <Button label="Borrar" icon="pi pi-trash" severity="secondary" class="mr-2" @click="confirmDeleteSelectedCategories" :disabled="!selectedCategories.length" />
                    <Button label="Actualizar" icon="pi pi-refresh" severity="secondary" class="mr-2" @click="updateCategories" />
                </template>
                <template #end>
                    <Button label="Exportar" icon="pi pi-upload" severity="secondary" @click="exportCSV" />
                </template>
            </Toolbar>
        </div>

        <div class="card">
            <div class="font-semibold text-xl mb-4">Categorías</div>
            <DataTable ref="dt_categorias" v-model:selection="selectedCategories" :value="categories" dataKey="id" responsiveLayout="scroll" selectionMode="multiple" sortMode="multiple" removableSort stripedRows>
                <template #empty>
                    <div class="text-center p-4">No hay categorías a mostrar.</div>
                </template>
                <Column field="nombre" header="Nombre" sortable style="min-width: 4rem"></Column>
                <Column field="descripcion" header="Descripción" sortable style="min-width: 12rem"></Column>
                <Column :exportable="false">
                    <template #body="categoriesSlotProps">
                        <Button icon="pi pi-pencil" outlined rounded class="mr-2" @click="editCategory(categoriesSlotProps.data)" />
                        <Button icon="pi pi-trash" outlined rounded severity="danger" @click="confirmDeleteCategory(categoriesSlotProps.data)" />
                    </template>
                </Column>
            </DataTable>
        </div>
    </div>

    <Dialog v-model:visible="categoryDialog" :style="{ width: '450px' }" header="Detalle de la categoría" :modal="true">
        <div class="flex flex-col gap-6">
            <div>
                <label for="nombre" class="block font-bold mb-3">Nombre</label>
                <InputText id="nombre" v-model.trim="category.nombre" required="true" autofocus fluid />
                <small v-if="!category.nombre" class="text-red-500">El nombre es obligatorio.</small>
                <small v-else-if="errorNombre" class="text-red-500">{{ errorNombre }}</small>
                <small class="text-surface-500">{{ longitudCaracteres(category.nombre) }}/{{ LONGITUD_MAXIMA_NOMBRE }}</small>
            </div>
            <div>
                <label for="descripcion" class="block font-bold mb-3">Descripción</label>
                <Textarea id="descripcion" v-model="category.descripcion" rows="3" cols="20" fluid />
                <small v-if="errorDescripcion" class="text-red-500">{{ errorDescripcion }}</small>
                <small class="text-surface-500">{{ longitudCaracteres(category.descripcion) }}/{{ LONGITUD_MAXIMA_DESCRIPCION }}</small>
            </div>
        </div>

        <template #footer>
            <Button label="Cancelar" icon="pi pi-times" text @click="hideDialog" />
            <Button label="Guardar" icon="pi pi-check" @click="guardarCategoria" :disabled="isSaveDisabled || guardandoCategoria" :loading="guardandoCategoria" />
        </template>
    </Dialog>

    <Dialog v-model:visible="deleteCategoryDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
        <div class="flex items-center gap-4">
            <i class="pi pi-exclamation-triangle !text-3xl" />
            <span v-if="category"
                >¿Seguro que quieres borrar la categoría <b>{{ category.nombre }}</b
                >?</span
            >
        </div>
        <template #footer>
            <Button label="No" icon="pi pi-times" autofocus text @click="deleteCategoryDialog = false" />
            <Button label="Sí" icon="pi pi-check" @click="deleteCategory" />
        </template>
    </Dialog>

    <Dialog v-model:visible="deleteSelectedCategoriesDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
        <div class="flex items-center gap-4">
            <i class="pi pi-exclamation-triangle !text-3xl" />
            <span v-if="selectedCategories.length">¿Seguro que quieres borrar las categorías seleccionadas?</span>
        </div>
        <template #footer>
            <Button label="No" icon="pi pi-times" autofocus text @click="deleteSelectedCategoriesDialog = false" />
            <Button label="Sí" icon="pi pi-check" text @click="deleteSelectedCategories" />
        </template>
    </Dialog>
</template>
