// Package graceful stops an HTTP server without dropping the requests it is
// already answering.
package graceful

import (
	"context"
	"net"
	"net/http"
	"time"
)

// Serve answers requests until ctx is cancelled, then stops accepting new ones
// and gives those in progress up to drain to finish. Whatever is still running
// after that is cut off, and the error says so.
//
// A nil error means every request finished. Any error with ctx still live means
// the server failed by itself.
func Serve(ctx context.Context, server *http.Server, listener net.Listener, drain time.Duration) error {
	failed := make(chan error, 1)
	go func() { failed <- server.Serve(listener) }()

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}

	drainCtx, cancel := context.WithTimeout(context.Background(), drain)
	defer cancel()
	if err := server.Shutdown(drainCtx); err != nil {
		_ = server.Close()
		return err
	}
	return nil
}
