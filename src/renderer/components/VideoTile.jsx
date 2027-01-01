// A video next to the screenshots, and how many there are of each: Capturas and
// a profile's own tab
import { useState } from 'react';
import Icon from './Icon.jsx';
import { t } from '../lib/i18n.js';

// "3 capturas", "1 video" or both
export const shotsLabel = ({ shots = 0, videos = 0 }) => {
  const s = shots === 1 ? t('1 captura') : t('{n} capturas', { n: shots });
  const v = videos === 1 ? t('1 video') : t('{n} videos', { n: videos });
  return !videos ? s : !shots ? v : t('{a} y {b}', { a: s, b: v });
};
export const countOf = (list) => {
  const videos = list.filter((s) => s.video).length;
  return { videos, shots: list.length - videos };
};

// A video in the grid: its first moment (nothing else of it is read), and one
// the page can't play, only its name
export default function VideoTile({ shot }) {
  const [bad, setBad] = useState(!shot.plays);
  return (
    <>
      {bad ? <span className="gallery-video-name">{shot.name}</span> : <video src={`${shot.url}#t=0.5`} preload="metadata" muted tabIndex={-1} onError={() => setBad(true)} />}
      <span className="gallery-video-mark">
        <Icon name="play" size={26} />
      </span>
    </>
  );
}
