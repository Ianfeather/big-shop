//go:build dbtest

package service

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

func TestLinkOrCreateIdentity(t *testing.T) {
	ctx := context.Background()
	const google, apple = "google-oauth2|1", "apple|1"

	// signIn fails the test unless the login ends with a reachable Account.
	signIn := func(t *testing.T, db *sql.DB, subject, email string) (userID string, accountID int, created bool) {
		t.Helper()
		userID, created, err := LinkOrCreateIdentity(ctx, db, subject, email, "Name", "Europe/Paris")
		if err != nil {
			t.Fatalf("LinkOrCreateIdentity(%s) error = %v", subject, err)
		}
		resolved, accountID, err := ResolveCaller(ctx, db, subject)
		if err != nil || resolved != userID {
			t.Fatalf("ResolveCaller(%s) = %q, %v; want %q", subject, resolved, err, userID)
		}
		return userID, accountID, created
	}

	t.Run("a new person, then the same one again", func(t *testing.T) {
		db := dbtest.New(t)
		userID, accountID, created := signIn(t, db, google, "a@example.com")
		if !created || userID != google {
			t.Errorf("first login: userID = %q, created = %v", userID, created)
		}

		again, sameAccount, created := signIn(t, db, google, "changed@example.com")
		if created || again != userID || sameAccount != accountID {
			t.Errorf("second login: %q in account %d, created = %v", again, sameAccount, created)
		}
		// Invites are matched on it, so a login must not be able to move it.
		wantCount(t, db, 1, "user", "id = ? AND email = 'a@example.com'", google)
	})

	t.Run("a second provider with the same address", func(t *testing.T) {
		db := dbtest.New(t)
		// Different capitals on each side, because the column compares bytes.
		_, accountID, _ := signIn(t, db, google, "a@Example.com")

		userID, sameAccount, created := signIn(t, db, apple, "A@example.com")
		if created || userID != google || sameAccount != accountID {
			t.Errorf("%q in account %d, created = %v; want %q in %d", userID, sameAccount, created, google, accountID)
		}
		subjects, err := SubjectsFor(ctx, db, google)
		slices.Sort(subjects)
		if err != nil || !slices.Equal(subjects, []string{apple, google}) {
			t.Errorf("SubjectsFor() = %v, %v", subjects, err)
		}
	})

	t.Run("a second provider with another address", func(t *testing.T) {
		db := dbtest.New(t)
		_, accountID, _ := signIn(t, db, google, "a@example.com")

		_, otherAccount, created := signIn(t, db, apple, "b@example.com")
		if !created || otherAccount == accountID {
			t.Errorf("account %d, created = %v; want a new person in an account of their own", otherAccount, created)
		}
	})

	t.Run("a user older than the identity table", func(t *testing.T) {
		db := dbtest.New(t)
		person := dbtest.AddPerson(t, db, "auth0|old")
		dbtest.Exec(t, db, "DELETE FROM user_identity WHERE user_id = ?", person.UserID)

		userID, accountID, created := signIn(t, db, person.UserID, "elsewhere@example.com")
		if created || userID != person.UserID || accountID != person.AccountID {
			t.Errorf("%q in account %d, created = %v", userID, accountID, created)
		}
	})

	t.Run("a user with no membership is given an account", func(t *testing.T) {
		db := dbtest.New(t)
		person := dbtest.AddPerson(t, db, "auth0|stranded")
		dbtest.Exec(t, db, "DELETE FROM account_user WHERE user_id = ?", person.UserID)

		signIn(t, db, person.UserID, person.Email)
	})

	// Between the deletion sequence's soft gate and its cascade.
	t.Run("a gated user is not given another account", func(t *testing.T) {
		db := dbtest.New(t)
		person := dbtest.AddPerson(t, db, "auth0|leaving")
		if err := DisableUserAccount(ctx, db, person.UserID, person.AccountID); err != nil {
			t.Fatal(err)
		}

		if _, _, err := LinkOrCreateIdentity(ctx, db, person.UserID, person.Email, "Name", nil); err != nil {
			t.Fatalf("LinkOrCreateIdentity() error = %v", err)
		}
		wantCount(t, db, 1, "account_user", "user_id = ?", person.UserID)
	})
}

