// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TomatoBuddy from '../TomatoBuddy';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('TomatoBuddy', () => {
  it('turns sad and asks why when cancel order is clicked', () => {
    const { container } = render(
      <>
        <TomatoBuddy />
        <button data-buddy="cancel-order">Cancel order</button>
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
    expect(screen.getByText('Oh no... what happened? Why did you cancel?')).toBeTruthy();
    expect(container.querySelector('path[d="M51 88Q60 79 69 88"]')).toBeTruthy();
  });

  it('hush toggle hides and restores the speech bubble', () => {
    render(<TomatoBuddy />);
    expect(screen.getByRole('button', { name: 'Hush tomato' })).toBeTruthy();
    expect(screen.getByText(/Are you hungry/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hush tomato' }));
    expect(screen.getByRole('button', { name: 'Let tomato talk' })).toBeTruthy();
    expect(screen.queryByText(/Are you hungry/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Let tomato talk' }));
    expect(screen.getByRole('button', { name: 'Hush tomato' })).toBeTruthy();
    expect(screen.getByText(/Are you hungry/)).toBeTruthy();
  });

  it('speaks about food when a matching card is clicked', () => {
    render(
      <>
        <TomatoBuddy />
        <div data-food="biryani">Biryani</div>
      </>,
    );
    fireEvent.click(screen.getByText('Biryani'));
    expect(screen.getByText(/Ooh, biryani/)).toBeTruthy();
  });
});
