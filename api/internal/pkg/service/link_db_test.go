//go:build dbtest

package service

import (
	"context"
	"errors"
	"testing"

	"recipes/internal/pkg/dbtest"
)

func TestCompleteLink(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	original, empty := dbtest.AddPerson(t, db, "google-oauth2|1"), dbtest.AddPerson(t, db, "apple|1")
	mustAddRecipe(t, db, callerFor(db, original.UserID), stew())

	if err := CreateInvite(ctx, db, "to-empty", original.AccountID, empty.Email, original.UserID); err != nil {
		t.Fatal(err)
	}

	token, err := StartLink(ctx, db, empty.UserID, "nonce")
	if err != nil {
		t.Fatalf("StartLink() error = %v", err)
	}

	// Finished in a browser that did not start it. The refusal has to roll back,
	// or the person who did start it is left with a dead token.
	if _, err := CompleteLink(ctx, db, original.UserID, token, "other"); !errors.Is(err, ErrLinkNonceMismatch) {
		t.Errorf("wrong nonce: error = %v, want ErrLinkNonceMismatch", err)
	}
	outcome, err := CompleteLink(ctx, db, original.UserID, token, "nonce")
	if err != nil {
		t.Fatalf("CompleteLink() error = %v", err)
	}
	if outcome.Provider != "Apple" || outcome.Email != original.Email {
		t.Errorf("outcome = %+v", outcome)
	}

	userID, accountID, err := ResolveCaller(ctx, db, empty.UserID)
	if err != nil || userID != original.UserID || accountID != original.AccountID {
		t.Errorf("the linked sign-in reaches %q, account %d, %v; want %q, %d",
			userID, accountID, err, original.UserID, original.AccountID)
	}
	wantCount(t, db, 0, "account", "id = ?", empty.AccountID)
	wantCount(t, db, 0, "user", "id = ?", empty.UserID)
	wantCount(t, db, 0, "invite", "token = 'to-empty'")

	if _, err := CompleteLink(ctx, db, original.UserID, token, "nonce"); !errors.Is(err, ErrLinkUnknown) {
		t.Errorf("redeeming it twice: error = %v, want ErrLinkUnknown", err)
	}
}

func TestCompleteLinkKeepsASharedAccount(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	original, second := dbtest.AddPerson(t, db, "google-oauth2|1"), dbtest.AddPerson(t, db, "apple|1")
	dbtest.Exec(t, db, "INSERT INTO account_user (user_id, account_id, enabled) VALUES (?, ?, TRUE)", dbtest.SeedUserID, second.AccountID)
	token, err := StartLink(ctx, db, second.UserID, "nonce")
	if err != nil {
		t.Fatalf("StartLink() error = %v", err)
	}

	if _, err := CompleteLink(ctx, db, original.UserID, token, "nonce"); err != nil {
		t.Fatalf("CompleteLink() error = %v", err)
	}

	wantCount(t, db, 1, "account", "id = ?", second.AccountID)
	wantCount(t, db, 1, "account_user", "account_id = ?", second.AccountID)
}

func TestCompleteLinkRefusesToAbandonRecipes(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	original, second := dbtest.AddPerson(t, db, "google-oauth2|1"), dbtest.AddPerson(t, db, "apple|1")
	id := mustAddRecipe(t, db, callerFor(db, second.UserID), stew())
	token, err := StartLink(ctx, db, second.UserID, "nonce")
	if err != nil {
		t.Fatalf("StartLink() error = %v", err)
	}

	if _, err := CompleteLink(ctx, db, original.UserID, token, "nonce"); !errors.Is(err, ErrLinkSourceHasRecipes) {
		t.Errorf("error = %v, want ErrLinkSourceHasRecipes", err)
	}

	wantCount(t, db, 1, "recipe", "id = ?", id)
	if userID, _, err := ResolveCaller(ctx, db, second.UserID); err != nil || userID != second.UserID {
		t.Errorf("the refused sign-in reaches %q, %v; want itself", userID, err)
	}
	wantCount(t, db, 1, "pending_link", "token = ?", token)
}

// "It expired, start again" is advice and "never heard of it" is not, and the
// two turn into each other if completing a link ever purges the table first.
func TestAnExpiredLinkSaysSo(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	original, second := dbtest.AddPerson(t, db, "google-oauth2|1"), dbtest.AddPerson(t, db, "apple|1")
	token, err := StartLink(ctx, db, second.UserID, "nonce")
	if err != nil {
		t.Fatalf("StartLink() error = %v", err)
	}
	dbtest.Exec(t, db, "UPDATE pending_link SET expires = DATE_SUB(NOW(), INTERVAL 1 DAY)")

	if _, err := CompleteLink(ctx, db, original.UserID, token, "nonce"); !errors.Is(err, ErrLinkExpired) {
		t.Errorf("error = %v, want ErrLinkExpired", err)
	}
}
