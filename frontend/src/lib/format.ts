export function money(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  return `₹${Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '0'}`;
}

export function shortTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function statusLabel(status?: string | null): string {
  const labels: Record<string, string> = {
    PLACED: 'Placed', ACCEPTED: 'In kitchen', READY: 'Ready for pickup',
    PICKED_UP: 'On the way', DELIVERED: 'Delivered', CANCELLED: 'Cancelled',
    PENDING: 'Awaiting payment', PAID: 'Paid', OPEN: 'Open', ANSWERED: 'Answered', RESOLVED: 'Resolved',
  };
  return status ? labels[status] || status.replace(/_/g, ' ') : '—';
}

export function statusTone(status?: string | null): string {
  switch (status) {
    case 'DELIVERED': case 'PAID': case 'RESOLVED': case 'ANSWERED': return 'green';
    case 'CANCELLED': return 'muted';
    case 'PICKED_UP': case 'READY': return 'amber';
    case 'PENDING': return 'amber';
    default: return 'red';
  }
}

export function initials(name?: string | null): string {
  return (name || '?').split(/\s+/).slice(0, 2).map((s) => s[0]?.toUpperCase() || '').join('');
}

export function etaText(minutes?: number | null): string {
  if (minutes == null) return '—';
  if (minutes <= 0) return 'Arrived';
  return `${minutes} min`;
}

export const ORDER_STEPS = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'] as const;
