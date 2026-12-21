package libgoji

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSetupLibGojiAndCleanup(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("TMPDIR", dir)
	oldFiles := nativeFiles
	oldCompile, oldFree, oldRender := compileTheme, freeString, nativeRenderMrmlTemplate
	oldRequest, oldError := nativeHandleRequest, nativeHandleError
	oldClassic, oldModern, oldBlog := nativePreviewClassicPage, nativePreviewModernPage, nativePreviewBlogPost
	nativeFiles = nil
	t.Cleanup(func() {
		Cleanup()
		nativeFiles = oldFiles
		compileTheme, freeString, nativeRenderMrmlTemplate = oldCompile, oldFree, oldRender
		nativeHandleRequest, nativeHandleError = oldRequest, oldError
		nativePreviewClassicPage, nativePreviewModernPage, nativePreviewBlogPost = oldClassic, oldModern, oldBlog
	})

	if err := SetupLibGoji(); err != nil {
		t.Fatalf("setup library: %v", err)
	}
	if len(nativeFiles) != 1 || filepath.Dir(nativeFiles[0]) != dir {
		t.Fatalf("tracked native files = %v, want one file in %s", nativeFiles, dir)
	}
	path := nativeFiles[0]
	info, err := os.Stat(path)
	if err != nil || info.Size() != int64(len(libgoji)) {
		t.Fatalf("embedded library file: info = %v, error = %v", info, err)
	}
	if compileTheme == nil || freeString == nil || nativeRenderMrmlTemplate == nil ||
		nativeHandleRequest == nil || nativeHandleError == nil || nativePreviewClassicPage == nil ||
		nativePreviewModernPage == nil || nativePreviewBlogPost == nil {
		t.Fatal("setup did not bind every native entry point")
	}
	html, err := RenderMrmlTemplate("<mjml><mj-body><mj-text>Bridge test</mj-text></mj-body></mjml>")
	if err != nil || !strings.Contains(html, "Bridge test") {
		t.Fatalf("render through embedded library: %q, %v", html, err)
	}

	Cleanup()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("library file remains after cleanup: %v", err)
	}
	nativeFiles = nil
}

func TestSetupLibGojiErrors(t *testing.T) {
	oldFiles, oldLib := nativeFiles, libgoji
	nativeFiles = nil
	t.Cleanup(func() { nativeFiles, libgoji = oldFiles, oldLib })

	t.Run("cannot create temp file", func(t *testing.T) {
		t.Setenv("TMPDIR", filepath.Join(t.TempDir(), "missing"))
		if err := SetupLibGoji(); err == nil {
			t.Fatal("expected temp file creation error")
		}
		if len(nativeFiles) != 0 {
			t.Fatalf("tracked files after failed setup: %v", nativeFiles)
		}
	})

	t.Run("invalid shared library", func(t *testing.T) {
		t.Setenv("TMPDIR", t.TempDir())
		libgoji = []byte("not a shared library")
		if err := SetupLibGoji(); err == nil {
			t.Fatal("expected shared library load error")
		}
		if len(nativeFiles) != 0 {
			t.Fatalf("tracked files after failed setup: %v", nativeFiles)
		}
	})
}
