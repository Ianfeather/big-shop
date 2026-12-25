import './styles.css'
import 'swagger-ui-react/swagger-ui.css'
import type { AppProps } from 'next/app';
import { Auth0Provider } from "@auth0/auth0-react";
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';
import useAuth0, { authDisabled } from '@hooks/use-auth';
import useAccountSetup from '@hooks/use-account-setup';
import { requireEnv } from '../lib/env';
import { loginRedirectUri } from '../lib/app-origin';
import { identifyUser, setupFaro, setView } from '../lib/telemetry/faro';
import { rememberReturnTo, consumeReturnTo } from '../lib/return-to';
import { isSessionExpiredError } from '../lib/session-expiry';
import { ConsentProvider } from '@components/consent-banner';
import ConsentSync from '@components/consent-sync';
import SessionGuard from '@components/session-guard';
import Analytics from '@components/analytics';
import { DaveProvider } from '@components/dave-panel';

// Started here rather than at module scope so it runs in the browser only, and
// once. _app.tsx is also rendered on the server, where there is no window for
// Faro's instrumentations to attach to.
//
// Deliberately *not* inside a component's effect: an effect runs after the
// first paint, and reactStrictMode double-invokes it in development, so errors
// thrown during initial render - the ones most worth catching - would happen
// before Faro was listening. This runs as soon as the module is evaluated on
// the client, which is the earliest point available in the pages router.
if (typeof window !== 'undefined') {
  setupFaro();
}

