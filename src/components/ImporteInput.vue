<script setup>
/**
 * Entrada de importes en euros con formato es-ES (U-34, #323)
 * ============================================================
 *
 * En PrimeVue 4.3.7 (`InputNumber`, `mode="currency"`, `locale="es-ES"`):
 * - Al teclear (`onInputKeyPress`), `isDecimalSign` solo admite la coma `,` en `es-ES`,
 *   por lo que el punto `.` se descarta en silencio (`25.5` -> `255`, `1.0` -> `10`).
 * - Al pegar (`onPaste`), `parseValue` elimina `.` como separador de grupo (`_group`).
 *
 * Este envoltorio (alcance de escritorio: Edge/Chrome, eventos de teclado y pegado):
 * 1. Traduce `NumpadDecimal` con `key === '.'` a `,` (tecla decimal inequívoca).
 * 2. Conserva sin transformación el `.` del teclado principal y el pegado para no
 *    romper patrones válidos de miles (`1.234,56`, `1.000`, `12.345`).
 * 3. Avisa de forma visible (`role="status"` + `aria-invalid`) cuando un `.` va
 *    seguido de 1 o 2 dígitos al final del grupo (`25.5`, `25.50`, `1.0`, `.5`), sin
 *    bloquear Guardar ni producir conversiones silenciosas.
 *
 * Nota sobre PrimeVue 4.3.7: no se pasa `:invalid` reactivo a `<InputNumber>` porque
 * cambiar una prop durante la escritura re-renderiza `InputText` con `:defaultValue`
 * y pisa el texto tecleado antes del `blur`. Se sincronizan `aria-invalid` y `p-invalid`
 * directamente sobre el `<input>` interno.
 */
import { computed, onMounted, ref, watch } from 'vue';

const props = defineProps({
    modelValue: { type: Number, default: null },
    id: { type: String, default: undefined },
    disabled: { type: Boolean, default: false },
    autofocus: { type: Boolean, default: false },
    invalid: { type: Boolean, default: false },
    min: { type: Number, default: null },
    max: { type: Number, default: null },
    pt: { type: Object, default: undefined }
});

const emit = defineEmits(['update:modelValue', 'input', 'focus', 'blur']);

// Patrón inequívocamente no-miles: punto seguido de 1 o 2 dígitos al final del grupo
const PATRON_PUNTO_NO_MILES = /\.\d{1,2}(?:$|[^\d])/;
const tienePuntoNoMiles = (texto) => PATRON_PUNTO_NO_MILES.test(String(texto ?? ''));

const inputNumberRef = ref(null);
const entradaCruda = ref('');
const avisoPunto = ref(false);
const enfocado = ref(false);
let enviandoComaSintetica = false;
let ultimoKeyDownNumpadPunto = false;
let ultimoBlurAt = 0;

const esInvalido = computed(() => props.invalid || avisoPunto.value);

function aplicarInvalido(invalido) {
    const inputEl = inputNumberRef.value?.$el?.querySelector('input');
    if (!inputEl) return;
    if (invalido) {
        inputEl.setAttribute('aria-invalid', 'true');
        inputEl.classList.add('p-invalid');
    } else {
        inputEl.removeAttribute('aria-invalid');
        inputEl.classList.remove('p-invalid');
    }
}

onMounted(() => aplicarInvalido(esInvalido.value));
watch(esInvalido, aplicarInvalido, { flush: 'post' });

watch(
    () => props.modelValue,
    () => {
        if (!enfocado.value && Date.now() - ultimoBlurAt > 150) {
            entradaCruda.value = '';
            avisoPunto.value = false;
        }
    }
);

function onKeyDownCapture(event) {
    if (props.disabled) return;
    ultimoKeyDownNumpadPunto = event.code === 'NumpadDecimal' && event.key === '.';
    if (event.code === 'Backspace' || event.code === 'Delete') {
        entradaCruda.value = '';
        avisoPunto.value = false;
    }
}

function onKeyPressCapture(event) {
    if (enviandoComaSintetica || props.disabled) return;

    if ((event.code === 'NumpadDecimal' || ultimoKeyDownNumpadPunto) && event.key === '.' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        ultimoKeyDownNumpadPunto = false;
        event.preventDefault();
        event.stopPropagation();

        if (event.target.selectionStart === 0 && event.target.selectionEnd === event.target.value.length && event.target.value.length > 0) {
            entradaCruda.value = '';
        }
        entradaCruda.value += ',';
        avisoPunto.value = tienePuntoNoMiles(entradaCruda.value);

        enviandoComaSintetica = true;
        try {
            event.target.dispatchEvent(new KeyboardEvent('keypress', { key: ',', code: 'Comma', bubbles: true, cancelable: true }));
        } finally {
            enviandoComaSintetica = false;
        }
        return;
    }

    ultimoKeyDownNumpadPunto = false;

    if (!event.ctrlKey && !event.altKey && !event.metaKey && /^[0-9.,-]$/.test(event.key)) {
        if (event.target.selectionStart === 0 && event.target.selectionEnd === event.target.value.length && event.target.value.length > 0) {
            entradaCruda.value = '';
        }
        entradaCruda.value += event.key;
        avisoPunto.value = tienePuntoNoMiles(entradaCruda.value);
    }
}

function onPasteCapture(event) {
    if (props.disabled) return;
    const texto = (event.clipboardData || window.clipboardData)?.getData('Text') ?? '';
    entradaCruda.value = texto;
    avisoPunto.value = tienePuntoNoMiles(texto);
}

function onFocus(event) {
    enfocado.value = true;
    entradaCruda.value = '';
    emit('focus', event);
}

function onBlur(event) {
    enfocado.value = false;
    ultimoBlurAt = Date.now();
    emit('blur', event);
}
</script>

<template>
    <div @keydown.capture="onKeyDownCapture" @keypress.capture="onKeyPressCapture" @paste.capture="onPasteCapture">
        <InputNumber
            ref="inputNumberRef"
            :id="id"
            :modelValue="modelValue"
            mode="currency"
            currency="EUR"
            locale="es-ES"
            :disabled="disabled"
            :autofocus="autofocus"
            :min="min"
            :max="max"
            :pt="pt"
            fluid
            @update:modelValue="emit('update:modelValue', $event)"
            @input="emit('input', $event)"
            @focus="onFocus"
            @blur="onBlur"
        />
        <small v-if="avisoPunto" class="text-orange-500 block mt-1" role="status"> Has usado punto (.) con 1 o 2 dígitos detrás. Usa la coma (,) para decimales (p. ej. 25,50); los puntos de miles se añaden solos. </small>
    </div>
</template>
