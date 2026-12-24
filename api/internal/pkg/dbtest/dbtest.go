// Package dbtest gives a Go test a real TiDB database of its own: the schema
// migrations/*.sql builds, holding docker/mysql-seed/dev-seed.sql's rows.
//
// Run the tests that use it with scripts/test-db.sh, which starts the server.
// They sit behind the `dbtest` build tag so that a plain `go test ./...` still
// needs no Docker. This package carries no tag itself, so it is always compiled
// and vetted.
//
// # Every test gets its own database
//
// New hands out a copy of the server's freshly migrated `bigshop` database.
// Nothing has to be cleaned up by hand, no test can see another's rows, and
// packages can run in parallel, which is what `go test ./...` does with them.
//
// A copy takes a third of a second, nearly all of it TiDB creating tables, and
// is most of what these tests cost. So a few are made ahead, side by side, while
// the tests run. None is dropped: scripts/test-db.sh throws the server away.
//
// Wrapping each test in a transaction that is rolled back would be cheaper, and
// does not work here: the functions under test open and commit transactions of
// their own.
//
// # It connects the way production does
//
// The DSN comes from dbconfig.DSN and the account is `bigshop_api`, holding the
// grants docker/mysql-init/02-api-user.sql gives it. So a query that needs a
// fifth privilege, or depends on parseTime, fails here.
//
// The server is TiDB at production's version, but one node of it with storage in
// memory: it answers for what a statement does, not for deadlocks under load.
package dbtest

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"strings"
	"sync"
	"testing"

	"recipes/internal/pkg/dbconfig"

	"github.com/go-sql-driver/mysql"
)

// AddrEnv names the server to use, as host:port. scripts/test-db.sh sets it.
const AddrEnv = "TEST_DB_ADDR"

// template is the database every test's own is copied from. It is never written
// to.
const template = "bigshop"

// The accounts docker/test-db-setup.sh creates.
// The root one makes and drops databases, and is never handed to a test.
const (
	rootUser, rootPassword = "root", "root"
	apiUser, apiPassword   = "bigshop_api", "bigshop_api"
)

