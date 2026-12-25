package service

import (
	"errors"
	"testing"
	"time"
)

// The refusal policy, exhaustively.
//
// checkLink is held apart from CompleteLink precisely so these can be reached
// without a database: every branch of it is a security property, and *sql.Row
// has no exported constructor, so the alternative is a live MySQL for what is
// really a table of conditions. Same seam as otherMembersQuery and hashInvites.
func TestCheckLink(t *testing.T) {
	const (
		source = "apple|000123.abc"
		target = "google-oauth2|54321"
		nonce  = "a-32-byte-random-value-from-the-browser"
	)
	now := time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC)
	live := pendingLink{grantedSubject: source, nonceHash: hashNonce(nonce), expires: now.Add(5 * time.Minute)}

	t.Run("the ordinary case passes", func(t *testing.T) {
		if err := checkLink(live, target, nonce, now); err != nil {
			t.Fatalf("checkLink() = %v, want nil", err)
		}
	})

	// Spec, Phase 1: "an expired token is refused". The purge is housekeeping
	// and may not have run; this is the check that actually decides.
	t.Run("an expired token is refused", func(t *testing.T) {
		expired := live
		expired.expires = now.Add(-1 * time.Second)
		if err := checkLink(expired, target, nonce, now); !errors.Is(err, ErrLinkExpired) {
			t.Fatalf("checkLink() = %v, want ErrLinkExpired", err)
		}
	})

	// The boundary, in the direction that matters: a token whose expiry is
	// exactly now is spent, not live. `now.Before(expires)` rather than
	// `!now.After(expires)`, and the difference is a whole second of a grant.
	t.Run("a token expiring exactly now is refused", func(t *testing.T) {
		boundary := live
		boundary.expires = now
		if err := checkLink(boundary, target, nonce, now); !errors.Is(err, ErrLinkExpired) {
			t.Fatalf("checkLink() at the boundary = %v, want ErrLinkExpired", err)
		}
	})

	// Spec, Phase 1: "a missing or wrong nonce is refused". This is the check
	// that makes the grant non-transferable - without it, an attacker starts a
	// link as themselves and sends the return URL to their victim, who signs in
	// perfectly normally and finishes holding the attacker's token.
	t.Run("a wrong nonce is refused", func(t *testing.T) {
		if err := checkLink(live, target, "some-other-browsers-nonce", now); !errors.Is(err, ErrLinkNonceMismatch) {
			t.Fatalf("checkLink() = %v, want ErrLinkNonceMismatch", err)
		}
	})

	t.Run("a missing nonce is refused", func(t *testing.T) {
		if err := checkLink(live, target, "", now); !errors.Is(err, ErrLinkNonceMismatch) {
			t.Fatalf("checkLink() = %v, want ErrLinkNonceMismatch", err)
		}
	})

	// Spec, "Accepted weaknesses": they must remember which provider they used
	// originally, and we cannot tell them - answering would turn this into an
	// account-enumeration oracle. So guessing is the intended behaviour, and a
	// wrong guess has to explain itself rather than silently do nothing.
	t.Run("signing back in with the same provider is refused and named", func(t *testing.T) {
		if err := checkLink(live, source, nonce, now); !errors.Is(err, ErrLinkSameIdentity) {
			t.Fatalf("checkLink() = %v, want ErrLinkSameIdentity", err)
		}
	})

	// The order is load-bearing: a caller holding a token but not its nonce
	// must learn nothing about whose token it is. If the same-identity check
	// ran first, presenting a stolen token would report "that is the sign-in
	// you are already using" - which is an answer to "is this token mine?".
	t.Run("the nonce is checked before anything about the identities", func(t *testing.T) {
		err := checkLink(live, source, "wrong", now)
		if !errors.Is(err, ErrLinkNonceMismatch) {
			t.Fatalf("checkLink() = %v, want ErrLinkNonceMismatch to win over ErrLinkSameIdentity", err)
		}
	})

	// And expiry before the nonce, so a dead token cannot be used to probe
	// nonces at leisure.
	t.Run("expiry is checked before the nonce", func(t *testing.T) {
		dead := live
		dead.expires = now.Add(-time.Hour)
		err := checkLink(dead, target, "wrong", now)
		if !errors.Is(err, ErrLinkExpired) {
			t.Fatalf("checkLink() = %v, want ErrLinkExpired to win over ErrLinkNonceMismatch", err)
		}
	})
}

// The nonce is stored as a digest, and the digest is not the nonce.
//
// Worth a test rather than a glance: the whole value of hashing it is that a
// database dump does not hand somebody the thing that makes a token usable.
func TestHashNonce(t *testing.T) {
	const nonce = "a-32-byte-random-value-from-the-browser"

	digest := hashNonce(nonce)
	if digest == nonce {
		t.Fatal("the nonce is stored as itself")
	}
	if len(digest) != 64 {
		t.Errorf("hashNonce() = %d characters, want 64 (hex sha-256)", len(digest))
	}
	if hashNonce(nonce) != digest {
		t.Error("hashNonce() is not deterministic, so no stored nonce could ever match")
	}
	if hashNonce(nonce+"!") == digest {
		t.Error("hashNonce() collides on a one-character difference")
	}
}

// The provider name is what the confirmation screen and the notification email
// say out loud, so a wrong one is worse than none: the job of both is to be
// believable.
func TestProviderName(t *testing.T) {
	cases := map[string]string{
		"google-oauth2|10769150350006150715113082367": "Google",
		"apple|000123.abcdef.0123":                    "Apple",
		"windowslive|4b8a9c":                          "Microsoft",
		"auth0|61e0d2f5":                              "email and password",
		// Unrecognised, and deliberately empty rather than a guess. Falling
		// back to the raw prefix would put a connection name nobody chose into
		// a sentence somebody is making a security decision about.
		"saml-corporate|abc": "",
		// No separator at all: not an Auth0 subject shape, so nothing to say.
		"nonsense": "",
		"":         "",
	}
	for subject, want := range cases {
		if got := ProviderName(subject); got != want {
			t.Errorf("ProviderName(%q) = %q, want %q", subject, got, want)
		}
	}
}
