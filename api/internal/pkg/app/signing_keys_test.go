package app

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"gopkg.in/go-jose/go-jose.v2"
	josejwt "gopkg.in/go-jose/go-jose.v2/jwt"

	"recipes/internal/pkg/common"
)

// These run the real router in a synctest bubble, so hours of key age pass
// instantly, against a tenant that is an http.RoundTripper rather than a
// server: a bubble's clock only advances while nothing in it is doing real I/O.

// fakeAuth0 answers the two requests a key fetch makes.
type fakeAuth0 struct {
	mu      sync.Mutex
	keys    []jose.JSONWebKey
	err     error         // fail every request with this
	body    string        // answer the key set request with a 500 and this
	delay   time.Duration // per request
	blocked chan struct{} // hold every request until this is closed
	fetches int
}

func (f *fakeAuth0) set(change func(*fakeAuth0)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	change(f)
}

func (f *fakeAuth0) fetchCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.fetches
}

func (f *fakeAuth0) RoundTrip(r *http.Request) (*http.Response, error) {
	discovery := strings.HasSuffix(r.URL.Path, "/openid-configuration")

	f.mu.Lock()
	if discovery {
		f.fetches++
	}
	keys, err, errorBody, delay, blocked := f.keys, f.err, f.body, f.delay, f.blocked
	f.mu.Unlock()

	if blocked != nil {
		select {
		case <-blocked:
		case <-r.Context().Done():
			return nil, r.Context().Err()
		}
	}
	select {
	case <-time.After(delay):
	case <-r.Context().Done():
		return nil, r.Context().Err()
	}
	if err != nil {
		return nil, err
	}

	status, body := http.StatusOK, []byte(`{"jwks_uri":"https://tenant.invalid/.well-known/jwks.json"}`)
	if !discovery {
		if errorBody != "" {
			status, body = http.StatusInternalServerError, []byte(errorBody)
		} else if body, err = json.Marshal(jose.JSONWebKeySet{Keys: keys}); err != nil {
			return nil, err
		}
	}
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{},
		Body:       io.NopCloser(bytes.NewReader(body)),
		Request:    r,
	}, nil
}

// tenantKey is a signing key as the tenant holds it.
type tenantKey struct {
	private *rsa.PrivateKey
	public  jose.JSONWebKey
}

func newTenantKey(t *testing.T, kid string) tenantKey {
	t.Helper()
	private, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("GenerateKey() error = %v", err)
	}
	return tenantKey{private, jose.JSONWebKey{Key: private.Public(), KeyID: kid, Algorithm: "RS256", Use: "sig"}}
}

func (k tenantKey) token(t *testing.T) string {
	t.Helper()
	signer, err := jose.NewSigner(
		jose.SigningKey{Algorithm: jose.RS256, Key: jose.JSONWebKey{Key: k.private, KeyID: k.public.KeyID}},
		(&jose.SignerOptions{}).WithType("JWT"),
	)
	if err != nil {
		t.Fatalf("NewSigner() error = %v", err)
	}
	signed, err := josejwt.Signed(signer).Claims(josejwt.Claims{
		Issuer:   "https://tenant.invalid/",
		Audience: josejwt.Audience{testAudience},
		Subject:  "auth0|somebody",
		Expiry:   josejwt.NewNumericDate(time.Now().Add(1000 * time.Hour)),
	}).CompactSerialize()
	if err != nil {
		t.Fatalf("CompactSerialize() error = %v", err)
	}
	return signed
}

// useFakeAuth0 puts a fake tenant publishing keys where the key provider's HTTP
// client will find it.
func useFakeAuth0(t *testing.T, keys ...tenantKey) *fakeAuth0 {
	t.Helper()
	auth0 := &fakeAuth0{}
	auth0.publish(keys...)
	original := http.DefaultTransport
	http.DefaultTransport = auth0
	t.Cleanup(func() { http.DefaultTransport = original })
	return auth0
}

func (f *fakeAuth0) publish(keys ...tenantKey) {
	f.set(func(f *fakeAuth0) {
		f.keys = nil
		for _, k := range keys {
			f.keys = append(f.keys, k.public)
		}
	})
}

// The path has no route, so a token that is accepted gets the mux's 404 without
// a handler or a database being involved, and one that is refused gets a 401.
const (
	accepted = http.StatusNotFound
	refused  = http.StatusUnauthorized
)

func requestWithToken(ctx context.Context, router http.Handler, token string) int {
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, testBase+"/no-such-route", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec.Code
}

func assertStatus(t *testing.T, when string, got, want int) {
	t.Helper()
	if got != want {
		t.Errorf("%s: status = %d, want %d", when, got, want)
	}
}

