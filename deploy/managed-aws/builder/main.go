// The one-use managed builder. It fetches one source archive, runs Kaniko on it and uploads one image archive.
//
// Repository code runs inside this container as root, next to this program, so nothing here is a security boundary: the
// task holds no AWS identity, the network admits only the proxy and S3, and the control plane enforces the deadline and
// verifies the output. The checks below only make ordinary mistakes fail early and clearly.
package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const (
	work      = "/kaniko/zenith"
	maxSource = 32 << 20
	maxOutput = 1 << 30
)

type job struct {
	Version      int    `json:"version"`
	SourceURL    string `json:"sourceUrl"`
	OutputURL    string `json:"outputUrl"`
	SourceDigest string `json:"sourceDigest"`
	ContextDir   string `json:"contextDir"`
	Dockerfile   string `json:"dockerfile"`
	TimeoutSec   int    `json:"timeoutSec"`
	ProxyURL     string `json:"proxyUrl"`
}

var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)
var relative = regexp.MustCompile(`^[A-Za-z0-9._/-]{1,400}$`)

func safePath(p string, dot bool) bool {
	return (dot && p == ".") || (relative.MatchString(p) && !path.IsAbs(p) && path.Clean(p) == p && p != "." && p != ".." && !strings.HasPrefix(p, "../"))
}

func parseJob(raw string) (job, error) {
	var j job
	d := json.NewDecoder(strings.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(&j); err != nil {
		return j, errors.New("the job is not valid")
	}
	for _, u := range []string{j.SourceURL, j.OutputURL} {
		if p, err := url.Parse(u); err != nil || p.Scheme != "https" || p.Host == "" {
			return j, errors.New("the job's links are not valid")
		}
	}
	proxy, err := url.Parse(j.ProxyURL)
	if err != nil || proxy.Scheme != "http" || proxy.Host == "" {
		return j, errors.New("the job's proxy is not valid")
	}
	if j.Version != 1 || !hex64.MatchString(j.SourceDigest) || !safePath(j.ContextDir, true) || !safePath(j.Dockerfile, false) || j.TimeoutSec < 5 || j.TimeoutSec > 3600 {
		return j, errors.New("the job is not valid")
	}
	return j, nil
}

func fetch(ctx context.Context, c *http.Client, link string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return nil, errors.New("the source link is not valid")
	}
	res, err := c.Do(req)
	if err != nil {
		return nil, errors.New("the source could not be fetched") // the error text would carry the signed link
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the source could not be fetched (status %d)", res.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, maxSource+1))
	if err != nil || len(b) > maxSource {
		return nil, errors.New("the source is incomplete or too large")
	}
	return b, nil
}

func extract(archive []byte, destination, expected string) error {
	sum := sha256.Sum256(archive)
	if hex.EncodeToString(sum[:]) != expected {
		return errors.New("the source does not match its digest")
	}
	zr, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		return errors.New("the source is not a ZIP archive")
	}
	seen, total := map[string]bool{}, uint64(0)
	for _, h := range zr.File {
		name := strings.TrimSuffix(h.Name, "/")
		if len(seen) >= 50000 || name == "" || path.IsAbs(name) || strings.ContainsAny(name, "\\\x00") || path.Clean(name) != name || name == ".." || strings.HasPrefix(name, "../") || seen[name] {
			return errors.New("the source archive holds an unsafe path")
		}
		seen[name] = true
		target := filepath.Join(destination, name)
		if h.Mode().IsDir() {
			if err = os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if !h.Mode().IsRegular() {
			return errors.New("the source archive holds a link or special entry")
		}
		if h.UncompressedSize64 > 256<<20 || total+h.UncompressedSize64 > 256<<20 {
			return errors.New("the unpacked source is too large")
		}
		total += h.UncompressedSize64
		if err = os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		mode := os.FileMode(0o644)
		if h.Mode()&0o111 != 0 {
			mode = 0o755
		}
		f, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
		if err != nil {
			return errors.New("the source archive holds conflicting paths")
		}
		var in io.ReadCloser
		if in, err = h.Open(); err == nil {
			// The declared size bounds the copy; reading to the end also checks the CRC.
			var n int64
			if n, err = io.Copy(f, io.LimitReader(in, int64(h.UncompressedSize64)+1)); err == nil && uint64(n) != h.UncompressedSize64 {
				err = io.ErrUnexpectedEOF
			}
			in.Close()
		}
		if closeErr := f.Close(); err != nil || closeErr != nil {
			return errors.New("the source could not be unpacked")
		}
	}
	if len(seen) == 0 {
		return errors.New("the source archive is empty")
	}
	return nil
}

// pack writes the image layout as a plain tar with fixed names and no metadata.
func pack(layout, output string) (int64, error) {
	out, err := os.OpenFile(output, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o600)
	if err != nil {
		return 0, err
	}
	defer out.Close()
	names := []string{"oci-layout", "index.json"}
	blobs, err := os.ReadDir(filepath.Join(layout, "blobs/sha256"))
	if err != nil {
		return 0, err
	}
	for _, b := range blobs {
		if hex64.MatchString(b.Name()) {
			names = append(names, "blobs/sha256/"+b.Name())
		}
	}
	tw, total := tar.NewWriter(out), int64(0)
	for _, name := range names {
		f, err := os.Open(filepath.Join(layout, name))
		if err != nil {
			return 0, err
		}
		info, err := f.Stat()
		if err == nil && !info.Mode().IsRegular() {
			err = errors.New("unexpected layout entry")
		}
		if err == nil {
			if total += info.Size() + 1024; total > maxOutput {
				err = errors.New("the image is larger than 1 GiB")
			}
		}
		if err == nil {
			err = tw.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: info.Size(), Typeflag: tar.TypeReg, Format: tar.FormatUSTAR})
		}
		if err == nil {
			_, err = io.CopyN(tw, f, info.Size())
		}
		f.Close()
		if err != nil {
			return 0, err
		}
	}
	if err = tw.Close(); err != nil {
		return 0, err
	}
	info, err := out.Stat()
	if err != nil {
		return 0, err
	}
	return info.Size(), nil
}

