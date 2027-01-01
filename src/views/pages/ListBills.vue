<script setup>
import ImporteInput from '@/components/ImporteInput.vue';
import { AccService } from '@/service/AccService'; // Importar el servicio de cuentas
import { BillService } from '@/service/BillService';
import { CatsService } from '@/service/CatsService'; // Importar CatsService
import { useEnvioUnico } from '@/composables/useEnvioUnico';
import { usePrivacidad } from '@/composables/usePrivacidad';
import { permitirEditarPagados, permitirFechasFueraDeAnio } from '@/composables/useAjustesSesion';
import { anioEnCurso, cargarZonaHoraria, fechaDeCalendario, hoyEnZona } from '@/composables/useZonaHoraria';
import { getApiErrorMessage } from '@/utils/apiError';
import { construirCsv } from '@/utils/csv';
import { formatearImporte } from '@/utils/importeFormato';
import { capitalizar, errorBytes, errorIdentificativo } from '@/utils/texto';
import { anioDe, avisoPagados, avisoRechazados, motivoNoBorrable, porAnios, preguntaBorrado, preguntaLimpieza, resumenLimpieza, resumenMultiple, situacionDelRecibo } from './borradoRecibos';
import { cargoVisible, conActivoDelInterruptor, hayOcultos, recibosConInactivos } from './visibilidadRecibos';
import { FilterMatchMode } from '@primevue/core/api';
import { useToast } from 'primevue/usetoast';
import { computed, getCurrentInstance, onMounted, ref, watch } from 'vue';

const instance = getCurrentInstance();
const formatDate = instance.appContext.config.globalProperties.$formatDate; // Obtener la función global de formateo de fechas

const annualBills = ref([]);
const quarterlyBills = ref([]);
const bimonthlyBills = ref([]);
const monthlyBills = ref([]);
const inactiveBills = ref([]);
const bill = ref({
    id: null, // Añadir el parámetro id
    concepto: '',
    categoria: '',
    cuenta_id: null, // Añadir el parámetro cuenta_id
    importe: 0,
    periodicidad: '',
    fecha_inicial: null, // Nuevo campo para establecer la fecha inicial en modo automático
    cargo: Array(6)
        .fill()
        .map(() => ({
            id: null,
            fecha: null,
            estado: 'pendiente',
            comentario: '',
            activo: 1
        })),
    es_privado: 0,
    propietario_id: null
});

// DC-75: el control de privacidad se renderiza solo para el propietario del recibo o un admin
const { puedeCambiarPrivacidad } = usePrivacidad();
const mostrarPrivacidad = computed(() => puedeCambiarPrivacidad(bill.value, { esAlta: !bill.value.id }));

const billDialog = ref(false);
const billDialogTB = ref(false);
const billDialogTB_FC = ref(false);

// DC-100: el cargo del diálogo está pagado, fuera de su mes y sin el interruptor de DC-21
const cargoProtegido = ref(false);

// DC-119: el recibo del diálogo es de un ejercicio cerrado; sus datos se ven, pero no se cambian
const ejercicioCerrado = ref(false);

// DC-30: copia del recibo al abrir el diálogo de edición, para avisar si se guarda sin cambios
const billOriginal = ref(null);

// Variable para controlar el modo de programación de fechas de los recibos
// 'manual': El usuario establece cada fecha manualmente
// 'auto': Las fechas se generan automáticamente a partir de fecha_inicial
const modoFechas = ref('manual');
const anioReciboGuardado = ref(null); // DC-14: año natural del recibo en edición (el de su fecha_inicial guardada); null en un alta

const expandedRowsTrimestral = ref([]);
const expandedRowsBimestral = ref([]);
const expandedRowsMensual = ref([]);

const currentYear = computed(() => anioEnCurso()); // Año en curso en la zona horaria de los ajustes (DC-25)
const selectedYear = ref(currentYear.value); // Año cuyos recibos se muestran (DC-18)

const categorias = ref([]); // Inicializar como un array vacío
const cuentas = ref([]); // Lista de cuentas disponibles

const periodicidad = ref([
    { label: 'Anual', value: 'anual' },
    { label: 'Trimestral', value: 'trimestral' },
    { label: 'Bimestral', value: 'bimestral' },
    { label: 'Mensual', value: 'mensual' }
]);

// DC-01: estados de un cargo. `rechazado` es una devolución del banco: sigue debiendo y puede volver a `pendiente`.
const ESTADOS_CARGO = [
    { label: 'Pendiente', value: 'pendiente' },
    { label: 'Cargado', value: 'cargado' },
    { label: 'Rechazado', value: 'rechazado' }
];

// DC-18: un año anterior al actual es un ejercicio cerrado: solo se pueden editar los cargos que siguen pendientes
const anioCerrado = computed(() => selectedYear.value < currentYear.value);

// DC-119: cuenta el año del recibo, no el que se mira: un atrasado se ve desde el año en curso
const reciboCerrado = (recibo) => Number(anioDe(recibo)) < currentYear.value;

// Un cargo pagado solo se puede editar o borrar durante el mes en que vence (para rectificar); después se considera cerrado.
// Interruptor de sesión «Permitir editar/borrar recibos pagados» (Ajustes › Administrar recibos, DC-21)

function esDelMesEnCurso(fecha) {
    const hoy = hoyEnZona();
    return String(fecha).slice(0, 7) === hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0');
}

function puedeEditarCargo(cargo) {
    if (cargo.estado !== 'cargado') return true;
    return permitirEditarPagados.value || esDelMesEnCurso(cargo.fecha);
}

const MESES_POR_PERIODO = { mensual: 1, bimestral: 2, trimestral: 3, anual: 12 };

// Fechas que le faltan al recibo en el año en curso (DC-22). Debe coincidir con fechasFaltantes() del backend
function fechasFaltantesDelGrupo(grupo) {
    const paso = MESES_POR_PERIODO[grupo.periodicidad];
    const fechas = grupo.cargos
        .map((b) => (b.fecha ? String(b.fecha).slice(0, 10) : null))
        .filter(Boolean)
        .sort();
    if (!paso || !fechas.length || selectedYear.value !== currentYear.value) return [];
    const indiceMes = (fecha) => {
        const [anio, mes] = fecha.split('-').map(Number);
        return anio * 12 + (mes - 1);
    };
    const existentes = new Set(fechas.map(indiceMes));
    const indiceUltimo = Math.max(...existentes);
    if (Math.floor(indiceUltimo / 12) < currentYear.value) return [];
    const hoy = hoyEnZona();
    const hoyTexto = hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0') + '-' + String(hoy.getDate()).padStart(2, '0');
    const [anioAncla, mesAncla, diaAncla] = String(grupo.fecha_inicial ?? fechas[0])
        .slice(0, 10)
        .split('-')
        .map(Number);
    const indiceAncla = anioAncla * 12 + (mesAncla - 1);
    const faltantes = [];
    for (let indice = Math.max(indiceAncla, currentYear.value * 12); indice <= currentYear.value * 12 + 11; indice++) {
        if ((((indice - indiceAncla) % paso) + paso) % paso !== 0 || existentes.has(indice)) continue;
        const mes = (indice % 12) + 1;
        const ultimoDia = new Date(Date.UTC(currentYear.value, mes, 0)).getUTCDate();
        const fecha = currentYear.value + '-' + String(mes).padStart(2, '0') + '-' + String(Math.min(diaAncla, ultimoDia)).padStart(2, '0');
        faltantes.push({ fecha, generable: indice > indiceUltimo || fecha > hoyTexto });
    }
    return faltantes;
}

// «+»: activo si falta cualquier fecha, incluso una ya pasada (para añadirla a mano)
function puedeAnadirFecha(grupo) {
    return Boolean(grupo.activo) && fechasFaltantesDelGrupo(grupo).length > 0;
}

// «Generar nuevas fechas»: activo solo si hay fechas posteriores al último cargo o huecos cuya fecha aún no ha llegado
function puedeGenerarFechas(grupo) {
    return Boolean(grupo.activo) && fechasFaltantesDelGrupo(grupo).some((f) => f.generable);
}

// DC-101: a un recibo inactivo no se le añaden fechas, y menos si se acaba de limpiar
function ayudaFechas(grupo, texto) {
    return !grupo.activo && fechasFaltantesDelGrupo(grupo).length > 0 ? 'Reactívalo para añadir fechas' : texto;
}

// DC-18: la vista muestra los cargos del año elegido y, en el año en curso, los pendientes de años anteriores (atrasados)
async function fetchBills(periodicity) {
    const [delAnio, atrasados] = await Promise.all([BillService.getBillsByPeriodicity(periodicity, selectedYear.value), selectedYear.value === currentYear.value ? BillService.getOverdueBills(periodicity, selectedYear.value) : Promise.resolve([])]);
    return [...delAnio, ...atrasados.map((b) => ({ ...b, atrasado: true }))];
}

function copiarExpansion() {
    return { trimestral: { ...expandedRowsTrimestral.value }, bimestral: { ...expandedRowsBimestral.value }, mensual: { ...expandedRowsMensual.value } };
}

function restaurarExpansion(copia) {
    expandedRowsTrimestral.value = { ...copia.trimestral };
    expandedRowsBimestral.value = { ...copia.bimestral };
    expandedRowsMensual.value = { ...copia.mensual };
    checkGlobalExpandState();
}

// Recarga en silencio todas las periodicidades. Por defecto conserva los recibos expandidos; al cambiar de año se contraen
async function reloadBills({ conservarExpansion = true } = {}) {
    const copia = copiarExpansion();
    try {
        [annualBills.value, quarterlyBills.value, bimonthlyBills.value, monthlyBills.value] = await Promise.all([fetchBills('anual'), fetchBills('trimestral'), fetchBills('bimestral'), fetchBills('mensual')]);
        if (conservarExpansion) {
            restaurarExpansion(copia);
        } else {
            contraer('all');
        }
    } catch (error) {
        // U-27: un cambio de año fallido no puede dejar las filas del año anterior bajo la etiqueta del nuevo
        if (!conservarExpansion) [annualBills.value, quarterlyBills.value, bimonthlyBills.value, monthlyBills.value] = [[], [], [], []];
        toast.add({ severity: 'error', summary: 'Error', detail: 'Error al cargar los recibos del año ' + selectedYear.value + ': ' + getApiErrorMessage(error), life: 5000 });
        console.error('reloadBills(). Error:', error);
    }
}

function changeYear(delta) {
    selectedYear.value += delta;
    reloadBills({ conservarExpansion: false });
}

function resetYear() {
    if (selectedYear.value !== currentYear.value) {
        selectedYear.value = currentYear.value;
        reloadBills({ conservarExpansion: false });
    }
}

onMounted(async () => {
    await cargarZonaHoraria(); // La zona horaria de los ajustes fija el año en curso (DC-25)
    selectedYear.value = anioEnCurso();
    try {
        [annualBills.value, quarterlyBills.value, bimonthlyBills.value, monthlyBills.value, inactiveBills.value] = await Promise.all([
            fetchBills('anual'),
            fetchBills('trimestral'),
            fetchBills('bimestral'),
            fetchBills('mensual'),
            BillService.getInactiveBills() // Nuevo endpoint para obtener recibos inactivos
        ]);
    } catch (error) {
        // U-27: un fallo de la carga inicial dejaba las cuatro tarjetas vacías sin ninguna explicación
        [annualBills.value, quarterlyBills.value, bimonthlyBills.value, monthlyBills.value, inactiveBills.value] = [[], [], [], [], []];
        toast.add({ severity: 'error', summary: 'Error', detail: 'Error al cargar los recibos: ' + getApiErrorMessage(error), life: 5000 });
        console.error('onMounted. Error al cargar los recibos:', error);
    }

    // U-18: cuentas y categorías son compartidas, pero su lectura exige su propio permiso.
    // Si falta, Recibos sigue funcionando y se avisa de que los desplegables están incompletos.
    try {
        const categoriasData = await CatsService.getCategorias();
        categorias.value = categoriasData.map((cat) => ({
            label: capitalizar(cat.nombre),
            value: cat.nombre
        }));
    } catch (error) {
        console.error('onMounted. No se pudieron cargar las categorías:', error);
        toast.add({ severity: 'warn', summary: 'Aviso', detail: 'No se pudieron cargar las categorías: revisa tus permisos de categorías.', life: 6000 });
    }

    try {
        const cuentasData = await AccService.getAccounts();
        cuentas.value = cuentasData.map((cuenta) => ({
            // DC-31: mismo criterio que la tabla de Cuentas
            label: capitalizar(cuenta.nombre),
            value: cuenta.id
        }));
    } catch (error) {
        console.error('onMounted. No se pudieron cargar las cuentas:', error);
        toast.add({ severity: 'warn', summary: 'Aviso', detail: 'No se pudieron cargar las cuentas: revisa tus permisos de cuentas.', life: 6000 });
    }
});

// Función para generar nuevas fechas para un recibo específico
// Esta función llama al endpoint del backend para generar fechas adicionales
// para un recibo que usa el modo automático
async function generateDates(reciboId) {
    try {
        const response = await BillService.generateBillDates(reciboId);
        toast.add({ severity: 'success', summary: 'Éxito', detail: response.message, life: 3000 });
        // Actualizar la lista de recibos para mostrar las nuevas fechas generadas
        reloadBills();
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al generar nuevas fechas: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('generateDates(). Error:', error);
    }
}

// >>>> Menú de la tarjeta
const cardMenu = ref([]);
const menuRef = ref(null);

