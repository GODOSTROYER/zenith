// Local stand-in for S3 and an image registry, for the builder's container test. It serves one read-only image layout and
// a directory of objects over TLS, with a certificate it makes itself. It is never part of a deployment.
package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"io"
	"log"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

func main() {
	data := os.Args[1]
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	t := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "fixture"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour),
		DNSNames: []string{"registry.fixture.test", "objects.fixture.test"}, IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign}
	der, err := x509.CreateCertificate(rand.Reader, t, t, &key.PublicKey, key)
	if err != nil {
		log.Fatal(err)
	}
	if err = os.WriteFile(data+"/ca.pem", pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o644); err != nil {
		log.Fatal(err)
	}
	blob := func(d string) string { return data + "/image/blobs/sha256/" + strings.TrimPrefix(d, "sha256:") }
	registry := regexp.MustCompile(`^/v2/library/alpine/(manifests|blobs)/([a-z0-9:.]+)$`)
	object := regexp.MustCompile(`^/[a-z0-9.-]+$`)
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		log.Printf("%s %s%s", r.Method, r.Host, r.URL.Path)
		if r.Host == "objects.fixture.test" && object.MatchString(r.URL.Path) {
			file := data + "/objects" + r.URL.Path
			if r.Method == http.MethodPut {
				f, err := os.Create(file)
				if err == nil {
					_, err = io.Copy(f, r.Body)
					f.Close()
				}
				if err != nil {
					http.Error(w, "no", 500)
				}
				return
			}
			http.ServeFile(w, r, file)
			return
		}
		if r.URL.Path == "/v2/" {
			return
		}
		m := registry.FindStringSubmatch(r.URL.Path)
		if r.Host != "registry.fixture.test" || m == nil {
			http.NotFound(w, r)
			return
		}
		digest, mediaType := m[2], "application/octet-stream"
		if m[1] == "manifests" {
			var index struct {
				Manifests []struct{ Digest string }
			}
			raw, _ := os.ReadFile(data + "/image/index.json")
			if err := json.Unmarshal(raw, &index); err != nil || len(index.Manifests) == 0 {
				http.NotFound(w, r)
				return
			}
			if !strings.HasPrefix(digest, "sha256:") {
				digest = index.Manifests[0].Digest
			}
			var doc struct{ MediaType string }
			raw, _ = os.ReadFile(blob(digest))
			_ = json.Unmarshal(raw, &doc)
			mediaType = doc.MediaType
		}
		w.Header().Set("Content-Type", mediaType)
		w.Header().Set("Docker-Content-Digest", digest)
		http.ServeFile(w, r, filepath.Clean(blob(digest)))
	})
	server := &http.Server{Addr: ":443", TLSConfig: &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}}}
	log.Fatal(server.ListenAndServeTLS("", ""))
}
