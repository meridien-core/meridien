package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveDBPathMigratesLegacyDatabaseAndSidecars(t *testing.T) {
	configDir := t.TempDir()
	legacyDir := filepath.Join(configDir, "MeridienERP")
	if err := os.MkdirAll(legacyDir, 0o755); err != nil {
		t.Fatal(err)
	}
	legacyPath := filepath.Join(legacyDir, "meridien.sqlite")
	for _, suffix := range []string{"", "-wal", "-shm"} {
		if err := os.WriteFile(legacyPath+suffix, []byte("legacy"+suffix), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	got, err := resolveDBPath(configDir)
	if err != nil {
		t.Fatalf("resolveDBPath: %v", err)
	}
	want := filepath.Join(configDir, "MeridienCore", "meridien.sqlite")
	if got != want {
		t.Fatalf("expected %q, got %q", want, got)
	}
	for _, suffix := range []string{"", "-wal", "-shm"} {
		data, err := os.ReadFile(want + suffix)
		if err != nil {
			t.Fatalf("read migrated %s: %v", suffix, err)
		}
		if string(data) != "legacy"+suffix {
			t.Fatalf("unexpected migrated content for %s: %q", suffix, data)
		}
		if _, err := os.Stat(legacyPath + suffix); !os.IsNotExist(err) {
			t.Fatalf("legacy file %s should have been moved, stat err=%v", suffix, err)
		}
	}
}

func TestMoveLegacyDBFilesRollsBackOnFailure(t *testing.T) {
	dir := t.TempDir()
	files := []legacyDBFile{
		{src: filepath.Join(dir, "old.sqlite"), dst: filepath.Join(dir, "new.sqlite")},
		{src: filepath.Join(dir, "old.sqlite-wal"), dst: filepath.Join(dir, "new.sqlite-wal")},
		{src: filepath.Join(dir, "old.sqlite-shm"), dst: filepath.Join(dir, "new.sqlite-shm")},
	}
	for _, file := range files {
		if err := os.WriteFile(file.src, []byte(filepath.Base(file.src)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	failOn := files[2].src
	err := moveLegacyDBFiles(files, func(src, dst string) error {
		if src == failOn {
			return os.ErrPermission
		}
		return os.Rename(src, dst)
	})
	if err == nil {
		t.Fatal("expected migration failure")
	}
	for _, file := range files {
		if _, err := os.Stat(file.src); err != nil {
			t.Fatalf("source %s was not restored: %v", file.src, err)
		}
		if _, err := os.Stat(file.dst); !os.IsNotExist(err) {
			t.Fatalf("destination %s should not remain after rollback, err=%v", file.dst, err)
		}
	}
}

func TestWriteFileAtomicReplacesDestination(t *testing.T) {
	dest := filepath.Join(t.TempDir(), "nested", "export.csv")
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := writeFileAtomic(dest, []byte("new"), 0o644); err != nil {
		t.Fatalf("writeFileAtomic: %v", err)
	}
	data, err := os.ReadFile(dest)
	if err != nil || string(data) != "new" {
		t.Fatalf("unexpected destination content %q, err=%v", data, err)
	}
}

func TestResolveDBPathPrefersExistingNewDatabase(t *testing.T) {
	configDir := t.TempDir()
	legacyDir := filepath.Join(configDir, "MeridienERP")
	newDir := filepath.Join(configDir, "MeridienCore")
	for _, dir := range []string{legacyDir, newDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	legacyPath := filepath.Join(legacyDir, "meridien.sqlite")
	newPath := filepath.Join(newDir, "meridien.sqlite")
	if err := os.WriteFile(legacyPath, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(newPath, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}

	got, err := resolveDBPath(configDir)
	if err != nil {
		t.Fatalf("resolveDBPath: %v", err)
	}
	if got != newPath {
		t.Fatalf("expected new path %q, got %q", newPath, got)
	}
	if data, err := os.ReadFile(legacyPath); err != nil || string(data) != "old" {
		t.Fatalf("legacy database should remain untouched, data=%q err=%v", data, err)
	}
	if data, err := os.ReadFile(newPath); err != nil || string(data) != "new" {
		t.Fatalf("new database should remain untouched, data=%q err=%v", data, err)
	}
}

func TestDefaultDBPathHonorsEnvironmentOverride(t *testing.T) {
	custom := filepath.Join(t.TempDir(), "custom.sqlite")
	t.Setenv("MERIDIEN_DB_PATH", custom)
	got, err := defaultDBPath()
	if err != nil {
		t.Fatalf("defaultDBPath: %v", err)
	}
	if got != custom {
		t.Fatalf("expected %q, got %q", custom, got)
	}
}

func TestLocalizedDialogLabelsUseMeridienCoreBrand(t *testing.T) {
	title, _, exportTitle, _ := localizedDialogLabels("en")
	if title != "Backup Meridien Core database" {
		t.Fatalf("unexpected English backup title: %q", title)
	}
	if exportTitle != "Export orders to CSV" {
		t.Fatalf("unexpected English export title: %q", exportTitle)
	}
	title, _, _, _ = localizedDialogLabels("ar")
	if title != "نسخ قاعدة بيانات Meridien Core احتياطياً" {
		t.Fatalf("unexpected Arabic backup title: %q", title)
	}
}
