import { describe, expect, it } from 'vitest';
import { etaText, initials, money, statusLabel, statusTone } from '../format';

describe('format helpers', () => {
  it('formats INR currency cleanly', () => {
    expect(money('289.00')).toBe('₹289');
    expect(money(1299.5)).toBe('₹1,300');
    expect(money(null)).toBe('₹0');
  });

  it('derives initials', () => {
    expect(initials('Maya Chen')).toBe('MC');
    expect(initials('Arjun')).toBe('A');
    expect(initials('')).toBe('?');
  });

  it('renders ETA and status labels', () => {
    expect(etaText(14)).toBe('14 min');
    expect(etaText(0)).toBe('Arrived');
    expect(etaText(null)).toBe('—');
    expect(statusLabel('PICKED_UP')).toBe('On the way');
    expect(statusTone('DELIVERED')).toBe('green');
    expect(statusTone('CANCELLED')).toBe('muted');
  });
});