// The regression test for what this cache replaced. go-jwt-middleware's
// CachingProvider held its write lock while it refetched, so once the keys
// passed their TTL one request was answered and all the others waited for Auth0.
func TestRequestsDoNotWaitForAKeyRefresh(t *testing.T) {
	key := newTenantKey(t, "one")
	auth0 := useFakeAuth0(t, key)
	router := newRouter(t, "")
	// Real time, from outside the bubble. A request stuck on a lock would stop
	// the bubble's own clock, so nothing inside could time it out.
	tooLong := make(chan struct{})
	timer := time.AfterFunc(5*time.Second, func() { close(tooLong) })
	defer timer.Stop()

	synctest.Test(t, func(t *testing.T) {
		token := key.token(t)
		assertStatus(t, "first request", requestWithToken(t.Context(), router, token), accepted)

		time.Sleep(6 * time.Minute)
		release := make(chan struct{})
		auth0.set(func(f *fakeAuth0) { f.blocked = release })
		assertStatus(t, "request that starts the refresh", requestWithToken(t.Context(), router, token), accepted)
		for auth0.fetchCount() < 2 { // until the refresh is under way
			time.Sleep(time.Millisecond)
		}

		const overlapping = 5
		statuses := make(chan int, overlapping)
		for range overlapping {
			go func() { statuses <- requestWithToken(t.Context(), router, token) }()
		}
		for answered := range overlapping {
			select {
			case status := <-statuses:
				assertStatus(t, "request during the refresh", status, accepted)
				continue
			case <-tooLong:
				t.Errorf("%d of %d requests are waiting for the key refresh", overlapping-answered, overlapping)
			}
			break
		}
		close(release)
	})
}

func TestColdRequestsShareOneKeyFetch(t *testing.T) {
	key := newTenantKey(t, "one")
	auth0 := useFakeAuth0(t, key)
	auth0.delay = 100 * time.Millisecond
	router := newRouter(t, "")

	synctest.Test(t, func(t *testing.T) {
		token := key.token(t)
		var wg sync.WaitGroup
		// The first caller gives up before the keys arrive. It must be let go,
		// and must not take the fetch the others are waiting for with it.
		wg.Go(func() {
			ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
			defer cancel()
			start := time.Now()
			assertStatus(t, "impatient request", requestWithToken(ctx, router, token), refused)
			if waited := time.Since(start); waited != 50*time.Millisecond {
				t.Errorf("impatient request waited %s, want its own 50ms deadline", waited)
			}
		})
		synctest.Wait()
		for range 20 {
			wg.Go(func() {
				assertStatus(t, "cold request", requestWithToken(t.Context(), router, token), accepted)
			})
		}
		wg.Wait()

		if got := auth0.fetchCount(); got != 1 {
			t.Errorf("fetches = %d, want 1 shared by every request", got)
		}
	})
}

func TestKeyRotation(t *testing.T) {
	old, replacement := newTenantKey(t, "old"), newTenantKey(t, "new")
	auth0 := useFakeAuth0(t, old)
	router := newRouter(t, "")

	synctest.Test(t, func(t *testing.T) {
		oldToken, newToken := old.token(t), replacement.token(t)
		assertStatus(t, "old key before", requestWithToken(t.Context(), router, oldToken), accepted)
		assertStatus(t, "new key before", requestWithToken(t.Context(), router, newToken), refused)

		auth0.publish(replacement)
		time.Sleep(signingKeysTTL)
		requestWithToken(t.Context(), router, oldToken) // starts the refresh
		synctest.Wait()

		assertStatus(t, "revoked key after", requestWithToken(t.Context(), router, oldToken), refused)
		assertStatus(t, "new key after", requestWithToken(t.Context(), router, newToken), accepted)
	})
}

