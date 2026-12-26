//go:build dbtest

package service

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	"recipes/internal/pkg/dbtest"
)

func TestInviteLifecycle(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	if err := CreateInvite(ctx, db, "token", dbtest.SeedAccountID, "Friend@Example.com ", dbtest.SeedUserID); err != nil {
		t.Fatalf("CreateInvite() error = %v", err)
	}
	wantCount(t, db, 0, "invite", "email LIKE '%@%'")

	invites, err := GetInvites(ctx, db, "friend@example.com")
	if err != nil || len(invites) != 1 || invites[0].Token != "token" || invites[0].AccountHolder != "Local Dev" {
		t.Errorf("GetInvites() = %+v, %v", invites, err)
	}
	invitation, err := GetInvite(ctx, db, "token", "friend@example.com")
	if err != nil || invitation.AccountID != dbtest.SeedAccountID || invitation.AdminID != dbtest.SeedUserID {
		t.Errorf("GetInvite() = %+v, %v", invitation, err)
	}
	if _, err := GetInvite(ctx, db, "token", "someone-else@example.com"); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("somebody else's invite: error = %v, want sql.ErrNoRows", err)
	}

	if err := DeleteInvite(ctx, db, dbtest.SeedAccountID, "friend@example.com"); err != nil {
		t.Fatalf("DeleteInvite() error = %v", err)
	}
	wantCount(t, db, 0, "invite", "TRUE")
}

// A membership that is turned off when the new one cannot be written leaves the
// person with no Account at all.
func TestAnInviteThatCannotBeAcceptedLeavesThePersonWhereTheyWere(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	person := dbtest.AddPerson(t, db, "invitee")
	user, err := GetUser(ctx, db, person.UserID)
	if err != nil {
		t.Fatal(err)
	}

	if err := AcceptInvite(ctx, db, *user, 999999, person.Email); err == nil {
		t.Fatal("joined an account that does not exist")
	}

	if id, err := GetAccountID(ctx, db, person.UserID); err != nil || id != person.AccountID {
		t.Errorf("GetAccountID() = %d, %v; want %d", id, err, person.AccountID)
	}
}

func TestExpiredInvitesAreDeletedNotHidden(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	for _, email := range []string{"old@example.com", "current@example.com"} {
		if err := CreateInvite(ctx, db, email, dbtest.SeedAccountID, email, dbtest.SeedUserID); err != nil {
			t.Fatal(err)
		}
	}
	dbtest.Exec(t, db, "UPDATE invite SET expires = DATE_SUB(NOW(), INTERVAL 1 DAY) WHERE token = 'old@example.com'")

	if invites, err := GetInvites(ctx, db, "old@example.com"); err != nil || len(invites) != 0 {
		t.Errorf("GetInvites() = %v, %v; want none", invites, err)
	}
	wantCount(t, db, 1, "invite", "TRUE")
}

func TestHashExistingInviteEmails(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	// The first two are one person, so hashing them collides on the primary key.
	for _, email := range []string{"a@example.com", "A@Example.com", "b@example.com"} {
		dbtest.Exec(t, db, `INSERT INTO invite (email, account, token, admin_id, expires)
			VALUES (?, 1, ?, ?, DATE_ADD(NOW(), INTERVAL 1 DAY))`, email, email, dbtest.SeedUserID)
	}

	if n, err := HashExistingInviteEmails(ctx, db); err != nil || n != 3 {
		t.Errorf("HashExistingInviteEmails() = %d, %v; want 3", n, err)
	}
	for _, email := range []string{"a@example.com", "b@example.com"} {
		if invites, err := GetInvites(ctx, db, email); err != nil || len(invites) != 1 {
			t.Errorf("GetInvites(%s) = %v, %v; want one", email, invites, err)
		}
	}
	wantCount(t, db, 2, "invite", "TRUE")

	if n, err := HashExistingInviteEmails(ctx, db); err != nil || n != 0 {
		t.Errorf("a second run = %d, %v; want nothing to do", n, err)
	}
}
