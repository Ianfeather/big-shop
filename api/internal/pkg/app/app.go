package app

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"net/url"
	"os"
	"recipes/internal/pkg/common"
	"recipes/internal/pkg/jev"
	"recipes/internal/pkg/purge"
	"recipes/internal/pkg/service"
	"recipes/internal/pkg/telemetry"
	"slices"
	"sort"
	"strings"

	jwtmiddleware "github.com/auth0/go-jwt-middleware/v2"
	"github.com/auth0/go-jwt-middleware/v2/validator"
	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humamux"
	"github.com/gorilla/mux"
	"github.com/rs/cors"
	"github.com/urfave/negroni"
)

// App will hold the dependencies of the application
type App struct {
	db *sql.DB
	// purger invalidates Netlify's edge cache for /units after a write that may
	// have coined a Unit. Never nil: unconfigured, purge.Purger is itself a
	// no-op, which is what local development, e2e and CI get.
	purger cachePurger
	// catalogs holds the global Unit and Ingredient catalogs in process, so a
	// shopping-list request does not re-read the whole of both tables. Cleared
	// by the same handler that purges the edge caches - see purgeCatalogCaches.
	// A nil *service.Catalogs is a valid uncached cache, so nothing breaks if
	// an App is built without one.
	catalogs *service.Catalogs
	// judge answers Similar Recipes. Never nil: unconfigured, jev.Client is
	// itself a no-op and the tranche is simply absent, which is what local
	// development, e2e and CI get. An interface only so a test can stand in
	// for Jev.
	judge service.RelevanceJudge
	// signingKeys is what tokens are validated against. Set by GetRouter, and
	// nil when auth is disabled or not configured.
	signingKeys *signingKeys
}

// SimilarConfigured reports whether Similar Recipes will actually call Jev,
// for the startup line in main.go - see PurgeConfigured for why that line
// exists.
func (a *App) SimilarConfigured() bool {
	return a.judge != nil && a.judge.Configured()
}

// PurgeConfigured reports whether edge cache purging will actually happen, for
// the startup line in main.go. Unconfigured is correct locally and in CI and a
// misconfiguration on Fly, and nothing else tells the two apart.
func (a *App) PurgeConfigured() bool {
	p, ok := a.purger.(*purge.Purger)
	return ok && p.Configured()
}

// cachePurger is the slice of purge.Purger the handlers use.
//
// An interface rather than the concrete type only so a test can see that a
// write purges, and purges the right tag - the alternative was exporting a
// test-only constructor from the purge package. Purge takes no error return
// and gives nothing back on purpose: see purge.Purger.Purge.
type cachePurger interface {
	Purge(tag string)
}

type contextKey string

// NewApp returns the application itself
func NewApp(env *common.Env) (*App, error) {
	app := &App{
		db:       env.DB,
		purger:   purge.New(),
		catalogs: service.NewCatalogs(),
		judge:    jev.New(),
	}
	return app, nil
}

// KeepSigningKeysFresh starts refreshing the Auth0 signing keys in the
// background, beginning at once, so that no request has to wait for them. Call
// it after GetRouter, and only from a process that serves: the openapi mode
// builds the same router and must not reach for the network.
//
// Does nothing when there is no Auth0 tenant to ask. Nothing depends on it
// having been called - without it, keys are fetched as requests need them.
func (a *App) KeepSigningKeysFresh(ctx context.Context) {
	if a.signingKeys != nil {
		go a.signingKeys.keepFresh(ctx)
	}
}

func healthHandler(w http.ResponseWriter, req *http.Request) {
	w.Write([]byte("ok"))
}

// defaultCacheControl is what every response carries unless its handler says
// otherwise. Twenty-two of the twenty-five registered operations are
// account-scoped and mutable and want exactly this. (follow-ups.md #44 counts
// nineteen of twenty-two; three routes have been added since it was written,
// all account-scoped.)
//
// It is a default rather than something each route opts into because the
// failure mode is asymmetric: forgetting `no-store` on an account-scoped route
// lets an intermediary hand one Account's Shopping List to another, while
// forgetting to opt a new global catalog route *into* caching merely costs a
// round trip. So a route added tomorrow inherits the safe answer, and the three
// routes that are genuinely public have to say so deliberately - see
// tags.go, units.go and ingredients.go.
const defaultCacheControl = "private, no-store"