// While Auth0 is failing the held keys go on being used, but only until they
// are signingKeysMaxAge old. Then everything is refused until it recovers.
func TestFailedKeyRefreshes(t *testing.T) {
	for name, fail := range map[string]func(*fakeAuth0){
		"unreachable": func(f *fakeAuth0) { f.err = errors.New("connection refused") },
		"hanging":     func(f *fakeAuth0) { f.delay = 10 * time.Hour },
		// The key provider does not check the status, and this decodes into a
		// key set with nothing in it.
		"a JSON error page": func(f *fakeAuth0) { f.body = `{"error":"internal"}` },
	} {
		t.Run(name, func(t *testing.T) {
			key := newTenantKey(t, "one")
			auth0 := useFakeAuth0(t, key)
			router := newRouter(t, "")

			synctest.Test(t, func(t *testing.T) {
				token := key.token(t)
				start := time.Now()
				assertStatus(t, "before", requestWithToken(t.Context(), router, token), accepted)

				auth0.set(fail)
				for time.Since(start) < signingKeysMaxAge-2*time.Second {
					before := time.Now()
					if status := requestWithToken(t.Context(), router, token); status != accepted {
						t.Fatalf("status = %d with keys %s old, want them still used", status, time.Since(start))
					}
					if waited := time.Since(before); waited != 0 {
						t.Fatalf("request waited %s for a failing refresh", waited)
					}
					time.Sleep(2 * time.Second)
				}
				limit := int((signingKeysMaxAge-signingKeysTTL)/signingKeysRetry) + 2
				if got := auth0.fetchCount(); got < 3 || got > limit {
					t.Errorf("fetches = %d in an hour of steady requests, want retries but at most %d", got, limit)
				}

				time.Sleep(signingKeysMaxAge - time.Since(start))
				assertStatus(t, "at the maximum age", requestWithToken(t.Context(), router, token), refused)
				// Just after a failure, refused without another attempt.
				fetches, before := auth0.fetchCount(), time.Now()
				assertStatus(t, "straight afterwards", requestWithToken(t.Context(), router, token), refused)
				if got := auth0.fetchCount(); got != fetches || time.Since(before) != 0 {
					t.Errorf("made %d attempts over %s, want an immediate refusal", got-fetches, time.Since(before))
				}

				auth0.set(func(f *fakeAuth0) { f.err, f.delay, f.body = nil, 0, "" })
				time.Sleep(signingKeysRetry)
				assertStatus(t, "once Auth0 is back", requestWithToken(t.Context(), router, token), accepted)
			})
		})
	}
}

// After a long silence the held keys are not a fallback: a request waits for
// new ones, so a key revoked in the meantime is never accepted.
func TestKeysPastTheirMaximumAgeAreNeverServed(t *testing.T) {
	revoked, current := newTenantKey(t, "revoked"), newTenantKey(t, "current")
	auth0 := useFakeAuth0(t, revoked)
	router := newRouter(t, "")

	synctest.Test(t, func(t *testing.T) {
		revokedToken, currentToken := revoked.token(t), current.token(t)
		assertStatus(t, "before", requestWithToken(t.Context(), router, revokedToken), accepted)

		auth0.publish(current)
		auth0.set(func(f *fakeAuth0) { f.delay = 100 * time.Millisecond })
		time.Sleep(signingKeysMaxAge)

		assertStatus(t, "revoked key", requestWithToken(t.Context(), router, revokedToken), refused)
		assertStatus(t, "current key", requestWithToken(t.Context(), router, currentToken), accepted)
	})
}

// With the background refresh running, as it is in production, a visit after
// any length of silence finds keys no older than the TTL and waits for nothing.
func TestKeepSigningKeysFresh(t *testing.T) {
	first, second := newTenantKey(t, "first"), newTenantKey(t, "second")
	auth0 := useFakeAuth0(t, first)
	auth0.delay = 100 * time.Millisecond
	newRouter(t, "") // for the environment it sets
	application, err := NewApp(&common.Env{})
	if err != nil {
		t.Fatalf("NewApp() error = %v", err)
	}
	router, _, err := application.GetRouter(testBase)
	if err != nil {
		t.Fatalf("GetRouter() error = %v", err)
	}
	if got := auth0.fetchCount(); got != 0 {
		t.Errorf("building the router made %d fetches, want none: the openapi mode builds it too", got)
	}

	synctest.Test(t, func(t *testing.T) {
		ctx, stop := context.WithCancel(t.Context())
		application.KeepSigningKeysFresh(ctx)
		time.Sleep(time.Second)
		if got := auth0.fetchCount(); got != 1 {
			t.Errorf("fetches = %d a second after starting, want 1", got)
		}

		auth0.publish(second)
		time.Sleep(8 * time.Hour)

		before := time.Now()
		assertStatus(t, "current key", requestWithToken(ctx, router, second.token(t)), accepted)
		assertStatus(t, "revoked key", requestWithToken(ctx, router, first.token(t)), refused)
		if waited := time.Since(before); waited != 0 {
			t.Errorf("requests waited %s for keys", waited)
		}
		if got, limit := auth0.fetchCount(), int(8*time.Hour/signingKeysTTL)+1; got > limit {
			t.Errorf("fetches = %d in 8 hours, want at most %d", got, limit)
		}

		// synctest fails the test if this leaves the goroutine running.
		stop()
	})
}

// With no tenant configured there is nothing to refresh, and it must not panic:
// main calls it whatever the environment.
func TestKeepSigningKeysFreshWithoutATenant(t *testing.T) {
	t.Setenv("DISABLE_AUTH", "")
	t.Setenv("AUTH0_DOMAIN", "")
	application, err := NewApp(&common.Env{})
	if err != nil {
		t.Fatalf("NewApp() error = %v", err)
	}
	if _, _, err := application.GetRouter(testBase); err != nil {
		t.Fatalf("GetRouter() error = %v", err)
	}
	application.KeepSigningKeysFresh(t.Context())
}
