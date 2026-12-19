package web

import (
	"image"
	"image/color"
	_ "image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/davidbyttow/govips/v2/vips"
	"github.com/gorilla/mux"
)

func TestThemeCacheHTTP(t *testing.T) {
	root := t.TempDir()
	t.Setenv("CACHE_PATH", root)
	if err := os.Mkdir(filepath.Join(root, "ocean"), 0755); err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{"main.css": "body { color: red; }", "cache-status.yaml": "secret"} {
		if err := os.WriteFile(filepath.Join(root, "ocean", name), []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	router := mux.NewRouter()
	SetupWebRouter(router)

	for _, tt := range []struct {
		name, method, file, rangeHeader, body string
		status                                int
	}{
		{"get", http.MethodGet, "main.css", "", "body { color: red; }", http.StatusOK},
		{"head", http.MethodHead, "main.css", "", "", http.StatusOK},
		{"range", http.MethodGet, "main.css", "bytes=0-3", "body", http.StatusPartialContent},
		{"reserved", http.MethodGet, "cache-status.yaml", "", "404 page not found\n", http.StatusNotFound},
		{"missing", http.MethodGet, "missing.css", "", "404 page not found\n", http.StatusNotFound},
	} {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, "/jinya-content/themes/cache/ocean/"+tt.file, nil)
			if tt.rangeHeader != "" {
				req.Header.Set("Range", tt.rangeHeader)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)
			if w.Code != tt.status || w.Body.String() != tt.body {
				t.Errorf("response = %d %q; want %d %q", w.Code, w.Body.String(), tt.status, tt.body)
			}
			if tt.name == "range" && w.Header().Get("Content-Range") != "bytes 0-3/20" {
				t.Errorf("Content-Range = %q", w.Header().Get("Content-Range"))
			}
		})
	}
}

func TestServeConvertedImage(t *testing.T) {
	imagePath := filepath.Join(t.TempDir(), "input.png")
	f, err := os.Create(imagePath)
	if err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 8, 4))
	img.Set(0, 0, color.RGBA{R: 255, A: 255})
	if err := png.Encode(f, img); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}

	for _, tt := range []struct {
		name                  string
		width                 *int
		imageType             *vips.ImageType
		format, contentType   string
		wantWidth, wantHeight int
	}{
		{name: "original", format: "png", contentType: "image/png", wantWidth: 8, wantHeight: 4},
		{name: "resize", width: new(4), format: "png", contentType: "image/png", wantWidth: 4, wantHeight: 2},
		{name: "convert to jpeg", imageType: new(vips.ImageTypeJPEG), format: "jpeg", contentType: "image/jpeg", wantWidth: 8, wantHeight: 4},
	} {
		t.Run(tt.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			serveConvertedImage(imagePath, tt.width, tt.imageType, w)
			if w.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %q", w.Code, w.Body.String())
			}
			if got := w.Header().Get("Content-Type"); got != tt.contentType {
				t.Errorf("Content-Type = %q; want %q", got, tt.contentType)
			}
			if got := w.Header().Get("Content-Length"); got != strconv.Itoa(w.Body.Len()) {
				t.Errorf("Content-Length = %q; body length = %d", got, w.Body.Len())
			}
			config, format, err := image.DecodeConfig(w.Body)
			if err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if format != tt.format || config.Width != tt.wantWidth || config.Height != tt.wantHeight {
				t.Errorf("image = %s %dx%d; want %s %dx%d", format, config.Width, config.Height, tt.format, tt.wantWidth, tt.wantHeight)
			}
		})
	}
}

func TestServeConvertedImageMissingFile(t *testing.T) {
	defer func() {
		if recovered := recover(); recovered != nil {
			t.Errorf("missing image caused panic instead of a 500 response: %v", recovered)
		}
	}()
	w := httptest.NewRecorder()
	serveConvertedImage(filepath.Join(t.TempDir(), "missing.png"), nil, nil, w)
	if w.Code != http.StatusInternalServerError {
		t.Errorf("status = %d; want 500", w.Code)
	}
}
