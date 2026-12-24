import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Button from './index';

describe('Button', () => {
  it('renders a button and fires onClick', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);

    const button = screen.getByRole('button', { name: 'Save' });
    await userEvent.click(button);

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders a link instead of a button when href is provided', () => {
    render(<Button href="/recipes">Recipes</Button>);

    expect(screen.getByRole('link', { name: 'Recipes' })).toHaveAttribute('href', '/recipes');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('does not fire onClick while disabled', async () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>Save</Button>);

    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    await userEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });

  it('is still a working button when it looks like text', async () => {
    const onClick = vi.fn();
    render(<Button text type="button" onClick={onClick}>Cancel</Button>);

    const button = screen.getByRole('button', { name: 'Cancel' });
    // `text` is a Button prop, not an HTML attribute.
    expect(button).not.toHaveAttribute('text');
    await userEvent.click(button);

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders the requested icon', () => {
    render(<Button icon="trash">Delete</Button>);

    expect(screen.getByRole('button', { name: 'Delete' }).querySelector('svg')).toBeInTheDocument();
  });
});