// cacheControlMiddleware stamps defaultCacheControl on every response before
// dispatch.
//
// Before, no route set any cache header at all, which is not the same as
// forbidding caching - it leaves the decision to whatever intermediary is in
// the path. Since ADR-0006 there is one: browser traffic reaches the API
// through Netlify's edge via netlify.toml's `/api/bigshop/*` rewrite.
//
// Set on the header map *before* next runs, so a handler that sets
// Cache-Control itself (via a Huma output `header:"Cache-Control"` field)
// simply replaces this value rather than fighting it. Deliberately positioned
// ahead of the JWT middleware so it also covers the responses that middleware
// produces itself - a 401 is exactly the kind of response that must not be
// cached and handed to the next caller.
func cacheControlMiddleware(w http.ResponseWriter, r *http.Request, next http.HandlerFunc) {
	w.Header().Set("Cache-Control", defaultCacheControl)
	next.ServeHTTP(w, r)
}

// jwtHandler builds the negroni handler that validates Auth0 tokens, wrapping
// the *jwtmiddleware.JWTMiddleware that newJWTMiddleware constructs.
//
// Built once, when the router is. That is the entire point of the change it
// came from: `getPemCert` fetched the tenant's JWKS over HTTPS on *every*
// request, so Big Shop's request rate was its Auth0 request rate, and a rate
// limit or an incident on that endpoint failed every request rather than just
// logins. A key cache constructed per request would hold nothing and restore
// exactly that.
//
// Unconfigured, it refuses every request rather than returning an error, which
// looks odd until you notice `go run . openapi` builds this same router with no
// Auth0 environment at all (main.go's spec-generation mode, and a CI drift
// gate). Failing here would break the build for a path that never serves a
// request; refusing every request is the fail-closed answer for the path that
// does.
func (a *App) jwtHandler() negroni.HandlerFunc {
	middleware, keys, err := newJWTMiddleware()
	if err != nil {
		log.Printf("auth is not configured, every request will be refused: %v", err)
		return func(w http.ResponseWriter, r *http.Request, next http.HandlerFunc) {
			// Deliberately the same body a bad token gets. Whether this API is
			// misconfigured is not something an unauthenticated caller should
			// be able to read off the response.
			unauthorized(w, r, reasonUnconfigured, "JWT is invalid.")
		}
	}

	a.signingKeys = keys

	// v2 has no HandlerWithNext, which is what v1 handed negroni directly.
	// CheckJWT wraps a handler instead, so negroni's continuation goes in as
	// that handler - which keeps this middleware exactly where it sat in the
	// stack, behind cacheControlMiddleware and the /health carve-out.
	return func(w http.ResponseWriter, r *http.Request, next http.HandlerFunc) {
		middleware.CheckJWT(next).ServeHTTP(w, r)
	}
}

func newJWTMiddleware() (*jwtmiddleware.JWTMiddleware, *signingKeys, error) {
	domain := os.Getenv("AUTH0_DOMAIN")
	audience := os.Getenv("AUTH0_AUDIENCE")
	if domain == "" || audience == "" {
		return nil, nil, errors.New("AUTH0_DOMAIN and AUTH0_AUDIENCE are both required")
	}

	issuerURL, err := url.Parse("https://" + domain + "/")
	if err != nil {
		return nil, nil, err
	}

	keys := newSigningKeys(issuerURL)

	// Issuer and audience are checked by the validator itself, and both are
	// required rather than checked-if-present - a token this tenant signed for
	// some other audience is exactly what this API must refuse.
	// WithCustomClaims is what lets the API know the caller's email address
	// without asking the caller for it - see claims.go. Registered here rather
	// than read ad hoc from the raw token so that it is decoded once, by the
	// same validation that checks the signature: an address this API acts on
	// has to arrive inside something Auth0 signed, or it is worth nothing.
	jwtValidator, err := validator.New(
		keys.KeyFunc,
		validator.RS256,
		issuerURL.String(),
		[]string{audience},
		validator.WithCustomClaims(func() validator.CustomClaims { return &bigshopClaims{} }),
	)
	if err != nil {
		return nil, nil, err
	}

	return jwtmiddleware.New(jwtValidator.ValidateToken, jwtmiddleware.WithErrorHandler(authErrorHandler)), keys, nil
}

