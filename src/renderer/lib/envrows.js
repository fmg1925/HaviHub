// The rows of the environment variables' editor (components/EnvVarsEditor.jsx)
import { t } from './i18n.js';
import { validEnvName } from '../../shared/envvars.js';

// What is wrong with a row, in words, or ''
export function envProblem(rows, i) {
  const n = rows[i].name.trim();
  if (!n) return rows[i].value ? t('Falta el nombre') : '';
  if (!validEnvName(n)) return t('El nombre no puede llevar espacios ni "="');
  if (rows.findIndex((r) => r.name.trim() === n) !== i) return t('Nombre repetido: se usa la última');
  return '';
}