function toggleCardMenu(event, periodicity) {
    cardMenu.value = [
        { label: 'Añadir', icon: 'pi pi-fw pi-plus', disabled: anioCerrado.value, command: () => openNew(periodicity) },
        { label: 'Actualizar', icon: 'pi pi-fw pi-refresh', command: () => updateBills(periodicity) },
        { label: 'Multiselección', icon: 'pi pi-fw pi-check-square', command: () => showSelector(periodicity) },
        { label: 'Exportar', icon: 'pi pi-fw pi-upload', command: () => exportCSV(periodicity) }
    ];

    if (['trimestral', 'bimestral', 'mensual'].includes(periodicity)) {
        cardMenu.value.push(
            // eslint-disable-next-line prettier/prettier
            { separator: true },
            { label: 'Expandir', icon: 'pi pi-fw pi-chevron-down', command: () => expandir(periodicity) },
            { label: 'Contraer', icon: 'pi pi-fw pi-chevron-right', command: () => contraer(periodicity) }
        );
    }
    menuRef.value.toggle(event);
}

const isExpanded = ref(false);
const tableT = ref(false); // Estado de la tabla trimestral
const tableB = ref(false); // Estado de la tabla bimestral
const tableM = ref(false); // Estado de la tabla mensual

function toggleExpandCollapseAll() {
    if (isExpanded.value) {
        contraer('all');
    } else {
        expandir('all');
    }
}

function expandir(periodicity) {
    const abrir = (grupos) => grupos.reduce((acc, p) => (acc[p.id] = true) && acc, {});
    if (periodicity === 'trimestral' || periodicity === 'all') {
        expandedRowsTrimestral.value = abrir(groupedQuarterlyBills.value);
    }
    if (periodicity === 'bimestral' || periodicity === 'all') {
        expandedRowsBimestral.value = abrir(groupedBimonthlyBills.value);
    }
    if (periodicity === 'mensual' || periodicity === 'all') {
        expandedRowsMensual.value = abrir(groupedMonthlyBills.value);
    }
    checkGlobalExpandState();
}

function contraer(periodicity) {
    if (periodicity === 'trimestral' || periodicity === 'all') {
        expandedRowsTrimestral.value = [];
    }
    if (periodicity === 'bimestral' || periodicity === 'all') {
        expandedRowsBimestral.value = [];
    }
    if (periodicity === 'mensual' || periodicity === 'all') {
        expandedRowsMensual.value = [];
    }
    checkGlobalExpandState();
}

function checkGlobalExpandState() {
    const contarAbiertas = (filas) => Object.values(filas).filter(Boolean).length;
    const tablas = [
        [contarAbiertas(expandedRowsTrimestral.value), groupedQuarterlyBills.value.length],
        [contarAbiertas(expandedRowsBimestral.value), groupedBimonthlyBills.value.length],
        [contarAbiertas(expandedRowsMensual.value), groupedMonthlyBills.value.length]
    ];
    tableT.value = tablas[0][0] > 0;
    tableB.value = tablas[1][0] > 0;
    tableM.value = tablas[2][0] > 0;

    // «Expandir todo» está activo cuando todas las tablas que tienen recibos están completamente expandidas
    const conRecibos = tablas.filter(([, total]) => total > 0);
    isExpanded.value = conRecibos.length > 0 && conRecibos.every(([abiertas, total]) => abiertas === total);
}

function onRowExpand(event, type) {
    const filas = { trimestral: expandedRowsTrimestral, bimestral: expandedRowsBimestral, mensual: expandedRowsMensual }[type];
    filas.value[event.data.id] = true;
    checkGlobalExpandState();
}

function onRowCollapse(event, type) {
    const filas = { trimestral: expandedRowsTrimestral, bimestral: expandedRowsBimestral, mensual: expandedRowsMensual }[type];
    delete filas.value[event.data.id];
    checkGlobalExpandState();
}

function updateBills(periodicity) {
    const copiaExpansion = copiarExpansion();
    if (periodicity === 'all') {
        Promise.all([fetchBills('anual'), fetchBills('trimestral'), fetchBills('bimestral'), fetchBills('mensual'), BillService.getInactiveBills()])
            .then(([anual, trimestral, bimestral, mensual, inactivos]) => {
                annualBills.value = anual;
                quarterlyBills.value = trimestral;
                bimonthlyBills.value = bimestral;
                monthlyBills.value = mensual;
                inactiveBills.value = inactivos;
                restaurarExpansion(copiaExpansion);
                toast.add({ severity: 'success', summary: 'Actualizado', detail: 'Todos los recibos actualizados.', life: 3000 });
            })
            .catch((error) => {
                toast.add({ severity: 'error', summary: 'Error', detail: `Error al actualizar los recibos: ${getApiErrorMessage(error)}`, life: 5000 });
                console.error('Error al actualizar los recibos:', error);
            });
    } else if (periodicity === 'inactivo') {
        BillService.getInactiveBills()
            .then((response) => {
                inactiveBills.value = response;
            })
            .catch((error) => {
                toast.add({ severity: 'error', summary: 'Error', detail: `Error al actualizar la lista de recibos inactivos: ${getApiErrorMessage(error)}`, life: 5000 });
                console.error('Error al actualizar la lista de recibos inactivos:', error);
            });
    } else {
        fetchBills(periodicity)
            .then((response) => {
                if (periodicity === 'anual') {
                    annualBills.value = response;
                } else if (periodicity === 'trimestral') {
                    quarterlyBills.value = response;
                } else if (periodicity === 'bimestral') {
                    bimonthlyBills.value = response;
                } else if (periodicity === 'mensual') {
                    monthlyBills.value = response;
                }
                restaurarExpansion(copiaExpansion);
                toast.add({ severity: 'success', summary: 'Actualizado', detail: `Listado de recibos ${periodicity}es actualizado.`, life: 3000 });
            })
            .catch((error) => {
                toast.add({ severity: 'error', summary: 'Error', detail: `Error al actualizar la lista de recibos ${periodicity}es: ${getApiErrorMessage(error)}`, life: 5000 });
                console.error(`Error al actualizar la lista de recibos ${periodicity}:`, error);
            });
    }
}
// <<<<

// >>>> Gestiona el "bocadillo" (popover) que muestra el comentario del recibo
const activeComment = ref(null);
const activeCommentIndex = ref(null);
const commentPopover = ref(null);
const editCommentPopover = ref(null);

function toggleComment(event, specificComment, index, popoverType = 'comment') {
    activeComment.value = specificComment;
    activeCommentIndex.value = index;
    if (popoverType == 'comment' && commentPopover.value) {
        commentPopover.value.toggle(event);
    } else if (popoverType == 'editComment' && editCommentPopover.value) {
        editCommentPopover.value.toggle(event);
    }
}
function saveComment() {
    bill.value.cargo[activeCommentIndex.value].comentario = activeComment.value;
    editCommentPopover.value.hide();
}

function hideComment() {
    commentPopover.value.hide();
    editCommentPopover.value.hide();
}
// <<<<

// crud.vue:
const toast = useToast();
const dt_anual = ref();
const dt_trimestral = ref();
const dt_bimestral = ref();
const dt_mensual = ref();

const deleteBillDialog = ref(false);
const deleteSelectedBillsDialog = ref(false);

const selectedAnualBills = ref();
const selectedQuarterlyBills = ref();
const selectedBimonthlyBills = ref();
const selectedMonthlyBills = ref();

const showInactive = ref(false);

function toggleShowInactive() {
    showInactive.value = !showInactive.value;
}

const filtersAnual = ref({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });

const filtersTrimestral = ref({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });

const filtersBimestral = ref({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });

const filtersMensual = ref({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });

// Espejo de IMPORTE_MAXIMO_RECIBO en backend/src/utils/validacionRecibos.mjs (DECIMAL(10,2), F-75, U-35)
const IMPORTE_MAXIMO_RECIBO = 99999999.99;
// El mínimo del recibo es 0,01 €, pero el campo deja pasar el 0: lo avisa «Faltan datos» junto con lo demás que falte
const MENSAJE_RANGO_RECIBO = `El importe debe estar entre ${formatearImporte(0.01)} y ${formatearImporte(IMPORTE_MAXIMO_RECIBO)}.`;

const submitted = ref(false);
const importeAnualInputRef = ref(null);
const importeAgrupadoInputRef = ref(null);
const importeCargoInputRef = ref(null);
// Los límites de backend/src/utils/validacionRecibos.mjs; el comentario es TEXT y se mide en bytes
const COMENTARIO_LARGO = 'El comentario es demasiado largo.';
const errorConcepto = computed(() => errorIdentificativo('El concepto', bill.value.concepto, 30));
const errorComentario = computed(() => errorBytes(COMENTARIO_LARGO, bill.value.cargo?.[0]?.comentario));
const errorComentarioFecha = computed(() => errorBytes(COMENTARIO_LARGO, activeComment.value));
const importeAnualInvalido = ref(false);
const importeAgrupadoInvalido = ref(false);
const importeCargoInvalido = ref(false);
// Vacío, el servidor conserva el importe anterior (DC-15): se pide en lugar de dar por guardado un cambio que no lo es
const faltaImporteCargo = computed(() => !importeCargoInvalido.value && bill.value.cargo?.[0]?.importe === null);

function openNew(periodicity) {
    bill.value = {
        id: null,
        concepto: '',
        categoria: '',
        cuenta_id: null,
        importe: 0,
        periodicidad: periodicity,
        fecha_inicial: null,
        cargo: Array(6)
            .fill()
            .map(() => ({
                id: null,
                fecha: null,
                estado: 'pendiente',
                comentario: '',
                activo: 1 // Inicializar activo a 1 dentro de cargo
            })),
        es_privado: 0,
        propietario_id: null
    };
    submitted.value = false;
    modoFechas.value = 'manual'; // F-18: cada alta empieza en modo manual y sin fecha inicial
    anioReciboGuardado.value = null;
    cargoProtegido.value = false;
    ejercicioCerrado.value = false;
    billOriginal.value = null;
    importeAnualInvalido.value = false;
    importeAgrupadoInvalido.value = false;
    importeCargoInvalido.value = false;
    billDialog.value = true;
}

function hideDialog() {
    billDialog.value = false;
    billDialogTB.value = false;
    billDialogTB_FC.value = false;
    submitted.value = false;
}

// U-49: un segundo clic mientras guarda crearía otro registro
const [guardandoRecibo, enviarRecibo] = useEnvioUnico(guardarRecibo);

