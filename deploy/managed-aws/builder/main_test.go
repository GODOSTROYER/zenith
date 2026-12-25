package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"
)

type entry struct {
	name string
	mode os.FileMode
}

func archive(t *testing.T, entries ...entry) ([]byte, string) {
	t.Helper()
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	for _, e := range entries {
		h := &zip.FileHeader{Name: e.name, Method: zip.Deflate}
		h.SetMode(e.mode)
		f, err := w.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		if !e.mode.IsDir() {
			f.Write([]byte("ok"))
		}
	}
	w.Close()
	sum := sha256.Sum256(b.Bytes())
	return b.Bytes(), hex.EncodeToString(sum[:])
}

func TestExtract(t *testing.T) {
	good, digest := archive(t, entry{"app/Dockerfile", 0o600}, entry{"app/run.sh", 0o755})
	dir := t.TempDir()
	if err := extract(good, dir, digest); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "app/Dockerfile")); string(b) != "ok" {
		t.Fatal("file missing")
	}
	if i, err := os.Stat(filepath.Join(dir, "app/run.sh")); err != nil || i.Mode().Perm()&0o100 == 0 {
		t.Fatal("executable bit lost")
	}
	if extract(good, t.TempDir(), digest[:63]+"x") == nil {
		t.Fatal("wrong digest accepted")
	}
	for name, h := range map[string][]entry{
		"parent":    {{"../x", 0o644}},
		"absolute":  {{"/x", 0o644}},
		"symlink":   {{"x", os.ModeSymlink | 0o777}},
		"device":    {{"x", os.ModeDevice | 0o644}},
		"duplicate": {{"x", 0o644}, {"x", 0o644}},
		"empty":     {},
	} {
		b, d := archive(t, h...)
		if extract(b, t.TempDir(), d) == nil {
			t.Fatalf("%s accepted", name)
		}
	}
}

func TestParseJob(t *testing.T) {
	digest := hex.EncodeToString(make([]byte, 32))
	make := func(source, contextDir, dockerfile, extra string) string {
		return `{"version":1,"sourceUrl":"` + source + `","outputUrl":"https://b.example/o","sourceDigest":"` + digest + `","contextDir":"` + contextDir + `","dockerfile":"` + dockerfile + `","timeoutSec":60,"proxyUrl":"http://p:3128"` + extra + `}`
	}
	if _, err := parseJob(make("https://b.example/s", ".", "Dockerfile", "")); err != nil {
		t.Fatal(err)
	}
	for _, raw := range []string{"", "{}", make("http://b.example/s", ".", "Dockerfile", ""), make("https://b.example/s", "../x", "Dockerfile", ""), make("https://b.example/s", ".", "/etc/passwd", ""), make("https://b.example/s", ".", "a/../../b", ""), make("https://b.example/s", ".", "Dockerfile", `,"privileged":true`)} {
		if _, err := parseJob(raw); err == nil {
			t.Fatalf("accepted %q", raw)
		}
	}
}
