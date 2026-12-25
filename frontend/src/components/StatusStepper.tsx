import { ORDER_STEPS, statusLabel } from '../lib/format';

export function StatusStepper({ status }: { status: string }) {
  if (status === 'CANCELLED') {
    return <div className="stepper-cancelled">This order was cancelled.</div>;
  }
  const current = ORDER_STEPS.indexOf(status as typeof ORDER_STEPS[number]);
  return (
    <ol className="stepper">
      {ORDER_STEPS.map((step, i) => {
        const cls = i < current ? 'done' : i === current ? 'active' : 'todo';
        return (
          <li key={step} className={`step ${cls}`}>
            <span className="step-node">{i < current ? '✓' : i + 1}</span>
            <span className="step-label">{statusLabel(step)}</span>
          </li>
        );
      })}
    </ol>
  );
}