// Three answers a handler has to tell apart.
func TestResolveCaller(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	person := dbtest.AddPerson(t, db, "person")

	if userID, accountID, err := ResolveCaller(ctx, db, person.UserID); err != nil || userID != person.UserID || accountID != person.AccountID {
		t.Errorf("a member: %q, %d, %v", userID, accountID, err)
	}
	if _, _, err := ResolveCaller(ctx, db, "nobody"); !errors.Is(err, ErrUnknownSubject) {
		t.Errorf("a stranger: error = %v, want ErrUnknownSubject", err)
	}

	// The gate closes one membership, not every one they hold.
	other := dbtest.AddPerson(t, db, "other")
	dbtest.Exec(t, db, "INSERT INTO account_user (user_id, account_id, enabled) VALUES (?, ?, TRUE)", person.UserID, other.AccountID)
	if err := DisableUserAccount(ctx, db, person.UserID, person.AccountID); err != nil {
		t.Fatal(err)
	}
	if _, accountID, err := ResolveCaller(ctx, db, person.UserID); err != nil || accountID != other.AccountID {
		t.Errorf("with one of two memberships disabled: %d, %v; want %d", accountID, err, other.AccountID)
	}
	dbtest.Exec(t, db, "DELETE FROM account_user WHERE user_id = ? AND account_id = ?", person.UserID, other.AccountID)
	if userID, _, err := ResolveCaller(ctx, db, person.UserID); userID != person.UserID || !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("somebody with no reachable account: %q, %v; want them and sql.ErrNoRows", userID, err)
	}

	if err := DisableUserAccountRestore(ctx, db, person.UserID, person.AccountID); err != nil {
		t.Fatal(err)
	}
	if _, accountID, err := ResolveCaller(ctx, db, person.UserID); err != nil || accountID != person.AccountID {
		t.Errorf("after restoring it: %d, %v", accountID, err)
	}
}

// AddUser's "was it new" comes from the affected-row count for an upsert, and
// decides who is sent a welcome email.
func TestAddUserReportsOnlyTheFirstLogin(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	user := common.User{ID: "auth0|new", Name: "New", Email: "new@example.com", Timezone: "Asia/Tokyo"}

	for i, want := range []bool{true, false, false} {
		created, err := AddUser(ctx, db, user)
		if err != nil || created != want {
			t.Errorf("login %d: created = %v, %v; want %v", i+1, created, err, want)
		}
		if i == 0 {
			wantCount(t, db, 1, "user", "id = 'auth0|new' AND name = 'New' AND email = 'new@example.com'")
		}
		user.Name, user.Email, user.Timezone = "Renamed", "renamed@example.com", "Europe/London"
	}
	wantCount(t, db, 1, "user", "id = 'auth0|new' AND name = 'Renamed' AND email = 'renamed@example.com' AND timezone = 'Asia/Tokyo'")
}

func TestGetUser(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	person := dbtest.AddPerson(t, db, "person")

	user, err := GetUser(ctx, db, person.UserID)
	if err != nil {
		t.Fatalf("GetUser() error = %v", err)
	}
	if user.Consent != nil {
		t.Errorf("consent = %+v before anybody asked, want nil", user.Consent)
	}
	if user.AccountID == nil || *user.AccountID != person.AccountID || user.AnalyticsID == nil {
		t.Errorf("accountID = %v, analyticsID = %v", user.AccountID, user.AnalyticsID)
	}

	// Two decisions inside one second, which is created_at's resolution. This
	// read is also the one that needs parseTime: without it every GET /user is a
	// 500 from the first consent decision on.
	for _, analytics := range []bool{true, false} {
		if err := RecordConsent(ctx, db, person.UserID, analytics, "7", ConsentSourceBanner); err != nil {
			t.Fatal(err)
		}
	}
	if err := SetShowPantryStaples(ctx, db, person.UserID, true); err != nil {
		t.Fatal(err)
	}
	if err := SetOnboarded(ctx, db, person.UserID); err != nil {
		t.Fatal(err)
	}

	if user, err = GetUser(ctx, db, person.UserID); err != nil {
		t.Fatalf("GetUser() error = %v", err)
	}
	if user.Consent == nil || user.Consent.Analytics || user.Consent.PolicyVersion != "7" {
		t.Errorf("consent = %+v, want the later decision", user.Consent)
	}
	// Changing your mind adds a decision. The earlier one is the proof of consent.
	wantCount(t, db, 2, "consent_event", "user_id = ?", person.UserID)
	if !*user.ShowPantryStaples || !user.Onboarded {
		t.Errorf("showPantryStaples = %v, onboarded = %v", *user.ShowPantryStaples, user.Onboarded)
	}

	if _, err := GetUser(ctx, db, "nobody"); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("a user who does not exist: error = %v, want sql.ErrNoRows", err)
	}
}
