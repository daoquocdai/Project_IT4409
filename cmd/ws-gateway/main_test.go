package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGatewayRoutes(t *testing.T) {
	wsCalls := 0
	mux := gatewayRoutes(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		wsCalls++
		w.WriteHeader(http.StatusNoContent)
	}))
	for _, tc := range []struct {
		method string
		path   string
		status int
	}{
		{http.MethodGet, "/health", http.StatusOK},
		{http.MethodPost, "/health", http.StatusMethodNotAllowed},
		{http.MethodGet, "/ws", http.StatusNoContent},
		{http.MethodGet, "/other", http.StatusNotFound},
	} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, nil))
		if w.Code != tc.status {
			t.Errorf("%s %s: got %d, want %d", tc.method, tc.path, w.Code, tc.status)
		}
		if tc.status == http.StatusOK && (w.Header().Get("Content-Type") != "application/json" || w.Body.String() != `{"status":"ok"}`) {
			t.Errorf("unexpected health response: %v %s", w.Header(), w.Body.String())
		}
	}
	if wsCalls != 1 {
		t.Errorf("WebSocket handler called %d times, want 1", wsCalls)
	}
}