// authErrorHandler answers 401 for a refused token, whether it was missing or
// invalid, while still saying which.
//
// Not cosmetic. v2's DefaultErrorHandler answers a *missing* token with 400 and
// only an invalid one with 401, where v1 answered 401 for both - so taking the
// default would change what every unauthenticated request gets back, which is a
// contract change no part of this work asked for. TestDefaultCacheControl pins
// it directly. Only the status is overridden; the two cases keep the distinct
// messages the library would have given them.
func authErrorHandler(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, jwtmiddleware.ErrJWTMissing):
		unauthorized(w, r, reasonTokenMissing, "JWT is missing.")
	case errors.Is(err, jwtmiddleware.ErrJWTInvalid):
		unauthorized(w, r, reasonTokenInvalid, "JWT is invalid.")
	default:
		// Stamped before delegating, because DefaultErrorHandler writes the
		// response itself and this is the last point that still knows the
		// refusal happened here.
		telemetry.SetAuthFailureReason(r.Context(), reasonOther)
		jwtmiddleware.DefaultErrorHandler(w, r, err)
	}
}

// userMiddleware lifts the authenticated subject out of the validated JWT and
// puts it in the request context, where the handlers read it.
//
// Runs only after the JWT middleware, so the claims should always be present -
// but the assertion is guarded anyway and answers 401 rather than panicking if
// they are not. The line this replaced chained three unchecked assertions
// (`Value("user").(*jwt.Token).Claims.(jwt.MapClaims)["sub"].(string)`), any of
// which would panic on a shape it did not expect. There is no Recovery
// middleware in the negroni stack, so that panic is an empty reply rather than
// a response - the same defect #49 fixed one layer further down.
func (a *App) userMiddleware(w http.ResponseWriter, r *http.Request, next http.HandlerFunc) {
	claims, ok := r.Context().Value(jwtmiddleware.ContextKey{}).(*validator.ValidatedClaims)
	if !ok || claims.RegisteredClaims.Subject == "" {
		unauthorized(w, r, reasonClaimsMissing, "JWT is invalid.")
		return
	}

	// Absent for a token minted before the Action that sets it was deployed,
	// and that is a supported state rather than a failure - the type assertion
	// simply leaves this empty. Nothing here refuses a request over it; the
	// handlers decide what an unverified caller may do.
	verifiedEmail := ""
	if custom, ok := claims.CustomClaims.(*bigshopClaims); ok {
		verifiedEmail = custom.VerifiedEmail()
	}

	next.ServeHTTP(w, r.WithContext(a.withCaller(r.Context(), claims.RegisteredClaims.Subject, verifiedEmail)))
}

// withCaller puts a Caller for this request into the context.
//
// A method on *App because the Caller needs the database to resolve the
// Account - lazily, so a route that never asks for an Account still makes no
// query at all. One Caller per request, never shared.
//
// The lookup closes over the request's context, so the one query it may make is
// attributed to the request that caused it like every other - the middleware
// runs inside the server span, so this is the same span the handler would have
// passed in had the Caller taken a context of its own.
func (a *App) withCaller(ctx context.Context, subject, verifiedEmail string) context.Context {
	// Declared before it is built so the admin closure can read it back. It
	// cannot go through callerFrom(ctx): this is the context from *before* the
	// Caller was put in it, and the closure would find nothing there.
	var caller *common.Caller
	caller = common.NewCaller(subject, verifiedEmail, func() (string, int, error) {
		return service.ResolveCaller(ctx, a.db, subject)
	}, func() (bool, error) {
		// Reads the resolved person rather than the subject: the admin flag lives
		// on `user`, and somebody signing in through their second provider is the
		// same admin as through their first. Memoised, so this shares the one
		// lookup rather than adding another.
		userID, err := caller.UserID()
		if err != nil {
			return false, err
		}
		return service.IsAdmin(ctx, a.db, userID)
	})
	return context.WithValue(ctx, contextKey("caller"), caller)
}

// callerFrom lifts the request's Caller back out of the context.
//
// Panics if it is absent, which is deliberate and safe: every route is behind
// either userMiddleware or devUserMiddleware, both of which install one, so an
// absent Caller means the middleware stack has been misassembled - a
// programming error that should fail loudly in the first test that runs, not
// resolve to a zero user ID that quietly reads another Account's data.
func callerFrom(ctx context.Context) *common.Caller {
	return ctx.Value(contextKey("caller")).(*common.Caller)
}

