package logging

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"reflect"
	"testing"
	"time"
)

type recordingHandler struct {
	ctx    context.Context
	level  slog.Level
	record slog.Record
	err    error
}

func (h *recordingHandler) Enabled(ctx context.Context, level slog.Level) bool {
	h.ctx, h.level = ctx, level
	return level >= slog.LevelWarn
}

func (h *recordingHandler) Handle(ctx context.Context, record slog.Record) error {
	h.ctx, h.record = ctx, record.Clone()
	return h.err
}

func (h *recordingHandler) WithAttrs([]slog.Attr) slog.Handler { return h }
func (h *recordingHandler) WithGroup(string) slog.Handler      { return h }

func TestCustomHandlerDelegates(t *testing.T) {
	type contextKey struct{}
	ctx := context.WithValue(context.Background(), contextKey{}, "request")
	wantErr := errors.New("write failed")
	base := &recordingHandler{err: wantErr}
	handler := customHandler{baseHandler: base}
	if handler.Enabled(ctx, slog.LevelInfo) || !handler.Enabled(ctx, slog.LevelError) {
		t.Error("Enabled did not return the underlying handler's result")
	}
	if base.ctx != ctx || base.level != slog.LevelError {
		t.Error("Enabled did not forward context and level")
	}
	record := slog.NewRecord(time.Unix(1, 0), slog.LevelWarn, "warning", 0)
	record.AddAttrs(slog.String("key", "value"))
	if err := handler.Handle(ctx, record); !errors.Is(err, wantErr) {
		t.Errorf("Handle error = %v; want %v", err, wantErr)
	}
	if base.ctx != ctx || base.record.Message != record.Message || base.record.Level != record.Level || base.record.NumAttrs() != 1 {
		t.Errorf("Handle did not forward context and record: %+v", base.record)
	}
}

func TestCustomHandlerAttrsAndGroups(t *testing.T) {
	var output bytes.Buffer
	handler := customHandler{baseHandler: slog.NewJSONHandler(&output, nil)}
	logger := slog.New(handler).With("service", "web").WithGroup("request").With("method", "GET")
	logger.Info("handled", "status", 200)

	var got map[string]any
	if err := json.Unmarshal(output.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got["msg"] != "handled" || got["level"] != "INFO" || got["service"] != "web" {
		t.Errorf("unexpected log fields: %v", got)
	}
	wantRequest := map[string]any{"method": "GET", "status": float64(200)}
	if !reflect.DeepEqual(got["request"], wantRequest) {
		t.Errorf("request group = %v; want %v", got["request"], wantRequest)
	}
}

func TestCustomHandlerWithGroup(t *testing.T) {
	var output bytes.Buffer
	handler := customHandler{baseHandler: slog.NewJSONHandler(&output, nil)}
	slog.New(handler.WithGroup("request")).Info("handled", "status", 200)

	var got map[string]any
	if err := json.Unmarshal(output.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	wantRequest := map[string]any{"status": float64(200)}
	if !reflect.DeepEqual(got["request"], wantRequest) {
		t.Errorf("request group = %v; want %v", got["request"], wantRequest)
	}
}

func TestSetupLoggingLevels(t *testing.T) {
	previous := slog.Default()
	t.Cleanup(func() { slog.SetDefault(previous) })
	for _, tt := range []struct {
		value   string
		minimum slog.Level
	}{
		{"", slog.LevelInfo},
		{"debug", slog.LevelDebug},
		{"info", slog.LevelInfo},
		{"warn", slog.LevelWarn},
		{"error", slog.LevelError},
		{"unknown", slog.LevelInfo},
	} {
		t.Run(tt.value, func(t *testing.T) {
			t.Setenv("APP_LOG_LEVEL", tt.value)
			SetupLogging()
			handler := slog.Default().Handler()
			if _, ok := handler.(customHandler); !ok {
				t.Fatalf("default handler is %T, want customHandler", handler)
			}
			for _, level := range []slog.Level{slog.LevelDebug, slog.LevelInfo, slog.LevelWarn, slog.LevelError} {
				if got, want := handler.Enabled(context.Background(), level), level >= tt.minimum; got != want {
					t.Errorf("Enabled(%s) = %t; want %t", level, got, want)
				}
			}
		})
	}
}
