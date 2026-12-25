package dbwarm

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"log"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

// These run in a synctest bubble, whose clock is fake, so the pool can have
// production's real five-minute lifetime and be watched for longer than that.
const (
	lifetime = 5 * time.Minute
	want     = 3
)

// fakeConnector stands in for the MySQL driver. Its handshake takes 10ms.
type fakeConnector struct {
	attempts atomic.Int64
	down     atomic.Bool
	panics   atomic.Bool
}

func (f *fakeConnector) Connect(ctx context.Context) (driver.Conn, error) {
	f.attempts.Add(1)
	if f.panics.Load() {
		panic("driver bug")
	}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-time.After(10 * time.Millisecond):
	}
	if f.down.Load() {
		return nil, errors.New("connection refused")
	}
	return fakeConn{}, nil
}

func (f *fakeConnector) Driver() driver.Driver { return nil }

type fakeConn struct{}

func (fakeConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("not used") }
func (fakeConn) Begin() (driver.Tx, error)           { return nil, errors.New("not used") }
func (fakeConn) Close() error                        { return nil }

func openPool(t *testing.T, f *fakeConnector) *sql.DB {
	t.Helper()
	db := sql.OpenDB(f)
	db.SetMaxOpenConns(20)
	db.SetMaxIdleConns(8)
	db.SetConnMaxLifetime(lifetime)
	t.Cleanup(func() { db.Close() })
	return db
}

// captureLog must be called outside the bubble, so the restore runs last.
func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var out bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&out)
	t.Cleanup(func() { log.SetOutput(previous) })
	return &out
}

// The control for the test below: what the pool does left alone.
func TestPoolEmptiesItselfWithoutTheLoop(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		db := openPool(t, &fakeConnector{})
		if err := topUp(t.Context(), db, want); err != nil {
			t.Fatal(err)
		}
		if idle := db.Stats().Idle; idle != want {
			t.Fatalf("idle = %d, want %d to start from", idle, want)
		}

		time.Sleep(lifetime + 2*time.Second)

		if idle := db.Stats().Idle; idle != 0 {
			t.Fatalf("idle = %d after the lifetime, want 0: the loop may no longer be needed", idle)
		}
	})
}

func TestConnectionsAreReplacedAsTheyExpire(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fakeConnector{}
		db := openPool(t, f)
		Start(t.Context(), db, want)
		time.Sleep(time.Second / 2)

		// An hour of nobody using the app, sampled ten times a second.
		const samples = 36_000
		cold := 0
		for range samples {
			time.Sleep(100 * time.Millisecond)
			if db.Stats().Idle < want {
				cold++
			}
		}

		if limit := samples / 200; cold > limit {
			t.Errorf("fewer than %d connections were ready in %d of %d samples, want at most %d", want, cold, samples, limit)
		}
		// Replaced, never extended: every connection still goes at its lifetime.
		// And nothing beyond the replacements is opened.
		if closed := db.Stats().MaxLifetimeClosed; closed < 11*want {
			t.Errorf("%d connections closed for age in an hour, want at least %d", closed, 11*want)
		}
		if opened := f.attempts.Load(); opened > 13*want {
			t.Errorf("%d connections opened in an hour, want at most %d", opened, 13*want)
		}
	})
}

func TestLeavesABusyPoolAlone(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fakeConnector{}
		db := openPool(t, f)
		request, err := db.Conn(t.Context())
		if err != nil {
			t.Fatal(err)
		}

		Start(t.Context(), db, want)
		time.Sleep(time.Minute)
		if opened := f.attempts.Load(); opened != 1 {
			t.Errorf("%d connections opened while a request held one, want only the request's own", opened)
		}

		request.Close()
		time.Sleep(2 * time.Second)
		if idle := db.Stats().Idle; idle != want {
			t.Errorf("idle = %d once the request finished, want %d", idle, want)
		}
	})
}

func TestBacksOffWhileTheDatabaseIsDown(t *testing.T) {
	out := captureLog(t)
	synctest.Test(t, func(t *testing.T) {
		f := &fakeConnector{}
		f.down.Store(true)
		db := openPool(t, f)
		Start(t.Context(), db, want)

		time.Sleep(time.Hour)
		// Six quick attempts on the way up to a minute apart, then sixty.
		if attempts := f.attempts.Load(); attempts < 50 || attempts > 70 {
			t.Errorf("%d attempts in an hour of outage, want about one a minute", attempts)
		}

		f.down.Store(false)
		time.Sleep(maxBackoff + time.Second)
		if idle := db.Stats().Idle; idle != want {
			t.Errorf("idle = %d after the database came back, want %d", idle, want)
		}
	})
	if lines := strings.Count(out.String(), "\n"); lines != 2 {
		t.Errorf("logged %d lines for one outage, want one when it began and one when it ended:\n%s", lines, out)
	}
}

func TestAPanicStopsTheLoopAndNotTheProcess(t *testing.T) {
	out := captureLog(t)
	synctest.Test(t, func(t *testing.T) {
		f := &fakeConnector{}
		f.panics.Store(true)
		Start(t.Context(), openPool(t, f), want)
		time.Sleep(time.Minute)
	})
	if !strings.Contains(out.String(), "stopped by a panic") {
		t.Errorf("logged %q, want the panic reported", out)
	}
}

// A request hanging on a dead database holds a connection, and must not read as
// the database having come back.
func TestABusyPoolDuringAnOutageIsNotARecovery(t *testing.T) {
	out := captureLog(t)
	synctest.Test(t, func(t *testing.T) {
		f := &fakeConnector{}
		db := openPool(t, f)
		request, err := db.Conn(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		request.Close()
		f.down.Store(true)
		Start(t.Context(), db, want)
		time.Sleep(time.Minute)

		request, err = db.Conn(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		time.Sleep(3 * time.Minute)
		request.Close()
		time.Sleep(3 * time.Minute)
	})
	if lines := strings.Count(out.String(), "\n"); lines != 1 {
		t.Errorf("logged %d lines during one unfinished outage, want 1:\n%s", lines, out)
	}
}

func TestStopsWithItsContext(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := &fakeConnector{}
		db := openPool(t, f)
		ctx, cancel := context.WithCancel(t.Context())
		Start(ctx, db, want)
		time.Sleep(time.Second)
		cancel()

		time.Sleep(2 * lifetime)
		if opened := f.attempts.Load(); opened != want {
			t.Errorf("%d connections opened, want none after the first %d", opened, want)
		}
	})
}