// userSub is the authenticated subject for the request's telemetry span, or ""
// when there isn't one.
//
// A named function rather than the closure it used to be, so it can be tested.
// It could not be, and it was wrong: Phase 3 of
// specs/completed/request-model-optimisations.md replaced the bare `userID` string in the
// context with a *common.Caller and left this reading `contextKey("userID")` -
// a key nothing writes any more. Every span shipped without a user.sub from
// then until now, which is precisely the failure telemetry.Middleware's own
// comment warns about, arriving from the other direction. Nothing could notice,
// because an absent attribute looks exactly like a request with no user.
//
// Comma-ok rather than callerFrom's deliberate panic. callerFrom is called from
// handlers, where a missing Caller means the middleware stack is misassembled
// and should fail loudly. Here it would mean a *trace attribute* taking down a
// request that was otherwise fine, which ADR-0007 forbids outright.
func userSub(r *http.Request) string {
	caller, ok := r.Context().Value(contextKey("caller")).(*common.Caller)
	if !ok {
		return ""
	}
	// The *subject*, not the resolved person: this is the join key back to an
	// Auth0 log entry, so it has to name the identity that actually
	// authenticated. It is also the only one available without a query - reading
	// UserID() here would put a database call on the telemetry path for every
	// request, including ones that never touch the database otherwise.
	return caller.Subject
}

// The closed set of values for the auth.failure_reason span attribute.
//
// Constants rather than literals at the call sites because the point of the
// attribute is to be queryable: a fifth spelling invented in passing is not a
// new fact in Grafana, it is a filter that silently matches nothing. Declared
// here, in the package that does the refusing, rather than in telemetry, which
// should not know what the auth chain's failure modes are.
//
// Deliberately coarser than the message sent to the caller. tokenInvalid covers
// every way a present token can be refused - expired, wrong audience, wrong
// issuer, bad signature, unknown kid - because go-jwt-middleware collapses them
// all into ErrJWTInvalid before this code sees them, and inventing a
// distinction the library does not draw would put a value on the span that
// nothing can be trusted to set correctly.
const (
	// No Authorization header, or one the library could not read a token from.
	reasonTokenMissing = "token_missing"
	// A token was present and was refused. See above for why this is one value.
	reasonTokenInvalid = "token_invalid"
	// The token validated, but carried no usable subject. Distinct from
	// tokenInvalid because it means the tenant and this API disagree about the
	// shape of a valid token, which is a configuration fault rather than a
	// caller's.
	reasonClaimsMissing = "claims_missing"
	// This deployment has no Auth0 environment, so *every* request is refused.
	// One span with this on it is worth more than any amount of staring at a
	// 100% error rate, which is what it otherwise looks like.
	reasonUnconfigured = "auth_unconfigured"
	// go-jwt-middleware returned an error that is neither of its two exported
	// sentinels. Nothing produces this today; it exists so that if something
	// starts to, the span says "unclassified" rather than saying nothing.
	reasonOther = "other"
	// The token validated and carried a subject, but no verified email claim -
	// so a route that needs one answered 403. The only cause is
	// auth0/actions/add-verified-email-claim.js not running: it is
	// unconditional, so a token minted while it is in the post-login trigger
	// always has the claim. Worth its own value precisely because the fix is a
	// dashboard change rather than anything in this repository, and nothing else
	// in a trace would say so.
	reasonNoVerifiedEmail = "no_verified_email"
)

// unauthorized writes the 401 body shape go-jwt-middleware itself uses, so a
// refusal looks the same wherever in the auth chain it came from, and records
// on the request's span which way that was.
//
// The two happen together, in one function, on purpose. The span attribute is
// the only account of a 401 that survives the request - telemetry.Middleware
// never runs on this path - so a refusal path added later that wrote the body
// without stamping the span would be invisible in exactly the way this change
// exists to fix. Taking the reason as a parameter alongside the message makes
// that omission impossible rather than merely discouraged.
//
// The request is here only to reach the span through its context; nothing about
// the response depends on it.
func unauthorized(w http.ResponseWriter, r *http.Request, reason, message string) {
	telemetry.SetAuthFailureReason(r.Context(), reason)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusUnauthorized)
	_, _ = w.Write([]byte(`{"message":"` + message + `"}`))
}

