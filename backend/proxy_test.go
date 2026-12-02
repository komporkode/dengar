package backend

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestAudioProxyHandler(t *testing.T) {
	// Mock upstream media server
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rangeHeader := r.Header.Get("Range")
		if rangeHeader == "bytes=0-4" {
			w.Header().Set("Content-Type", "audio/webm")
			w.Header().Set("Content-Range", "bytes 0-4/10")
			w.Header().Set("Content-Length", "5")
			w.WriteHeader(http.StatusPartialContent)
			w.Write([]byte("HELLO"))
			return
		}

		w.Header().Set("Content-Type", "audio/webm")
		w.Header().Set("Content-Length", "10")
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("HELLOWORLD"))
	}))
	defer upstream.Close()

	proxy := NewAudioProxyHandler()

	// 1. Test CORS preflight OPTIONS
	optReq := httptest.NewRequest(http.MethodOptions, "/api/audio-proxy", nil)
	optRec := httptest.NewRecorder()
	proxy.ServeHTTP(optRec, optReq)

	if optRec.Code != http.StatusNoContent {
		t.Errorf("Expected 204 for OPTIONS, got: %d", optRec.Code)
	}
	if optRec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Errorf("Expected CORS header '*', got: %s", optRec.Header().Get("Access-Control-Allow-Origin"))
	}

	// 2. Test GET stream with range
	getURL := "/api/audio-proxy?url=" + url.QueryEscape(upstream.URL)
	getReq := httptest.NewRequest(http.MethodGet, getURL, nil)
	getReq.Header.Set("Range", "bytes=0-4")
	getRec := httptest.NewRecorder()
	proxy.ServeHTTP(getRec, getReq)

	if getRec.Code != http.StatusPartialContent {
		t.Errorf("Expected 206 Partial Content, got: %d", getRec.Code)
	}
	if getRec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Errorf("Expected CORS header '*', got: %s", getRec.Header().Get("Access-Control-Allow-Origin"))
	}
	body, _ := io.ReadAll(getRec.Body)
	if string(body) != "HELLO" {
		t.Errorf("Expected 'HELLO', got: '%s'", string(body))
	}
}

func TestAudioProxyDoesNotCommitTruncatedPartialRange(t *testing.T) {
	chunkSize := 200 * 1024 // 200 KB (> MinValidAudioFileSize 128 KB)
	totalSize := 1024 * 1024
	payload := make([]byte, chunkSize)
	copy(payload, []byte("\x1A\x45\xDF\xA3")) // WebM magic bytes

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/webm")
		w.Header().Set("Content-Range", "bytes 0-204799/1048576")
		w.Header().Set("Content-Length", "204800")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(payload)
	}))
	defer upstream.Close()

	cacheMgr, err := NewAudioCacheManager(t.TempDir(), 50*1024*1024)
	if err != nil {
		t.Fatalf("NewAudioCacheManager failed: %v", err)
	}
	proxy := NewAudioProxyHandlerWithCache(cacheMgr)

	reqURL := "/api/audio-proxy?url=" + url.QueryEscape(upstream.URL) + "&video_id=vid-partial"
	req := httptest.NewRequest(http.MethodGet, reqURL, nil)
	req.Header.Set("Range", "bytes=0-204799")
	rec := httptest.NewRecorder()
	proxy.ServeHTTP(rec, req)

	if rec.Code != http.StatusPartialContent {
		t.Fatalf("Expected 206, got %d", rec.Code)
	}
	if _, _, found := cacheMgr.Get("vid-partial"); found {
		t.Fatalf("Expected truncated 206 partial chunk (%d/%d bytes) NOT to be committed as complete .cache file", chunkSize, totalSize)
	}
}

func TestAudioProxyCommitsComplete206Range(t *testing.T) {
	totalSize := 200 * 1024
	payload := make([]byte, totalSize)
	copy(payload, []byte("\x1A\x45\xDF\xA3"))

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "audio/webm")
		w.Header().Set("Content-Range", "bytes 0-204799/204800")
		w.Header().Set("Content-Length", "204800")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(payload)
	}))
	defer upstream.Close()

	cacheMgr, err := NewAudioCacheManager(t.TempDir(), 50*1024*1024)
	if err != nil {
		t.Fatalf("NewAudioCacheManager failed: %v", err)
	}
	proxy := NewAudioProxyHandlerWithCache(cacheMgr)

	reqURL := "/api/audio-proxy?url=" + url.QueryEscape(upstream.URL) + "&video_id=vid-full-206"
	req := httptest.NewRequest(http.MethodGet, reqURL, nil)
	req.Header.Set("Range", "bytes=0-")
	rec := httptest.NewRecorder()
	proxy.ServeHTTP(rec, req)

	if rec.Code != http.StatusPartialContent {
		t.Fatalf("Expected 206, got %d", rec.Code)
	}
	if _, _, found := cacheMgr.Get("vid-full-206"); !found {
		t.Fatalf("Expected complete 206 stream (0-204799/204800) to be committed to cache")
	}
}