const InnerApp = ({ Component, pageProps }: Pick<AppProps, 'Component' | 'pageProps'>) => {
  const { isAuthenticated, isLoading, user } = useAuth0();
  const router = useRouter();
  // Creates the User row and Account on a first login, and says when a page
  // that reads them may render. Mounted here rather than on a page because the
  // Auth0 callback now lands on /list, so there is no longer one page every new
  // user is guaranteed to pass through - see hooks/use-account-setup.ts.
  const { accountReady } = useAccountSetup();

  useEffect(() => {
    if (!isAuthenticated && !isLoading) {
      // Remember where they were trying to go before throwing it away. Without
      // this the bounce is total: a logged-out click on a deep link - which the
      // Day 8 email now sends - lands on the marketing page with no login
      // prompt and no way back to what they clicked. The effect below picks it
      // up once the login completes. See lib/return-to.ts.
      rememberReturnTo(router.asPath);
      router.push('/');
    }
  }, [isAuthenticated, router, isLoading]);

  // The other half of that bounce: finish the journey it interrupted.
  //
  // Both halves live here because there is no longer one page every arrival
  // passes through. This used to be pages/index.tsx's job, back when Auth0's
  // callback landed on `/` and that page forwarded an authenticated visitor on
  // once POST /user had resolved their onboarding. The callback now goes
  // straight to /list (lib/app-origin.ts) and index.tsx redirects nobody, so
  // the consume moved to the one component every gated route renders through -
  // next to the rememberReturnTo that wrote the value.
  //
  // Waiting on accountReady rather than racing it: a brand new user's row is
  // still being created at this point, and navigating on before it exists sends
  // the destination page's requests at an account the API will 500 on. That is
  // the same gate the render below uses, for the same reason.
  //
  // No-op on an ordinary login, which is most of them - consumeReturnTo returns
  // null unless a bounce actually stored something, and rememberReturnTo
  // refuses to store '/'. So the common path stays on /list with no second
  // navigation.
  useEffect(() => {
    if (isLoading || !isAuthenticated || !accountReady) return;
    const target = consumeReturnTo();
    // replace, not push: the interrupted login is not a step anyone wants to
    // arrive back at by pressing Back.
    if (target) router.replace(target);
  }, [isAuthenticated, isLoading, accountReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // The join ADR-0007 picks Faro for: this is the same Auth0 subject the Go API
  // puts on its spans as `user.sub`, so a browser session and the backend work
  // it caused are findable from each other. Set once the user resolves, since
  // before that there is nobody to name.
  useEffect(() => {
    identifyUser(user?.sub);
  }, [user?.sub]);

  // accountReady joins the same gate rather than getting one of its own: both
  // answer "is there enough for this page to fetch anything?", and both render
  // nothing until they do. It is only ever false on the return from Auth0, so
  // an ordinary launch waits on exactly what it waited on before.
  if (isLoading || !isAuthenticated || !accountReady) {
    return false;
  }

  return (
    <>
      {/* The half of the consent machinery that needs to know who is signed in.
          The banner itself is mounted above this, outside InnerApp, so it can
          ask the question on a logged-out page; this carries the answer to the
          server once there is an account to attach it to. Renders nothing. */}
      <ConsentSync />
      {/* Re-login when the session lapses under an open app, rather than
          rendering every list empty. See lib/session-expiry.ts. */}
      <SessionGuard />
      <DaveProvider>
        <Component {...pageProps} />
      </DaveProvider>
    </>
  );
}

export default function App({ Component, pageProps, router }: AppProps) {
  // The route *template*, so errors group by page rather than scattering across
  // one view per recipe id - see setView's note on why the resolved path would
  // be both content and an unbounded label.
  useEffect(() => {
    setView(router.route);
  }, [router.route]);

  // The routes a logged-out visitor may see. Everything else renders through
  // InnerApp, which bounces them back to '/'.
  //
  // '/' is the marketing homepage and was for a long time the only entry here.
  // '/privacy' has to join it, and the reason is worth stating because the
  // failure mode is silent: the privacy policy is linked from the *logged-out*
  // marketing footer, so leaving it behind the gate means the one audience it
  // exists for - someone deciding whether to trust the product with their data,
  // before they have an account - is redirected away from it. Nothing errors;
  // they just land back on the homepage and never see the page.
  //
  // It is also invisible in local development, which is how it was missed the
  // first time: NEXT_PUBLIC_DISABLE_AUTH makes hooks/use-auth.ts's mock report
  // `isAuthenticated: true` unconditionally, so the gate never fires and the
  // page appears to work.
  const publicRoutes = ['/', '/privacy', '/support', '/error'];
  const behindAuth = !publicRoutes.includes(router.route);

  // Created once per app instance (not per render) - every hooks/use-*.ts
  // query and useMutation call site reads/writes via this client (see
  // follow-ups.md #20). Each hook fetches its own auth token rather than
  // relying on a shared request interceptor (use-http's old FetchProvider,
  // now removed).
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        // An ended session will not recover on retry, and the default three
        // retries with backoff hold the empty page up for several seconds
        // before SessionGuard hears about it. Anything else keeps the default.
        retry: (failureCount, error) => !isSessionExpiredError(error) && failureCount < 3
      }
    }
  }));

  const content = behindAuth ? (
    <InnerApp Component={Component} pageProps={pageProps} />
  ) : (
    <Component {...pageProps} />
  );

  // ConsentProvider sits *outside* InnerApp, which is the placement that
  // matters: InnerApp renders nothing at all until Auth0 has resolved
  // (`if (isLoading || !isAuthenticated) return false`), so a banner inside it
  // would be invisible on every logged-out page - which is every page a
  // first-time visitor sees, and the only place the question is ever asked.
  //
  // It is *inside* Auth0Provider, because that wraps the whole tree below and
  // there is nowhere else to be. That costs nothing, and the reason is worth
  // stating so nobody moves it: the banner consumes no auth context. It calls
  // no useAuth0, waits on no token, and reads its answer from synchronous
  // localStorage - so it paints with the first frame regardless of what the SDK
  // is doing. Being a descendant of a provider is not the same as depending on
  // it, and only the second would put a flash back on the homepage that
  // follow-ups.md #58 was just fixed to remove.
  //
  // components/consent-sync is the half that *does* need auth, and it is
  // mounted inside InnerApp for exactly that reason.
  const wrappedContent = (
    <ConsentProvider>
      <QueryClientProvider client={queryClient}>
        <Analytics />
        {content}
      </QueryClientProvider>
    </ConsentProvider>
  );

  // With auth disabled, useAuth0() resolves to a fixed mock user rather than
  // talking to Auth0, so there's no need to mount the real provider - or
  // validate its env vars - at all.
  if (authDisabled) {
    return wrappedContent;
  }

  // Only reached with authDisabled false, i.e. real Auth0 is required
  // (docs/local-development.md lists these env vars as required for auth).
  // requireEnv fails fast with a clear error for a misconfigured deploy
  // (e.g. a preview deploy with auth enabled but no Auth0 vars set),
  // rather than a `!`-asserted undefined passing silently into Auth0Provider.
  const domain = requireEnv(process.env.NEXT_PUBLIC_AUTH0_DOMAIN, 'NEXT_PUBLIC_AUTH0_DOMAIN');
  const clientId = requireEnv(process.env.NEXT_PUBLIC_AUTH0_CLIENT_ID, 'NEXT_PUBLIC_AUTH0_CLIENT_ID');
  const audience = process.env.NEXT_PUBLIC_AUTH0_AUDIENCE;

  return (
    <Auth0Provider
      domain={domain}
      clientId={clientId}
      // SDK v2 moved the values that end up as query params on the /authorize
      // call into this nested object, and renamed redirectUri to redirect_uri
      // to match the wire format. domain/clientId/useRefreshTokens/
      // cacheLocation stay top-level - they configure the client, not the
      // authorize request.
      // redirect_uri is built from the origin we are actually being served
      // from, not the build-time NEXT_PUBLIC_HOST - otherwise a deploy preview
      // sends the user to production to finish logging in (follow-ups.md #48).
      // It points at /list rather than the origin root so that finishing a
      // login lands where the installed PWA launches; see loginRedirectUri.
      // Auth0 still has to allow whatever this resolves to; see
      // lib/app-origin.ts and docs/deploy-previews.md.
      authorizationParams={{
        audience,
        redirect_uri: loginRedirectUri()
      }}
      useRefreshTokens={true}
      cacheLocation="localstorage"
      // When the refresh token has expired or been revoked, try a hidden
      // iframe against the Auth0 login cookie before giving up, so a user whose
      // Auth0 login is still alive gets new tokens without seeing anything.
      // Without it the SDK throws invalid_grant and components/session-guard
      // has to redirect. It works in production because auth.bigshop.life
      // is the same site as www.bigshop.life, so Safari's tracking prevention
      // leaves the cookie alone. On a *.netlify.app deploy preview the cookie
      // is cross-site, the iframe answers login_required, and the redirect
      // takes over as before. It needs the origin in Auth0's Allowed Web
      // Origins, which refresh tokens already require (docs/deploy-previews.md).
      useRefreshTokensFallback={true}
      // The SDK waits 60s by default for the iframe to answer. A blocked
      // iframe never answers, and that would be a minute of empty lists before
      // the redirect. A healthy silent login takes well under this.
      authorizeTimeoutInSeconds={10}
    >
      {wrappedContent}
    </Auth0Provider>
  )
}
