-- Migración 0013: un recibo no puede tener dos cargos en la misma fecha (F-98, DC-106, DC-117)
-- Añade el índice único `uq_fechas_cargo_recibo_fecha` en `fechas_cargo`. No cambia ningún dato. Es repetible.
-- Vale para cualquier estado (pendiente, cargado o rechazado) y también para los cargos inactivos.
--
-- El código anterior guarda las fechas una a una: con este índice, intercambiar o correr fechas de un recibo daría 500.
-- Se aplica en la misma ventana en que se despliega el código que las guarda en dos pasos.
--
-- Reversión (no pierde datos; después pueden volver a crearse cargos repetidos):
-- ALTER TABLE `fechas_cargo` DROP INDEX `uq_fechas_cargo_recibo_fecha`;

-- Guarda previa: si hay cargos repetidos, se falla antes de tocar el esquema. No se borran datos en silencio.
DROP PROCEDURE IF EXISTS `timon_0013_comprobar_cargos`;
DELIMITER //
CREATE PROCEDURE `timon_0013_comprobar_cargos`()
BEGIN
  IF EXISTS (SELECT 1 FROM `fechas_cargo` WHERE `recibo_id` IS NOT NULL AND `fecha` IS NOT NULL GROUP BY `recibo_id`, `fecha` HAVING COUNT(*) > 1) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '0013: hay recibos con dos cargos en la misma fecha; resuelvelos antes de crear el indice unico';
  END IF;
END //
DELIMITER ;

CALL `timon_0013_comprobar_cargos`();
DROP PROCEDURE `timon_0013_comprobar_cargos`;

ALTER TABLE `fechas_cargo` ADD UNIQUE KEY IF NOT EXISTS `uq_fechas_cargo_recibo_fecha` (`recibo_id`, `fecha`);
