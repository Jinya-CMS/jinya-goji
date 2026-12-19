package analytics

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"jinya.de/goji/auth"
	"jinya.de/goji/database"
)

const desktopAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

func analyticsRequest() *http.Request {
	r := httptest.NewRequest(http.MethodGet, "http://example.test/articles/one?source=test", nil)
	r.RemoteAddr = "invalid-ip"
	r.Header.Set("User-Agent", desktopAgent)
	r.Header.Set("Accept-Language", "en-US,en;q=0.9")
	return r
}

func TestGetBaseEntryFiltersRequests(t *testing.T) {
	tests := []struct {
		name   string
		modify func(*http.Request)
	}{
		{"empty user agent", func(r *http.Request) { r.Header.Del("User-Agent") }},
		{"bot", func(r *http.Request) { r.Header.Set("User-Agent", "Googlebot/2.1 (+http://www.google.com/bot.html)") }},
		{"missing language", func(r *http.Request) { r.Header.Del("Accept-Language") }},
		{"authentication cookie", func(r *http.Request) { r.AddCookie(&http.Cookie{Name: auth.AuthenticationCookieName, Value: "token"}) }},
		{"known device cookie", func(r *http.Request) { r.AddCookie(&http.Cookie{Name: auth.KnownDeviceCookieName, Value: "device"}) }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := analyticsRequest()
			tt.modify(r)
			entry, track, err := getBaseEntry(r)
			if entry != nil || track || err != nil {
				t.Errorf("getBaseEntry() = %#v, %t, %v; want nil, false, nil", entry, track, err)
			}
		})
	}
}

func TestGetBaseEntry(t *testing.T) {
	tests := []struct {
		name, referer, language, wantReferer, wantLanguage string
		wantUnique                                         bool
	}{
		{"same host", "https://example.test/previous", "en-US,en;q=0.9", "example.test", "en", true},
		{"external host", "https://referrer.test/path?q=1", "de", "referrer.test", "de", false},
		{"invalid referer and short language", "://invalid%", "x", "", "x", false},
		{"no referer", "", "fr-CA", "", "fr", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := analyticsRequest()
			r.Header.Set("Referer", tt.referer)
			r.Header.Set("Accept-Language", tt.language)
			r.AddCookie(&http.Cookie{Name: "unrelated", Value: "value"})
			before := time.Now()
			entry, track, err := getBaseEntry(r)
			after := time.Now()
			if err != nil || !track || entry == nil {
				t.Fatalf("getBaseEntry() = %#v, %t, %v", entry, track, err)
			}
			if entry.Route == nil || *entry.Route != "articles/one" || entry.Language == nil || *entry.Language != tt.wantLanguage || entry.Country == nil || *entry.Country != "-1" {
				t.Errorf("unexpected route, language or country: %#v", entry)
			}
			if entry.Referer == nil || *entry.Referer != tt.wantReferer || entry.UniqueVisit != tt.wantUnique {
				t.Errorf("referer = %v, unique = %t; want %q, %t", entry.Referer, entry.UniqueVisit, tt.wantReferer, tt.wantUnique)
			}
			if entry.DeviceType == nil || *entry.DeviceType != database.DeviceTypeComputer || entry.UserAgent == nil || *entry.UserAgent != desktopAgent {
				t.Errorf("unexpected device or user agent: %#v", entry)
			}
			if entry.Browser == nil || *entry.Browser == "" || entry.OperatingSystem == nil || *entry.OperatingSystem == "" || entry.BrowserVersion == nil || *entry.BrowserVersion == "" {
				t.Errorf("missing parsed user agent details: %#v", entry)
			}
			if entry.Timestamp.Before(before) || entry.Timestamp.After(after) {
				t.Errorf("timestamp %v is outside test interval", entry.Timestamp)
			}
		})
	}
}

func TestGetBaseEntryDeviceTypes(t *testing.T) {
	tests := []struct {
		name, agent string
		want        database.DeviceType
	}{
		{"desktop", desktopAgent, database.DeviceTypeComputer},
		{"phone", "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1", database.DeviceTypeSmartphone},
		{"tablet", "Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1", database.DeviceTypeTablet},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := analyticsRequest()
			r.Header.Set("User-Agent", tt.agent)
			entry, track, err := getBaseEntry(r)
			if err != nil || !track || entry == nil || entry.DeviceType == nil {
				t.Fatalf("getBaseEntry() = %#v, %t, %v", entry, track, err)
			}
			if *entry.DeviceType != tt.want {
				t.Errorf("device type = %v, want %v", *entry.DeviceType, tt.want)
			}
		})
	}
}

func TestTrackRequestFiltersBeforeDatabaseAccess(t *testing.T) {
	for name, track := range map[string]func(*http.Request){
		"standard":  TrackStandardRequest,
		"blog post": TrackBlogPostRequest,
	} {
		t.Run(name, func(t *testing.T) {
			r := analyticsRequest()
			r.RemoteAddr = "192.0.2.1:1234"
			r.Header.Del("Accept-Language")
			track(r)
		})
	}
}
