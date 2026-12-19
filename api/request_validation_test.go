package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/mux"
)

func TestHandlersRejectInvalidRequests(t *testing.T) {
	for _, tt := range []struct {
		name    string
		handler http.HandlerFunc
		body    string
		id      string
		status  int
		message string
		errType string
	}{
		{"login malformed JSON", login, `{`, "", http.StatusBadRequest, "Failed to parse body", "bad-request"},
		{"login wrong field type", login, `{"username":42}`, "", http.StatusBadRequest, "Failed to parse body", "bad-request"},
		{"two factor malformed JSON", request2fa, `{`, "", http.StatusForbidden, "Bad Credentials", "forbidden"},
		{"create category missing name", createBlogCategory, `{}`, "", http.StatusBadRequest, "Invalid body", "bad-request"},
		{"create category malformed JSON", createBlogCategory, `{`, "", http.StatusBadRequest, "Invalid body", "bad-request"},
		{"create tag wrong field type", createFileTag, `{"name":42}`, "", http.StatusBadRequest, "Invalid body", "bad-request"},
		{"update tag malformed JSON", updateFileTag, `{`, "123", http.StatusBadRequest, "Invalid body", "bad-request"},
		{"update tag invalid ID", updateFileTag, `{}`, "bad", http.StatusBadRequest, "Invalid id", "bad-request"},
		{"get category invalid ID", getBlogCategoryById, ``, "bad", http.StatusBadRequest, "Id is invalid", "bad-request"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(tt.body))
			if tt.id != "" {
				r = mux.SetURLVars(r, map[string]string{"id": tt.id})
			}
			w := httptest.NewRecorder()
			tt.handler.ServeHTTP(w, r)
			if w.Code != tt.status {
				t.Errorf("status = %d, want %d", w.Code, tt.status)
			}
			var got struct {
				Success *bool `json:"success"`
				Error   struct {
					Message string `json:"message"`
					Type    string `json:"type"`
				} `json:"error"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatalf("invalid JSON: %v", err)
			}
			if got.Success == nil || *got.Success || got.Error.Message != tt.message || got.Error.Type != tt.errType {
				t.Errorf("response = %s, want failure with message %q and type %q", w.Body.String(), tt.message, tt.errType)
			}
		})
	}
}

func TestLogoutWithoutCredentials(t *testing.T) {
	for _, path := range []string{"/", "/?fully=true"} {
		t.Run(path, func(t *testing.T) {
			w := httptest.NewRecorder()
			logout(w, httptest.NewRequest(http.MethodPost, path, nil))
			if w.Code != http.StatusNoContent || w.Body.Len() != 0 {
				t.Errorf("logout() status = %d, body = %q; want 204 and empty body", w.Code, w.Body.String())
			}
		})
	}
}
