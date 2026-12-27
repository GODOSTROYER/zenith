package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"
)

func archive(t *testing.T, headers ...tar.Header) ([]byte, string) {
	t.Helper()
	var b bytes.Buffer
	gz := gzip.NewWriter(&b)
	tw := tar.NewWriter(gz)
	for _, h := range headers {
		if h.Typeflag == tar.TypeReg {
			h.Size = 2
		}
		if err := tw.WriteHeader(&h); err != nil {
			t.Fatal(err)
		}
		if h.Typeflag == tar.TypeReg {
			tw.Write([]byte("ok"))
		}
	}
	tw.Close()
	gz.Close()
	sum := sha256.Sum256(b.Bytes())
	return b.Bytes(), hex.EncodeToString(sum[:])
}

func TestExtract(t *testing.T) {
	good, digest := archive(t, tar.Header{Name: "app/Dockerfile", Typeflag: tar.TypeReg, Mode: 0o600})
	dir := t.TempDir()
	if err := extract(good, dir, digest); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "app/Dockerfile")); string(b) != "ok" {
		t.Fatal("file missing")
	}
	if extract(good, t.TempDir(), digest[:63]+"x") == nil {
		t.Fatal("wrong digest accepted")
	}
	for name, h := range map[string]tar.Header{
		"parent":   {Name: "../x", Typeflag: tar.TypeReg},
		"absolute": {Name: "/x", Typeflag: tar.TypeReg},
		"symlink":  {Name: "x", Typeflag: tar.TypeSymlink, Linkname: "/etc"},
		"hardlink": {Name: "x", Typeflag: tar.TypeLink, Linkname: "y"},
		"device":   {Name: "x", Typeflag: tar.TypeChar},
	} {
		b, d := archive(t, h)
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
