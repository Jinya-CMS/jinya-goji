package locate

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestLocalizeInvalidIP(t *testing.T) {
	for _, ip := range []string{"", "not an ip", "192.0.2.1:1234", "999.1.1.1", "2001:db8::zz"} {
		t.Run(ip, func(t *testing.T) {
			got, err := LocalizeIp(ip)
			if err != nil || got != (Location{Country: "-1", City: "-1"}) {
				t.Errorf("LocalizeIp(%q) = %+v, %v", ip, got, err)
			}
		})
	}
}

func TestPopulateDatabaseDownloadFailures(t *testing.T) {
	tests := []struct {
		name, body, wantError string
		status                int
	}{
		{"HTTP error", "unavailable", "503 Service Unavailable", http.StatusServiceUnavailable},
		{"invalid gzip", "not gzip data", "gzip: invalid header", http.StatusOK},
		{"truncated gzip", "", "EOF", http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var requestedPath string
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				requestedPath = r.URL.Path
				w.WriteHeader(tt.status)
				fmt.Fprint(w, tt.body)
			}))
			defer server.Close()
			t.Setenv("JINYA_IP_DATABASE_URL", server.URL+"/db-{YEAR}-{MONTH}.csv.gz")
			before := time.Now().AddDate(0, 0, -1).Format("2006-01")
			err := PopulateDatabase()
			after := time.Now().AddDate(0, 0, -1).Format("2006-01")
			if err == nil || !strings.Contains(err.Error(), tt.wantError) {
				t.Fatalf("PopulateDatabase() = %v, want error containing %q", err, tt.wantError)
			}
			if requestedPath != "/db-"+before+".csv.gz" && requestedPath != "/db-"+after+".csv.gz" {
				t.Errorf("requested path = %q, expected yesterday's year and month", requestedPath)
			}
		})
	}
}

func TestPopulateDatabaseInvalidURL(t *testing.T) {
	t.Setenv("JINYA_IP_DATABASE_URL", "://invalid")
	if err := PopulateDatabase(); err == nil {
		t.Fatal("expected an error for an invalid download URL")
	}
}
