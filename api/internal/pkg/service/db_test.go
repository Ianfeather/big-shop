//go:build dbtest

package service

import (
	"context"
	"database/sql"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

// callerFor resolves a subject the way app.withCaller does.
func callerFor(db *sql.DB, subject string) *common.Caller {
	var caller *common.Caller
	caller = common.NewCaller(subject, "", func() (string, int, error) {
		return ResolveCaller(context.Background(), db, subject)
	}, func() (bool, error) {
		userID, err := caller.UserID()
		if err != nil {
			return false, err
		}
		return IsAdmin(context.Background(), db, userID)
	})
	return caller
}

func seedCaller(db *sql.DB) *common.Caller { return callerFor(db, dbtest.SeedUserID) }

func mustAddRecipe(t *testing.T, db *sql.DB, caller *common.Caller, recipe common.Recipe) int {
	t.Helper()
	id, err := AddRecipe(context.Background(), recipe, caller, db)
	if err != nil {
		t.Fatalf("AddRecipe() error = %v", err)
	}
	return id
}

func count(t *testing.T, db *sql.DB, table, where string, args ...any) int {
	t.Helper()
	return dbtest.Value[int](t, db, "SELECT COUNT(*) FROM "+table+" WHERE "+where, args...)
}

func wantCount(t *testing.T, db *sql.DB, want int, table, where string, args ...any) {
	t.Helper()
	if got := count(t, db, table, where, args...); got != want {
		t.Errorf("%s has %d rows where %s, want %d", table, got, where, want)
	}
}
