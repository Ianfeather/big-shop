//go:build dbtest

package app

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"recipes/internal/pkg/common"
	"recipes/internal/pkg/dbtest"
)

// testAPI is the whole negroni stack over a real database, with only the call
// out to Netlify replaced.
type testAPI struct {
	db     *sql.DB
	purges *spyPurger
	router http.Handler
}

// newTestAPI starts signed in as the person docker/mysql-seed/dev-seed.sql
// creates. Use signIn to become somebody else.
func newTestAPI(t *testing.T) *testAPI {
	t.Helper()
	// Everything that would send something out of the process, off.
	for _, name := range []string{"SENDGRID_API_KEY", "ONBOARDING_EMAIL_ENABLED",
		"AUTH0_MGMT_CLIENT_ID", "AUTH0_MGMT_CLIENT_SECRET", "TYPESAFE_API_KEY"} {
		t.Setenv(name, "")
	}
	t.Setenv("DISABLE_AUTH", "true")
	t.Setenv("DEV_USER_ID", dbtest.SeedUserID)
	t.Setenv("DEV_USER_EMAIL", "dev@localhost")

	api := &testAPI{db: dbtest.New(t), purges: &spyPurger{}}
	application, err := NewApp(&common.Env{DB: api.db})
	if err != nil {
		t.Fatalf("NewApp() error = %v", err)
	}
	application.purger = api.purges
	if api.router, _, err = application.GetRouter(testBase); err != nil {
		t.Fatalf("GetRouter() error = %v", err)
	}
	return api
}

// signIn makes every later request come from this Auth0 subject, with this
// verified address.
func (a *testAPI) signIn(t *testing.T, subject, email string) {
	t.Helper()
	t.Setenv("DEV_USER_ID", subject)
	t.Setenv("DEV_USER_EMAIL", email)
}

func (a *testAPI) request(t *testing.T, method, path string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var payload bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&payload).Encode(body); err != nil {
			t.Fatalf("encoding the request body: %v", err)
		}
	}
	req := httptest.NewRequest(method, testBase+path, &payload)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	a.router.ServeHTTP(rec, req)
	return rec
}

// mustRequest is request for a call that has to answer 2xx, decoded.
func mustRequest[T any](t *testing.T, a *testAPI, method, path string, body any) T {
	t.Helper()
	rec := a.request(t, method, path, body)
	if rec.Code < 200 || rec.Code > 299 {
		t.Fatalf("%s %s = %d: %s", method, path, rec.Code, rec.Body)
	}
	var out T
	if rec.Body.Len() > 0 {
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("%s %s: decoding %s: %v", method, path, rec.Body, err)
		}
	}
	return out
}

func wantStatus(t *testing.T, rec *httptest.ResponseRecorder, want int) {
	t.Helper()
	if rec.Code != want {
		t.Errorf("status = %d, want %d: %s", rec.Code, want, rec.Body)
	}
}
