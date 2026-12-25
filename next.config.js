// The Go API's origin, when this server has to do the proxying itself. Set only
// by scripts/cloud-dev.sh; see `rewrites` below.
const apiProxyTarget = process.env.API_PROXY_TARGET;

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Already true before Faro arrived, and now load-bearing rather than merely
  // nice: scripts/upload-sourcemaps.sh has nothing to upload without it, and a
  // stack trace in Grafana stays a column of minified chunk names.
  productionBrowserSourceMaps: true,
  reactStrictMode: true,

  // Bridges two build-time values into the client bundle.
  //
  // Netlify sets COMMIT_REF and CONTEXT for the build, but Next only inlines
  // variables already named NEXT_PUBLIC_*, so without this the browser has no
  // way to say which build it is or which environment it belongs to - and every
  // Faro error would arrive labelled `dev` / `development`, indistinguishable
  // from a laptop's.
  //
  // Resolved here rather than in lib/telemetry/faro.ts because this file runs at
  // build time on the server, where the unprefixed variables actually exist.
  // The same precedence as the Go and Netlify runtimes: an explicit override
  // first, then the platform's own value, then a local default.
  env: {
    NEXT_PUBLIC_SERVICE_VERSION:
      process.env.SERVICE_VERSION || process.env.COMMIT_REF || 'dev',
    NEXT_PUBLIC_DEPLOY_ENV:
      process.env.DEPLOY_ENV || process.env.CONTEXT || 'development',
  },

  // `next dev` otherwise writes an AGENTS.md into the repo root whenever an
  // agent runs it. CLAUDE.md is where this repo keeps that guidance.
  agentRules: false,

  // Under an agent, `next dev` looks up its own security advisories and, if any
  // apply, kills the server to say so - several seconds in, after it has started
  // answering requests. That cannot be told apart from a crash by a script that
  // starts it in the background, so it is off for that one caller. `next build`
  // and a plain `next dev` still report it, and Dependabot does regardless.
  ...(apiProxyTarget && { experimental: { agentUpgrade: false } }),

  // Dave was a page before he was a panel (components/dave-panel). Keeps old
  // links and bookmarks working.
  async redirects() {
    return [{ source: '/dave', destination: '/list?dave=open', permanent: false }];
  },

  // Stands in for netlify.toml's /api/bigshop/* rewrite where there is no
  // Netlify, so the browser reaches the Go API same-origin as it does in
  // production. On Netlify the variable is unset and there are no rewrites.
  // `beforeFiles` is the equivalent of that rule's `force = true`.
  async rewrites() {
    if (!apiProxyTarget) return [];
    return {
      beforeFiles: [
        { source: '/api/bigshop/:path+', destination: `${apiProxyTarget}/api/bigshop/:path+` },
      ],
    };
  },
};

module.exports = nextConfig;
