package graceful

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"testing"
	"time"
)

type result struct {
	body string
	err  error
}

// startRequest serves one request whose handler blocks until release is closed,
// and returns once the handler is running.
func startRequest(t *testing.T, drain time.Duration) (stop context.CancelFunc, release chan struct{}, response chan result, served chan error, addr string) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	running := make(chan struct{})
	release = make(chan struct{})
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		close(running)
		<-release
		_, _ = io.WriteString(w, "finished")
	})}
	ctx, stop := context.WithCancel(context.Background())
	t.Cleanup(stop)

	served = make(chan error, 1)
	go func() { served <- Serve(ctx, server, listener, drain) }()

	addr = listener.Addr().String()
	response = make(chan result, 1)
	go func() {
		res, err := http.Get("http://" + addr)
		if err != nil {
			response <- result{err: err}
			return
		}
		defer res.Body.Close()
		body, err := io.ReadAll(res.Body)
		response <- result{string(body), err}
	}()
	<-running
	return stop, release, response, served, addr
}

func TestARequestInProgressFinishesAfterTheSignal(t *testing.T) {
	stop, release, response, served, addr := startRequest(t, 10*time.Second)

	stop()
	// The listener closing is what shows that the shutdown has begun.
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(time.Millisecond) {
		conn, err := net.Dial("tcp", addr)
		if err != nil {
			break
		}
		conn.Close()
		if time.Now().After(deadline) {
			t.Fatal("still accepting connections after the signal")
		}
	}
	select {
	case err := <-served:
		t.Fatalf("Serve() returned %v with a request in progress", err)
	default:
	}
	close(release)

	if got := <-response; got.err != nil || got.body != "finished" {
		t.Errorf("the request in progress got %q, %v", got.body, got.err)
	}
	if err := <-served; err != nil {
		t.Errorf("Serve() = %v, want nil", err)
	}
}

func TestAStuckRequestDoesNotHoldUpTheExit(t *testing.T) {
	stop, release, response, served, _ := startRequest(t, 20*time.Millisecond)
	defer close(release)

	stop()

	if err := <-served; !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("Serve() = %v, want a deadline error", err)
	}
	if got := <-response; got.err == nil {
		t.Errorf("the stuck request got %q, want it cut off", got.body)
	}
}

func TestAServerThatFailsReportsIt(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	listener.Close()

	if err := Serve(context.Background(), &http.Server{}, listener, time.Second); err == nil {
		t.Error("Serve() = nil on a closed listener")
	}
}