func upload(ctx context.Context, c *http.Client, link, file string, size int64) error {
	f, err := os.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, link, f)
	if err != nil {
		return errors.New("the output link is not valid")
	}
	req.ContentLength = size
	res, err := c.Do(req)
	if err != nil {
		return errors.New("the output could not be uploaded")
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("the output could not be uploaded (status %d)", res.StatusCode)
	}
	return nil
}

func run(ctx context.Context, j job) error {
	// S3 is reached directly through its private endpoint; only the build itself uses the proxy.
	client := &http.Client{Transport: &http.Transport{Proxy: nil, TLSHandshakeTimeout: 20 * time.Second}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	archive, err := fetch(ctx, client, j.SourceURL)
	if err != nil {
		return err
	}
	source, layout := work+"/source", work+"/layout"
	if err = os.MkdirAll(source, 0o755); err != nil {
		return err
	}
	if err = extract(archive, source, j.SourceDigest); err != nil {
		return err
	}
	args := []string{
		"--context=dir://" + filepath.Join(source, j.ContextDir), "--dockerfile=" + filepath.Join(source, j.Dockerfile),
		"--no-push", "--oci-layout-path=" + layout, "--custom-platform=linux/amd64", "--skip-unused-stages", "--log-format=text", "--verbosity=info",
	}
	env := []string{"PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/kaniko", "HOME=/root", "USER=root", "SSL_CERT_DIR=/kaniko/ssl/certs", "DOCKER_CONFIG=/kaniko/.docker/"}
	for _, name := range []string{"HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"} {
		env = append(env, name+"="+j.ProxyURL)
		args = append(args, "--build-arg="+name+"="+j.ProxyURL)
	}
	cmd := exec.CommandContext(ctx, "/kaniko/executor", args...)
	cmd.Env, cmd.Stdout, cmd.Stderr, cmd.Dir = env, os.Stdout, os.Stderr, "/"
	if err = cmd.Run(); err != nil {
		return errors.New("the image could not be built")
	}
	size, err := pack(layout, work+"/image.tar")
	if err != nil {
		return fmt.Errorf("the image could not be packed: %w", err)
	}
	return upload(ctx, client, j.OutputURL, work+"/image.tar", size)
}

func main() {
	j, err := parseJob(os.Getenv("ZENITH_BUILD_JOB"))
	if err != nil {
		fmt.Println("zenith:", err)
		os.Exit(3)
	}
	os.Unsetenv("ZENITH_BUILD_JOB")
	limit := time.Duration(j.TimeoutSec) * time.Second
	// This program is the container's first process: when it exits, everything the build started ends with it.
	time.AfterFunc(limit, func() {
		fmt.Println("zenith: the build reached its time limit")
		os.Exit(4)
	})
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	if err = run(ctx, j); err != nil {
		fmt.Println("zenith:", err)
		os.Exit(1)
	}
	fmt.Println("zenith: build output handed over")
}
