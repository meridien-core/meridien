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
