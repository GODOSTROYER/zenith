// Egress proxy for managed builds: named hosts on port 443, nothing else.
//
// It resolves names itself, refuses any answer that is not a public address, and connects to the address it checked, so a
// name cannot point a build at a private, link-local or metadata address. Plain http:// requests for an allowed host are
// sent over TLS, because package managers such as apt still ask that way.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"regexp"
	"strings"
	"sync/atomic"
	"time"
)

var hostName = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$`)

// Special-purpose ranges that the standard library's predicates do not cover.
var refused = func() []netip.Prefix {
	var out []netip.Prefix
	for _, p := range []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4"} {
		out = append(out, netip.MustParsePrefix(p))
	}
	return out
}()

// The network has no IPv6 route, so only public IPv4 is accepted; that also excludes mapped and translated forms.
func public(a netip.Addr) bool {
	if !a.Is4() || !a.IsGlobalUnicast() || a.IsPrivate() || a.IsLoopback() || a.IsLinkLocalUnicast() || a.IsMulticast() {
		return false
	}
	for _, p := range refused {
		if p.Contains(a) {
			return false
		}
	}
	return true
}

type proxy struct {
	hosts  map[string]bool
	lookup func(context.Context, string) ([]netip.Addr, error)
	dial   func(context.Context, string) (net.Conn, error)
	open   atomic.Int64
	client *http.Client
}

const maxOpen = 512

func newProxy(hosts []string, lookup func(context.Context, string) ([]netip.Addr, error), dial func(context.Context, string) (net.Conn, error)) (*proxy, error) {
	p := &proxy{hosts: map[string]bool{}, lookup: lookup, dial: dial}
	for _, h := range hosts {
		if !hostName.MatchString(h) {
			return nil, fmt.Errorf("host %q is not valid", h)
		}
		p.hosts[h] = true
	}
	if len(p.hosts) == 0 {
		return nil, errors.New("no host is allowed")
	}
	p.client = &http.Client{
		Transport:     &http.Transport{Proxy: nil, DialContext: func(ctx context.Context, _, address string) (net.Conn, error) { return p.connect(ctx, address) }, TLSHandshakeTimeout: 15 * time.Second, ResponseHeaderTimeout: time.Minute},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return p, nil
}

var errRefused = errors.New("refused")

func (p *proxy) connect(ctx context.Context, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil || port != "443" || !p.hosts[strings.ToLower(host)] {
		return nil, errRefused
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	addrs, err := p.lookup(ctx, strings.ToLower(host))
	if err != nil {
		return nil, errors.New("name not resolved")
	}
	for _, a := range addrs {
		if !public(a.Unmap()) {
			return nil, errRefused // one bad answer spoils the set
		}
	}
	for _, a := range addrs {
		if c, err := p.dial(ctx, net.JoinHostPort(a.Unmap().String(), "443")); err == nil {
			return c, nil
		}
	}
	return nil, errors.New("not reachable")
}

func (p *proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if p.open.Add(1) > maxOpen {
		p.open.Add(-1)
		http.Error(w, "busy", http.StatusServiceUnavailable)
		return
	}
	defer p.open.Add(-1)
	if r.Method == http.MethodConnect {
		p.tunnel(w, r)
		return
	}
	p.forward(w, r)
}

func deny(w http.ResponseWriter, r *http.Request, err error) {
	status := http.StatusBadGateway
	if errors.Is(err, errRefused) {
		status = http.StatusForbidden
	}
	log.Printf("%s %q %d", r.Method, r.Host, status)
	http.Error(w, http.StatusText(status), status)
}

func (p *proxy) tunnel(w http.ResponseWriter, r *http.Request) {
	up, err := p.connect(r.Context(), r.Host)
	if err != nil {
		deny(w, r, err)
		return
	}
	defer up.Close()
	down, buffered, err := http.NewResponseController(w).Hijack()
	if err != nil {
		return
	}
	defer down.Close()
	deadline := time.Now().Add(30 * time.Minute)
	_ = up.SetDeadline(deadline)
	_ = down.SetDeadline(deadline)
	if _, err = io.WriteString(down, "HTTP/1.1 200 Connection established\r\n\r\n"); err != nil {
		return
	}
	log.Printf("CONNECT %q 200", r.Host)
	done := make(chan struct{}, 2)
	go func() { _, _ = io.Copy(up, buffered); done <- struct{}{} }()
	go func() { _, _ = io.Copy(down, up); done <- struct{}{} }()
	<-done
}

func (p *proxy) forward(w http.ResponseWriter, r *http.Request) {
	host := strings.ToLower(r.URL.Hostname())
	if (r.Method != http.MethodGet && r.Method != http.MethodHead) || r.URL.Scheme != "http" || (r.URL.Port() != "" && r.URL.Port() != "80") || r.URL.User != nil || !p.hosts[host] {
		deny(w, r, errRefused)
		return
	}
	u := *r.URL
	u.Scheme, u.Host = "https", host
	req, err := http.NewRequestWithContext(r.Context(), r.Method, u.String(), nil)
	if err != nil {
		deny(w, r, errRefused)
		return
	}
	for _, h := range []string{"Accept", "Accept-Encoding", "If-Modified-Since", "If-None-Match", "If-Range", "Range", "User-Agent"} {
		if v := r.Header.Values(h); len(v) > 0 {
			req.Header[h] = v
		}
	}
	res, err := p.client.Do(req)
	if err != nil {
		if errors.Is(err, errRefused) {
			err = errRefused
		}
		deny(w, r, err)
		return
	}
	defer res.Body.Close()
	for k, v := range res.Header {
		if k != "Connection" && k != "Transfer-Encoding" && k != "Keep-Alive" {
			w.Header()[k] = v
		}
	}
	log.Printf("%s %q %d", r.Method, host, res.StatusCode)
	w.WriteHeader(res.StatusCode)
	_, _ = io.Copy(w, res.Body)
}

func main() {
	var servers []string
	for _, s := range strings.Split(os.Getenv("ZENITH_PROXY_RESOLVERS"), ",") {
		a, err := netip.ParseAddr(s)
		if err != nil {
			log.Fatal("ZENITH_PROXY_RESOLVERS must list addresses")
		}
		servers = append(servers, net.JoinHostPort(a.String(), "53"))
	}
	var next atomic.Uint64
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	resolver := &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
		return dialer.DialContext(ctx, network, servers[int(next.Add(1))%len(servers)])
	}}
	p, err := newProxy(strings.Split(os.Getenv("ZENITH_PROXY_HOSTS"), ","),
		func(ctx context.Context, host string) ([]netip.Addr, error) {
			return resolver.LookupNetIP(ctx, "ip4", host+".")
		},
		func(ctx context.Context, address string) (net.Conn, error) {
			return dialer.DialContext(ctx, "tcp4", address)
		})
	if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{Addr: os.Getenv("ZENITH_PROXY_LISTEN"), Handler: p, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: time.Minute, MaxHeaderBytes: 32 << 10}
	log.Fatal(server.ListenAndServe())
}
