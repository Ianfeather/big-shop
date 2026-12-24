import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import PublicLayout from './index';

const renderLayout = (props: Partial<Parameters<typeof PublicLayout>[0]> = {}) =>
  render(
    <PublicLayout title="Title" description="Description" action={null} footerLinks={[]} {...props}>
      <main />
    </PublicLayout>
  );

const brandHref = () =>
  within(screen.getByRole('banner')).getByRole('link', { name: 'Big Shop' }).getAttribute('href');

describe('PublicLayout', () => {
  it('links the wordmark home unless the page gives it an anchor', () => {
    const { unmount } = renderLayout();
    expect(brandHref()).toBe('/');
    unmount();

    renderLayout({ brandHref: '#top' });
    expect(brandHref()).toBe('#top');
  });

  it('shows only the footer links the page names, in its order, then Cookie settings', () => {
    renderLayout({ footerLinks: ['/support', '/privacy'] });

    const nav = within(screen.getByRole('contentinfo')).getByRole('navigation');
    expect([...nav.children].map((el) => el.textContent)).toEqual([
      'Support', 'Privacy', 'Cookie settings',
    ]);
  });
});
