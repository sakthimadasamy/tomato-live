// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthPage } from '../AuthPage';

vi.mock('../../lib/auth', () => ({
  useAuth: () => ({ login: vi.fn(), register: vi.fn() }),
}));

afterEach(() => cleanup());

describe('AuthPage demo accounts', () => {
  it('shows all three restaurant demos and existing role demos', () => {
    const { container } = render(<AuthPage />);

    expect(screen.getByRole('button', { name: /Red Tomato Kitchen/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Biryani & Co\./i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Green Bowl/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Customer/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Arjun Kumar/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Operations/i })).toBeTruthy();

    const emails = Array.from(container.querySelectorAll('[data-email]')).map((n) => n.getAttribute('data-email'));
    expect(emails).toContain('kitchen@tomato.demo');
    expect(emails).toContain('biryani@tomato.demo');
    expect(emails).toContain('green@tomato.demo');
    expect(emails).toContain('maya@tomato.demo');
    expect(emails).toContain('rider@tomato.demo');
    expect(emails).toContain('admin@tomato.demo');
    expect(emails.filter((e) => e === 'biryani@tomato.demo' || e === 'green@tomato.demo' || e === 'kitchen@tomato.demo')).toHaveLength(3);
  });

  it('shows the scooter intro animation on the landing hero', () => {
    const { container } = render(<AuthPage />);

    expect(screen.getByRole('img', { name: /Food that arrives on your terms/i })).toBeTruthy();
    expect(container.querySelector('svg text')?.textContent).toBe('Food that arrives');
    expect(screen.getByText('Straight from the kitchen.')).toBeTruthy();
  });
});
