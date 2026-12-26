import { createElement } from 'react';
import { describe, it, expect, vi, beforeEach, Mock } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// .mts, so no JSX: see docs/testing.md.

vi.mock('next/router', () => ({
  useRouter: () => ({ isReady: true, query: {}, push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@hooks/use-auth', () => ({
  default: () => ({ user: { name: 'Sam' }, getAccessTokenSilently: async () => 'test-token', logout: vi.fn() }),
}));
// The navigation, Dave and consent, none of which this page's own behaviour needs.
vi.mock('@components/layout', () => ({
  default: ({ children }: { children: unknown }) => children,
  MainContent: ({ children }: { children: unknown }) => children,
}));
vi.mock('@components/consent-banner', () => ({ useCookieSettings: () => vi.fn() }));
vi.mock('@components/account-link', () => ({ default: () => null }));
vi.mock('../lib/analytics/events', () => ({ inviteSent: vi.fn() }));
vi.mock('../lib/api-client', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }));

import { apiGet, apiPost } from '../lib/api-client';
import Account from './account';

const mockedApiGet = apiGet as unknown as Mock;
const mockedApiPost = apiPost as unknown as Mock;

// A request the test settles itself, to look at the page while it is in flight.
function pendingPost() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  mockedApiPost.mockReturnValue(new Promise<void>((res, rej) => { resolve = res; reject = rej; }));
  return { resolve, reject };
}

function renderAccount() {
  render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Account)));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedApiGet.mockImplementation(async (path: string) =>
    path === '/invites' ? [{ token: 'tok', account_holder: 'Jane' }] : { users: [{}] }
  );
});

describe('inviting someone', () => {
  const invite = async () => {
    renderAccount();
    await userEvent.type(screen.getByRole('textbox'), 'jo@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Invite' }));
    await waitFor(() => expect(mockedApiPost).toHaveBeenCalledWith('/invite', 'test-token', { email: 'jo@example.com' }));
  };

  it('says the invite is on its way only once it is', async () => {
    const request = pendingPost();
    await invite();

    expect(screen.queryByText(/on its way/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Invite' })).toBeDisabled();

    request.resolve();
    expect(await screen.findByText('An invite is on its way to jo@example.com')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('says so when it fails, and keeps the address to try again', async () => {
    const request = pendingPost();
    await invite();
    request.reject(new Error('POST /invite failed with status 500'));

    expect(await screen.findByRole('alert')).toHaveTextContent('could not send that invite');
    expect(screen.queryByText(/on its way/)).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('jo@example.com');
  });
});

describe('answering an invite', () => {
  const answer = async (button: string, path: string) => {
    renderAccount();
    await userEvent.click(await screen.findByRole('button', { name: button }));
    await waitFor(() => expect(mockedApiPost).toHaveBeenCalledWith(path, 'test-token', { token: 'tok' }));
  };

  it('says the accounts are joined only once they are', async () => {
    const request = pendingPost();
    await answer('Accept', '/invite/accept');

    expect(screen.queryByText(/part of the same account/)).not.toBeInTheDocument();

    request.resolve();
    expect(await screen.findByText(/part of the same account/)).toBeInTheDocument();
  });

  it.each([
    ['Accept', '/invite/accept', 'could not accept that invite'],
    ['Reject', '/invite/reject', 'could not reject that invite'],
  ])('puts the invite back and says so when %s fails', async (button, path, message) => {
    const request = pendingPost();
    await answer(button, path);
    request.reject(new Error('failed'));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByText('Jane:')).toBeInTheDocument();
    expect(screen.queryByText(/part of the same account/)).not.toBeInTheDocument();
  });
});