var errAuthDisabledInProduction = errors.New(
	"DISABLE_AUTH=true in production would sign every caller in as one user without a token; unset it")

// inProduction reports whether this process is the deployed API.
//
// Either signal is enough. DEPLOY_ENV is ours, from fly.toml, so an edit to that
// file could lose it in the same change that adds DISABLE_AUTH. FLY_APP_NAME is
// set by Fly itself on every machine.
func inProduction() bool {
	return os.Getenv("DEPLOY_ENV") == "production" || os.Getenv("FLY_APP_NAME") != ""
}

// devUserMiddleware stands in for the jwt+user middleware pair when
// DISABLE_AUTH=true, so the API can be run locally (`go run . serve`) without a
// real Auth0 token. The user ID it injects must exist in the local DB
// (account_user) for requests to resolve to an account.
func (a *App) devUserMiddleware(w http.ResponseWriter, r *http.Request, next http.HandlerFunc) {
	devUserID := os.Getenv("DEV_USER_ID")
	if devUserID == "" {
		devUserID = "local-dev-user"
	}
	// A verified address for the dev caller too, so the paths that require one
	// (GET /invites and the accept/reject pair) are exercised locally and by the
	// e2e suite rather than silently taking their "no verified email" branch -
	// which would make DISABLE_AUTH=true hide exactly the behaviour this exists
	// to provide. Defaults to the address docker/mysql-seed/dev-seed.sql gives
	// `local-dev-user`, so the two agree out of the box.
	devUserEmail := os.Getenv("DEV_USER_EMAIL")
	if devUserEmail == "" {
		devUserEmail = "dev@localhost"
	}

	next.ServeHTTP(w, r.WithContext(a.withCaller(r.Context(), devUserID, devUserEmail)))
}

// RouteTemplates lists the path templates registered on an API - "/recipes",
// "/recipe/{id}" and so on.
//
// This is the authority for what counts as a known route, and it comes from the
// router itself rather than a hand-kept list precisely so it cannot drift: add
// an operation and its template is in here the moment it is registered. What
// depends on that is telemetry's label cardinality - see telemetry.route.
func RouteTemplates(api huma.API) []string {
	paths := api.OpenAPI().Paths
	templates := make([]string, 0, len(paths))
	for p := range paths {
		templates = append(templates, p)
	}
	sort.Strings(templates)
	return templates
}

// defaultAllowedOrigins is the browser origin allowlist this API answers
// preflights for when CORS_ALLOWED_ORIGINS is unset.
//
// **In production almost nothing reaches it**, and that is worth stating so the
// list is not mistaken for the thing holding production up. netlify.toml
// rewrites /api/bigshop/* to the Fly origin with status = 200, so the browser
// calls the API on www.bigshop.life - same-origin, no preflight, no CORS at
// all. A Netlify deploy preview carries the same rewrite and is same-origin
// too. These entries are therefore belt-and-braces: correct if anything ever
// calls big-shop-api.fly.dev from a page, inert while nothing does.
//
// Replacing "*" here fixes a defect recorded in
// specs/completed/api-hosting-migration.md: "*" was paired with
// AllowCredentials: true, a combination the CORS spec forbids outright, so the
// config never behaved as it read.
var defaultAllowedOrigins = []string{
	"https://www.bigshop.life",
	"https://bigshop.life",
}

// corsOriginAllowed reports whether a browser origin may call this API.
//
// CORS_ALLOWED_ORIGINS overrides the whole decision with a comma-separated list
// of exact origins. The override exists so a new front-end origin does not need
// a code change and a deploy of *this* service to be reachable - fly.toml's
// [env] block is where production states such things. An empty or unset value
// falls back to the defaults rather than to "no origins", because an
// accidentally-blank variable should not be able to take local development
// down; and it never falls back to "*", because that is the defect being fixed.
//
// Note that the override *replaces* rather than extends, loopback included. A
// deployment that names its origins is stating the complete set, and silently
// keeping localhost reachable would make the variable mean something other than
// what it says.
func corsOriginAllowed(origin string) bool {
	if configured := configuredOrigins(); len(configured) > 0 {
		return slices.Contains(configured, origin)
	}
	return slices.Contains(defaultAllowedOrigins, origin) || isLoopbackOrigin(origin)
}

