// Minimal deterministic beta canary app. No IAM calls, secrets, outbound network, dependencies or on-disk state.
package main

import (
	"fmt"
	"net/http"
	"time"
)

func main() {
	handler := http.NewServeMux()
	handler.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet { w.WriteHeader(http.StatusMethodNotAllowed); return }
		fmt.Fprintln(w, "ready")
	})
	handler.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" { http.NotFound(w,r);return }
		fmt.Fprintln(w, "Zenith managed AWS canary")
	})
	server := http.Server{Addr: ":8080", Handler: handler, ReadHeaderTimeout: 5*time.Second, WriteTimeout: 10*time.Second}
	if err:=server.ListenAndServe(); err != http.ErrServerClosed {panic("web listener stopped")}
}
