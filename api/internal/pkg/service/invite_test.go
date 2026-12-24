package service

import (
	"context"
	"strings"
	"testing"
)

func TestHashEmail(t *testing.T) {
	t.Run("is a 64-character hex digest", func(t *testing.T) {
		t.Setenv("INVITE_EMAIL_PEPPER", "")
		got := HashEmail("bob@example.com")
		if len(got) != 64 {
			t.Fatalf("HashEmail returned %d characters, want 64: %q", len(got), got)
		}
		// The width matters beyond tidiness: looksHashed uses it to tell a
		// backfilled row from a plaintext one, and the column is a varchar(255)
		// component of a primary key.
		if !looksHashed(got) {
			t.Errorf("HashEmail's own output is not recognised by looksHashed: %q", got)
		}
	})

	t.Run("normalises case and surrounding whitespace", func(t *testing.T) {
		t.Setenv("INVITE_EMAIL_PEPPER", "")
		// The primary key is (account, email), so without this the same person
		// could hold two invite rows and reliably match neither.
		want := HashEmail("bob@example.com")
		for _, variant := range []string{"BOB@example.com", "  bob@example.com  ", "Bob@Example.Com"} {
			if got := HashEmail(variant); got != want {
				t.Errorf("HashEmail(%q) = %q, want it to match the normalised form %q", variant, got, want)
			}
		}
	})

	t.Run("different addresses give different digests", func(t *testing.T) {
		t.Setenv("INVITE_EMAIL_PEPPER", "")
		if HashEmail("bob@example.com") == HashEmail("alice@example.com") {
			t.Error("two different addresses hashed to the same digest")
		}
	})

	t.Run("the pepper changes the digest", func(t *testing.T) {
		// This is the whole reason it is an HMAC rather than a plain SHA-256:
		// without a pepper, anyone holding a database dump could confirm that a
		// specific named person had been invited by hashing their address and
		// grepping for it. If this test fails, the pepper is not reaching the
		// digest and that protection is gone - silently, since everything else
		// still works.
		t.Setenv("INVITE_EMAIL_PEPPER", "")
		unpeppered := HashEmail("bob@example.com")

		t.Setenv("INVITE_EMAIL_PEPPER", "a-real-secret")
		peppered := HashEmail("bob@example.com")

		if unpeppered == peppered {
			t.Error("the pepper made no difference to the digest")
		}
	})

	t.Run("is read from the environment per call, so rotation needs no redeploy", func(t *testing.T) {
		t.Setenv("INVITE_EMAIL_PEPPER", "first")
		first := HashEmail("bob@example.com")
		t.Setenv("INVITE_EMAIL_PEPPER", "second")
		if HashEmail("bob@example.com") == first {
			t.Error("the digest did not follow a change to the pepper")
		}
	})

	t.Run("never returns the address", func(t *testing.T) {
		t.Setenv("INVITE_EMAIL_PEPPER", "a-real-secret")
		// Belt and braces, but this is the property the whole change exists for.
		if got := HashEmail("bob@example.com"); strings.Contains(got, "bob") || strings.Contains(got, "@") {
			t.Errorf("digest contains part of the address: %q", got)
		}
	})
}

func TestLooksHashed(t *testing.T) {
	t.Setenv("INVITE_EMAIL_PEPPER", "")

	for _, tc := range []struct {
		in   string
		want bool
	}{
		{HashEmail("bob@example.com"), true},
		// The cases that make the check safe without a marker column: no email
		// address can be 64 hex characters, because every address has an "@".
		{"bob@example.com", false},
		{"", false},
		// Right length, not hex.
		{strings.Repeat("z", 64), false},
		// Hex, wrong length.
		{strings.Repeat("a", 63), false},
		{strings.Repeat("a", 65), false},
	} {
		if got := looksHashed(tc.in); got != tc.want {
			t.Errorf("looksHashed(%q) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

// hashInvites is the riskiest code in the invite change - it rewrites a primary
// key column in place - and this is the seam that lets it be tested without a
// database.
func TestHashInvites(t *testing.T) {
	t.Setenv("INVITE_EMAIL_PEPPER", "a-real-secret")

	t.Run("the sweep still runs when there is nothing to hash", func(t *testing.T) {
		// A previous run could have been interrupted between its updates and
		// its sweep, leaving a plaintext loser behind with no pending rows to
		// bring the sweep back.
		fake := &fakeExecer{}
		attempted, removed, err := hashInvites(context.Background(), fake, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if attempted != 0 {
			t.Errorf("attempted = %d, want 0", attempted)
		}
		// A straggler from an interrupted earlier run is still swept, and is
		// still counted - this is the case where deriving the count from the
		// batch size produced a negative number.
		if removed != 1 {
			t.Errorf("removed = %d, want the fake sweep's 1", removed)
		}
		if len(fake.queries) != 1 || !strings.Contains(fake.queries[0], "DELETE FROM invite") {
			t.Fatalf("expected just the sweep, got %v", fake.queries)
		}
	})

	t.Run("a failing update stops rather than sweeping", func(t *testing.T) {
		// The sweep deletes every row that is still plaintext, so running it
		// after a failed update would delete the very rows that failed to hash.
		fake := &fakeExecer{failOn: "UPDATE IGNORE invite"}
		_, _, err := hashInvites(context.Background(), fake,
			[]plaintextInvite{{account: 1, email: "bob@example.com"}})
		if err == nil {
			t.Fatal("expected an error")
		}
		for _, q := range fake.queries {
			if strings.Contains(q, "DELETE FROM invite") {
				t.Fatal("the sweep ran after an update failed, which would delete unhashed rows")
			}
		}
	})
}