async function guardarRecibo() {
    if (billDialog.value && importeAnualInputRef.value && !importeAnualInputRef.value.confirmar()) return;
    if (billDialogTB.value && importeAgrupadoInputRef.value && !importeAgrupadoInputRef.value.confirmar()) return;
    if (billDialogTB_FC.value && importeCargoInputRef.value && !importeCargoInputRef.value.confirmar()) return;
    submitted.value = true;

    // DC-30: guardar sin haber tocado nada no envía nada: avisa y cierra el diálogo.
    // F-45: editBill abre siempre en modo manual (F-04) y modoFechas no forma parte de bill; pasar a automático cuenta como cambio
    if (bill.value.id && billOriginal.value && modoFechas.value === 'manual' && JSON.stringify(bill.value) === JSON.stringify(billOriginal.value)) {
        toast.add({ severity: 'success', summary: 'Sin cambios', detail: 'No se ha cambiado nada.', life: 3000 });
        hideDialog();
        return;
    }

    // Campos obligatorios: se indica cuáles faltan antes de enviar nada al servidor
    const faltan = [];
    if (!bill.value.concepto?.trim()) faltan.push('concepto');
    if (!bill.value.periodicidad || typeof bill.value.periodicidad !== 'string') faltan.push('periodicidad');
    if (!(parseFloat(bill.value.importe) > 0)) faltan.push('importe (mayor que 0)');
    if (!bill.value.categoria) faltan.push('categoría');
    if (!bill.value.cuenta_id) faltan.push('cuenta');
    if (faltan.length > 0) {
        toast.add({ severity: 'error', summary: 'Faltan datos', detail: `Faltan campos obligatorios: ${faltan.join(', ')}.`, life: 7000 });
        return;
    }

    // 1. VALIDACIÓN INICIAL - Esto es necesario independientemente del modo
    // Verificar si está en modo automático y tiene fecha inicial
    if (modoFechas.value === 'auto' && !bill.value.fecha_inicial) {
        toast.add({ severity: 'error', summary: 'Error', detail: 'La fecha inicial es obligatoria para la generación automática.', life: 5000 });
        return;
    }

    // 2. NORMALIZACIÓN DEL OBJETO - Garantiza que todos los campos estén definidos
    bill.value = {
        id: bill.value.id || null,
        concepto: bill.value.concepto || '',
        periodicidad: bill.value.periodicidad || '',
        importe: parseFloat(bill.value.importe) || 0, // Asegura que importe sea número y no string
        categoria: bill.value.categoria || '',
        cuenta_id: bill.value.cuenta_id || null,
        fecha_inicial: bill.value.fecha_inicial ? new Date(bill.value.fecha_inicial) : null,
        cargo: bill.value.cargo.map((c) => ({
            id: c.id ?? null, // Preservar el ID es crítico para fechas existentes
            fecha: c.fecha ? new Date(c.fecha) : null,
            estado: c.estado ?? 'pendiente',
            comentario: c.comentario ?? '',
            activo: c.activo ?? 1,
            importe: billDialogTB_FC.value ? (c.importe ?? null) : null
        })),
        es_privado: Number(bill.value.es_privado) === 1 ? 1 : 0,
        propietario_id: bill.value.propietario_id ?? null
    };

    // 3. AJUSTE DE ZONA HORARIA - Esto debe hacerse siempre que haya fechas
    // Ajustar la zona horaria y formatear la fecha inicial para el backend
    if (bill.value.fecha_inicial) {
        //const fechaInicialLocal = new Date(bill.value.fecha_inicial.getTime() - bill.value.fecha_inicial.getTimezoneOffset() * 60000);
        //bill.value.fecha_inicial = formatDate(fechaInicialLocal, '-'); // Usar el formato YYYY-MM-DD
        bill.value.fecha_inicial = formatDate(bill.value.fecha_inicial, '-', true); // // Usar el formato YYYY-MM-DD, con ajuste de zona horaria
    }

    // Ajustar la zona horaria de las fechas de cargo
    // Esto debe hacerse para todas las fechas, independientemente del modo
    bill.value.cargo.forEach((c, index) => {
        if (c.fecha) {
            //const fechaLocal = new Date(c.fecha.getTime() - c.fecha.getTimezoneOffset() * 60000);
            //bill.value.cargo[index].fecha = formatDate(fechaLocal, '-'); // Usar el formato YYYY-MM-DD
            bill.value.cargo[index].fecha = formatDate(c.fecha, '-', true); // Usar el formato YYYY-MM-DD con ajuste horario
        }
    });

    // 4. VALIDACIONES ESPECÍFICAS - Solo aplicables en ciertos escenarios
    // Comprobar fechas de cargo duplicadas para recibos trimestrales o bimestrales en modo manual
    // (En modo automático no es necesario porque el backend genera fechas sin duplicados)
    if (modoFechas.value === 'manual' && (bill.value.periodicidad === 'trimestral' || bill.value.periodicidad === 'bimestral')) {
        const fechas = bill.value.cargo.map((c) => (c.fecha ? c.fecha : null)).filter((f) => f !== null);
        const fechasUnicas = new Set(fechas);
        if (fechas.length !== fechasUnicas.size) {
            toast.add({ severity: 'error', summary: 'Error', detail: 'Hay fechas de cargo duplicadas. Por favor, rectifique.', life: 5000 });
            return;
        }
    }

    // 4b. DC-14: un recibo es de un año natural; no se envía nada si alguna fecha cae fuera del año del recibo (DC-29: salvo con el interruptor de Ajustes)
    const anioDeTexto = (fecha) => Number(String(fecha).slice(0, 4));
    const fechasDelRecibo = [...(bill.value.fecha_inicial ? [bill.value.fecha_inicial] : []), ...(modoFechas.value === 'manual' ? bill.value.cargo.filter((c) => c.fecha).map((c) => c.fecha) : [])];
    const anioDelRecibo = anioReciboGuardado.value ?? anioDeTexto(fechasDelRecibo[0]);
    const fechasFueraDeAnio = fechasDelRecibo.filter((f) => Number.isFinite(anioDeTexto(f)) && anioDeTexto(f) !== anioDelRecibo);
    if (Number.isFinite(anioDelRecibo) && fechasFueraDeAnio.length > 0) {
        if (permitirFechasFueraDeAnio.value) {
            console.log(`guardarRecibo - fechas fuera del año ${anioDelRecibo} admitidas por el interruptor de Ajustes: ${fechasFueraDeAnio.join(', ')}`);
        } else {
            console.log(`guardarRecibo - fechas fuera del año ${anioDelRecibo}: ${fechasFueraDeAnio.join(', ')}`);
            toast.add({
                severity: 'error',
                summary: 'Error',
                detail: `Todas las fechas de un recibo deben ser del mismo año (${anioDelRecibo}). Fuera de ese año: ${fechasFueraDeAnio.map((f) => f.split('-').reverse().join('/')).join(', ')}. Para otro año se usa otro recibo.`,
                life: 7000
            });
            return;
        }
    }

    // 4c. DC-119: no se crean recibos de un ejercicio cerrado, tampoco con el interruptor de DC-29
    if (!bill.value.id && anioDelRecibo < currentYear.value) {
        toast.add({ severity: 'error', summary: 'Error', detail: `No se puede crear un recibo de ${anioDelRecibo}: ese ejercicio está cerrado.`, life: 7000 });
        return;
    }

    console.log('guardarRecibo(). Recibo a guardar:', bill.value);

    // 5. VERIFICACIÓN FINAL antes de guardar
    if (bill.value.concepto.trim() && Array.isArray(bill.value.cargo)) {
        try {
            console.log('guardarRecibo() - Modo de fechas actual:', modoFechas.value);
            console.log('guardarRecibo() - ID del recibo a guardar:', bill.value.id);
            console.log(
                'guardarRecibo() - Cargo datos:',
                bill.value.cargo.map((c) => ({ id: c.id, estado: c.estado, comentario: c.comentario, fecha: c.fecha }))
            );

            // 6. PREPARACIÓN DEL OBJETO A ENVIAR
            // Importante: Por defecto enviamos el objeto completo sin filtrar nada
            const billToSave = {
                ...bill.value,
                modoFechas: modoFechas.value, // Enviamos el modo al backend para que sepa cómo procesar las fechas
                permitirFueraDeAnio: permitirFechasFueraDeAnio.value, // DC-29: solo lo respeta el servidor si quien guarda es administrador
                permitirPagados: permitirEditarPagados.value // DC-21, DC-100: igual
            };

            // 7. CASOS ESPECIALES
            // Solo para el caso especial del diálogo de fechas individuales
            if (billDialogTB_FC.value) {
                console.log('guardarRecibo() - Detectado edición desde diálogo de fechas individuales');

                // En este caso especial, solo enviamos la fecha que estamos editando (por diseño de la UI)
                if (bill.value.cargo[0] && bill.value.cargo[0].id) {
                    billToSave.cargo = [
                        {
                            id: bill.value.cargo[0].id,
                            comentario: bill.value.cargo[0].comentario || '',
                            estado: bill.value.cargo[0].estado || 'pendiente',
                            activo: bill.value.cargo[0].activo !== undefined ? bill.value.cargo[0].activo : 1,
                            fecha: bill.value.cargo[0].fecha,
                            importe: bill.value.cargo[0].importe ?? null
                        }
                    ];
                    billToSave.modoFechas = 'manual'; // Forzar modo manual para este caso especial
                    console.log('guardarRecibo() - Enviando solo la fecha individual completa:', billToSave.cargo[0]);
                }
            }
            // Alta automática: el servidor genera las fechas; solo viaja el interruptor, en un elemento sin fecha (U-37)
            else if (modoFechas.value === 'auto' && !bill.value.id) {
                billToSave.cargo = [{ id: null, fecha: null, activo: bill.value.cargo[0].activo }];
                console.log('guardarRecibo() - Nuevo recibo en modo automático, enviando solo el activo');
            } else {
                billToSave.cargo = conActivoDelInterruptor(billToSave.cargo);
            }

            // U-44: al editar, el servidor aplica a todos los cargos, también a los que no se ven, el `activo` del primer
            // elemento. Si no se ha tocado el interruptor, va delante uno vacío sin `activo` y cada cargo conserva el suyo
            if (billToSave.id && bill.value.cargo[0].activo === billOriginal.value?.cargo[0].activo) {
                billToSave.cargo = [{ id: null, fecha: null, activo: null }, ...billToSave.cargo];
            }

            // DC-75: sin control renderizado (como en el diálogo de una sola fecha, salvo la de un anual) la privacidad
            // no viaja y el servidor conserva el valor guardado. `propietario_id` no viaja nunca.
            delete billToSave.propietario_id;
            if (!mostrarPrivacidad.value || (billDialogTB_FC.value && bill.value.periodicidad !== 'anual')) delete billToSave.es_privado;

            // 8. GUARDAR Y PROCESAR RESPUESTA
            console.log('ListBills. Enviando recibo para guardar:', billToSave);
            const respuesta = await BillService.saveBill(billToSave);
            console.log('guardarRecibo() - Respuesta del servidor:', respuesta);
            // En modo automático, avisar de las fechas ya pagadas que no se han modificado (F-04, DC-11)
            if (billToSave.modoFechas === 'auto' && respuesta?.fechasConservadas > 0) {
                toast.add({
                    severity: 'warn',
                    summary: 'Recibo guardado con avisos',
                    detail: `Las fechas ya pagadas (${respuesta.fechasConservadas}) no se han modificado: una fecha pagada no se puede cambiar en modo automático. Fechas pendientes actualizadas: ${respuesta.fechasReescritas}. Para corregir una fecha pagada, edítala en modo manual.`,
                    life: 10000
                });
            } else {
                toast.add({ severity: 'success', summary: 'Éxito', detail: 'Recibo guardado!', life: 5000 });
            }

            // DC-101: solo llega al reactivar un recibo inactivo que había dejado de copiarse cada año
            if (respuesta?.replica !== undefined) {
                toast.add({
                    severity: respuesta.replica ? 'success' : 'warn',
                    summary: respuesta.replica ? 'Éxito' : 'Aviso',
                    detail: respuesta.replica ? 'Recibo reactivado. Volverá a crearse cada año. Revisa si le faltan fechas.' : 'Recibo reactivado, pero no se creará en los años siguientes. Crea un recibo nuevo para este año.',
                    life: 10000
                });
            }

            // 9. ACTUALIZAR UI y LIMPIAR
            updateBills(bill.value.periodicidad);
            updateBills('inactivo');

            billDialog.value = false;
            billDialogTB.value = false;
            billDialogTB_FC.value = false;
            bill.value = {
                id: null, // Reiniciar id a null
                concepto: '',
                categoria: '',
                cuenta_id: null,
                importe: 0,
                periodicidad: '',
                cargo: bill.value.cargo.map(() => ({
                    id: null,
                    fecha: null,
                    estado: 'pendiente',
                    comentario: '',
                    activo: 1
                }))
            };
        } catch (error) {
            toast.add({ severity: 'error', summary: 'Error', detail: `Error al guardar el recibo: ${getApiErrorMessage(error)}`, life: 7000 });
            console.error('guardarRecibo(). Error completo:', error);
            console.error('guardarRecibo(). Detalles:', {
                mensaje: error.message,
                respuesta: error.response?.data,
                status: error.response?.status,
                headers: error.response?.headers
            });
        }
    } else {
        toast.add({ severity: 'error', summary: 'Error', detail: 'Todos los campos son obligatorios y cargo debe ser un array con id, fecha, estado y comentario.', life: 5000 });
    }
}

function editBill(prod, openFCDialog = false) {
    // Precargar los datos existentes de prod en bill.value
    bill.value = {
        id: prod.id, // Capturar la id proveniente de la base de datos
        concepto: prod.concepto,
        categoria: prod.categoria,
        cuenta_id: prod.cuenta_id,
        importe: prod.importe,
        periodicidad: prod.periodicidad,
        fecha_inicial: prod.fecha_inicial ? fechaDeCalendario(prod.fecha_inicial) : null,
        cargo: [
            // Primer elemento con datos existentes
            {
                id: prod.fc_id ?? null,
                fecha: prod.fecha ? fechaDeCalendario(prod.fecha) : null,
                activo: prod.activo ?? 1,
                estado: prod.estado ?? 'pendiente',
                comentario: prod.comentario ?? '',
                importe: Number(prod.importe_cargo ?? prod.importe)
            },
            // Resto de elementos (5 elementos adicionales)
            ...Array(5)
                .fill()
                .map(() => ({
                    id: null,
                    fecha: null,
                    activo: 1,
                    estado: 'pendiente',
                    comentario: ''
                }))
        ],
        es_privado: Number(prod.es_privado) === 1 ? 1 : 0,
        propietario_id: prod.propietario_id ?? null
    };
    billOriginal.value = JSON.parse(JSON.stringify(bill.value));
    cargoProtegido.value = !puedeEditarCargo(prod);
    ejercicioCerrado.value = reciboCerrado(prod);

    // Al editar, el modo de fechas es siempre manual (F-04, DC-11): el modo automático reescribe las fechas pendientes
    // a partir de fecha_inicial, así que solo se activa si el usuario lo elige en el diálogo, nunca por inferencia
    modoFechas.value = 'manual';
    // DC-14: el año del recibo es el de su fecha_inicial guardada
    anioReciboGuardado.value = bill.value.fecha_inicial ? Number(String(formatDate(bill.value.fecha_inicial, '-', true)).slice(0, 4)) : null;
    importeAnualInvalido.value = false;
    importeAgrupadoInvalido.value = false;
    importeCargoInvalido.value = false;

    console.log('Recibo a editar: ', bill.value);

    if (openFCDialog) {
        billDialogTB_FC.value = true;
    } else if (bill.value.periodicidad === 'anual') {
        billDialog.value = true;
    } else {
        billDialogTB.value = true;
    }
}

// U-38: lo que se va a borrar; con `fecha` es un cargo y, sin ella, el recibo entero
const borrado = ref(null);
const avisoSeleccion = ref('');

/**
 * Pregunta antes de borrar. El recibo entero se consulta primero: en pantalla pueden faltar cargos (los de otro estado o año).
 * En «Inactivos» se conservan los pagados (DC-101), salvo con `entero`, que solo se ofrece con el interruptor de DC-21.
 */
