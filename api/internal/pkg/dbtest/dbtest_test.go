//go:build dbtest

package dbtest

import (
	"errors"
	"testing"

	"github.com/go-sql-driver/mysql"
)

func wantMySQLError(t *testing.T, err error, number uint16) {
	t.Helper()
	var mysqlErr *mysql.MySQLError
	if !errors.As(err, &mysqlErr) || mysqlErr.Number != number {
		t.Errorf("error = %v, want MySQL error %d", err, number)
	}
}

func TestEachDatabaseIsSeparate(t *testing.T) {
	first, second := New(t), New(t)
	before := Value[int](t, second, "SELECT COUNT(*) FROM recipe")

	Exec(t, first, "INSERT INTO recipe (name, slug, account_id) VALUES ('Soup', 'soup', ?)", SeedAccountID)

	if got := Value[int](t, first, "SELECT COUNT(*) FROM recipe"); got != before+1 {
		t.Errorf("the database written to has %d recipes, want %d", got, before+1)
	}
	if got := Value[int](t, second, "SELECT COUNT(*) FROM recipe"); got != before {
		t.Errorf("the other database has %d recipes, want %d", got, before)
	}
}

// The copy turns foreign keys off for its own session, and a schema that lost
// them would pass every cascade-order test.
func TestTheCopyEnforcesForeignKeys(t *testing.T) {
	db := New(t)

	_, err := db.Exec("INSERT INTO recipe (name, slug, account_id) VALUES ('Soup', 'soup', 999999)")
	wantMySQLError(t, err, 1452)
}

// Four privileges on one schema, as in production (docs/api-database-user.md).
func TestTheConnectionHasOnlyTheAPIsPrivileges(t *testing.T) {
	db := New(t)

	_, err := db.Exec("CREATE TABLE nope (id int)")
	wantMySQLError(t, err, 1142)
	_, err = db.Exec("SELECT 1 FROM mysql.user")
	wantMySQLError(t, err, 1142)
}
