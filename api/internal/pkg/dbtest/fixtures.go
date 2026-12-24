package dbtest

import (
	"database/sql"
	"testing"
)

// The person docker/mysql-seed/dev-seed.sql creates. An admin, and a member of
// Account 1, which owns the seeded Recipes.
const (
	SeedUserID    = "local-dev-user"
	SeedAccountID = 1
)

// Person is a User who can sign in and reach an Account.
type Person struct {
	// UserID is also the Auth0 subject they sign in with.
	UserID    string
	Email     string
	AccountID int
}

// AddPerson creates a User in a new Account of their own, holding nothing.
//
// Plain SQL rather than service.LinkOrCreateIdentity, because service's own
// tests use this package and could not if it imported service.
func AddPerson(t testing.TB, db *sql.DB, userID string) Person {
	t.Helper()
	person := Person{UserID: userID, Email: userID + "@example.com"}

	person.AccountID = Insert(t, db, "INSERT INTO account (id) VALUES (NULL)")
	Exec(t, db, "INSERT INTO user (id, name, email) VALUES (?, ?, ?)", userID, userID, person.Email)
	Exec(t, db, "INSERT INTO user_identity (subject, user_id) VALUES (?, ?)", userID, userID)
	Exec(t, db, "INSERT INTO account_user (user_id, account_id) VALUES (?, ?)", userID, person.AccountID)
	return person
}

// Exec runs a statement, failing the test if it does not work.
func Exec(t testing.TB, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.Exec(query, args...); err != nil {
		t.Fatalf("%v\n%s", err, query)
	}
}

// Insert runs an INSERT and returns the id the database gave the new row.
func Insert(t testing.TB, db *sql.DB, query string, args ...any) int {
	t.Helper()
	result, err := db.Exec(query, args...)
	if err != nil {
		t.Fatalf("%v\n%s", err, query)
	}
	id, err := result.LastInsertId()
	if err != nil {
		t.Fatalf("%v\n%s", err, query)
	}
	return int(id)
}

// Value reads the single value a query returns, such as a COUNT(*).
func Value[T any](t testing.TB, db *sql.DB, query string, args ...any) T {
	t.Helper()
	var value T
	if err := db.QueryRow(query, args...).Scan(&value); err != nil {
		t.Fatalf("%v\n%s", err, query)
	}
	return value
}
