import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import userEvent from '@testing-library/user-event';
import DaveChat, { type DaveMessage } from './index';

const handlers = { onSendMessage: () => {}, onSwapMeal: () => {}, onAddPlan: () => {}, onUndo: () => {}, onLeave: () => {} };

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('DaveChat', () => {
  it('renders messages labelled by role, and a typing indicator while loading', () => {
    render(
      <DaveChat
        messages={[
          { id: 1, role: 'user', content: 'Hi Dave', timestamp: '2024-01-01T10:00:00Z' },
          { id: 2, role: 'assistant', content: 'Hello!', timestamp: '2024-01-01T10:00:05Z' }
        ]}
        {...handlers}
        isLoading={true}
      />
    );

    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getAllByText('Dave')).toHaveLength(2); // assistant message header + typing indicator header
    expect(screen.getByText('Hi Dave')).toBeInTheDocument();
    expect(screen.getByText('Hello!')).toBeInTheDocument();
  });

  it('submits trimmed input and clears the field, but only holds a draft while loading', async () => {
    const onSendMessage = vi.fn();
    const { rerender } = render(<DaveChat messages={[]} {...handlers} onSendMessage={onSendMessage} isLoading={false} />);

    const textarea = screen.getByPlaceholderText(/ask dave/i);
    await userEvent.type(textarea, '  what should I cook?  ');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSendMessage).toHaveBeenCalledWith('what should I cook?');
    expect(textarea).toHaveValue('');

    rerender(<DaveChat messages={[]} {...handlers} onSendMessage={onSendMessage} isLoading={true} />);
    await userEvent.type(textarea, 'and pudding?{Enter}');
    expect(textarea).toHaveValue('and pudding?');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(onSendMessage).toHaveBeenCalledTimes(1);
  });

  it('disables the send button until there is non-whitespace input', async () => {
    render(<DaveChat messages={[]} {...handlers} isLoading={false} />);

    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

    await userEvent.type(screen.getByPlaceholderText(/ask dave/i), '   ');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  // With sign-in off, the greeting is in the HTML that `next build` writes, and
  // the browser works out its own time for it.
  it('hydrates in a later minute than it was rendered in', async () => {
    const chat = () => (
      <DaveChat
        messages={[{ id: 1, role: 'assistant', content: 'Hi!', timestamp: new Date() }]}
        {...handlers}
        isLoading={false}
      />
    );
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T10:00:59Z') });
    const container = document.createElement('div');
    container.innerHTML = renderToString(chat());

    vi.setSystemTime(new Date('2026-01-01T10:01:00Z'));
    const onRecoverableError = vi.fn();
    await act(async () => {
      hydrateRoot(container, chat(), { onRecoverableError });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('lets only the newest plan be changed and only the newest change be undone', async () => {
    const plan = (name: string, added = false) => ({
      added,
      meals: [{ day: 'Sat', people: 6, chosen: 1, options: [{ id: '1', name: 'Fish Pie', serves: 2 }, { id: '2', name, serves: 4 }] }]
    });
    const undo = [{ name: 'remove_recipes', arguments: { recipeIds: ['2'] } }];
    const message = (id: number, rest: Partial<DaveMessage>): DaveMessage =>
      ({ id, role: 'assistant', content: `message ${id}`, timestamp: '2026-01-01T10:00:00Z', ...rest });
    const onSwapMeal = vi.fn(), onAddPlan = vi.fn(), onUndo = vi.fn();
    const chat = (messages: DaveMessage[]) =>
      <DaveChat {...{ messages, onSwapMeal, onAddPlan, onUndo }} onSendMessage={() => {}} onLeave={() => {}} isLoading={false} />;
    const messages = [
      message(1, { plan: plan('Old Pie') }), message(2, { undo }),
      message(3, { undo }), message(4, { plan: plan('Lamb Hotpot') })
    ];
    const { rerender } = render(chat(messages));

    expect(screen.getByText('Old Pie')).toBeInTheDocument();
    expect(screen.getAllByText('for 6')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Swap Lamb Hotpot' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to list' }));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onSwapMeal).toHaveBeenCalledWith(messages[3], 0);
    expect(onAddPlan).toHaveBeenCalledWith(messages[3]);
    expect(onUndo).toHaveBeenCalledWith(messages[2]);

    rerender(chat([message(4, { plan: plan('Lamb Hotpot', true) })]));
    expect(screen.getByText('On your shopping list')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Swap|Add to list/ })).toBeNull();
  });
});
