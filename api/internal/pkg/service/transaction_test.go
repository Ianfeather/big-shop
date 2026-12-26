package service

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/go-sql-driver/mysql"
)

func TestRetryConflicts(t *testing.T) {
	deadlock := fmt.Errorf("deleting recipes: %w", &mysql.MySQLError{Number: 1213})
	for name, test := range map[string]struct {
		fails    int
		err      error
		attempts int
		want     error
	}{
		"a deadlock is tried again":         {2, deadlock, 3, nil},
		"a write conflict is tried again":   {1, &mysql.MySQLError{Number: 9007}, 2, nil},
		"one that never clears is reported": {100, deadlock, maxAttempts, deadlock},
		"any other database error is final": {1, &mysql.MySQLError{Number: 1452}, 1, &mysql.MySQLError{Number: 1452}},
		"an error of our own is final":      {1, ErrNotAdmin, 1, ErrNotAdmin},
	} {
		t.Run(name, func(t *testing.T) {
			attempts := 0
			err := retryConflicts(context.Background(), func() error {
				if attempts++; attempts <= test.fails {
					return test.err
				}
				return nil
			})
			if attempts != test.attempts || !errors.Is(err, test.want) {
				t.Errorf("attempts = %d, error = %v; want %d, %v", attempts, err, test.attempts, test.want)
			}
		})
	}

	t.Run("a request that has gone away stops trying", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		attempts := 0
		retryConflicts(ctx, func() error { attempts++; return deadlock })
		if attempts != 1 {
			t.Errorf("attempts = %d, want 1", attempts)
		}
	})
}
