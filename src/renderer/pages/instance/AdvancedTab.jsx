// The profile's "Avanzado" tab (both layouts): its performance, its history
// and its safety, one at a time. In the address each keeps its own name
// (route.tab: 'bench', 'history' or 'safety').
import BenchTab from './BenchTab.jsx';
import HistoryTab from './HistoryTab.jsx';
import SafetyTab from './SafetyTab.jsx';
import Icon from '../../components/Icon.jsx';
import { SubTabs } from '../../components/ui.jsx';
import { t } from '../../lib/i18n.js';

export const ADVANCED = ['bench', 'history', 'safety'];
export const advancedTabs = () => [
  { value: 'bench', label: t('Rendimiento'), icon: 'timer' },
  { value: 'history', label: t('Historial'), icon: 'history' },
  { value: 'safety', label: t('Seguridad'), icon: 'shield' },
];

export default function AdvancedTab({ instance, tab, lab, onTab, layout }) {
  return (
    <div className="advanced-tab">
      {layout === 'modrinth' ? (
        <div className="mr-subtabs" role="tablist" aria-label={t('Avanzado')}>
          {advancedTabs().map((s) => (
            <button key={s.value} role="tab" aria-selected={s.value === tab} className={`mr-subtab ${s.value === tab ? 'on' : ''}`} onClick={() => onTab(s.value)}>
              <Icon name={s.icon} size={17} />
              {s.label}
            </button>
          ))}
        </div>
      ) : (
        <SubTabs value={tab} onChange={onTab} tabs={advancedTabs().map(({ value, label }) => ({ value, label }))} label={t('Avanzado')} />
      )}
      {tab === 'bench' ? <BenchTab instance={instance} lab={lab} /> : null}
      {tab === 'history' ? <HistoryTab instance={instance} /> : null}
      {tab === 'safety' ? <SafetyTab instance={instance} /> : null}
    </div>
  );
}
