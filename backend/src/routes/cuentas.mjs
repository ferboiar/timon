/**
 * API para la gestión de cuentas bancarias
 *
 * Este módulo proporciona endpoints para administrar cuentas bancarias en la aplicación.
 * Permite obtener la lista completa de cuentas, crear o actualizar cuentas existentes,
 * eliminar cuentas individuales o múltiples, y consultar los tipos de cuentas disponibles
 * (como corriente, ahorro, etc.) definidos en la estructura de la base de datos.
 *
 * @module routes/cuentas
 */

import { deleteAccounts, getAccounts, getTipos, pushAccount } from '#backend/db/db_utilsAcc.mjs';
import { Router } from 'express';
import { autorizar } from '#backend/middleware/auth.mjs';
import { responderError } from '../utils/errorDeNegocio.mjs';
import { leerEnteroPositivo, leerListaEnterosPositivos } from '../utils/parametros.mjs';
import { validarCuenta } from '../utils/validacionCuentas.mjs';

const router = Router();

router.get('/', autorizar('cuentas', 'lectura'), async (req, res) => {
    try {
        const accounts = await getAccounts();
        res.json(accounts);
    } catch (error) {
        responderError(res, error, 'No se pudieron obtener las cuentas.', { contexto: 'cuentas - GET' });
    }
});

router.post('/', autorizar('cuentas', 'escritura'), async (req, res) => {
    const { id, nombre, tipo, iban, saldo_actual, descripcion, activa } = req.body;
    try {
        // F-43, F-74: se lee el id y se validan todos los campos antes de consultar o escribir en la base
        const cuentaId = id ? leerEnteroPositivo(id, 'id') : null;
        validarCuenta({ nombre, iban, tipo, saldo_actual, activa, descripcion });
        await pushAccount(cuentaId, nombre, tipo, iban, saldo_actual, descripcion, activa, req.user.id, req.user.id);
        res.status(201).json({ message: 'Cuenta insertada o actualizada correctamente' });
    } catch (error) {
        if (error.codigo === 'IBAN_DUPLICADO') {
            console.log(`cuentas - Alta o edición rechazada: ${error.message}`);
        }
        responderError(res, error, 'No se pudo guardar la cuenta.', { contexto: 'cuentas - POST' });
    }
});

router.delete('/', autorizar('cuentas', 'borrado'), async (req, res) => {
    const { accounts } = req.body;
    try {
        const ids = leerListaEnterosPositivos(accounts, 'accounts');
        await deleteAccounts(ids);
        res.status(200).json({ message: 'Cuenta(s) eliminada(s) correctamente' });
    } catch (error) {
        responderError(res, error, 'No se pudieron eliminar las cuentas.', { contexto: 'cuentas - DELETE' });
    }
});

router.get('/tipos', autorizar('cuentas', 'lectura'), async (req, res) => {
    try {
        const tipos = await getTipos();
        res.json(tipos);
    } catch (error) {
        responderError(res, error, 'No se pudieron obtener los tipos.', { contexto: 'cuentas - GET tipos' });
    }
});

export default router;
