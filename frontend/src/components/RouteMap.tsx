import type { RoutePoint } from '../lib/types';

interface Props {
  route?: RoutePoint[];
  status?: string;
  etaMinutes?: number;
  remainingKm?: number;
  riderName?: string | null;
}

export function RouteMap({ route = [], status, etaMinutes, remainingKm, riderName }: Props) {
  const pts = route.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  const W = 640, H = 300, PAD = 56;
  const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const latSpan = Math.max(maxLat - minLat, 0.004);
  const lngSpan = Math.max(maxLng - minLng, 0.004);
  const coords = pts.map((p) => ({
    ...p,
    x: PAD + ((p.lng - minLng) / lngSpan) * (W - 2 * PAD),
    y: H - PAD - ((p.lat - minLat) / latSpan) * (H - 2 * PAD),
  }));

  const pathD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const rider = coords.find((c) => c.label === 'Rider');
  const restaurant = coords.find((c) => c.label === 'Restaurant');
  const destination = coords.find((c) => c.label === 'Delivery');
  const delivered = status === 'DELIVERED';

  return (
    <div className="map-card">
      <div className="map-head">
        <div>
          <span className="eyebrow">Live route</span>
          <h3>{delivered ? 'Delivered' : etaMinutes != null ? `Arriving in ${etaMinutes} min` : 'Tracking'}</h3>
        </div>
        <div className="map-meta">
          {remainingKm != null && !delivered && <span className="mono">{remainingKm} km left</span>}
          {riderName && <span className="pill pill-green">{riderName}</span>}
        </div>
      </div>
      {coords.length < 2 ? (
        <div className="map-empty">
          <div className="map-empty-glyph">◎</div>
          <p>Route appears once the kitchen confirms your order.</p>
        </div>
      ) : (
        <svg className="route-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Delivery route map">
          <defs>
            <pattern id="blocks" width="80" height="60" patternUnits="userSpaceOnUse">
              <path d="M 80 0 L 0 0 0 60" fill="none" stroke="#E9E0D3" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width={W} height={H} fill="#F6F0E6" />
          <rect width={W} height={H} fill="url(#blocks)" />
          <path d="M 0 190 Q 180 160 320 205 T 640 170" stroke="#EFE6D9" strokeWidth="14" fill="none" />
          <path d="M 210 0 Q 240 140 180 300" stroke="#EFE6D9" strokeWidth="12" fill="none" />
          <path d={pathD} stroke="#FBF7F0" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d={pathD} stroke={delivered ? '#2E6B4F' : '#D93B2B'} strokeWidth="4.5"
            strokeLinecap="round" strokeLinejoin="round" strokeDasharray={delivered ? undefined : '10 7'}
            fill="none" className={delivered ? '' : 'route-dash'} />
          {restaurant && <Marker x={restaurant.x} y={restaurant.y} label="Kitchen" color="#D93B2B" />}
          {destination && <Marker x={destination.x} y={destination.y} label="You" color="#1E1A17" />}
          {rider && (
            <g>
              <circle cx={rider.x} cy={rider.y} r="18" fill="#D93B2B" opacity=".16" className="rider-pulse" />
              <circle cx={rider.x} cy={rider.y} r="9" fill="#D93B2B" stroke="#FBF7F0" strokeWidth="3" />
              <rect x={rider.x - 30} y={rider.y - 42} width="60" height="20" rx="10" fill="#1E1A17" />
              <text x={rider.x} y={rider.y - 28} textAnchor="middle" fontSize="10" fill="#FBF7F0" fontWeight="600">Rider</text>
            </g>
          )}
        </svg>
      )}
      <div className="map-legend">
        <span><i className="dot dot-red" /> Kitchen</span>
        <span><i className="dot dot-ink" /> Delivery</span>
        <span><i className="dot dot-green" /> Live rider</span>
      </div>
    </div>
  );
}

function Marker({ x, y, label, color }: { x: number; y: number; label: string; color: string }) {
  return (
    <g>
      <circle cx={x} cy={y} r="10" fill={color} stroke="#FBF7F0" strokeWidth="3" />
      <text x={x} y={y + 26} textAnchor="middle" fontSize="11" fill="#5A5149" fontWeight="600">{label}</text>
    </g>
  );
}
