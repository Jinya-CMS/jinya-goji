package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgerrcode"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestDetectErrorType(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want int
	}{
		{"unique", &pgconn.PgError{Code: pgerrcode.UniqueViolation}, errorTypeUnique},
		{"wrapped foreign key", fmt.Errorf("wrapped: %w", &pgconn.PgError{Code: pgerrcode.ForeignKeyViolation}), errorTypeReference},
		{"joined not null", errors.Join(errors.New("other"), &pgconn.PgError{Code: pgerrcode.NotNullViolation}), errorTypeNotNull},
		{"other postgres", &pgconn.PgError{Code: "23514"}, errorTypeOther},
		{"ordinary error", errors.New("failure"), errorTypeOther},
		{"nil", nil, errorTypeOther},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := detectErrorType(tt.err); got != tt.want {
				t.Errorf("detectErrorType(%v) = %d, want %d", tt.err, got, tt.want)
			}
		})
	}
}

func TestSendError(t *testing.T) {
	for _, tt := range []struct {
		status   int
		wantType string
	}{
		{http.StatusBadRequest, "bad-request"},
		{http.StatusUnauthorized, "unauthorized"},
		{http.StatusForbidden, "forbidden"},
		{http.StatusNotFound, "not-found"},
		{http.StatusInternalServerError, "internal-error"},
		{http.StatusConflict, "unknown-error"},
		{http.StatusBadGateway, "unknown-error"},
	} {
		t.Run(http.StatusText(tt.status), func(t *testing.T) {
			w := httptest.NewRecorder()
			sendError("failed \"safely\"", tt.status, json.NewEncoder(w), w, errors.New("private detail"))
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
			if got.Success == nil || *got.Success || got.Error.Message != "failed \"safely\"" || got.Error.Type != tt.wantType {
				t.Errorf("response = %s, want failure with message and type %q", w.Body.String(), tt.wantType)
			}
			if strings.Contains(w.Body.String(), "private detail") {
				t.Error("response exposed the underlying error")
			}
		})
	}
}
