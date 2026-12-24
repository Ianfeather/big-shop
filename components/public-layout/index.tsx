import { ReactNode } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import styles from './index.module.css';
import Logo from '@components/svg/logo';
import { useCookieSettings } from '@components/consent-banner';

const FOOTER_LABELS = {
  '/privacy': 'Privacy',
  '/support': 'Support',
};

interface PublicLayoutProps {
  children: ReactNode;
  title: string;
  description: string;
  // The pill at the right-hand end of the header. Give it `headerAction` as its
  // class; whether it is a link or a button is the page's business.
  action: ReactNode;
  // In the order they should appear. A page leaves itself out.
  footerLinks: (keyof typeof FOOTER_LABELS)[];
  // An in-page anchor for the wordmark, for the one page that *is* the homepage.
  // Everywhere else it links home.
  brandHref?: `#${string}`;
  className?: string;
}

// Exported because a page's own controls wear it too: see `action` above.
export const headerAction = styles.headerAction;

// The frame around every page a logged-out visitor can reach: "Cookbook" paper,
// header bar and footer. Separate from components/layout, whose Header is app
// chrome for a signed-in user.
//
// A page with more to say in <head> renders its own next/head inside this one;
// Next merges the two.
export default function PublicLayout({
  children, title, description, action, footerLinks, brandHref, className = '',
}: PublicLayoutProps) {
  const openCookieSettings = useCookieSettings();
  const brand = (
    <>
      <Logo className={styles.mark} />
      <span className={styles.wordmark}>Big Shop</span>
    </>
  );

  return (
    <>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta charSet="utf-8" />
        <meta name="description" content={description} />
        <meta name="theme-color" content="#faf5ee" />
        <title>{title}</title>
        <link rel="shortcut icon" crossOrigin="" href="/favicon.ico" type="image/x-icon" />
      </Head>

      <div className={`${styles.page} ${className}`}>
        <div className={styles.grain} aria-hidden="true" />

        <header className={styles.header}>
          {/* A plain <a> for the anchor: next/link would rewrite "#top" to "/#top". */}
          {brandHref
            ? <a className={styles.brand} href={brandHref}>{brand}</a>
            : <Link className={styles.brand} href="/">{brand}</Link>}
          {action}
        </header>

        {children}

        <footer className={styles.footer}>
          <Logo className={styles.footerMark} />
          <p>Big Shop &mdash; recipes in, shopping list out.</p>
          <nav className={styles.footerLinks}>
            {footerLinks.map((href) => (
              <Link key={href} href={href}>{FOOTER_LABELS[href]}</Link>
            ))}
            <button type="button" onClick={openCookieSettings}>Cookie settings</button>
          </nav>
        </footer>
      </div>
    </>
  );
}
