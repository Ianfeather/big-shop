package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math/rand/v2"
	"time"

	"github.com/go-sql-driver/mysql"
)

// maxAttempts is how often a write that lost to another request is tried.
const maxAttempts = 6

// inTx runs work in a transaction and commits it. If the database gives the
// transaction up so that another can finish, work runs again in a new one, so it
// must do nothing but use tx and set variables it would set again.
//
// Deadlocks are ordinary here. In TiDB, writing a row locks every row its foreign
// keys point at, so two Accounts saving Recipes that both use "gram" and "onion"
// can each hold what the other wants.
func inTx(ctx context.Context, db *sql.DB, work func(tx *sql.Tx) error) error {
	return retryConflicts(ctx, func() error {
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return fmt.Errorf("starting transaction: %w", err)
		}
		defer tx.Rollback()

		if err := work(tx); err != nil {
			return err
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("committing: %w", err)
		}
		return nil
	})
}

// retryConflicts runs write again while it fails only because another request got
// there first. Write is one statement outside a transaction, or a whole
// transaction: never a statement inside one, which a deadlock has already ended.
func retryConflicts(ctx context.Context, write func() error) error {
	wait := 10 * time.Millisecond
	for attempt := 1; ; attempt++ {
		err := write()
		if err == nil || attempt == maxAttempts || !isConflict(err) {
			return err
		}
		// A random part, so that two that collided don't do so again in step.
		select {
		case <-ctx.Done():
			return err
		case <-time.After(wait + rand.N(wait)):
		}
		wait *= 2
	}
}

// isConflict reports whether the database undid a write in favour of another and
// it is safe to repeat. A lock wait timeout is not here: it has already taken
// most of a minute.
func isConflict(err error) bool {
	if errors.Is(err, errCatalogMoved) {
		return true
	}
	var refused *mysql.MySQLError
	if !errors.As(err, &refused) {
		return false
	}
	switch refused.Number {
	case 1213, // deadlock
		9007: // TiDB's write conflict
		return true
	}
	return false
}
