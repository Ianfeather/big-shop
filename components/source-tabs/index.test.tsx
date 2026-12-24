import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SourceTabs from './index';

const tabs = [{ id: 'url', label: 'Link' }, { id: 'photo', label: 'Photo' }];

describe('SourceTabs', () => {
  it('marks only the selected tab as pressed', () => {
    const { rerender } = render(<SourceTabs tabs={tabs} selected="photo" onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { pressed: true })).toHaveTextContent('Photo');

    rerender(<SourceTabs tabs={tabs} selected={null} onSelect={vi.fn()} />);
    expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(2);
  });

  it('reports the tab that was clicked', async () => {
    const onSelect = vi.fn();
    render(<SourceTabs tabs={tabs} selected={null} onSelect={onSelect} />);

    await userEvent.click(screen.getByText('Photo'));

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('photo');
  });
});
