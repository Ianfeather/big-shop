//go:build dbtest

package lifecycle

import (
	"context"
	"testing"
	"time"

	"recipes/internal/pkg/dbtest"
)

func TestLoadCandidates(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	dbtest.Exec(t, db, "DELETE FROM email_send")
	dbtest.Exec(t, db, "UPDATE user SET created_at = '2020-01-01'")
	launched := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	dbtest.Exec(t, db, "UPDATE email_launch SET launched_at = ?", launched)

	signUp := func(id string, at time.Time) {
		dbtest.AddPerson(t, db, id)
		dbtest.Exec(t, db, "UPDATE user SET created_at = ?, timezone = 'Asia/Tokyo' WHERE id = ?", at, id)
	}
	signUp("before", launched.Add(-time.Second))
	signUp("fresh", launched)
	signUp("midway", launched.AddDate(0, 0, 1))
	signUp("no-address", launched)
	dbtest.Exec(t, db, "UPDATE user SET email = NULL WHERE id = 'no-address'")
	latest := launched.AddDate(0, 0, 5)
	for kind, at := range map[Kind]time.Time{KindWelcome: latest.AddDate(0, 0, -4), KindTips: latest} {
		if err := RecordSend(ctx, db, "midway", kind, at); err != nil {
			t.Fatalf("RecordSend() error = %v", err)
		}
	}

	candidates, err := loadCandidates(ctx, db)
	if err != nil {
		t.Fatalf("loadCandidates() error = %v", err)
	}
	if len(candidates) != 2 || candidates[0].UserID != "fresh" || candidates[1].UserID != "midway" {
		t.Fatalf("candidates = %+v, want fresh and midway, once each", candidates)
	}
	if fresh := candidates[0]; len(fresh.Sent) != 0 || !fresh.CreatedAt.Equal(launched) || fresh.Timezone != "Asia/Tokyo" {
		t.Errorf("fresh = %+v", fresh)
	}
	if midway := candidates[1]; !midway.Sent[KindWelcome] || !midway.Sent[KindTips] || !midway.LastSentAt.Equal(latest) {
		t.Errorf("midway = %+v", midway)
	}

	// No launch row, no emails.
	dbtest.Exec(t, db, "DELETE FROM email_launch")
	if candidates, err := loadCandidates(ctx, db); err != nil || len(candidates) != 0 {
		t.Errorf("before launch: %v, %v; want nobody", candidates, err)
	}
}

// The primary key is what stops the inline welcome and the ticker both sending.
func TestOnlyOneCallerClaimsASend(t *testing.T) {
	db, ctx := dbtest.New(t), context.Background()
	claim := func() bool {
		t.Helper()
		claimed, err := ClaimSend(ctx, db, "someone", KindWelcome, time.Now())
		if err != nil {
			t.Fatalf("ClaimSend() error = %v", err)
		}
		return claimed
	}

	if !claim() {
		t.Error("the first claim was refused")
	}
	if claim() {
		t.Error("a second claim was granted")
	}
	if err := RecordSend(ctx, db, "someone", KindWelcome, time.Now()); err == nil {
		t.Error("RecordSend() recorded a send somebody else had claimed")
	}

	if err := ReleaseSend(ctx, db, "someone", KindWelcome); err != nil {
		t.Fatalf("ReleaseSend() error = %v", err)
	}
	if !claim() {
		t.Error("a released claim could not be taken again")
	}
}
