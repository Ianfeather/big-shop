// Package dbwarm keeps a few database connections open through quiet spells, so
// that the first request after one does not pay for the handshakes.
//
// A package of its own for the reason dbconfig is: a test in package main runs
// main's init(), which needs a database.
package dbwarm

import (
	"context"
	"database/sql"
	"log"
	"time"
)

const (
	// checkInterval is how often the pool is counted. Counting reads
	// database/sql's own bookkeeping and sends nothing, so it can be frequent,
	// and it has to be: connections opened together expire together, and until
	// the next check there are none. One second in a five-minute lifetime is a
	// pool that is short for at most about 0.3% of the time.
	checkInterval = time.Second
	// attemptTimeout bounds one top-up, and so how long it can hold the idle
	// connections it borrows. A handshake takes tens of milliseconds.
	attemptTimeout = 5 * time.Second
	// maxBackoff is the longest wait between attempts while the database is
	// refusing connections, and so the longest the pool stays cold after it
	// recovers, unless a request refills it first.
	maxBackoff = time.Minute
)

// Start keeps at least n connections open in db until ctx is cancelled.
//
// Without it the pool empties itself: SetConnMaxLifetime closes every idle
// connection at five minutes old and nothing opens another until a request
// needs one, which then waits for a TCP, TLS and login exchange per connection.
//
// It replaces connections as they expire rather than extending them. There is
// no ping either, because nothing needs one: the lifetime closes a connection
// before the 340 idle seconds after which TiDB Cloud's gateway drops it. So the
// only traffic is one handshake per connection per lifetime.
func Start(ctx context.Context, db *sql.DB, n int) {
	go func() {
		// A panic in a goroutine ends the process, where the same one in a
		// request is caught by net/http. Cold connections are not worth an
		// outage, so the loop gives up instead.
		defer func() {
			if r := recover(); r != nil {
				log.Printf("dbwarm: stopped by a panic, connections will no longer be kept open: %v", r)
			}
		}()
		run(ctx, db, n)
	}()
}

func run(ctx context.Context, db *sql.DB, n int) {
	wait := checkInterval
	failing := false

	for {
		// Nothing happens while any connection is in use. Requests are then
		// opening what they need for themselves, and this must not take
		// connections from them. It says nothing about whether the database is
		// up, either: one hanging on a dead database counts as in use.
		if stats := db.Stats(); stats.InUse == 0 && stats.Idle < n {
			err := topUp(ctx, db, n)
			if ctx.Err() != nil {
				return
			}

			// Logged when the state changes and not on every attempt, so that
			// an outage is two lines rather than one a minute.
			if err != nil {
				if !failing {
					log.Printf("dbwarm: could not keep %d connections open, will keep trying: %v", n, err)
				}
				failing = true
				wait = min(wait*2, maxBackoff)
			} else {
				if failing {
					log.Printf("dbwarm: connections are being kept open again")
				}
				failing = false
				wait = checkInterval
			}
		}

		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

// topUp opens however many connections the pool is short of n.
//
// database/sql has no way to ask for a new connection, only for any connection,
// so the idle ones are borrowed until the pool has to open the rest. A request
// that arrives in those few milliseconds opens its own.
func topUp(ctx context.Context, db *sql.DB, n int) error {
	ctx, cancel := context.WithTimeout(ctx, attemptTimeout)
	defer cancel()

	for range n {
		conn, err := db.Conn(ctx)
		if err != nil {
			return err
		}
		defer conn.Close()
	}
	return nil
}