// New returns a connection to a database only this test can see.
//
// It fails the test, rather than skipping it, when there is no server: a skip
// reads as a pass, and a CI job that lost its database would stay green.
//
// Uses t.Setenv, so a test calling it cannot also call t.Parallel.
func New(t testing.TB) *sql.DB {
	t.Helper()

	addr := os.Getenv(AddrEnv)
	if addr == "" {
		t.Fatalf("%s is not set: run these tests with scripts/test-db.sh", AddrEnv)
	}
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		t.Fatalf("%s: %v", AddrEnv, err)
	}

	name, err := nextDatabase(addr)
	if err != nil {
		t.Fatalf("making a test database: %v", err)
	}

	t.Setenv("TIDB_HOST", host)
	t.Setenv("TIDB_PORT", port)
	t.Setenv("TIDB_USER", apiUser)
	t.Setenv("TIDB_PASSWORD", apiPassword)
	t.Setenv("TIDB_DB", name)
	t.Setenv("TIDB_TLS", "")
	dsn, err := dbconfig.DSN()
	if err != nil {
		t.Fatalf("building the DSN: %v", err)
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatalf("opening %s: %v", name, err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

// databasesAhead is how many copies are being made, or waiting for a test, at
// once. TiDB gains little past four, and the tests want the processor too.
const databasesAhead = 4

type database struct {
	name string
	err  error
}

var (
	databasesOnce sync.Once
	databases     = make(chan database)
)

// nextDatabase returns the name of a copy of template that no other test has.
// The first call starts making them; they stop with the test binary.
func nextDatabase(addr string) (string, error) {
	databasesOnce.Do(func() {
		for range databasesAhead {
			go func() {
				for {
					name, err := createDatabase(addr)
					databases <- database{name, err}
				}
			}()
		}
	})
	next := <-databases
	return next.name, next.err
}

// createDatabase copies template into a new database and returns its name.
func createDatabase(addr string) (string, error) {
	ctx := context.Background()

	root, err := rootConnection(addr)
	if err != nil {
		return "", fmt.Errorf("connecting to the test database server: %w", err)
	}
	source, err := readTemplate(root)
	if err != nil {
		return "", fmt.Errorf("reading the %s schema: %w", template, err)
	}

	suffix := make([]byte, 6)
	if _, err := rand.Read(suffix); err != nil {
		return "", err
	}
	name := "bigshop_test_" + hex.EncodeToString(suffix)

	statements := []string{
		"CREATE DATABASE " + name,
		"USE " + name,
		// Off for the copy alone, so tables can be created and filled in any
		// order. The constraints themselves are copied, and the test's own
		// connections enforce them.
		"SET SESSION foreign_key_checks = 0",
	}
	for _, table := range source.tables {
		statements = append(statements, table.create,
			fmt.Sprintf("INSERT INTO `%s` SELECT * FROM `%s`.`%s`", table.name, template, table.name))
	}
	for _, view := range source.views {
		statements = append(statements, view.create)
	}
	for _, grant := range source.grants {
		statements = append(statements, strings.ReplaceAll(grant, "`"+template+"`.", "`"+name+"`."))
	}
	statements = append(statements, "SET SESSION foreign_key_checks = 1", "USE "+template)

	// One connection throughout, because USE and foreign_key_checks belong to
	// the session.
	conn, err := root.Conn(ctx)
	if err != nil {
		return "", fmt.Errorf("connecting to the test database server: %w", err)
	}
	defer conn.Close()
	for _, statement := range statements {
		if _, err := conn.ExecContext(ctx, statement); err != nil {
			return "", fmt.Errorf("copying %s: %w\n%s", template, err, statement)
		}
	}
	return name, nil
}

type object struct{ name, create string }

// schema is what createDatabase needs to know about the template.
type schema struct {
	tables, views []object
	grants        []string
}

// Both are read once per test binary. Every test in one shares a server, and
// the template does not change while they run.
var (
	rootOnce sync.Once
	rootDB   *sql.DB
	rootErr  error

	schemaOnce sync.Once
	schemaRead schema
	schemaErr  error
)

func rootConnection(addr string) (*sql.DB, error) {
	rootOnce.Do(func() {
		cfg := mysql.NewConfig()
		cfg.User, cfg.Passwd = rootUser, rootPassword
		cfg.Net, cfg.Addr = "tcp", addr
		cfg.DBName = template
		if rootDB, rootErr = sql.Open("mysql", cfg.FormatDSN()); rootErr == nil {
			rootErr = rootDB.Ping()
		}
	})
	return rootDB, rootErr
}

func readTemplate(root *sql.DB) (schema, error) {
	schemaOnce.Do(func() { schemaRead, schemaErr = loadTemplate(root) })
	return schemaRead, schemaErr
}

func loadTemplate(root *sql.DB) (schema, error) {
	var s schema

	rows, err := root.Query(
		"SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name", template)
	if err != nil {
		return s, err
	}
	defer rows.Close()
	for rows.Next() {
		var name, kind string
		if err := rows.Scan(&name, &kind); err != nil {
			return s, err
		}
		if kind == "VIEW" {
			s.views = append(s.views, object{name: name})
		} else {
			s.tables = append(s.tables, object{name: name})
		}
	}
	if err := rows.Err(); err != nil {
		return s, err
	}

	var ignored string
	for i := range s.tables {
		if err := root.QueryRow("SHOW CREATE TABLE `"+s.tables[i].name+"`").
			Scan(&ignored, &s.tables[i].create); err != nil {
			return s, err
		}
	}
	for i := range s.views {
		if err := root.QueryRow("SHOW CREATE VIEW `"+s.views[i].name+"`").
			Scan(&ignored, &s.views[i].create, &ignored, &ignored); err != nil {
			return s, err
		}
	}

	// Read back rather than written out again here, so that these tests run
	// under whatever 02-api-user.sql grants.
	grants, err := root.Query("SHOW GRANTS FOR '" + apiUser + "'@'%'")
	if err != nil {
		return s, err
	}
	defer grants.Close()
	for grants.Next() {
		var grant string
		if err := grants.Scan(&grant); err != nil {
			return s, err
		}
		if strings.Contains(grant, "`"+template+"`.") {
			s.grants = append(s.grants, grant)
		}
	}
	if err := grants.Err(); err != nil {
		return s, err
	}
	if len(s.grants) == 0 {
		return s, fmt.Errorf("%s holds no privileges on %s", apiUser, template)
	}
	return s, nil
}
