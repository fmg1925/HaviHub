// Seasonal touches for the Modrinth layout: the same seasons as the
// CurseForge layout, placed where this layout has room for them.
//   title bar: the Christmas garland along its bottom edge, the pumpkins /
//              gifts / New Year countdown at its right end
import { Garland, TopTabsDecor } from '../components/Seasonal.jsx';
import { useApp } from '../lib/store.jsx';

export function MrTitleDecor() {
  const { season } = useApp();
  if (!season) return null;
  return (
    <>
      <Garland />
      <span className="mr-title-season">
        <TopTabsDecor />
      </span>
    </>
  );
}
