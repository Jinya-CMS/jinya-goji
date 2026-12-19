package api

import (
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

func TestParseBody(t *testing.T) {
	type payload struct {
		Name  string `json:"name"`
		Count int    `json:"count"`
	}
	tests := []struct {
		name    string
		body    string
		want    payload
		wantErr bool
	}{
		{"valid", `{"name":"example","count":3}`, payload{"example", 3}, false},
		{"unknown field", `{"name":"example","extra":true}`, payload{"example", 0}, false},
		{"null", `null`, payload{}, false},
		{"empty", ``, payload{}, true},
		{"malformed", `{"name":`, payload{}, true},
		{"wrong field type", `{"count":"three"}`, payload{}, true},
		{"wrong root type", `[]`, payload{}, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/", strings.NewReader(tt.body))
			got, err := ParseBody[payload](r)
			if (err != nil) != tt.wantErr {
				t.Fatalf("ParseBody() error = %v, want error %v", err, tt.wantErr)
			}
			if !tt.wantErr && (got == nil || *got != tt.want) {
				t.Errorf("ParseBody() = %v, want %+v", got, tt.want)
			}
		})
	}
}

func TestBodyFromRequest(t *testing.T) {
	tests := []struct {
		name     string
		body     string
		required []string
		wantErr  bool
	}{
		{"required present", `{"name":"test","enabled":false}`, []string{"name", "enabled"}, false},
		{"null field is present", `{"name":null}`, []string{"name"}, false},
		{"missing field", `{"name":"test"}`, []string{"name", "enabled"}, true},
		{"no required fields", `{}`, nil, false},
		{"null without required fields", `null`, nil, false},
		{"null with required field", `null`, []string{"name"}, true},
		{"empty body", ``, nil, true},
		{"malformed", `{"name":`, nil, true},
		{"array root", `[]`, nil, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/", strings.NewReader(tt.body))
			body, err := BodyFromRequest(r, tt.required...)
			if (err != nil) != tt.wantErr {
				t.Fatalf("BodyFromRequest() error = %v, want error %v", err, tt.wantErr)
			}
			if (body == nil) != tt.wantErr {
				t.Errorf("BodyFromRequest() body = %v, want nil %v", body, tt.wantErr)
			}
		})
	}
}

func TestBodyGetters(t *testing.T) {
	r := httptest.NewRequest("POST", "/", strings.NewReader(`{
		"name":"test", "number":12.8, "negative":-2, "zero":0,
		"null":null, "strings":["a","b"], "empty":[], "mixed":["a",1]
	}`))
	body, err := BodyFromRequest(r)
	if err != nil {
		t.Fatal(err)
	}

	t.Run("generic values", func(t *testing.T) {
		if got, ok := GetFromBody[string](body, "name"); !ok || got == nil || *got != "test" {
			t.Errorf("name = %v, %v", got, ok)
		}
		if got, ok := GetFromBody[float64](body, "number"); !ok || got == nil || *got != 12.8 {
			t.Errorf("number = %v, %v", got, ok)
		}
		for _, key := range []string{"name", "null", "missing"} {
			if _, ok := GetFromBody[int](body, key); ok {
				t.Errorf("GetFromBody[int](%q) succeeded, want failure", key)
			}
		}
		if got, ok := GetFromBody[string](body, "missing"); ok || got != nil {
			t.Errorf("missing = %v, %v, want nil, false", got, ok)
		}
	})

	t.Run("integers", func(t *testing.T) {
		for _, tt := range []struct {
			key  string
			want int
			ok   bool
		}{
			{"number", 12, true}, {"negative", -2, true}, {"zero", 0, true},
			{"name", 0, false}, {"null", 0, false}, {"missing", -1, false},
		} {
			got, ok := GetIntFromBody(body, tt.key)
			if got != tt.want || ok != tt.ok {
				t.Errorf("GetIntFromBody(%q) = %d, %v; want %d, %v", tt.key, got, ok, tt.want, tt.ok)
			}
		}
	})

	t.Run("arrays", func(t *testing.T) {
		for _, tt := range []struct {
			key  string
			want []string
			ok   bool
		}{
			{"strings", []string{"a", "b"}, true}, {"empty", []string{}, true},
			{"mixed", nil, false}, {"name", nil, false}, {"null", nil, false}, {"missing", nil, false},
		} {
			got, ok := GetArrayFromBody[string](body, tt.key)
			if !reflect.DeepEqual(got, tt.want) || ok != tt.ok {
				t.Errorf("GetArrayFromBody(%q) = %v, %v; want %v, %v", tt.key, got, ok, tt.want, tt.ok)
			}
		}
	})
}