// configuredOrigins parses CORS_ALLOWED_ORIGINS, discarding blank entries.
func configuredOrigins() []string {
	raw := strings.Split(os.Getenv("CORS_ALLOWED_ORIGINS"), ",")

	origins := make([]string, 0, len(raw))
	for _, o := range raw {
		if o = strings.TrimSpace(o); o != "" {
			origins = append(origins, o)
		}
	}
	return origins
}

// isLoopbackOrigin reports whether origin is a plain-HTTP loopback address on
// any port - which is what local development and the e2e stack are.
//
// These are the origins that carry the only real preflight traffic this API
// sees. Locally the browser is on :3000 and the API on :8080
// (.env.development); the e2e stack puts them on a per-worktree pair out of the
// 3900+/8980+ blocks, derived from a hash of the worktree path
// (e2e/instance.cjs). The port is therefore not knowable here, which is why
// this is a predicate rather than a list.
//
// **It is deliberately not `http://localhost:*` passed to rs/cors.** That
// pattern is a prefix match with an empty suffix, so it also admits
// `http://localhost:3000.evil.example` - a real host somebody else can own.
// Parsing is what rules that out: url.Parse rejects a non-numeric port
// outright, so the trailing-garbage forms fail before the hostname is even
// consulted, and the hostname is then matched exactly rather than by prefix.
// The test for this asserts the attack strings, not just the happy path.
func isLoopbackOrigin(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	// An Origin is a scheme, host and port and nothing else. Anything carrying
	// a path, a query or user info is not one, whatever it parses as.
	if u.Scheme != "http" || u.Path != "" || u.RawQuery != "" || u.User != nil {
		return false
	}
	switch u.Hostname() {
	case "localhost", "127.0.0.1", "::1":
		return true
	default:
		return false
	}
}

