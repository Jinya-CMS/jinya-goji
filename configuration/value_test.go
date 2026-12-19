package configuration

import (
	"testing"

	"jinya.de/goji/database"
)

func TestGetString(t *testing.T) {
	for _, tt := range []struct {
		name, value, want string
	}{
		{"default", "", "fallback"},
		{"environment", "configured value", "configured value"},
		{"whitespace is preserved", "  value  ", "  value  "},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("TESTCONFIG_NAME", tt.value)
			if got := GetString("testconfig", "name", "fallback"); got != tt.want {
				t.Errorf("GetString() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestGetInteger(t *testing.T) {
	for _, tt := range []struct {
		name, value string
		want        int
	}{
		{"default", "", 42},
		{"positive", "123", 123},
		{"zero", "0", 0},
		{"negative", "-12", -12},
		{"invalid", "twelve", 42},
		{"whitespace is invalid", " 12 ", 42},
		{"overflow", "999999999999999999999999999999999999", 42},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("TESTCONFIG_PORT", tt.value)
			if got := GetInteger("testconfig", "port", 42); got != tt.want {
				t.Errorf("GetInteger() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestBooleanConfiguration(t *testing.T) {
	for _, tt := range []struct {
		name, value string
		want        bool
	}{
		{"default", "", true},
		{"true", "true", true},
		{"false", "false", false},
		{"case sensitive", "TRUE", false},
		{"invalid", "yes", false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("TESTCONFIG_ENABLED", tt.value)
			got := getConfigurationValue("testconfig", "enabled", true, database.JinyaConfigurationTypeBoolean)
			if got != tt.want {
				t.Errorf("boolean configuration = %v, want %v", got, tt.want)
			}
		})
	}
}
