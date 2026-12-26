import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AddExtra from './AddExtra';

describe('AddExtra', () => {
  it('adds the typed item and clears the input when the Add button is clicked', async () => {
    const onAdd = vi.fn();
    render(<AddExtra onAdd={onAdd} />);
    const input = screen.getByPlaceholderText('beer, snacks...');

    await userEvent.type(input, 'beer');
    await userEvent.click(screen.getByText('Add'));

    expect(onAdd).toHaveBeenCalledWith('beer', false);
    expect(input).toHaveValue('');
  });

  it('adds the typed item on Enter without clicking Add', async () => {
    const onAdd = vi.fn();
    render(<AddExtra onAdd={onAdd} />);
    const input = screen.getByPlaceholderText('beer, snacks...');

    await userEvent.type(input, 'crisps{Enter}');

    expect(onAdd).toHaveBeenCalledWith('crisps', false);
    expect(input).toHaveValue('');
  });

  it('does not submit on other key presses', async () => {
    const onAdd = vi.fn();
    render(<AddExtra onAdd={onAdd} />);
    const input = screen.getByPlaceholderText('beer, snacks...');

    await userEvent.type(input, 'crisps');

    expect(onAdd).not.toHaveBeenCalled();
  });

  it('says when the item is a regular, and stays ticked for the next one', async () => {
    const onAdd = vi.fn();
    render(<AddExtra onAdd={onAdd} />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'I buy this regularly' }));

    await userEvent.type(screen.getByPlaceholderText('beer, snacks...'), 'cereal{Enter}bin bags{Enter}');

    expect(onAdd.mock.calls).toEqual([['cereal', true], ['bin bags', true]]);
  });
});
