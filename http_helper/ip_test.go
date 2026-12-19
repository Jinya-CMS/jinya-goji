package http_helper

import (
	"net/http/httptest"
	"testing"
)

func TestGetClientIP(t *testing.T) {
	tests := []struct {
		name, real, forwarded, remote, want string
	}{
		{"real IP takes precedence", "192.0.2.1", "198.51.100.1, 198.51.100.2", "203.0.113.1:1234", "192.0.2.1"},
		{"first forwarded IP is trimmed", "", " 198.51.100.1 , 198.51.100.2", "203.0.113.1:1234", "198.51.100.1"},
		{"empty first forwarded IP falls back", "", " , 198.51.100.2", "203.0.113.1:1234", "203.0.113.1"},
		{"IPv6 with port", "", "", "[2001:db8::1]:443", "2001:db8::1"},
		{"bare IPv6", "", "", "2001:db8::1", "2001:db8::1"},
		{"malformed remote address", "", "", "not-an-address", "not-an-address"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "http://example.test/", nil)
			r.RemoteAddr = tt.remote
			r.Header.Set("X-Real-IP", tt.real)
			r.Header.Set("X-Forwarded-For", tt.forwarded)
			if got := GetClientIP(r); got != tt.want {
				t.Errorf("GetClientIP() = %q, want %q", got, tt.want)
			}
		})
	}
}
