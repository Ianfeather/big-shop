package app

import (
	"context"
	"errors"
	"log"
	"net/url"
	"sync"
	"time"

	"github.com/auth0/go-jwt-middleware/v2/jwks"
	"gopkg.in/go-jose/go-jose.v2"
)

const (
	// signingKeysTTL is how old the tenant's key set gets before it is fetched
	// again.
	//
	// The trade-off it settles: the whole key set is cached for the TTL and an
	// unknown `kid` does *not* trigger a refresh, so a token signed by a key
	// minted inside the current window would be refused until the window expires.
	// Five minutes is chosen against that. The tenant publishes two keys at once,
	// so a new key appears in the JWKS well before Auth0 signs anything with it,
	// which makes the exposure theoretical rather than live.
	signingKeysTTL = 5 * time.Minute

	// signingKeysMaxAge is how long the held keys may outlive failing refreshes.
	// Past it every request is refused until Auth0 answers.
	//
	// It is a security bound: a key Auth0 has revoked goes on being accepted for
	// as long as this API cannot find out. An hour rides out an ordinary Auth0
	// incident without signing everybody out, and still ends. It only applies
	// while Auth0 is failing; otherwise a revoked key is dropped within the TTL.
	signingKeysMaxAge = time.Hour

	// signingKeysRetry spaces attempts after a failed fetch, so that an Auth0
	// that is down gets one attempt every few seconds rather than one per
	// request. Short because it is also how long an API with no usable keys goes
	// on refusing everyone after a single failure.
	signingKeysRetry = 5 * time.Second

	// signingKeysTimeout bounds one whole fetch, which is two HTTPS calls in
	// sequence. The library's default client has no timeout at all.
	signingKeysTimeout = 10 * time.Second
)

// signingKeys holds the Auth0 tenant's public keys in process, for validating
// token signatures.
//
// It replaces go-jwt-middleware's jwks.CachingProvider, which holds its write
// lock across both HTTPS calls of a refresh - so one request in each TTL was
// answered and every other one arriving during the fetch waited for it - and
// which throws the held keys away when a refresh fails, turning an Auth0 blip
// into 401s.
//
// Here the lock is never held over the network. At most one fetch runs at a
// time, always in its own goroutine, and requests only wait for it when there
// are no keys young enough to use.
type signingKeys struct {
	fetch func(context.Context) (any, error)

	mu   sync.Mutex
	keys any // nil until the first successful fetch
	// fetchedAt is when the fetch that produced keys *started*, so that their
	// age is never understated.
	fetchedAt time.Time
	// inFlight is closed when the running fetch finishes, and nil when there
	// isn't one.
	inFlight chan struct{}
	// lastErr and retryAt describe the latest fetch, if it failed.
	lastErr error
	retryAt time.Time
}

func newSigningKeys(issuerURL *url.URL) *signingKeys {
	return &signingKeys{fetch: jwks.NewProvider(issuerURL).KeyFunc}
}

// KeyFunc returns the keys to validate a token against. It is the keyFunc that
// validator.New takes.
func (k *signingKeys) KeyFunc(ctx context.Context) (any, error) {
	k.mu.Lock()
	k.refreshIfDue()
	keys, err := k.usable()
	inFlight := k.inFlight
	k.mu.Unlock()

	// With nothing in flight and nothing usable, a fetch failed moments ago and
	// the next is not due yet: refuse now rather than hold the request.
	if err == nil || inFlight == nil {
		return keys, err
	}

	select {
	case <-inFlight:
	case <-ctx.Done():
		return nil, ctx.Err()
	}

	k.mu.Lock()
	defer k.mu.Unlock()
	return k.usable()
}

// keepFresh refreshes the keys as they fall due, until ctx is cancelled.
//
// Refreshing only when a request asks would leave somebody waiting after every
// silence longer than signingKeysMaxAge, and with tens of users those are
// ordinary. The cost is two small requests to Auth0 every five minutes.
func (k *signingKeys) keepFresh(ctx context.Context) {
	ticker := time.NewTicker(signingKeysRetry)
	defer ticker.Stop()
	for {
		k.mu.Lock()
		k.refreshIfDue()
		k.mu.Unlock()

		select {
		case <-ticker.C:
		case <-ctx.Done():
			return
		}
	}
}

// usable returns the held keys, or why there are none to use. Call with mu held.
func (k *signingKeys) usable() (any, error) {
	if k.keys != nil && time.Since(k.fetchedAt) < signingKeysMaxAge {
		return k.keys, nil
	}
	if k.lastErr != nil {
		return nil, k.lastErr
	}
	return nil, errors.New("no usable signing keys")
}

// refreshIfDue starts a fetch if the keys are missing or past their TTL, unless
// one is already running or has only just failed. Call with mu held.
func (k *signingKeys) refreshIfDue() {
	fresh := k.keys != nil && time.Since(k.fetchedAt) < signingKeysTTL
	if fresh || k.inFlight != nil || time.Now().Before(k.retryAt) {
		return
	}
	k.inFlight = make(chan struct{})
	go k.refresh()
}

// refresh does one fetch and records the outcome. A failure leaves the held
// keys alone: usable is what stops them being served for too long.
//
// Its context is not any request's, so a caller giving up does not fail the
// fetch for everybody else waiting on it.
func (k *signingKeys) refresh() {
	ctx, cancel := context.WithTimeout(context.Background(), signingKeysTimeout)
	defer cancel()

	startedAt := time.Now()
	keys, err := k.fetch(ctx)
	// The provider does not look at the response's status, so an error page that
	// happens to be JSON comes back as a key set with no keys and no error.
	// Keeping that would refuse every token until the next refresh.
	if set, ok := keys.(*jose.JSONWebKeySet); err == nil && (!ok || len(set.Keys) == 0) {
		err = errors.New("the tenant's key set came back empty")
	}

	k.mu.Lock()
	defer k.mu.Unlock()
	if err != nil {
		k.lastErr = err
		k.retryAt = time.Now().Add(signingKeysRetry)
		if k.keys == nil {
			log.Printf("could not fetch Auth0 signing keys, and none are held: %v", err)
		} else {
			log.Printf("could not refresh Auth0 signing keys, last fetched %s ago: %v",
				time.Since(k.fetchedAt).Round(time.Second), err)
		}
	} else {
		k.keys, k.fetchedAt, k.lastErr = keys, startedAt, nil
	}
	close(k.inFlight)
	k.inFlight = nil
}
