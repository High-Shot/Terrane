import React, { useEffect, useRef, useState } from 'react';
import { Loader2, AlertTriangle, Compass } from 'lucide-react';
import { createReliefPreview } from '../../lib/reliefPreview';
import { groundWidthMeters } from '../../lib/format';

/**
 * PlatePreview — the framed area rendered as the printed object:
 * 8" matte white plate, true-scale relief, built from the same elevation tiles
 * as the studio map. Follows the map frame; the map stays mounted underneath.
 */
export default function PlatePreview({ frame }) {
  const boxRef = useRef(null);
  const previewRef = useRef(null);
  const [status, setStatus] = useState('loading');
  const [info, setInfo] = useState(null);

  useEffect(() => {
    const p = createReliefPreview(boxRef.current, {
      background: null,
      shadowOpacity: 0.45,
      onStatus: (s, i) => {
        setStatus(s);
        if (s === 'ready') setInfo(i);
      },
    });
    previewRef.current = p;
    return () => { p.dispose(); previewRef.current = null; };
  }, []);

  // Same bbox the build request sends and the scale label reads, so the plate,
  // the printed scale, and the production build all describe one footprint.
  const b = frame?.bounds;
  const key = b ? b.flat().map((v) => v.toFixed(6)).join(',') : '';

  useEffect(() => {
    const p = previewRef.current;
    if (!p || !b) return;
    const widthM = groundWidthMeters(b);
    if (!widthM) return;
    const [[south, west], [north, east]] = b;
    p.update({ lat: (south + north) / 2, lon: (west + east) / 2, widthM });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className="absolute inset-0 z-[405] bg-[var(--bg-2)]">
      <div ref={boxRef} className="absolute inset-0" />

      {status === 'loading' && (
        <div className="absolute top-4 left-4 flex items-center gap-2 pointer-events-none">
          <Loader2 size={14} className="animate-spin text-[var(--rust)]" />
          <span className="mono-label text-[var(--slate)] !text-[0.6rem]">Building plate</span>
        </div>
      )}

      {status === 'error' && (
        <div className="absolute top-4 left-4 right-4 flex items-start gap-2 rounded-sm border border-[var(--rust)] bg-[var(--bg-0)]/95 px-3 py-2.5">
          <AlertTriangle size={15} className="text-[var(--rust)] mt-0.5 shrink-0" />
          <span className="text-[var(--cream-dim)] text-xs leading-relaxed">
            The plate can't render this frame. Zoom the map in to a smaller area and switch back.
          </span>
        </div>
      )}

      {info && (
        <div className="absolute bottom-4 left-4 pointer-events-none">
          <div className="font-mono text-[0.72rem] text-[var(--cream-dim)] tracking-wide">
            {Math.round(info.floorM * 3.28084).toLocaleString('en-US')} to {Math.round(info.peakM * 3.28084).toLocaleString('en-US')} FT
            &nbsp; {info.reliefMM.toFixed(1)} MM RELIEF
          </div>
          <div className="mono-label text-[var(--rust)] mt-2 !text-[0.6rem]">True scale, 8" plate</div>
        </div>
      )}

      <div className="absolute bottom-4 right-4 flex items-center gap-1.5 bg-[var(--bg-0)]/85 border border-[var(--line)] rounded-full px-3 py-1.5 pointer-events-none">
        <Compass size={13} className="text-[var(--slate)]" />
        <span className="mono-label text-[var(--slate)] !text-[0.6rem]">Drag to rotate · scroll to zoom</span>
      </div>
    </div>
  );
}
