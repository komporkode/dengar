package backend

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestParsePlaylistURL(t *testing.T) {
	tests := []struct {
		url        string
		wantSource string
		wantID     string
		wantValid  bool
	}{
		{"https://www.youtube.com/playlist?list=PL12345ABC", "youtube", "PL12345ABC", true},
		{"https://music.youtube.com/playlist?list=RDCLAK5uy_xyz", "youtube", "RDCLAK5uy_xyz", true},
		{"https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abcd", "spotify", "37i9dQZF1DXcBWIGoYBM5M", true},
		{"https://open.spotify.com/intl-id/playlist/37i9dQZF1DXcBWIGoYBM5M", "spotify", "37i9dQZF1DXcBWIGoYBM5M", true},
		{"https://example.com/other", "", "", false},
	}

	for _, tc := range tests {
		source, id, valid := ParsePlaylistURL(tc.url)
		if valid != tc.wantValid || source != tc.wantSource || id != tc.wantID {
			t.Errorf("ParsePlaylistURL(%q) = (%q, %q, %v); want (%q, %q, %v)",
				tc.url, source, id, valid, tc.wantSource, tc.wantID, tc.wantValid)
		}
	}
}

func TestParseSpotifyEmbedHTML(t *testing.T) {
	mockHTML := `
<!DOCTYPE html>
<html>
<head>
<title>Spotify - Top Hits 2026</title>
<meta property="og:title" content="Top Hits 2026">
<meta property="og:description" content="Koleksi lagu terpopuler">
</head>
<body>
<script id="__NEXT_DATA__" type="application/json">
{
  "props": {
    "pageProps": {
      "state": {
        "data": {
          "entity": {
            "name": "Top Hits 2026",
            "trackList": [
              {"title": "Melompat Lebih Tinggi", "subtitle": "Sheila on 7", "duration": 190000},
              {"title": "Fix You", "subtitle": "Coldplay", "duration": 290000}
            ]
          }
        }
      }
    }
  }
}
</script>
</body>
</html>`

	name, desc, tracks, err := ParseSpotifyEmbedHTML(strings.NewReader(mockHTML))
	if err != nil {
		t.Fatalf("ParseSpotifyEmbedHTML error: %v", err)
	}
	_ = desc

	if name != "Top Hits 2026" {
		t.Errorf("Expected name 'Top Hits 2026', got %q", name)
	}

	if len(tracks) != 2 {
		t.Fatalf("Expected 2 tracks, got %d", len(tracks))
	}

	if tracks[0].Title != "Melompat Lebih Tinggi" || tracks[0].UploaderName != "Sheila on 7" {
		t.Errorf("Track 0 mismatch: %+v", tracks[0])
	}
	if tracks[1].Title != "Fix You" || tracks[1].UploaderName != "Coldplay" {
		t.Errorf("Track 1 mismatch: %+v", tracks[1])
	}
}

func TestImportYouTubePlaylistInvidiousFallback(t *testing.T) {
	invServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/playlists/PLTEST123" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"title": "Test Invidious Playlist",
			"description": "Imported via Invidious",
			"videos": [
				{
					"videoId": "abc123XYZ01",
					"title": "Song One",
					"author": "Artist One",
					"lengthSeconds": 215,
					"videoThumbnails": [{"url": "https://i.ytimg.com/vi/abc123XYZ01/hqdefault.jpg"}]
				}
			]
		}`))
	}))
	defer invServer.Close()

	pool := NewInstancePool([]string{}, []string{invServer.URL})
	svc := NewPlaylistImportServiceWithDeps(pool, nil)

	res, err := svc.Import("https://www.youtube.com/playlist?list=PLTEST123")
	if err != nil {
		t.Fatalf("Expected YouTube playlist import via Invidious pool to succeed, got error: %v", err)
	}
	if res.Name != "Test Invidious Playlist" || len(res.Tracks) != 1 {
		t.Fatalf("Unexpected playlist result: %+v", res)
	}
	if res.Tracks[0].ID != "abc123XYZ01" || res.Tracks[0].DurationFormatted != "03:35" {
		t.Errorf("Unexpected track item: %+v", res.Tracks[0])
	}
}

func TestResolveSpotifyTracksToYouTubeIDs(t *testing.T) {
	svc := NewPlaylistImportServiceWithDeps(nil, func(query, filterType string) (*SearchResponse, error) {
		return &SearchResponse{
			Items: []SearchResultItem{
				{
					ID:                "ytRealId999",
					Title:             "Fix You",
					UploaderName:      "Coldplay",
					Duration:          295,
					DurationFormatted: "04:55",
					ThumbnailURL:      "https://i.ytimg.com/vi/ytRealId999/hqdefault.jpg",
				},
			},
		}, nil
	})

	resolved := svc.ResolveSpotifyTracks([]SearchResultItem{
		{ID: "sp_0", Title: "Fix You", UploaderName: "Coldplay", Duration: 290},
	})
	if len(resolved) != 1 {
		t.Fatalf("Expected 1 resolved track, got %d", len(resolved))
	}
	if resolved[0].ID != "ytRealId999" {
		t.Errorf("Expected Spotify track to resolve to real YouTube ID 'ytRealId999', got '%s'", resolved[0].ID)
	}
}
