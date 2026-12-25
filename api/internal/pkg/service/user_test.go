package service

import (
	"strings"
	"testing"
)

// Anything not vouched for becomes NULL rather than failing the insert. This is
// the field a caller could otherwise use to break their own signup: POST /user
// creates the User row and their Account, and pages/index.tsx swallows a
// failure, so a 500 here means somebody simply cannot register.
func TestNormaliseTimezone(t *testing.T) {
	t.Run("keeps a real zone", func(t *testing.T) {
		for _, zone := range []string{"Europe/London", "Asia/Tokyo", "America/Argentina/ComodRivadavia", "UTC"} {
			if got := NormaliseTimezone(zone); got != zone {
				t.Errorf("NormaliseTimezone(%q) = %v, want it kept", zone, got)
			}
		}
	})

	t.Run("refuses what it cannot vouch for", func(t *testing.T) {
		cases := map[string]string{
			"empty":          "",
			"server's zone":  "Local",
			"not a zone":     "Neptune/Deep_Space",
			"over 64 chars":  strings.Repeat("a", 65),
			"sql injection":  "'; DROP TABLE user; --",
			"exactly 65 num": strings.Repeat("1", 65),
		}
		for name, zone := range cases {
			if got := NormaliseTimezone(zone); got != nil {
				t.Errorf("%s: NormaliseTimezone(%q) = %v, want nil so the column is NULL", name, zone, got)
			}
		}
	})

	// Guards the embedded tzdata in main.go as much as the function: if the
	// timezone database were unavailable, LoadLocation would fail for every zone
	// and this would return nil for all of them - the exact silent degradation
	// where every user falls back to Europe/London and nothing reports it.
	t.Run("the timezone database is actually available", func(t *testing.T) {
		if NormaliseTimezone("Pacific/Auckland") == nil {
			t.Fatal("a valid IANA zone was refused; the timezone database is not loadable in this build")
		}
	})
}