// GetRouter returns the application router and the Huma API instance backing
// it, from which the OpenAPI spec can be generated (see the `openapi` mode in
// main.go) without needing to start a server or hold a DB connection.
func (a *App) GetRouter(base string) (*negroni.Negroni, huma.API, error) {

	router := mux.NewRouter()

	// All operations are registered on this subrouter so that `base` (the
	// API's path prefix, main.go's basePath) becomes the OpenAPI server URL
	// rather than being repeated in every operation's path.
	sub := router.PathPrefix(base).Subrouter()
	config := huma.DefaultConfig("Big Shop API", "1.0.0")
	config.Info.Description = "The Go API backing Big Shop, a recipe management and meal planning app."
	config.Servers = []*huma.Server{{URL: base}}
	api := humamux.New(sub, config)

	a.registerRecipesRoutes(api)
	a.registerIngredientsRoutes(api)
	a.registerRecipeRoutes(api)
	a.registerListRoutes(api)
	a.registerUnitsRoutes(api)
	a.registerTagsRoutes(api)
	a.registerAccountRoutes(api)
	a.registerUserRoutes(api)
	a.registerConsentRoutes(api)
	a.registerInviteRoutes(api)
	a.registerLinkRoutes(api)

	c := cors.New(cors.Options{
		AllowedMethods:  []string{"GET", "POST", "PUT", "PATCH", "DELETE"},
		AllowOriginFunc: corsOriginAllowed,
		// Named rather than "*", because a wildcard here is echoed back
		// verbatim and so tells a browser nothing about what this API actually
		// accepts. Authorization is the one that matters: every route bar
		// /health is bearer-authenticated, so a preflight that does not permit
		// it fails every real request. Content-Type covers the JSON bodies.
		AllowedHeaders: []string{"Authorization", "Content-Type"},
		// Deliberately false. "Credentials" in CORS means cookies, TLS client
		// certificates and HTTP-auth - none of which this API uses. Its
		// Authorization header is set explicitly by lib/api-client.ts, which
		// makes it an ordinary header covered by AllowedHeaders above, not a
		// credential. Setting this true was the other half of the defect the
		// allowlist fixes: the CORS spec forbids AllowCredentials alongside
		// AllowedOrigins "*", so the pairing never did what it appeared to.
		AllowCredentials: false,
	})

	healthPath := base + "/health"

	n := negroni.New(negroni.NewLogger())
	// First in the stack, so that everything below it carries a cache policy -
	// including /health, which is answered by the carve-out below without ever
	// reaching a handler that could set one.
	n.Use(negroni.HandlerFunc(cacheControlMiddleware))
	// /health must stay reachable without a JWT - it's used by uptime monitors
	// and Fly's own health check, neither of which can hold an Auth0 token - so
	// it's handled before CORS/auth even run, not registered on the mux router.
	//
	// Answered at two paths. `base + "/health"` is the real one, and is what
	// fly.toml checks: it travels the same prefix as live traffic, so it fails
	// if the base path is ever misconfigured, where a root-only check would sit
	// green while every actual route 404s. Bare "/health" is an alias for
	// humans and uptime monitors, who reach for it first and got a confusing
	// 401 - the request fell past this carve-out into the JWT middleware.
	isHealthCheck := func(r *http.Request) bool {
		return r.Method == http.MethodGet && (r.URL.Path == healthPath || r.URL.Path == "/health")
	}
	n.Use(negroni.HandlerFunc(func(w http.ResponseWriter, r *http.Request, next http.HandlerFunc) {
		if isHealthCheck(r) {
			healthHandler(w, r)
			return
		}
		next(w, r)
	}))
	n.Use(c)

	// The three global catalogs are reachable without a token, like /health and
	// unlike everything else.
	//
	// This is not a relaxation - it is the gate catching up with a decision
	// ADR-0009 already made. Each of these routes answers `public` with an
	// `s-maxage`, which instructs a *shared* cache to store the response and
	// hand it to whoever asks next. That is the whole point of them, and it
	// means the contents were already public the moment the first response was
	// cached: a gate a CDN is licensed to serve around is not a gate. ADR-0009
	// says as much in each handler's comment ("`public` makes this readable by
	// an unauthenticated caller"), and until now that was aspirational rather
	// than true.
	//
	// Making it true is what lets Recipe Import read /ingredients through the
	// edge at all (follow-ups.md #51). A shared CDN will not reliably store a
	// response to a request carrying Authorization, so as long as the only way
	// to get one was to send a token, the cache headers were decoration.
	//
	// What is exposed is exactly what ADR-0001 defines as global and
	// non-personal: Ingredient names, Unit names, and the seeded Tag list. No
	// account is named, no Recipe is reachable, and none of the three handlers
	// takes a Caller - which is checked below rather than trusted, because a
	// handler that started needing one would otherwise panic in production
	// rather than fail here.
	catalogPaths := map[string]bool{
		base + "/ingredients": true,
		base + "/units":       true,
		base + "/tags":        true,
	}
	isPublicCatalog := func(r *http.Request) bool {
		return r.Method == http.MethodGet && catalogPaths[r.URL.Path]
	}

	// Both branches are wrapped as one unit rather than skipped individually,
	// because the JWT and user middlewares are a pair: running the second
	// without the first is the "misassembled stack" callerFrom's comment warns
	// about, and skipping only one would be exactly that.
	var auth negroni.HandlerFunc
	if os.Getenv("DISABLE_AUTH") == "true" {
		if inProduction() {
			return nil, nil, errAuthDisabledInProduction
		}
		auth = a.devUserMiddleware
	} else {
		jwt := a.jwtHandler()
		auth = func(w http.ResponseWriter, r *http.Request, next http.HandlerFunc) {
			jwt(w, r, func(w2 http.ResponseWriter, r2 *http.Request) {
				a.userMiddleware(w2, r2, next)
			})
		}
	}
	n.Use(negroni.HandlerFunc(func(w http.ResponseWriter, r *http.Request, next http.HandlerFunc) {
		if isPublicCatalog(r) {
			next(w, r)
			return
		}
		auth(w, r, next)
	}))
	// After the auth pair, deliberately: the server span is opened outside this
	// whole stack (main.go wraps it), but the identity that makes the span worth
	// finding is only on the context once one of the two middlewares above has
	// put it there. Before them, there is nothing to record.
	//
	// The accessor is passed in rather than let telemetry read the context
	// itself, because contextKey is unexported and Go compares context keys by
	// type - see telemetry.Middleware's comment.
	n.Use(negroni.HandlerFunc(telemetry.Middleware(base, RouteTemplates(api), userSub)))
	n.UseHandler(router)

	return n, api, nil
}
