package storage

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type failingReader struct{}

func (failingReader) Read([]byte) (int, error) {
	return 0, io.ErrUnexpectedEOF
}

func TestGetFileHash(t *testing.T) {
	tests := []struct {
		name string
		data string
		want string
	}{
		{"empty", "", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"},
		{"content", "abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := getFileHash(strings.NewReader(tt.data))
			if err != nil || got != tt.want {
				t.Fatalf("getFileHash() = %q, %v; want %q, nil", got, err, tt.want)
			}
		})
	}

	got, err := getFileHash(io.MultiReader(strings.NewReader("prefix"), failingReader{}))
	if got != "" || !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("getFileHash(failing reader) = %q, %v", got, err)
	}
}

func TestStoragePathAndDirectory(t *testing.T) {
	t.Setenv("STORAGE_PATH", "")
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if got, want := GetStoragePath(), filepath.Join(wd, "jinya-content"); got != want {
		t.Errorf("default path = %q, want %q", got, want)
	}

	base := t.TempDir()
	storagePath := filepath.Join(base, "nested", "storage")
	t.Setenv("STORAGE_PATH", storagePath)
	if got := GetStoragePath(); got != storagePath {
		t.Fatalf("configured path = %q, want %q", got, storagePath)
	}
	for i := 0; i < 2; i++ {
		if err := ensureSavePathExists(); err != nil {
			t.Fatalf("ensureSavePathExists() = %v", err)
		}
	}
	info, err := os.Stat(storagePath)
	if err != nil || !info.IsDir() {
		t.Fatalf("storage directory: info = %v, error = %v", info, err)
	}

	blocker := filepath.Join(base, "file")
	if err := os.WriteFile(blocker, []byte("not a directory"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STORAGE_PATH", filepath.Join(blocker, "storage"))
	if err := ensureSavePathExists(); err == nil {
		t.Fatal("expected error for path beneath a regular file")
	}
}

func TestDeleteFile(t *testing.T) {
	base := t.TempDir()
	t.Setenv("STORAGE_PATH", base)
	file := filepath.Join(base, "picture.png")
	other := filepath.Join(base, "other.png")
	for _, name := range []string{file, other} {
		if err := os.WriteFile(name, []byte("content"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := DeleteFile("/jinya-content/picture.png"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(file); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("deleted file stat error = %v, want not exist", err)
	}
	if _, err := os.Stat(other); err != nil {
		t.Errorf("unrelated file: %v", err)
	}
	if err := DeleteFile("/jinya-content/picture.png"); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("deleting missing file = %v, want not exist", err)
	}
}
