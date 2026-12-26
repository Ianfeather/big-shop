package service

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"testing"

	"recipes/internal/pkg/common"
)

var errConnectionLost = errors.New("connection lost")

// brokenReads is a database whose every query returns one row, all strings, and
// then loses the connection.
type brokenReads struct{ columns int }

func (b brokenReads) Connect(context.Context) (driver.Conn, error) { return b, nil }
func (b brokenReads) Driver() driver.Driver                        { return nil }
func (b brokenReads) Prepare(string) (driver.Stmt, error)          { return nil, errors.New("not used") }
func (b brokenReads) Begin() (driver.Tx, error)                    { return nil, errors.New("not used") }
func (b brokenReads) Close() error                                 { return nil }

func (b brokenReads) QueryContext(context.Context, string, []driver.NamedValue) (driver.Rows, error) {
	return &brokenRows{columns: b.columns}, nil
}

type brokenRows struct {
	columns int
	read    bool
}

func (r *brokenRows) Columns() []string { return make([]string, r.columns) }
func (r *brokenRows) Close() error      { return nil }
func (r *brokenRows) Next(dest []driver.Value) error {
	if r.read {
		return errConnectionLost
	}
	r.read = true
	for i := range dest {
		dest[i] = "x"
	}
	return nil
}

func TestAReadCutShortIsAnErrorNotAShortAnswer(t *testing.T) {
	ctx := context.Background()
	open := func(columns int) *sql.DB {
		db := sql.OpenDB(brokenReads{columns})
		t.Cleanup(func() { db.Close() })
		return db
	}

	if got, err := getIngredientsByRecipeID(ctx, 1, open(4)); !errors.Is(err, errConnectionLost) {
		t.Errorf("getIngredientsByRecipeID() = %v, %v", got, err)
	}

	caller := common.NewCaller("someone", "", func() (string, int, error) { return "someone", 1, nil }, nil)
	if got, err := GetAccount(ctx, open(2), caller); !errors.Is(err, errConnectionLost) {
		t.Errorf("GetAccount() = %v, %v", got, err)
	}
}