async function confirmDeleteBill(prod, { inactivo = false, entero = false } = {}) {
    const { concepto } = prod;

    if (prod.fecha && !inactivo) {
        borrado.value = { id: prod.id, periodicidad: prod.periodicidad, fecha: prod.fecha, pregunta: preguntaBorrado({ concepto, fecha: prod.fecha }), aviso: prod.estado === 'cargado' ? avisoPagados([prod.fecha]) : '' };
        deleteBillDialog.value = true;
        return;
    }

    try {
        const situacion = situacionDelRecibo(await BillService.getBills(), prod.id);
        const anio = anioDe(prod);

        if (!situacion) {
            toast.add({ severity: 'error', summary: 'Error', detail: `El recibo «${concepto}» ya no existe.`, life: 5000 });
            await recargarTrasBorrar();
            return;
        }

        const limpiar = inactivo && !entero && situacion.pagados.length > 0;
        const motivo = inactivo ? motivoNoBorrable(situacion, { concepto, anio }, limpiar) : null;

        if (motivo) {
            toast.add({ severity: 'warn', summary: 'Aviso', detail: motivo, life: 8000 });
            return;
        }

        borrado.value = {
            id: prod.id,
            periodicidad: prod.periodicidad,
            // Con `cargos` se usa la ruta que nunca borra un pagado
            cargos: inactivo && !entero && situacion.total > 0 ? situacion.cargos : null,
            pregunta: limpiar ? preguntaLimpieza(situacion, { concepto, anio }) : preguntaBorrado({ concepto, anio, total: situacion.total }),
            aviso: [permitirEditarPagados.value && !limpiar ? avisoPagados(situacion.pagados) : '', inactivo ? avisoRechazados(situacion.rechazados) : ''].filter(Boolean).join(' ')
        };
        deleteBillDialog.value = true;
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `No se ha podido comprobar el recibo, así que no se borra: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('confirmDeleteBill(). Error:', error);
    }
}

/** U-39: recarga todo, también «Inactivos». */
async function recargarTrasBorrar() {
    await reloadBills();
    updateBills('inactivo');
}

async function deleteBill() {
    const { id, fecha, periodicidad, cargos } = borrado.value;

    if (cargos) {
        // Se cierra también si falla: la pregunta ya no describe el recibo
        deleteBillDialog.value = false;
        try {
            toast.add({ severity: 'success', summary: 'Éxito', detail: resumenLimpieza(await BillService.limpiarSinPagar(id, cargos)), life: 8000 });
        } catch (error) {
            toast.add({ severity: 'error', summary: 'Error', detail: getApiErrorMessage(error), life: 8000 });
            console.error('deleteBill(). Error al limpiar el recibo: ', error.response?.data || error.message);
        }
        await recargarTrasBorrar();
        return;
    }

    try {
        await BillService.deleteBill(id, fecha, periodicidad, permitirEditarPagados.value);
        deleteBillDialog.value = false;
        toast.add({ severity: 'success', summary: 'Éxito', detail: fecha ? 'Cargo eliminado' : 'Recibo eliminado', life: 3000 });
    } catch (error) {
        toast.add({ severity: 'error', summary: 'Error', detail: `Error al eliminar el ${fecha ? 'cargo' : 'recibo'}: ${getApiErrorMessage(error)}`, life: 5000 });
        console.error('deleteBill(). Error al eliminar el recibo: ', error.response?.data || error.message);
    }

    await recargarTrasBorrar();
}

// F-19: exportación con escape CSV y neutralización de fórmulas (src/utils/csv.js)
const COLUMNAS_CSV = ['Periodicidad', 'Concepto', 'Importe', 'Fecha', 'Estado', 'Comentario'];

function exportCSV(periodicity) {
    const exportData = (bills, filename, formatDate) => {
        const csvContent = construirCsv(
            COLUMNAS_CSV,
            bills.map((bill) => [
                bill.periodicidad,
                bill.concepto,
                parseFloat(bill.importe_cargo ?? bill.importe)
                    .toFixed(2)
                    .replace('.', ','), // Convertir a número con 2 decimales y reemplazar el punto por una coma
                formatDate(bill.fecha), // Usar la función pasada como argumento
                bill.estado,
                bill.comentario
            ])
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

    if (periodicity === 'all') {
        const allBills = [...annualBills.value, ...quarterlyBills.value, ...bimonthlyBills.value, ...monthlyBills.value];
        exportData(allBills, 'allBills.csv', formatDate);
    } else {
        if (periodicity === 'anual') {
            exportData(annualBills.value, 'recibosAnuales.csv', formatDate);
        } else if (periodicity === 'trimestral') {
            exportData(quarterlyBills.value, 'recibosTrimestrales.csv', formatDate);
        } else if (periodicity === 'bimestral') {
            exportData(bimonthlyBills.value, 'recibosBimestrales.csv', formatDate);
        } else if (periodicity === 'mensual') {
            exportData(monthlyBills.value, 'recibosMensuales.csv', formatDate);
        }
    }
}

const seleccionadas = () => [selectedAnualBills, selectedQuarterlyBills, selectedBimonthlyBills, selectedMonthlyBills].flatMap((s) => s.value || []);

async function confirmDeleteSelected() {
    avisoSeleccion.value = '';

    // Con el interruptor de DC-21 el servidor no protege los pagados: se avisa de los que se perderían
    if (permitirEditarPagados.value) {
        try {
            const filas = await BillService.getBills();
            const pagados = new Map();

            for (const sel of seleccionadas()) filas.filter((f) => f.id === sel.id && f.estado === 'cargado' && (!sel.fecha || f.fecha === sel.fecha)).forEach((f) => pagados.set(f.fc_id, f.fecha));

            avisoSeleccion.value = avisoPagados([...pagados.values()]);
        } catch (error) {
            toast.add({ severity: 'error', summary: 'Error', detail: `No se han podido comprobar los recibos, así que no se borran: ${getApiErrorMessage(error)}`, life: 5000 });
            console.error('confirmDeleteSelected(). Error:', error);
            return;
        }
    }

    deleteSelectedBillsDialog.value = true;
}

async function deleteSelectedBills() {
    const filas = seleccionadas();

    if (filas.length === 0) {
        toast.add({ severity: 'warn', summary: 'Aviso', detail: 'No hay recibos seleccionados para eliminar', life: 3000 });
        return;
    }

    // Dos cargos del mismo día se borran juntos en el servidor: una sola petición por recibo y fecha
    const clave = (b) => `${b.id}|${b.fecha ?? ''}`;
    const unicas = new Map(filas.map((b) => [clave(b), b]));
    const motivos = new Map();

    // U-41: se espera a cada año antes de pedir el anterior; dentro de un año, todos a la vez
    for (const grupo of porAnios([...unicas.values()])) {
        const resultados = await Promise.allSettled(grupo.map((b) => BillService.deleteBill(b.id, b.fecha, b.periodicidad, permitirEditarPagados.value)));

        resultados.forEach((r, i) => r.status === 'rejected' && motivos.set(clave(grupo[i]), getApiErrorMessage(r.reason)));
    }

    const fallos = filas.filter((b) => motivos.has(clave(b))).map((b) => ({ concepto: b.concepto, motivo: motivos.get(clave(b)) }));

    if (fallos.length > 0) console.error('deleteSelectedBills(). Recibos sin eliminar: ', fallos);

    // Quedan seleccionadas solo las filas que no se han borrado
    for (const seleccion of [selectedAnualBills, selectedQuarterlyBills, selectedBimonthlyBills, selectedMonthlyBills]) seleccion.value = seleccion.value?.filter((b) => motivos.has(clave(b)));

    deleteSelectedBillsDialog.value = false;
    toast.add({ severity: fallos.length > 0 ? 'error' : 'success', summary: fallos.length > 0 ? 'Error' : 'Éxito', detail: resumenMultiple(filas.length, fallos), life: fallos.length > 0 ? 8000 : 3000 });
    await recargarTrasBorrar();
}

const showFields = ref({
    commentBox: false,
    estadoCheck: false,
    fechaCargo: false,
    fechaCargo2: false,
    fechaCargo3: false,
    fechaCargo4: false,
    fechaCargo5: false,
    fechaCargo6: false
});

watch(
    // Watch for changes in bill.value.periodicidad
    () => bill.value.periodicidad,
    (newVal) => {
        if (newVal === 'anual') {
            showFields.value = { commentBox: true, fechaCargo: true, fechaCargo2: false, fechaCargo3: false, fechaCargo4: false, fechaCargo5: false, fechaCargo6: false };
        } else if (newVal === 'bimestral') {
            showFields.value = { commentBox: false, fechaCargo: true, fechaCargo2: true, fechaCargo3: true, fechaCargo4: true, fechaCargo5: true, fechaCargo6: true };
        } else if (newVal === 'trimestral') {
            showFields.value = { commentBox: false, fechaCargo: true, fechaCargo2: true, fechaCargo3: true, fechaCargo4: true, fechaCargo5: false, fechaCargo6: false };
        } else if (newVal === 'mensual') {
            showFields.value = { commentBox: true, fechaCargo: true, fechaCargo2: false, fechaCargo3: false, fechaCargo4: false, fechaCargo5: false, fechaCargo6: false };
        } else if (!newVal) {
            showFields.value = { commentBox: true, estadoCheck: true, fechaCargo: false, fechaCargo2: false, fechaCargo3: false, fechaCargo4: false, fechaCargo5: false, fechaCargo6: false };
        }
    },
    { immediate: true }
);

// U-40 (DC-99): los inactivos sin pagar solo se ven con «Mostrar inactivos»; lo pagado se ve siempre
const seVe = (cargo) => cargoVisible(cargo, showInactive.value);
const visibleAnnualBills = computed(() => annualBills.value.filter(seVe));

// Agrupa los cargos por recibo (id): un recibo de otro año con el mismo concepto no se mezcla.
// `bills` son los que se ven y `cargos`, todos: las fechas que faltan y la etiqueta «Inactivo» dependen de todos
function agruparPorRecibo(bills) {
    const grouped = {};
    bills.forEach((bill) => {
        if (!grouped[bill.id]) {
            grouped[bill.id] = {
                id: bill.id,
                concepto: bill.concepto,
                importe: bill.importe,
                categoria: bill.categoria,
                cuenta_id: bill.cuenta_id,
                periodicidad: bill.periodicidad,
                fecha_inicial: bill.fecha_inicial,
                es_privado: bill.es_privado,
                propietario_id: bill.propietario_id,
                cargos: []
            };
        }
        grouped[bill.id].cargos.push(bill);
    });
    return Object.values(grouped)
        .map((group) => ({ ...group, activo: group.cargos.some((b) => b.activo) ? 1 : 0, bills: group.cargos.filter(seVe) }))
        .filter((group) => group.bills.length > 0);
}

const groupedQuarterlyBills = computed(() => agruparPorRecibo(quarterlyBills.value));
const groupedBimonthlyBills = computed(() => agruparPorRecibo(bimonthlyBills.value));
const groupedMonthlyBills = computed(() => agruparPorRecibo(monthlyBills.value));

// U-42: lo que deja de verse (al ocultar los inactivos, cambiar de año o recargar) deja de estar seleccionado
watch([visibleAnnualBills, groupedQuarterlyBills, groupedBimonthlyBills, groupedMonthlyBills], (listas) => {
    [selectedAnualBills, selectedQuarterlyBills, selectedBimonthlyBills, selectedMonthlyBills].forEach((seleccion, i) => {
        const clave = i === 0 ? 'fc_id' : 'id'; // La `dataKey` de cada tabla
        const visibles = new Set(listas[i].map((fila) => fila[clave]));

        seleccion.value = seleccion.value?.filter((fila) => visibles.has(fila[clave]));
    });
});

// U-38: una fila por recibo, con los datos de su primer cargo inactivo. Esta tarjeta no depende del selector de año
const groupedInactiveBills = computed(() => {
    const porRecibo = new Map();
    inactiveBills.value.forEach((b) => {
        if (!porRecibo.has(b.id)) porRecibo.set(b.id, { ...b, anio: anioDe(b), pagados: 0, sinPagar: 0 });
        porRecibo.get(b.id)[b.estado === 'cargado' ? 'pagados' : 'sinPagar']++;
    });
    // DC-101: con pagados se limpia; uno con cargos activos conserva la papelera, que explica por qué no se puede
    return [...porRecibo.values()].map((r) => ({ ...r, conPagados: !r.recibo_activo && r.pagados > 0 }));
});

// muestra/oculta la columna de selección
const showSelectionColumn = ref({
    anual: false,
    bimestral: false,
    trimestral: false,
    mensual: false
});

const showSelector = (periodicity) => {
    showSelectionColumn.value[periodicity] = !showSelectionColumn.value[periodicity];
};

// U-45: todos los cargos cargados en las cuatro tarjetas (año elegido y atrasados)
const sinNadaOculto = computed(() => !hayOcultos([...annualBills.value, ...quarterlyBills.value, ...bimonthlyBills.value, ...monthlyBills.value]));
</script>

<template>
    <div class="flex flex-col">
        <!-- U-17: un único menú para las cuatro tarjetas; cardMenu es compartido -->
        <Menu id="config_menu" ref="menuRef" :model="cardMenu" :popup="true" />
        <div class="card">
            <div class="font-semibold text-xl mb-4"></div>
            <Toolbar class="mb-6">
                <template #start>
                    <Button label="Nuevo" icon="pi pi-plus" severity="secondary" class="mr-2" :disabled="anioCerrado" :class="{ 'pointer-events-none': anioCerrado }" @click="openNew('')" />
                    <Button
                        label="Borrar"
                        icon="pi pi-trash"
                        severity="secondary"
                        class="mr-2"
                        @click="confirmDeleteSelected"
                        :disabled="!selectedAnualBills?.length && !selectedQuarterlyBills?.length && !selectedBimonthlyBills?.length && !selectedMonthlyBills?.length"
                    />
                    <Button label="Actualizar" icon="pi pi-refresh" severity="secondary" class="mr-2" @click="updateBills('all')" />
                    <Button :label="isExpanded ? 'Contraer todo' : 'Expandir todo'" :icon="isExpanded ? 'pi pi-chevron-right' : 'pi pi-chevron-down'" severity="secondary" class="mr-2" @click="toggleExpandCollapseAll" />
                    <Button :label="showInactive ? 'Ocultar inactivos' : 'Mostrar inactivos'" :icon="showInactive ? 'pi pi-eye-slash' : 'pi pi-eye'" severity="secondary" class="mr-2" @click="toggleShowInactive" :disabled="sinNadaOculto" />
                </template>
                <template #center>
                    <div class="flex items-center justify-center gap-4">
                        <Button icon="pi pi-caret-left" severity="secondary" @click="changeYear(-1)" />
                        <div class="font-semibold text-xl cursor-pointer" @click="resetYear" v-tooltip="'Volver al año en curso'">{{ selectedYear }}</div>
                        <Button icon="pi pi-caret-right" severity="secondary" @click="changeYear(1)" />
                    </div>
                </template>
                <template #end>
                    <!--
                    <Button label="Cargar" icon="pi pi-download" severity="secondary" class="mr-2" @click="exportCSV('all')" />
-->
                    <Button label="Exportar" icon="pi pi-upload" severity="secondary" @click="exportCSV('all')" />
                </template>
            </Toolbar>
        </div>

        <div class="flex flex-col md:flex-row gap-8">
            <div class="md:w-1/2">
                <div class="card">
                    <div class="flex items-center justify-between mb-0">
                        <div class="font-semibold text-xl mb-4 flex items-center relative">
                            <span>Anuales</span>
                            <OverlayBadge v-if="recibosConInactivos(annualBills) > 0" :value="recibosConInactivos(annualBills)" class="absolute -top-2 ml-2" v-tooltip="'Recibos con cargos inactivos'"></OverlayBadge>
                        </div>
                        <div class="flex flex-wrap gap-2 items-center justify-between">
                            <IconField>
                                <InputIcon>
                                    <i class="pi pi-search" />
                                </InputIcon>
                                <InputText v-model="filtersAnual['global'].value" placeholder="Buscar..." />
                            </IconField>
                            <Button icon="pi pi-ellipsis-v" class="p-button-text" @click="(event) => toggleCardMenu(event, 'anual')" />
                        </div>
                    </div>
                    <DataTable
                        ref="dt_anual"
                        v-model:selection="selectedAnualBills"
                        :value="visibleAnnualBills"
                        dataKey="fc_id"
                        :paginator="visibleAnnualBills.length > 8"
                        :rows="8"
                        :filters="filtersAnual"
                        sortField="fecha"
                        :sortOrder="1"
                        removableSort
                        :rowHover="true"
                        paginatorTemplate="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink CurrentPageReport RowsPerPageDropdown"
                        :rowsPerPageOptions="[5, 10, 15, 20]"
                        currentPageReportTemplate="Mostrando {first} de {last} de {totalRecords} recibos"
                    >
                        <template #empty>
                            <div class="text-center p-4">No hay recibos anuales a mostrar.</div>
                        </template>
                        <Column v-if="showSelectionColumn.anual" selectionMode="multiple" style="width: 3rem" :exportable="false"></Column>
                        <Column field="concepto" header="Concepto" sortable style="min-width: 10rem">
                            <template #body="anualSlotProps">
                                <i v-if="anualSlotProps.data.es_privado === 1" class="pi pi-lock mr-2" v-tooltip.top="'Privado: solo lo ven su propietario y los administradores'"></i>{{ capitalizar(anualSlotProps.data.concepto) }}
                            </template>
                        </Column>
                        <Column field="importe" header="Importe" sortable style="min-width: 3rem">
                            <template #body="anualSlotProps">
                                {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(anualSlotProps.data.importe_cargo ?? anualSlotProps.data.importe) }}
                            </template>
                        </Column>
                        <Column field="fecha" header="Fecha" sortable style="min-width: 8rem">
                            <template #body="anualSlotProps">
                                {{ $formatDate(anualSlotProps.data.fecha) }}
                                <Tag v-if="anualSlotProps.data.atrasado" value="Atrasado" severity="warn" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                                <Tag v-if="!anualSlotProps.data.activo" value="Inactivo" severity="secondary" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                            </template>
                        </Column>
                        <Column field="estado" header="Estado" sortable style="min-width: 2rem">
                            <template #body="anualSlotProps">
                                <i
                                    :class="
                                        anualSlotProps.data.estado === 'cargado'
                                            ? 'pi pi-fw pi-check-circle text-green-500'
                                            : anualSlotProps.data.estado === 'rechazado'
                                              ? 'pi pi-fw pi-times-circle text-red-500'
                                              : anualSlotProps.data.estado === 'pendiente'
                                                ? 'pi pi-fw pi-clock text-orange-500'
                                                : ''
                                    "
                                    v-tooltip="anualSlotProps.data.estado === 'cargado' ? 'Cargado' : anualSlotProps.data.estado === 'rechazado' ? 'Rechazado' : anualSlotProps.data.estado === 'pendiente' ? 'Pendiente' : ''"
                                />
                            </template>
                        </Column>
                        <Column field="comentario" header="Comentario" sortable style="min-width: 2rem">
                            <template #body="anualSlotProps">
                                <template v-if="anualSlotProps.data.comentario">
                                    <Button icon="pi pi-fw pi-plus" class="p-button-text" @click="(event) => toggleComment(event, anualSlotProps.data.comentario, 'comment')" v-tooltip="anualSlotProps.data.comentario" />
                                </template>
                            </template>
                        </Column>
                        <Column :exportable="false" style="min-width: 12rem">
                            <template #body="anualSlotProps">
                                <Button
                                    icon="pi pi-pencil"
                                    outlined
                                    rounded
                                    class="mr-2"
                                    :disabled="!puedeEditarCargo(anualSlotProps.data)"
                                    :class="{ 'pointer-events-none': !puedeEditarCargo(anualSlotProps.data) }"
                                    @click="editBill(anualSlotProps.data, reciboCerrado(anualSlotProps.data))"
                                />
                                <Button
                                    icon="pi pi-trash"
                                    outlined
                                    rounded
                                    severity="danger"
                                    :disabled="!puedeEditarCargo(anualSlotProps.data)"
                                    :class="{ 'pointer-events-none': !puedeEditarCargo(anualSlotProps.data) }"
                                    @click="confirmDeleteBill(anualSlotProps.data)"
                                />
                            </template>
                        </Column>
                    </DataTable>
                </div>
                <div class="card">
                    <div class="flex items-center justify-between mb-0">
                        <div class="font-semibold text-xl mb-4 flex items-center relative">
                            <span>Trimestrales</span>
                            <OverlayBadge v-if="recibosConInactivos(quarterlyBills) > 0" :value="recibosConInactivos(quarterlyBills)" class="absolute -top-2 ml-2" v-tooltip="'Recibos con cargos inactivos'"></OverlayBadge>
                        </div>
                        <div class="flex flex-wrap gap-2 items-center justify-between">
                            <IconField>
                                <InputIcon>
                                    <i class="pi pi-search" />
                                </InputIcon>
                                <InputText v-model="filtersTrimestral['global'].value" placeholder="Buscar..." />
                            </IconField>
                            <Button icon="pi pi-ellipsis-v" class="p-button-text" @click="(event) => toggleCardMenu(event, 'trimestral')" />
                        </div>
                    </div>
                    <DataTable
                        ref="dt_trimestral"
                        v-model:selection="selectedQuarterlyBills"
                        v-model:expandedRows="expandedRowsTrimestral"
                        :value="groupedQuarterlyBills"
                        dataKey="id"
                        :paginator="groupedQuarterlyBills.length > 8"
                        :rows="8"
                        :filters="filtersTrimestral"
                        :rowHover="true"
                        paginatorTemplate="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink CurrentPageReport RowsPerPageDropdown"
                        :rowsPerPageOptions="[5, 10, 15, 20]"
                        currentPageReportTemplate="Mostrando {first} de {last} de {totalRecords} recibos"
                        rowGroupMode="subheader"
                        groupField="concepto"
                        removableSort
                        @row-expand="(event) => onRowExpand(event, 'trimestral')"
                        @row-collapse="(event) => onRowCollapse(event, 'trimestral')"
                    >
                        <template #empty>
                            <div class="text-center p-4">No hay recibos trimestrales a mostrar.</div>
                        </template>
                        <Column v-if="showSelectionColumn.trimestral" selectionMode="multiple" style="width: 3rem" :exportable="false"></Column>
                        <Column expander style="width: 5rem" />
                        <Column field="concepto" header="Concepto" sortable style="min-width: 10rem">
                            <template #body="trimestralSlotProps">
                                <i v-if="trimestralSlotProps.data.es_privado === 1" class="pi pi-lock mr-2" v-tooltip.top="'Privado: solo lo ven su propietario y los administradores'"></i>{{ capitalizar(trimestralSlotProps.data.concepto) }}
                                <Tag v-if="!trimestralSlotProps.data.activo" value="Inactivo" severity="secondary" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                            </template>
                        </Column>
                        <Column field="importe" header="Importe" sortable style="min-width: 3rem">
                            <template #body="trimestralSlotProps">
                                {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(trimestralSlotProps.data.importe) }}
                            </template>
                        </Column>

                        <Column :exportable="false" style="min-width: 12rem">
                            <template #body="trimestralSlotProps">
                                <Button icon="pi pi-pencil" outlined rounded class="mr-2" :disabled="anioCerrado" :class="{ 'pointer-events-none': anioCerrado }" @click="editBill(trimestralSlotProps.data)" />
                                <Button icon="pi pi-trash" outlined rounded severity="danger" @click="confirmDeleteBill(trimestralSlotProps.data)" />
                                <span class="ml-2 inline-block" v-tooltip="ayudaFechas(trimestralSlotProps.data, 'Añadir una fecha de cargo')">
                                    <Button
                                        icon="pi pi-plus"
                                        outlined
                                        rounded
                                        :disabled="!puedeAnadirFecha(trimestralSlotProps.data)"
                                        :class="{ 'pointer-events-none': !puedeAnadirFecha(trimestralSlotProps.data) }"
                                        @click="editBill(trimestralSlotProps.data, true)"
                                        :aria-label="ayudaFechas(trimestralSlotProps.data, 'Añadir una fecha de cargo')"
                                    />
                                </span>
                                <!-- Botón para generar nuevas fechas para este recibo específico -->
                                <span class="ml-2 inline-block" v-tooltip="ayudaFechas(trimestralSlotProps.data, 'Generar nuevas fechas')">
                                    <Button
                                        icon="pi pi-calendar"
                                        outlined
                                        rounded
                                        :disabled="!puedeGenerarFechas(trimestralSlotProps.data)"
                                        :class="{ 'pointer-events-none': !puedeGenerarFechas(trimestralSlotProps.data) }"
                                        @click="generateDates(trimestralSlotProps.data.id)"
                                        :aria-label="ayudaFechas(trimestralSlotProps.data, 'Generar nuevas fechas')"
                                    />
                                </span>
                            </template>
                        </Column>

                        <template #expansion="trimestralSlotProps">
                            <DataTable :value="trimestralSlotProps.data.bills" sortField="fecha" :sortOrder="1" removableSort>
                                <Column field="fecha" header="Fecha" sortable style="min-width: 8rem">
                                    <template #body="trimestralSlotProps">
                                        {{ $formatDate(trimestralSlotProps.data.fecha) }}
                                        <Tag v-if="trimestralSlotProps.data.atrasado" value="Atrasado" severity="warn" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                                        <Tag v-if="!trimestralSlotProps.data.activo" value="Inactivo" severity="secondary" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                                    </template>
                                </Column>
                                <Column header="Importe" style="min-width: 3rem">
                                    <template #body="trimestralSlotProps">
                                        {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(trimestralSlotProps.data.importe_cargo ?? trimestralSlotProps.data.importe) }}
                                    </template>
                                </Column>
                                <Column field="estado" header="Estado" sortable style="min-width: 2rem">
                                    <template #body="trimestralSlotProps">
                                        <i
                                            :class="
                                                trimestralSlotProps.data.estado === 'cargado'
                                                    ? 'pi pi-fw pi-check-circle text-green-500'
                                                    : trimestralSlotProps.data.estado === 'rechazado'
                                                      ? 'pi pi-fw pi-times-circle text-red-500'
                                                      : trimestralSlotProps.data.estado === 'pendiente'
                                                        ? 'pi pi-fw pi-clock text-orange-500'
                                                        : ''
                                            "
                                            v-tooltip="trimestralSlotProps.data.estado === 'cargado' ? 'Cargado' : trimestralSlotProps.data.estado === 'rechazado' ? 'Rechazado' : trimestralSlotProps.data.estado === 'pendiente' ? 'Pendiente' : ''"
                                        />
                                    </template>
                                </Column>
                                <Column field="comentario" header="Comentario" sortable style="min-width: 2rem">
                                    <template #body="trimestralSlotProps">
                                        <template v-if="trimestralSlotProps.data.comentario">
                                            <Button icon="pi pi-fw pi-plus" class="p-button-text" @click="(event) => toggleComment(event, trimestralSlotProps.data.comentario, 'comment')" v-tooltip="trimestralSlotProps.data.comentario" />
                                        </template>
                                    </template>
                                </Column>
                                <Column :exportable="false" style="min-width: 12rem">
                                    <template #body="trimestralSlotProps">
                                        <Button
                                            icon="pi pi-pencil"
                                            outlined
                                            rounded
                                            class="mr-2"
                                            :disabled="!puedeEditarCargo(trimestralSlotProps.data)"
                                            :class="{ 'pointer-events-none': !puedeEditarCargo(trimestralSlotProps.data) }"
                                            @click="editBill(trimestralSlotProps.data, true)"
                                        />
                                        <Button
                                            icon="pi pi-trash"
                                            outlined
                                            rounded
                                            severity="danger"
                                            :disabled="!puedeEditarCargo(trimestralSlotProps.data)"
                                            :class="{ 'pointer-events-none': !puedeEditarCargo(trimestralSlotProps.data) }"
                                            @click="confirmDeleteBill(trimestralSlotProps.data)"
                                        />
                                    </template>
                                </Column>
                            </DataTable>
                        </template>
                    </DataTable>
                </div>
            </div>
            <div class="md:w-1/2 mt-6 md:mt-0">
                <div class="card">
                    <div class="flex items-center justify-between mb-0">
                        <div class="font-semibold text-xl mb-4 flex items-center relative">
                            <span>Bimestrales</span>
                            <OverlayBadge v-if="recibosConInactivos(bimonthlyBills) > 0" :value="recibosConInactivos(bimonthlyBills)" class="absolute -top-2 ml-2" v-tooltip="'Recibos con cargos inactivos'"></OverlayBadge>
                        </div>
                        <div class="flex flex-wrap gap-2 items-center justify-between">
                            <IconField>
                                <InputIcon>
                                    <i class="pi pi-search" />
                                </InputIcon>
                                <InputText v-model="filtersBimestral['global'].value" placeholder="Buscar..." />
                            </IconField>
                            <Button icon="pi pi-ellipsis-v" class="p-button-text" @click="(event) => toggleCardMenu(event, 'bimestral')" />
                        </div>
                    </div>

                    <DataTable
                        ref="dt_bimestral"
                        v-model:selection="selectedBimonthlyBills"
                        v-model:expandedRows="expandedRowsBimestral"
                        :value="groupedBimonthlyBills"
                        dataKey="id"
                        :paginator="groupedBimonthlyBills.length > 8"
                        :rows="8"
                        :filters="filtersBimestral"
                        :rowHover="true"
                        paginatorTemplate="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink CurrentPageReport RowsPerPageDropdown"
                        :rowsPerPageOptions="[5, 10, 15, 20]"
                        currentPageReportTemplate="Mostrando {first} de {last} de {totalRecords} recibos"
                        rowGroupMode="subheader"
                        groupField="concepto"
                        removableSort
                        @row-expand="(event) => onRowExpand(event, 'bimestral')"
                        @row-collapse="(event) => onRowCollapse(event, 'bimestral')"
                    >
                        <template #empty>
                            <div class="text-center p-4">No hay recibos bimestrales a mostrar.</div>
                        </template>
                        <Column v-if="showSelectionColumn.bimestral" selectionMode="multiple" style="width: 3rem" :exportable="false"></Column>
                        <Column expander style="width: 5rem" />
                        <Column field="concepto" header="Concepto" sortable style="min-width: 10rem">
                            <template #body="bimestralSlotProps">
                                <i v-if="bimestralSlotProps.data.es_privado === 1" class="pi pi-lock mr-2" v-tooltip.top="'Privado: solo lo ven su propietario y los administradores'"></i>{{ capitalizar(bimestralSlotProps.data.concepto) }}
                                <Tag v-if="!bimestralSlotProps.data.activo" value="Inactivo" severity="secondary" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                            </template>
                        </Column>
                        <Column field="importe" header="Importe" sortable style="min-width: 3rem">
                            <template #body="bimestralSlotProps">
                                {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(bimestralSlotProps.data.importe) }}
                            </template>
                        </Column>

                        <Column :exportable="false" style="min-width: 12rem">
                            <template #body="bimestralSlotProps">
                                <Button icon="pi pi-pencil" outlined rounded class="mr-2" :disabled="anioCerrado" :class="{ 'pointer-events-none': anioCerrado }" @click="editBill(bimestralSlotProps.data)" />
                                <Button icon="pi pi-trash" outlined rounded severity="danger" @click="confirmDeleteBill(bimestralSlotProps.data)" />
                                <span class="ml-2 inline-block" v-tooltip="ayudaFechas(bimestralSlotProps.data, 'Añadir una fecha de cargo')">
                                    <Button
                                        icon="pi pi-plus"
                                        outlined
                                        rounded
                                        :disabled="!puedeAnadirFecha(bimestralSlotProps.data)"
                                        :class="{ 'pointer-events-none': !puedeAnadirFecha(bimestralSlotProps.data) }"
                                        @click="editBill(bimestralSlotProps.data, true)"
                                        :aria-label="ayudaFechas(bimestralSlotProps.data, 'Añadir una fecha de cargo')"
                                    />
                                </span>
                                <!-- Botón para generar nuevas fechas para este recibo específico -->
                                <span class="ml-2 inline-block" v-tooltip="ayudaFechas(bimestralSlotProps.data, 'Generar nuevas fechas')">
                                    <Button
                                        icon="pi pi-calendar"
                                        outlined
                                        rounded
                                        :disabled="!puedeGenerarFechas(bimestralSlotProps.data)"
                                        :class="{ 'pointer-events-none': !puedeGenerarFechas(bimestralSlotProps.data) }"
                                        @click="generateDates(bimestralSlotProps.data.id)"
                                        :aria-label="ayudaFechas(bimestralSlotProps.data, 'Generar nuevas fechas')"
                                    />
                                </span>
                            </template>
                        </Column>

                        <template #expansion="bimestralSlotProps">
                            <DataTable :value="bimestralSlotProps.data.bills" sortField="fecha" :sortOrder="1" removableSort>
                                <Column field="fecha" header="Fecha" sortable style="min-width: 8rem">
                                    <template #body="bimestralSlotProps">
                                        {{ $formatDate(bimestralSlotProps.data.fecha) }}
                                        <Tag v-if="bimestralSlotProps.data.atrasado" value="Atrasado" severity="warn" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                                        <Tag v-if="!bimestralSlotProps.data.activo" value="Inactivo" severity="secondary" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                                    </template>
                                </Column>
                                <Column header="Importe" style="min-width: 3rem">
                                    <template #body="bimestralSlotProps">
                                        {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(bimestralSlotProps.data.importe_cargo ?? bimestralSlotProps.data.importe) }}
                                    </template>
                                </Column>
                                <Column field="estado" header="Estado" sortable style="min-width: 2rem">
                                    <template #body="bimestralSlotProps">
                                        <i
                                            :class="
                                                bimestralSlotProps.data.estado === 'cargado'
                                                    ? 'pi pi-fw pi-check-circle text-green-500'
                                                    : bimestralSlotProps.data.estado === 'rechazado'
                                                      ? 'pi pi-fw pi-times-circle text-red-500'
                                                      : bimestralSlotProps.data.estado === 'pendiente'
                                                        ? 'pi pi-fw pi-clock text-orange-500'
                                                        : ''
                                            "
                                            v-tooltip="bimestralSlotProps.data.estado === 'cargado' ? 'Cargado' : bimestralSlotProps.data.estado === 'rechazado' ? 'Rechazado' : bimestralSlotProps.data.estado === 'pendiente' ? 'Pendiente' : ''"
                                        />
                                    </template>
                                </Column>
                                <Column field="comentario" header="Comentario" sortable style="min-width: 2rem">
                                    <template #body="bimestralSlotProps">
                                        <template v-if="bimestralSlotProps.data.comentario">
                                            <Button icon="pi pi-fw pi-plus" class="p-button-text" @click="(event) => toggleComment(event, bimestralSlotProps.data.comentario, 'comment')" v-tooltip="bimestralSlotProps.data.comentario" />
                                        </template>
                                    </template>
                                </Column>
                                <Column :exportable="false" style="min-width: 12rem">
                                    <template #body="bimestralSlotProps">
                                        <Button
                                            icon="pi pi-pencil"
                                            outlined
                                            rounded
                                            class="mr-2"
                                            :disabled="!puedeEditarCargo(bimestralSlotProps.data)"
                                            :class="{ 'pointer-events-none': !puedeEditarCargo(bimestralSlotProps.data) }"
                                            @click="editBill(bimestralSlotProps.data, true)"
                                        />
                                        <Button
                                            icon="pi pi-trash"
                                            outlined
                                            rounded
                                            severity="danger"
                                            :disabled="!puedeEditarCargo(bimestralSlotProps.data)"
                                            :class="{ 'pointer-events-none': !puedeEditarCargo(bimestralSlotProps.data) }"
                                            @click="confirmDeleteBill(bimestralSlotProps.data)"
                                        />
                                    </template>
                                </Column>
                            </DataTable>
                        </template>
                    </DataTable>
                </div>

                <div class="card">
                    <div class="flex items-center justify-between mb-0">
                        <div class="font-semibold text-xl mb-4 flex items-center relative">
                            <span>Mensuales</span>
                            <OverlayBadge v-if="recibosConInactivos(monthlyBills) > 0" :value="recibosConInactivos(monthlyBills)" class="absolute -top-2 ml-2" v-tooltip="'Recibos con cargos inactivos'"></OverlayBadge>
                        </div>
                        <div class="flex flex-wrap gap-2 items-center justify-between">
                            <IconField>
                                <InputIcon>
                                    <i class="pi pi-search" />
                                </InputIcon>
                                <InputText v-model="filtersMensual['global'].value" placeholder="Buscar..." />
                            </IconField>
                            <Button icon="pi pi-ellipsis-v" class="p-button-text" @click="(event) => toggleCardMenu(event, 'mensual')" />
                        </div>
                    </div>

                    <DataTable
                        ref="dt_mensual"
                        v-model:selection="selectedMonthlyBills"
                        v-model:expandedRows="expandedRowsMensual"
                        :value="groupedMonthlyBills"
                        dataKey="id"
                        :paginator="groupedMonthlyBills.length > 8"
                        :rows="8"
                        :filters="filtersMensual"
                        :rowHover="true"
                        paginatorTemplate="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink CurrentPageReport RowsPerPageDropdown"
                        :rowsPerPageOptions="[5, 10, 15, 20]"
                        currentPageReportTemplate="Mostrando {first} de {last} de {totalRecords} recibos"
                        rowGroupMode="subheader"
                        groupField="concepto"
                        removableSort
                        @row-expand="(event) => onRowExpand(event, 'mensual')"
                        @row-collapse="(event) => onRowCollapse(event, 'mensual')"
                    >
                        <template #empty>
                            <div class="text-center p-4">No hay recibos mensuales a mostrar.</div>
                        </template>
                        <Column v-if="showSelectionColumn.mensual" selectionMode="multiple" style="width: 3rem" :exportable="false"></Column>
                        <Column expander style="width: 5rem" />
                        <Column field="concepto" header="Concepto" sortable style="min-width: 10rem">
                            <template #body="mensualSlotProps">
                                <i v-if="mensualSlotProps.data.es_privado === 1" class="pi pi-lock mr-2" v-tooltip.top="'Privado: solo lo ven su propietario y los administradores'"></i>{{ capitalizar(mensualSlotProps.data.concepto) }}
                                <Tag v-if="!mensualSlotProps.data.activo" value="Inactivo" severity="secondary" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                                <Tag v-if="mensualSlotProps.data.bills.some((b) => b.atrasado)" value="Atrasado" severity="warn" style="font-size: calc(0.875rem - 1pt)" class="ml-2" v-tooltip="'Tiene cargos pendientes de años anteriores'" />
                            </template>
                        </Column>
                        <Column field="importe" header="Importe" sortable style="min-width: 3rem">
                            <template #body="mensualSlotProps">
                                {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(mensualSlotProps.data.importe) }}
                            </template>
                        </Column>

                        <Column :exportable="false" style="min-width: 12rem">
                            <template #body="mensualSlotProps">
                                <Button icon="pi pi-pencil" outlined rounded class="mr-2" :disabled="anioCerrado" :class="{ 'pointer-events-none': anioCerrado }" @click="editBill(mensualSlotProps.data)" />
                                <Button icon="pi pi-trash" outlined rounded severity="danger" @click="confirmDeleteBill(mensualSlotProps.data)" />
                                <span class="ml-2 inline-block" v-tooltip="ayudaFechas(mensualSlotProps.data, 'Añadir una fecha de cargo')">
                                    <Button
                                        icon="pi pi-plus"
                                        outlined
                                        rounded
                                        :disabled="!puedeAnadirFecha(mensualSlotProps.data)"
                                        :class="{ 'pointer-events-none': !puedeAnadirFecha(mensualSlotProps.data) }"
                                        @click="editBill(mensualSlotProps.data, true)"
                                        :aria-label="ayudaFechas(mensualSlotProps.data, 'Añadir una fecha de cargo')"
                                    />
                                </span>
                                <span class="ml-2 inline-block" v-tooltip="ayudaFechas(mensualSlotProps.data, 'Generar nuevas fechas')">
                                    <Button
                                        icon="pi pi-calendar"
                                        outlined
                                        rounded
                                        :disabled="!puedeGenerarFechas(mensualSlotProps.data)"
                                        :class="{ 'pointer-events-none': !puedeGenerarFechas(mensualSlotProps.data) }"
                                        @click="generateDates(mensualSlotProps.data.id)"
                                        :aria-label="ayudaFechas(mensualSlotProps.data, 'Generar nuevas fechas')"
                                    />
                                </span>
                            </template>
                        </Column>

                        <template #expansion="mensualSlotProps">
                            <DataTable :value="mensualSlotProps.data.bills" sortField="fecha" :sortOrder="1" removableSort>
                                <Column field="fecha" header="Fecha" sortable style="min-width: 8rem">
                                    <template #body="mensualSlotProps">
                                        {{ $formatDate(mensualSlotProps.data.fecha) }}
                                        <Tag v-if="mensualSlotProps.data.atrasado" value="Atrasado" severity="warn" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                                        <Tag v-if="!mensualSlotProps.data.activo" value="Inactivo" severity="secondary" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                                    </template>
                                </Column>
                                <Column header="Importe" style="min-width: 3rem">
                                    <template #body="mensualSlotProps">
                                        {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(mensualSlotProps.data.importe_cargo ?? mensualSlotProps.data.importe) }}
                                    </template>
                                </Column>
                                <Column field="estado" header="Estado" sortable style="min-width: 2rem">
                                    <template #body="mensualSlotProps">
                                        <i
                                            :class="
                                                mensualSlotProps.data.estado === 'cargado'
                                                    ? 'pi pi-fw pi-check-circle text-green-500'
                                                    : mensualSlotProps.data.estado === 'rechazado'
                                                      ? 'pi pi-fw pi-times-circle text-red-500'
                                                      : mensualSlotProps.data.estado === 'pendiente'
                                                        ? 'pi pi-fw pi-clock text-orange-500'
                                                        : ''
                                            "
                                            v-tooltip="mensualSlotProps.data.estado === 'cargado' ? 'Cargado' : mensualSlotProps.data.estado === 'rechazado' ? 'Rechazado' : mensualSlotProps.data.estado === 'pendiente' ? 'Pendiente' : ''"
                                        />
                                    </template>
                                </Column>
                                <Column field="comentario" header="Comentario" sortable style="min-width: 2rem">
                                    <template #body="mensualSlotProps">
                                        <template v-if="mensualSlotProps.data.comentario">
                                            <Button icon="pi pi-fw pi-plus" class="p-button-text" @click="(event) => toggleComment(event, mensualSlotProps.data.comentario, 'comment')" v-tooltip="mensualSlotProps.data.comentario" />
                                        </template>
                                    </template>
                                </Column>
                                <Column :exportable="false" style="min-width: 12rem">
                                    <template #body="mensualSlotProps">
                                        <Button
                                            icon="pi pi-pencil"
                                            outlined
                                            rounded
                                            class="mr-2"
                                            :disabled="!puedeEditarCargo(mensualSlotProps.data)"
                                            :class="{ 'pointer-events-none': !puedeEditarCargo(mensualSlotProps.data) }"
                                            @click="editBill(mensualSlotProps.data, true)"
                                        />
                                        <Button
                                            icon="pi pi-trash"
                                            outlined
                                            rounded
                                            severity="danger"
                                            :disabled="!puedeEditarCargo(mensualSlotProps.data)"
                                            :class="{ 'pointer-events-none': !puedeEditarCargo(mensualSlotProps.data) }"
                                            @click="confirmDeleteBill(mensualSlotProps.data)"
                                        />
                                    </template>
                                </Column>
                            </DataTable>
                        </template>
                    </DataTable>
                </div>

                <div class="card">
                    <div class="flex items-center justify-between mb-0">
                        <div class="font-semibold text-xl mb-4 flex items-center relative">
                            <span>Inactivos</span>
                        </div>
                    </div>

                    <DataTable
                        ref="dt_inactivo"
                        :value="groupedInactiveBills"
                        dataKey="id"
                        :paginator="groupedInactiveBills.length > 8"
                        :rows="8"
                        :rowHover="true"
                        removableSort
                        paginatorTemplate="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink CurrentPageReport RowsPerPageDropdown"
                        :rowsPerPageOptions="[5, 10, 15, 20]"
                        currentPageReportTemplate="Mostrando {first} de {last} de {totalRecords} recibos"
                    >
                        <template #empty>
                            <div class="text-center p-4">No hay recibos inactivos a mostrar.</div>
                        </template>
                        <Column field="concepto" header="Concepto" sortable style="min-width: 10rem">
                            <template #body="inactiveSlotProps">
                                <i v-if="inactiveSlotProps.data.es_privado === 1" class="pi pi-lock mr-2" v-tooltip.top="'Privado: solo lo ven su propietario y los administradores'"></i>{{ capitalizar(inactiveSlotProps.data.concepto) }}
                                <Tag v-if="inactiveSlotProps.data.conPagados && !inactiveSlotProps.data.sinPagar" value="Solo pagados" severity="secondary" style="font-size: calc(0.875rem - 1pt)" class="ml-2" />
                            </template>
                        </Column>
                        <Column field="anio" header="Año" sortable style="min-width: 3rem"></Column>
                        <Column field="importe" header="Importe" sortable style="min-width: 3rem">
                            <template #body="inactiveSlotProps">
                                {{ new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(inactiveSlotProps.data.importe) }}
                            </template>
                        </Column>
                        <Column field="periodicidad" header="Periodicidad" sortable style="min-width: 2rem"> </Column>
                        <Column :exportable="false" style="min-width: 12rem">
                            <template #body="inactiveSlotProps">
                                <Button icon="pi pi-pencil" outlined rounded class="mr-2" @click="editBill(inactiveSlotProps.data)" />
                                <Button
                                    v-if="inactiveSlotProps.data.conPagados && inactiveSlotProps.data.sinPagar"
                                    icon="pi pi-eraser"
                                    outlined
                                    rounded
                                    severity="warn"
                                    class="mr-2"
                                    aria-label="Limpiar cargos sin pagar"
                                    v-tooltip.top="'Limpiar cargos sin pagar'"
                                    @click="confirmDeleteBill(inactiveSlotProps.data, { inactivo: true })"
                                />
                                <Button
                                    v-if="!inactiveSlotProps.data.conPagados || permitirEditarPagados"
                                    icon="pi pi-trash"
                                    outlined
                                    rounded
                                    severity="danger"
                                    aria-label="Borrar recibo"
                                    v-tooltip.top="'Borrar recibo'"
                                    @click="confirmDeleteBill(inactiveSlotProps.data, { inactivo: true, entero: inactiveSlotProps.data.conPagados })"
                                />
                            </template>
                        </Column>
                    </DataTable>
                </div>
            </div>
        </div>

        <Dialog v-model:visible="billDialog" :style="{ width: '450px' }" header="Detalle del recibo" :modal="true">
            <div class="flex flex-col gap-6">
                <div class="grid grid-cols-12 gap-4">
                    <div class="col-span-7">
                        <div class="flex justify-between items-center mb-3">
                            <label for="concepto" class="font-bold">Concepto</label>
                        </div>
                        <InputText id="concepto" v-model.trim="bill.concepto" required="true" autofocus :invalid="submitted && !bill.concepto" fluid :disabled="ejercicioCerrado" />
                        <small v-if="submitted && !bill.concepto" class="text-red-500">El concepto es obligatorio.</small>
                        <small v-else-if="errorConcepto" class="text-red-500">{{ errorConcepto }}</small>
                    </div>
                    <div class="col-span-5">
                        <div class="flex justify-between items-center mb-3">
                            <label for="cuenta" class="font-bold">Cuenta</label>
                        </div>
                        <Select id="cuenta" v-model="bill.cuenta_id" :options="cuentas" optionValue="value" optionLabel="label" fluid :disabled="ejercicioCerrado" />
                        <small v-if="submitted && !bill.cuenta_id" class="text-red-500">La cuenta es obligatoria.</small>
                    </div>
                </div>

                <div class="grid grid-cols-12 gap-4 mb-2">
                    <div class="col-span-12">
                        <label class="font-bold mb-3">Tipo de programación</label>
                        <div class="flex gap-4">
                            <RadioButton v-model="modoFechas" value="manual" inputId="modo-manual" />
                            <label for="modo-manual">Fechas manuales</label>
                            <RadioButton v-model="modoFechas" value="auto" inputId="modo-auto" :disabled="ejercicioCerrado" />
                            <label for="modo-auto">Generar fechas automáticamente</label>
                        </div>
                        <small class="text-gray-500 block mt-1">Modo manual: establece las fechas individualmente. Modo automático: las fechas se generan a partir de la fecha inicial según la periodicidad.</small>
                    </div>
                </div>

                <div v-if="modoFechas === 'auto'" class="grid grid-cols-12 gap-4 mb-2">
                    <div v-if="bill.id" class="col-span-12">
                        <small class="text-orange-500">Al guardar se reescribirán las fechas pendientes de este recibo a partir de la fecha inicial. Las fechas ya pagadas se conservan.</small>
                    </div>
                    <div class="col-span-6">
                        <label for="fecha_inicial" class="block font-bold mb-3">Fecha inicial</label>
                        <DatePicker id="fecha_inicial" v-model="bill.fecha_inicial" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar />
                        <small v-if="submitted && modoFechas === 'auto' && !bill.fecha_inicial" class="text-red-500">La fecha inicial es obligatoria para la generación automática.</small>
                    </div>
                </div>

                <div v-if="showFields.commentBox">
                    <label for="comentario" class="block font-bold mb-3">Comentario</label>
                    <Textarea id="comentario" v-model="bill.cargo[0].comentario" required="true" rows="3" cols="20" fluid :disabled="cargoProtegido" />
                    <small v-if="errorComentario" class="text-red-500">{{ errorComentario }}</small>
                </div>
                <div class="grid grid-cols-12 gap-4">
                    <div class="col-span-5">
                        <label for="categoria" class="block font-bold mb-3">Categoría</label>
                        <Select id="categoria" v-model="bill.categoria" :options="categorias" optionValue="value" optionLabel="label" fluid :disabled="ejercicioCerrado" />
                    </div>
                    <div class="col-span-3">
                        <label for="importe" class="block font-bold mb-3">Importe</label>
                        <ImporteInput
                            id="importe"
                            ref="importeAnualInputRef"
                            v-model="bill.importe"
                            :min="0"
                            :max="IMPORTE_MAXIMO_RECIBO"
                            :mensajeMinimo="MENSAJE_RANGO_RECIBO"
                            :mensajeRango="MENSAJE_RANGO_RECIBO"
                            :disabled="ejercicioCerrado"
                            @update:invalid="importeAnualInvalido = $event"
                        />
                    </div>
                    <div class="col-span-4">
                        <label for="periodicidad" class="block font-bold mb-3">Periodicidad</label>
                        <Select id="periodicidad" v-model="bill.periodicidad" :options="periodicidad" optionValue="value" optionLabel="label" fluid :disabled="ejercicioCerrado" />
                    </div>
                </div>

                <div class="flex items-center gap-3">
                    <ToggleSwitch
                        id="activo"
                        :modelValue="(bill.cargo[0].activo || 0) === 1"
                        @update:modelValue="(value) => (bill.cargo[0].activo = value ? 1 : 0)"
                        :binary="true"
                        v-tooltip="(bill.cargo[0].activo || 0) === 1 ? 'Recibo activo' : 'Recibo inactivo'"
                    />
                    <label for="activo" class="font-bold">{{ (bill.cargo[0].activo || 0) === 1 ? 'Recibo activo' : 'Recibo inactivo' }}</label>
                </div>

                <PrivacidadToggle v-if="mostrarPrivacidad" v-model="bill.es_privado" input-id="es_privado" modulo="recibos" />

                <small v-if="ejercicioCerrado" class="text-orange-500">El ejercicio está cerrado: solo se pueden cambiar los cargos sin pagar y activar o desactivar el recibo.</small>

                <small v-if="cargoProtegido" class="text-orange-500"> Cargo pagado: su fecha, su estado y su comentario solo se pueden cambiar durante el mes en que vence. Un administrador puede permitirlo en Ajustes › Administrar recibos. </small>

                <div v-if="modoFechas === 'manual'" class="grid grid-cols-12 gap-2">
                    <div v-if="showFields.fechaCargo" class="col-span-4">
                        <label for="fecha" class="block font-bold mb-3 flex justify-between items-center relative">
                            <span>Fecha cargo</span>
                            <div class="flex items-center absolute right-2">
                                <div v-if="!showFields.commentBox">
                                    <Button icon="pi pi-comment" class="p-button-text" @click="(event) => toggleComment(event, bill.cargo[0].comentario, 0, cargoProtegido ? 'comment' : 'editComment')" v-tooltip="bill.cargo[0].comentario" />
                                </div>
                            </div>
                        </label>
                        <DatePicker id="fecha" v-model="bill.cargo[0].fecha" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar :disabled="cargoProtegido" />
                        <Select
                            :modelValue="bill.cargo[0].estado || 'pendiente'"
                            @update:modelValue="(value) => (bill.cargo[0].estado = value)"
                            :options="ESTADOS_CARGO"
                            optionLabel="label"
                            optionValue="value"
                            class="mt-2 w-full"
                            aria-label="Estado del cargo 1"
                            :disabled="cargoProtegido"
                        />
                    </div>
                    <div v-if="showFields.estadoCheck" class="col-span-4">
                        <label for="estado" class="block font-bold mb-3">Estado</label>
                        <Select
                            id="estado"
                            :modelValue="bill.cargo[0].estado || 'pendiente'"
                            @update:modelValue="(value) => (bill.cargo[0].estado = value)"
                            :options="ESTADOS_CARGO"
                            optionLabel="label"
                            optionValue="value"
                            class="w-full"
                            aria-label="Estado del cargo 1"
                        />
                    </div>
                    <div v-if="showFields.fechaCargo2" class="col-span-4">
                        <label for="fecha2" class="block font-bold mb-3 flex justify-between items-center relative">
                            <span>2º cargo</span>
                            <div class="flex items-center absolute right-2">
                                <Button icon="pi pi-comment" class="p-button-text" @click="(event) => toggleComment(event, bill.cargo[1].comentario, 1, 'editComment')" v-tooltip="bill.cargo[1].comentario" />
                            </div>
                        </label>
                        <DatePicker id="fecha2" v-model="bill.cargo[1].fecha" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar />
                        <Select
                            :modelValue="bill.cargo[1].estado || 'pendiente'"
                            @update:modelValue="(value) => (bill.cargo[1].estado = value)"
                            :options="ESTADOS_CARGO"
                            optionLabel="label"
                            optionValue="value"
                            class="mt-2 w-full"
                            aria-label="Estado del cargo 2"
                        />
                    </div>
                    <div v-if="showFields.fechaCargo3" class="col-span-4">
                        <label for="fecha3" class="block font-bold mb-3 flex justify-between items-center relative">
                            <span>3<sup>er</sup> cargo</span>
                            <div class="flex items-center absolute right-2">
                                <Button icon="pi pi-comment" class="p-button-text" @click="(event) => toggleComment(event, bill.cargo[2].comentario, 2, 'editComment')" v-tooltip="bill.cargo[2].comentario" />
                            </div>
                        </label>
                        <DatePicker id="fecha3" v-model="bill.cargo[2].fecha" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar />
                        <Select
                            :modelValue="bill.cargo[2].estado || 'pendiente'"
                            @update:modelValue="(value) => (bill.cargo[2].estado = value)"
                            :options="ESTADOS_CARGO"
                            optionLabel="label"
                            optionValue="value"
                            class="mt-2 w-full"
                            aria-label="Estado del cargo 3"
                        />
                    </div>
                </div>

                <div v-if="modoFechas === 'manual'" class="grid grid-cols-12 gap-2">
                    <div v-if="showFields.fechaCargo4" class="col-span-4">
                        <label for="fecha4" class="block font-bold mb-3 flex justify-between items-center relative">
                            <span>4º cargo</span>
                            <div class="flex items-center absolute right-7">
                                <Button icon="pi pi-comment" class="p-button-text" @click="(event) => toggleComment(event, bill.cargo[3].comentario, 3, 'editComment')" v-tooltip="bill.cargo[3].comentario" />
                            </div>
                        </label>
                        <DatePicker id="fecha4" v-model="bill.cargo[3].fecha" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar />
                        <Select
                            :modelValue="bill.cargo[3].estado || 'pendiente'"
                            @update:modelValue="(value) => (bill.cargo[3].estado = value)"
                            :options="ESTADOS_CARGO"
                            optionLabel="label"
                            optionValue="value"
                            class="mt-2 w-full"
                            aria-label="Estado del cargo 4"
                        />
                    </div>

                    <div v-if="showFields.fechaCargo5" class="col-span-4">
                        <label for="fecha5" class="block font-bold mb-3 flex justify-between items-center relative">
                            <span>5º cargo</span>
                            <div class="flex items-center absolute right-7">
                                <Button icon="pi pi-comment" class="p-button-text" @click="(event) => toggleComment(event, bill.cargo[4].comentario, 4, 'editComment')" v-tooltip="bill.cargo[4].comentario" />
                            </div>
                        </label>
                        <DatePicker id="fecha5" v-model="bill.cargo[4].fecha" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar />
                        <Select
                            :modelValue="bill.cargo[4].estado || 'pendiente'"
                            @update:modelValue="(value) => (bill.cargo[4].estado = value)"
                            :options="ESTADOS_CARGO"
                            optionLabel="label"
                            optionValue="value"
                            class="mt-2 w-full"
                            aria-label="Estado del cargo 5"
                        />
                    </div>

                    <div v-if="showFields.fechaCargo6" class="col-span-4">
                        <label for="fecha5" class="block font-bold mb-3 flex justify-between items-center relative">
                            <span>6º cargo</span>
                            <div class="flex items-center absolute right-7">
                                <Button icon="pi pi-comment" class="p-button-text" @click="(event) => toggleComment(event, bill.cargo[5].comentario, 5, 'editComment')" v-tooltip="bill.cargo[5].comentario" />
                            </div>
                        </label>
                        <DatePicker id="fecha6" v-model="bill.cargo[5].fecha" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar />
                        <Select
                            :modelValue="bill.cargo[5].estado || 'pendiente'"
                            @update:modelValue="(value) => (bill.cargo[5].estado = value)"
                            :options="ESTADOS_CARGO"
                            optionLabel="label"
                            optionValue="value"
                            class="mt-2 w-full"
                            aria-label="Estado del cargo 6"
                        />
                    </div>
                </div>
            </div>

            <template #footer>
                <Button label="Cancelar" icon="pi pi-times" text @click="hideDialog" />
                <Button label="Guardar" icon="pi pi-check" @click="enviarRecibo" :disabled="importeAnualInvalido || !!errorConcepto || !!errorComentario || guardandoRecibo" :loading="guardandoRecibo" />
            </template>
        </Dialog>

        <Dialog v-model:visible="billDialogTB" :style="{ width: '450px' }" header="Detalle del recibo" :modal="true">
            <div class="flex flex-col gap-6">
                <div class="grid grid-cols-12 gap-4">
                    <div class="col-span-7">
                        <div class="flex justify-between items-center mb-3">
                            <label for="concepto" class="font-bold">Concepto</label>
                        </div>
                        <InputText id="concepto" v-model.trim="bill.concepto" required="true" autofocus :invalid="submitted && !bill.concepto" fluid :disabled="ejercicioCerrado" />
                        <small v-if="submitted && !bill.concepto" class="text-red-500">El concepto es obligatorio.</small>
                        <small v-else-if="errorConcepto" class="text-red-500">{{ errorConcepto }}</small>
                    </div>
                    <div class="col-span-5">
                        <div class="flex justify-between items-center mb-3">
                            <label for="cuenta" class="font-bold">Cuenta</label>
                        </div>
                        <Select id="cuenta" v-model="bill.cuenta_id" :options="cuentas" optionValue="value" optionLabel="label" fluid :disabled="ejercicioCerrado" />
                        <small v-if="submitted && !bill.cuenta_id" class="text-red-500">La cuenta es obligatoria.</small>
                    </div>
                </div>

                <div class="grid grid-cols-12 gap-4 mb-2">
                    <div class="col-span-12">
                        <label class="font-bold mb-3">Tipo de programación</label>
                        <div class="flex gap-4">
                            <RadioButton v-model="modoFechas" value="manual" inputId="modo-manual-tb" />
                            <label for="modo-manual-tb">Fechas manuales</label>
                            <RadioButton v-model="modoFechas" value="auto" inputId="modo-auto-tb" :disabled="ejercicioCerrado" />
                            <label for="modo-auto-tb">Generar fechas automáticamente</label>
                        </div>
                        <small class="text-gray-500 block mt-1">Modo manual: establece las fechas individualmente. Modo automático: las fechas se generan a partir de la fecha inicial según la periodicidad.</small>
                    </div>
                </div>

                <div v-if="modoFechas === 'auto'" class="grid grid-cols-12 gap-4 mb-2">
                    <div v-if="bill.id" class="col-span-12">
                        <small class="text-orange-500">Al guardar se reescribirán las fechas pendientes de este recibo a partir de la fecha inicial. Las fechas ya pagadas se conservan.</small>
                    </div>
                    <div class="col-span-6">
                        <label for="fecha_inicial_tb" class="block font-bold mb-3">Fecha inicial</label>
                        <DatePicker id="fecha_inicial_tb" v-model="bill.fecha_inicial" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar />
                        <small v-if="submitted && modoFechas === 'auto' && !bill.fecha_inicial" class="text-red-500">La fecha inicial es obligatoria para la generación automática.</small>
                    </div>
                </div>

                <div class="grid grid-cols-12 gap-4">
                    <div class="col-span-5">
                        <label for="categoria" class="block font-bold mb-3">Categoría</label>
                        <Select id="categoria" v-model="bill.categoria" :options="categorias" optionValue="value" optionLabel="label" fluid :disabled="ejercicioCerrado" />
                    </div>
                    <div class="col-span-3">
                        <label for="importe" class="block font-bold mb-3">Importe</label>
                        <ImporteInput
                            id="importe"
                            ref="importeAgrupadoInputRef"
                            v-model="bill.importe"
                            :min="0"
                            :max="IMPORTE_MAXIMO_RECIBO"
                            :mensajeMinimo="MENSAJE_RANGO_RECIBO"
                            :mensajeRango="MENSAJE_RANGO_RECIBO"
                            :disabled="ejercicioCerrado"
                            @update:invalid="importeAgrupadoInvalido = $event"
                        />
                    </div>
                    <div class="col-span-4">
                        <label for="periodicidad" class="block font-bold mb-3">Periodicidad</label>
                        <Select id="periodicidad" v-model="bill.periodicidad" :options="periodicidad" optionValue="value" optionLabel="label" fluid :disabled="ejercicioCerrado" />
                    </div>
                </div>

                <div class="flex items-center gap-3">
                    <ToggleSwitch
                        id="activo"
                        :modelValue="(bill.cargo[0].activo || 0) === 1"
                        @update:modelValue="(value) => (bill.cargo[0].activo = value ? 1 : 0)"
                        :binary="true"
                        v-tooltip="(bill.cargo[0].activo || 0) === 1 ? 'Recibo activo' : 'Recibo inactivo'"
                    />
                    <label for="activo" class="font-bold">{{ (bill.cargo[0].activo || 0) === 1 ? 'Recibo activo' : 'Recibo inactivo' }}</label>
                </div>

                <PrivacidadToggle v-if="mostrarPrivacidad" v-model="bill.es_privado" input-id="es_privado_tb" modulo="recibos" />

                <small v-if="ejercicioCerrado" class="text-orange-500">El ejercicio está cerrado: solo se pueden cambiar los cargos sin pagar y activar o desactivar el recibo.</small>
            </div>

            <template #footer>
                <Button label="Cancelar" icon="pi pi-times" text @click="hideDialog" />
                <Button label="Guardar" icon="pi pi-check" @click="enviarRecibo" :disabled="importeAgrupadoInvalido || !!errorConcepto || guardandoRecibo" :loading="guardandoRecibo" />
            </template>
        </Dialog>

        <Dialog v-model:visible="billDialogTB_FC" :style="{ width: '450px' }" header="Detalle del recibo" :modal="true">
            <div class="flex flex-col gap-6">
                <div>
                    <label for="comentario" class="block font-bold mb-3">Comentario (ID recibos: {{ bill.id }}, ID fechas_cargo: {{ bill.cargo[0].id }})</label>
                    <Textarea id="comentario" v-model="bill.cargo[0].comentario" required="true" autofocus rows="3" cols="20" fluid />
                    <small v-if="errorComentario" class="text-red-500">{{ errorComentario }}</small>
                </div>

                <div class="grid grid-cols-12 gap-2">
                    <div class="col-span-4">
                        <label for="fecha" class="block font-bold mb-3 flex justify-between items-center relative">
                            <span>Fecha cargo</span>
                        </label>
                        <DatePicker id="fecha" v-model="bill.cargo[0].fecha" dateFormat="dd/mm/yy" showIcon :showOnFocus="false" showButtonBar />
                        <Select
                            :modelValue="bill.cargo[0].estado || 'pendiente'"
                            @update:modelValue="(value) => (bill.cargo[0].estado = value)"
                            :options="ESTADOS_CARGO"
                            optionLabel="label"
                            optionValue="value"
                            class="mt-2 w-full"
                            aria-label="Estado del cargo"
                        />
                    </div>
                    <div class="col-span-4">
                        <label for="importe_cargo" class="block font-bold mb-3">Importe</label>
                        <ImporteInput id="importe_cargo" ref="importeCargoInputRef" v-model="bill.cargo[0].importe" :min="0" :max="IMPORTE_MAXIMO_RECIBO" @update:invalid="importeCargoInvalido = $event" />
                        <small v-if="faltaImporteCargo" class="block -mt-5 text-red-500">El importe es obligatorio.</small>
                    </div>
                </div>

                <!-- DC-119: un anual solo llega aquí si su ejercicio está cerrado, y no tiene otro diálogo donde cambiar esto -->
                <template v-if="bill.periodicidad === 'anual'">
                    <div class="flex items-center gap-3">
                        <ToggleSwitch id="activo_fc" :modelValue="(bill.cargo[0].activo || 0) === 1" @update:modelValue="(value) => (bill.cargo[0].activo = value ? 1 : 0)" :binary="true" />
                        <label for="activo_fc" class="font-bold">{{ (bill.cargo[0].activo || 0) === 1 ? 'Recibo activo' : 'Recibo inactivo' }}</label>
                    </div>
                    <PrivacidadToggle v-if="mostrarPrivacidad" v-model="bill.es_privado" input-id="es_privado_fc" modulo="recibos" />
                </template>
            </div>

            <template #footer>
                <Button label="Cancelar" icon="pi pi-times" text @click="hideDialog" />
                <Button label="Guardar" icon="pi pi-check" @click="enviarRecibo" :disabled="importeCargoInvalido || faltaImporteCargo || !!errorComentario || guardandoRecibo" :loading="guardandoRecibo" />
            </template>
        </Dialog>

        <Dialog v-model:visible="deleteBillDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
            <div class="flex items-center gap-4">
                <i class="pi pi-exclamation-triangle !text-3xl" />
                <span v-if="borrado"
                    >{{ borrado.pregunta }} <b v-if="borrado.aviso" class="text-red-500">{{ borrado.aviso }}</b></span
                >
            </div>
            <template #footer>
                <Button label="No" icon="pi pi-times" autofocus text @click="deleteBillDialog = false" />
                <Button label="Sí" icon="pi pi-check" @click="deleteBill" />
            </template>
        </Dialog>

        <Dialog v-model:visible="deleteSelectedBillsDialog" :style="{ width: '450px' }" header="Confirmar" :modal="true">
            <div class="flex items-center gap-4">
                <i class="pi pi-exclamation-triangle !text-3xl" />
                <span
                    >¿Seguro que quieres borrar los recibos seleccionados? <b v-if="avisoSeleccion" class="text-red-500">{{ avisoSeleccion }}</b></span
                >
            </div>
            <template #footer>
                <Button label="No" icon="pi pi-times" autofocus text @click="deleteSelectedBillsDialog = false" />
                <Button label="Sí" icon="pi pi-check" text @click="deleteSelectedBills" />
            </template>
        </Dialog>
    </div>

    <Popover ref="commentPopover" id="overlay_panel" style="width: 450px">
        <p>{{ activeComment }}</p>
    </Popover>
    <Popover ref="editCommentPopover" id="overlay_panel" style="width: 450px">
        <label for="comentario" class="block font-bold mb-3">Comentario para esta fecha de cargo</label>
        <Textarea id="comentario" v-model="activeComment" required="true" rows="3" cols="20" fluid />
        <small v-if="errorComentarioFecha" class="text-red-500">{{ errorComentarioFecha }}</small>
        <div class="flex justify-end mt-2">
            <Button icon="pi pi-times" class="p-button-text" text @click="hideComment" />
            <Button icon="pi pi-check" class="p-button-text" :disabled="!!errorComentarioFecha" @click="saveComment" />
        </div>
    </Popover>
</template>
