package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
)

func status(t *testing.T, answers map[string]string, request string) (int, []string) {
	t.Helper()
	var dialed []string
	p, err := newProxy([]string{"good.example", "inside.example", "mixed.example"},
		func(_ context.Context, h string) ([]netip.Addr, error) {
			var out []netip.Addr
			for _, a := range []string{answers[h], answers[h+"#2"]} {
				if a != "" {
					out = append(out, netip.MustParseAddr(a))
				}
			}
			if len(out) == 0 {
				return nil, errors.New("none")
			}
			return out, nil
		},
		func(_ context.Context, a string) (net.Conn, error) {
			dialed = append(dialed, a)
			c, s := net.Pipe()
			go s.Close()
			return c, nil
		})
	if err != nil {
		t.Fatal(err)
	}
	s := httptest.NewServer(p)
	defer s.Close()
	c, err := net.Dial("tcp", s.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	fmt.Fprint(c, request)
	res, err := http.ReadResponse(bufio.NewReader(c), &http.Request{Method: "CONNECT"})
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, dialed
}

func TestProxy(t *testing.T) {
	answers := map[string]string{"good.example": "8.8.8.8", "inside.example": "10.80.32.7", "mixed.example": "8.8.8.8", "mixed.example#2": "169.254.169.254"}
	connect := func(h string) string { return "CONNECT " + h + " HTTP/1.1\r\nHost: " + h + "\r\n\r\n" }
	if code, dialed := status(t, answers, connect("good.example:443")); code != 200 || len(dialed) != 1 || dialed[0] != "8.8.8.8:443" {
		t.Fatal("allowed host", code, dialed)
	}
	for _, r := range []string{
		connect("good.example:80"), connect("other.example:443"), connect("inside.example:443"), connect("mixed.example:443"),
		connect("169.254.169.254:443"), connect("169.254.170.2:80"), connect("[::1]:443"), connect("sub.good.example:443"),
		"GET http://169.254.169.254/latest/meta-data/ HTTP/1.1\r\nHost: 169.254.169.254\r\n\r\n",
		"GET http://good.example:8080/ HTTP/1.1\r\nHost: good.example\r\n\r\n",
		"POST http://good.example/ HTTP/1.1\r\nHost: good.example\r\nContent-Length: 0\r\n\r\n",
		"GET http://inside.example/ HTTP/1.1\r\nHost: inside.example\r\n\r\n",
	} {
		if code, dialed := status(t, answers, r); code != 403 || len(dialed) != 0 {
			t.Fatalf("%q: %d %v", r, code, dialed)
		}
	}
}

func TestPublic(t *testing.T) {
	for _, a := range []string{"0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.169.254", "169.254.170.2", "172.16.0.1", "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::1", "fd00:ec2::254", "64:ff9b::a9fe:a9fe", "2600::1"} {
		if public(netip.MustParseAddr(a)) {
			t.Fatal(a)
		}
	}
	if !public(netip.MustParseAddr("1.1.1.1")) {
		t.Fatal("public address refused")
	}
}
