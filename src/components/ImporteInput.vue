<script setup>
/**
 * Entrada de importes en euros con formato es-ES (DC-93, U-34, U-33, U-35).
 * ========================================================================
 *
 * Usa `<InputText inputmode="decimal">` con interpretación pura al confirmar (`src/utils/importeFormato.js`):
 * - Al enfocar un valor válido (D1-A), muestra texto editable sin `€` ni puntos de miles (`1234,56`) y lo
 *   selecciona; al confirmar (`blur`, `Enter` o `confirmar()`), formatea a `1.234,56 €`.
 * - Antes de la primera confirmación no muestra errores en vivo (`O1`). Tras mostrar un error, revalida en
 *   cada `input` para ocultarlo en el acto en cuanto el texto sea válido (`D-A`).
 * - Si el texto es inválido o supera `min`/`max` (`D-L`), conserva el texto tal cual sin recortar ni clampar,
 *   marca `aria-invalid="true"` + `aria-describedby` y notifica `update:invalid` para bloquear Guardar (`D-B`).
 * - Traduce `NumpadDecimal` con `key === '.'` a `,` mediante `setRangeText` + evento `input` nativo (`D-N`).
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { formatearImporte, formatearImporteEditable, interpretarImporte, validarImporte } from '@/utils/importeFormato';

const props = defineProps({
    modelValue: { type: [Number, String], default: null },
    id: { type: String, default: undefined },
    disabled: { type: Boolean, default: false },
    autofocus: { type: Boolean, default: false },
    invalid: { type: Boolean, default: false },
    min: { type: Number, default: null },
    max: { type: Number, default: null },
    mensajeRango: { type: String, default: null },
    mensajeMinimo: { type: String, default: null }
});

const emit = defineEmits(['update:modelValue', 'update:invalid', 'input', 'focus', 'blur']);

const inputRef = ref(null);
const enfocado = ref(false);
const mostrarError = ref(false);
const mensajeError = ref('');
const texto = ref(formatearImporte(props.modelValue));

const errorId = computed(() => (props.id ? `${props.id}-error` : undefined));
const esInvalido = computed(() => props.invalid || mostrarError.value);

function numeroDeModelo(valor) {
    if (valor === null || valor === undefined || valor === '') return null;
    const n = typeof valor === 'number' ? valor : Number(String(valor).trim());
    if (!Number.isFinite(n)) return null;
    return Object.is(n, -0) || n === 0 ? 0 : n;
}

function emitirModeloSiCambia(nuevoValor) {
    if (nuevoValor !== numeroDeModelo(props.modelValue)) {
        emit('update:modelValue', nuevoValor);
    }
}

function fijarError(activo, mensaje = '') {
    const cambio = mostrarError.value !== activo;
    mostrarError.value = activo;
    mensajeError.value = activo ? mensaje : '';
    if (cambio) emit('update:invalid', activo);
}

watch(
    () => props.modelValue,
    (nuevoValor) => {
        if (!enfocado.value) {
            texto.value = formatearImporte(nuevoValor);
            fijarError(false);
        }
    }
);

watch(
    () => props.disabled,
    (deshabilitado) => {
        if (deshabilitado) {
            fijarError(false);
            texto.value = formatearImporte(props.modelValue);
        }
    }
);

function onKeyDown(event) {
    if (props.disabled) return;
    if (event.code === 'NumpadDecimal' && event.key === '.' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        const inputEl = event.target;
        const inicio = inputEl.selectionStart ?? inputEl.value.length;
        const fin = inputEl.selectionEnd ?? inputEl.value.length;
        inputEl.setRangeText(',', inicio, fin, 'end');
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        return;
    }
    if (event.key === 'Enter') {
        confirmar();
    }
}

function onInput(event) {
    const valorActual = event?.target?.value ?? '';
    texto.value = valorActual;

    const resultado = validarImporte(valorActual, {
        min: props.min,
        max: props.max,
        mensajeRango: props.mensajeRango,
        mensajeMinimo: props.mensajeMinimo
    });

    if (resultado.ok) {
        fijarError(false);
        emitirModeloSiCambia(resultado.valor);
    } else if (mostrarError.value) {
        mensajeError.value = resultado.mensaje;
    }

    emit('input', { originalEvent: event, value: resultado.ok ? resultado.valor : null });
}

function onFocus(event) {
    enfocado.value = true;
    if (!mostrarError.value) {
        const res = interpretarImporte(texto.value);
        const editable = res.ok ? formatearImporteEditable(res.valor) : formatearImporteEditable(props.modelValue);
        texto.value = editable;
        nextTick(() => {
            const el = inputRef.value?.$el ?? event.target;
            if (el && typeof el.select === 'function') el.select();
        });
    }
    emit('focus', event);
}

function confirmar() {
    if (props.disabled) {
        fijarError(false);
        return true;
    }
    const resultado = validarImporte(texto.value, {
        min: props.min,
        max: props.max,
        mensajeRango: props.mensajeRango,
        mensajeMinimo: props.mensajeMinimo
    });
    if (resultado.ok) {
        fijarError(false);
        emitirModeloSiCambia(resultado.valor);
        if (!enfocado.value) {
            texto.value = formatearImporte(resultado.valor);
        }
        return true;
    }
    fijarError(true, resultado.mensaje);
    return false;
}

function onBlur(event) {
    enfocado.value = false;
    confirmar();
    emit('blur', event);
}

onBeforeUnmount(() => {
    if (mostrarError.value) emit('update:invalid', false);
});

defineExpose({ confirmar });
</script>

<template>
    <div>
        <InputText
            ref="inputRef"
            :id="id"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            :modelValue="texto"
            :disabled="disabled"
            :autofocus="autofocus"
            :invalid="esInvalido"
            :aria-invalid="esInvalido ? 'true' : undefined"
            :aria-describedby="mostrarError && errorId ? errorId : undefined"
            fluid
            @keydown="onKeyDown"
            @input="onInput"
            @focus="onFocus"
            @blur="onBlur"
        />
        <small :id="errorId" class="block mt-1 min-h-5 text-red-500" :role="mostrarError ? 'alert' : undefined">{{ mostrarError ? mensajeError : '' }}</small>
    </div>
</template>
