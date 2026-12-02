package main

import (
	"archive/zip"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	goruntime "runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"dengar/backend"

	wailsRuntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// App struct manages runtime context and backend services.
type App struct {
	ctx           context.Context
	search        *backend.SearchService
	resolver      *backend.StreamResolver
	storage          *backend.StorageService
	audioCache       *backend.AudioCacheManager
	discord          *backend.DiscordService
	playlistImporter *backend.PlaylistImportService
	recCacheMutex    sync.Mutex
	cachedRec        []backend.SearchResultItem
	lastRecFetch     time.Time
	homeFlight       *backend.SingleFlightGroup
	homeSearchFn     func(query, filterType string) (*backend.SearchResponse, error)
}

// HomeData holds sections for the personalized home feed.
type HomeData struct {
	TopPlayed   []backend.SearchResultItem `json:"topPlayed"`
	Recommended []backend.SearchResultItem `json:"recommended"`
}

// UpdateAsset holds information about a specific downloadable release asset.
type UpdateAsset struct {
	Name        string `json:"name"`
	DownloadURL string `json:"downloadUrl"`
	Size        int64  `json:"size"`
}

// UpdateInfo holds details for GitHub application release updates.
type UpdateInfo struct {
	CurrentVersion    string        `json:"currentVersion"`
	LatestVersion     string        `json:"latestVersion"`
	HasUpdate         bool          `json:"hasUpdate"`
	ReleaseURL        string        `json:"releaseUrl"`
	ReleaseNotes      string        `json:"releaseNotes"`
	PublishedAt       string        `json:"publishedAt"`
	DownloadURL       string        `json:"downloadUrl"`
	AssetFileName     string        `json:"assetFileName"`
	AssetSize         int64         `json:"assetSize"`
	Assets            []UpdateAsset `json:"assets"`
	IsInstalled       bool          `json:"isInstalled"`
	InstallerURL      string        `json:"installerUrl"`
	InstallerFileName string        `json:"installerFileName"`
	InstallerSize     int64         `json:"installerSize"`
	PortableURL       string        `json:"portableUrl"`
	PortableFileName  string        `json:"portableFileName"`
	PortableSize      int64         `json:"portableSize"`
}

var globalApp *App

// NewApp creates a new App application struct.
func NewApp() *App {
	pool := backend.NewInstancePool(nil, nil)
	searchSvc := backend.NewSearchService(nil, nil)
	resolverSvc := backend.NewStreamResolver(pool, 30*time.Minute)
	storageSvc, err := backend.NewStorageService("")
	if err != nil {
		println("Warning: failed to initialize storage:", err.Error())
	}
	audioCacheMgr, err := backend.NewAudioCacheManager("", 0)
	if err != nil {
		println("Warning: failed to initialize audio cache manager:", err.Error())
	}
	if audioCacheMgr != nil && storageSvc != nil {
		audioCacheMgr.SetPinnedFunc(storageSvc.GetPinnedTrackIDs)
	}
	discordSvc := backend.NewDiscordService("")
	playlistImportSvc := backend.NewPlaylistImportServiceWithDeps(pool, searchSvc.Search)

	app := &App{
		search:           searchSvc,
		resolver:         resolverSvc,
		storage:          storageSvc,
		audioCache:       audioCacheMgr,
		discord:          discordSvc,
		playlistImporter: playlistImportSvc,
		homeFlight:       backend.NewSingleFlightGroup(),
	}
	globalApp = app
	return app
}

// startup is called when the app starts.
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	setupWindowsAppIcon()
	go a.syncOfflineThumbnails()
}

// shutdown is called when the app closes.
func (a *App) shutdown(ctx context.Context) {
	removeWindowsTray()
}

// Search queries YouTube/Piped/Invidious instances for songs or videos with query caching.
func (a *App) Search(query string, filterType string) (*backend.SearchResponse, error) {
	return a.search.Search(query, filterType)
}

// SearchMore fetches subsequent pages of tracks using the continuation token.
func (a *App) SearchMore(continuationToken string) (*backend.SearchResponse, error) {
	return a.search.SearchMore(continuationToken)
}

// GetSearchSuggestions returns fast YouTube autocomplete suggestions for live search.
func (a *App) GetSearchSuggestions(query string) ([]string, error) {
	if a.search == nil {
		return []string{}, nil
	}
	return a.search.GetSuggestions(query)
}

// ReloadInstances forces failover rotation of active instances and triggers background refresh from registries.
func (a *App) ReloadInstances() error {
	if a.search != nil {
		a.search.ResetInstances()
	}
	if a.resolver != nil {
		a.resolver.ResetInstances()
	}
	return nil
}

// UpdateTaskbarPlayState synchronizes the Windows taskbar thumbnail toolbar play/pause button state.
func (a *App) UpdateTaskbarPlayState(isPlaying bool) {
	updateTaskbarThumbButtons(isPlaying)
}

// ProxyHandler returns the HTTP handler for proxying audio streams with CORS and local cache serving.
func (a *App) ProxyHandler() http.Handler {
	audioProxy := backend.NewAudioProxyHandlerWithCache(a.audioCache)
	coverProxy := backend.NewCoverProxyHandlerWithCache(a.audioCache)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/audio-proxy") {
			audioProxy.ServeHTTP(w, r)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/cover-proxy") {
			coverProxy.ServeHTTP(w, r)
			return
		}
		http.NotFound(w, r)
	})
}

// GetStream resolves streaming media URLs with local disk cache check, 30-min TTL caching and quality preference ("high" or "saver").
func (a *App) GetStream(videoID string, forceRefresh bool, quality string) (*backend.StreamResult, error) {
	if quality == "" {
		quality = "saver"
	}
	// 1. Check local disk cache first (offline instant play) only when not forcing refresh
	if !forceRefresh && a.audioCache != nil {
		if _, mime, found := a.audioCache.Get(videoID); found {
			meta := a.audioCache.GetMeta(videoID)
			return &backend.StreamResult{
				VideoID:   videoID,
				Title:     meta.Title,
				Artist:    meta.Artist,
				Duration:  meta.Duration,
				AudioURL:  fmt.Sprintf("/api/audio-proxy?cache_id=%s", videoID),
				Format:    mime,
				Quality:   quality,
			}, nil
		}
	}

	// 2. Resolve from upstream stream pool
	res, err := a.resolver.Resolve(videoID, forceRefresh, quality)
	if err != nil {
		return nil, err
	}

	// 3. Register pending metadata and pre-cache thumbnail (audio is cached via AudioProxyHandler TeeReader during playback)
	if a.audioCache != nil && res != nil && res.AudioURL != "" {
		a.audioCache.SetPendingMeta(videoID, backend.AudioCacheMeta{
			VideoID:      videoID,
			Title:        res.Title,
			Artist:       res.Artist,
			ThumbnailURL: res.Thumbnail,
			Duration:     res.Duration,
			Format:       res.Format,
		})
		if res.Thumbnail != "" {
			go func() {
				_ = a.audioCache.CacheThumbnail(videoID, res.Thumbnail)
			}()
		}
	}

	return res, nil
}

// PreloadTrack resolves a track and queues a background disk-cache download so upcoming tracks play gaplessly.
func (a *App) PreloadTrack(videoID string, quality string) error {
	vid := strings.TrimSpace(videoID)
	if vid == "" {
		return nil
	}
	if quality == "" {
		quality = "saver"
	}
	if a.audioCache != nil {
		if _, _, ok := a.audioCache.Get(vid); ok {
			return nil
		}
	}
	if a.resolver == nil {
		return nil
	}

	res, err := a.resolver.Resolve(vid, false, quality)
	if err != nil || res == nil || res.AudioURL == "" {
		return err
	}

	if a.audioCache != nil {
		a.audioCache.SetPendingMeta(vid, backend.AudioCacheMeta{
			VideoID:      vid,
			Title:        res.Title,
			Artist:       res.Artist,
			ThumbnailURL: res.Thumbnail,
			Duration:     res.Duration,
			Format:       res.Format,
		})
		a.audioCache.QueueBackgroundCacheWithThumb(vid, res.AudioURL, res.Title, res.Artist, res.Duration, res.Format, res.Thumbnail)
	}
	return nil
}

// GetPrimaryServerProvider returns the current active server provider in Smart Server Mode ("invidious" or "piped").
func (a *App) GetPrimaryServerProvider() string {
	if a.resolver == nil {
		return "invidious"
	}
	return a.resolver.GetPrimaryProvider()
}

// GetAudioCacheStats returns usage statistics of local audio disk cache.
func (a *App) GetAudioCacheStats() backend.AudioCacheStats {
	if a.audioCache == nil {
		return backend.AudioCacheStats{}
	}
	return a.audioCache.GetStats()
}

// ClearAudioCache empties all cached audio files on local disk.
func (a *App) ClearAudioCache() error {
	if a.audioCache == nil {
		return nil
	}
	return a.audioCache.Clear()
}

// SetAudioCacheLimit updates maximum disk cache size (in bytes).
func (a *App) SetAudioCacheLimit(limitBytes int64) error {
	if a.audioCache == nil {
		return nil
	}
	a.audioCache.SetLimit(limitBytes)
	return nil
}

// SelectAudioCacheFolder opens an OS native directory dialog to choose a custom audio cache directory.
func (a *App) SelectAudioCacheFolder() (string, error) {
	if a.ctx == nil {
		return "", fmt.Errorf("app context tidak tersedia")
	}
	defaultDir := ""
	if a.audioCache != nil {
		defaultDir = a.audioCache.GetDir()
	}
	selectedDir, err := wailsRuntime.OpenDirectoryDialog(a.ctx, wailsRuntime.OpenDialogOptions{
		DefaultDirectory: defaultDir,
		Title:            "Pilih Folder Cache Audio",
	})
	if err != nil {
		return "", err
	}
	return selectedDir, nil
}

// SetAudioCacheFolder updates the cache directory and optionally migrates existing cache files.
func (a *App) SetAudioCacheFolder(newDir string, moveExisting bool) error {
	if a.audioCache == nil {
		return fmt.Errorf("audio cache manager tidak tersedia")
	}
	return a.audioCache.SetCacheDir(newDir, moveExisting)
}

// ResetAudioCacheFolder resets the cache folder back to the system default cache directory.
func (a *App) ResetAudioCacheFolder() (string, error) {
	if a.audioCache == nil {
		return "", fmt.Errorf("audio cache manager tidak tersedia")
	}
	err := a.audioCache.ResetCacheDir(true)
	if err != nil {
		return "", err
	}
	return a.audioCache.GetDir(), nil
}

// GetAudioCacheDir returns the current active audio cache directory.
func (a *App) GetAudioCacheDir() string {
	if a.audioCache == nil {
		return backend.DefaultCacheDir()
	}
	return a.audioCache.GetDir()
}

// OpenAudioCacheFolder opens the active audio cache directory in the system file manager.
func (a *App) OpenAudioCacheFolder() error {
	dir := a.GetAudioCacheDir()
	if dir == "" {
		return fmt.Errorf("folder cache tidak ditemukan")
	}
	_ = os.MkdirAll(dir, 0755)

	switch goruntime.GOOS {
	case "windows":
		return exec.Command("explorer", filepath.Clean(dir)).Start()
	case "darwin":
		return exec.Command("open", filepath.Clean(dir)).Start()
	default:
		return exec.Command("xdg-open", filepath.Clean(dir)).Start()
	}
}

// PurgeTrackCache removes cached audio files for a specific track (e.g. if decoding failed).
func (a *App) PurgeTrackCache(videoID string) {
	if a.audioCache != nil {
		a.audioCache.Purge(videoID)
	}
}

// ShowAppWindow restores and shows the main application window.
func (a *App) ShowAppWindow() {
	if a.ctx != nil {
		wailsRuntime.WindowShow(a.ctx)
		wailsRuntime.WindowUnminimise(a.ctx)
	}
}

// HideAppWindow hides the main application window to background tray.
func (a *App) HideAppWindow() {
	if a.ctx != nil {
		wailsRuntime.WindowHide(a.ctx)
	}
}

// SetDiscordRPCEnabled updates the Discord Rich Presence toggle setting.
func (a *App) SetDiscordRPCEnabled(enabled bool) {
	if a.discord != nil {
		a.discord.SetEnabled(enabled)
	}
}

// UpdateDiscordActivity broadcasts current song playback status to Discord.
func (a *App) UpdateDiscordActivity(title, artist string, duration, elapsed float64, isPlaying bool) {
	if a.discord != nil {
		go func() {
			_ = a.discord.UpdateActivity(title, artist, int64(duration), int64(elapsed), isPlaying)
		}()
	}
}

// ClearDiscordActivity clears current Discord presence status.
func (a *App) ClearDiscordActivity() {
	if a.discord != nil {
		go func() {
			_ = a.discord.ClearActivity()
		}()
	}
}

// GetUserData loads bookmarks and playback history.
func (a *App) GetUserData() (*backend.UserData, error) {
	if a.storage == nil {
		return &backend.UserData{
			Favorites:  []backend.SearchResultItem{},
			History:    []backend.SearchResultItem{},
			Playlists:  []backend.Playlist{},
			PlayCounts: make(map[string]int),
		}, nil
	}
	return a.storage.Load()
}

// ToggleFavorite toggles favorite status for an item and returns true if now favorited.
func (a *App) ToggleFavorite(item backend.SearchResultItem) (bool, error) {
	if a.storage == nil {
		return false, nil
	}
	return a.storage.ToggleFavorite(item)
}

// AddToHistory adds a played track to local history.
func (a *App) AddToHistory(item backend.SearchResultItem) error {
	if a.storage == nil {
		return nil
	}
	return a.storage.AddHistory(item)
}

// RemoveHistory removes a specific track from local playback history.
func (a *App) RemoveHistory(videoID string) error {
	if a.storage == nil {
		return nil
	}
	return a.storage.RemoveHistory(videoID)
}

// ClearHistory removes all items from local playback history.
func (a *App) ClearHistory() error {
	if a.storage == nil {
		return nil
	}
	return a.storage.ClearHistory()
}

// RecordPlay records that a track was played and increments its play count.
func (a *App) RecordPlay(item backend.SearchResultItem) error {
	if a.storage == nil {
		return nil
	}
	return a.storage.RecordPlay(item)
}

// CreatePlaylist creates a new custom playlist.
func (a *App) CreatePlaylist(name, description string) (*backend.Playlist, error) {
	if a.storage == nil {
		return nil, fmt.Errorf("storage service unavailable")
	}
	return a.storage.CreatePlaylist(name, description)
}

// UpdatePlaylist updates a playlist's title and description.
func (a *App) UpdatePlaylist(id, name, description string) (*backend.Playlist, error) {
	if a.storage == nil {
		return nil, fmt.Errorf("storage service unavailable")
	}
	return a.storage.UpdatePlaylist(id, name, description)
}

// DeletePlaylist deletes a playlist by ID.
func (a *App) DeletePlaylist(id string) error {
	if a.storage == nil {
		return fmt.Errorf("storage service unavailable")
	}
	return a.storage.DeletePlaylist(id)
}

// AddTrackToPlaylist adds a track to a playlist.
func (a *App) AddTrackToPlaylist(playlistID string, track backend.SearchResultItem) error {
	if a.storage == nil {
		return fmt.Errorf("storage service unavailable")
	}
	return a.storage.AddTrackToPlaylist(playlistID, track)
}

// RemoveTrackFromPlaylist removes a track from a playlist.
func (a *App) RemoveTrackFromPlaylist(playlistID string, trackID string) error {
	if a.storage == nil {
		return fmt.Errorf("storage service unavailable")
	}
	return a.storage.RemoveTrackFromPlaylist(playlistID, trackID)
}

// ReorderPlaylistTracks persists a new track ordering for a playlist.
func (a *App) ReorderPlaylistTracks(playlistID string, trackIDs []string) error {
	if a.storage == nil {
		return fmt.Errorf("storage service unavailable")
	}
	return a.storage.ReorderPlaylistTracks(playlistID, trackIDs)
}

// RemoveTracksFromPlaylist removes multiple tracks from a playlist in one atomic write.
func (a *App) RemoveTracksFromPlaylist(playlistID string, trackIDs []string) error {
	if a.storage == nil {
		return fmt.Errorf("storage service unavailable")
	}
	return a.storage.RemoveTracksFromPlaylist(playlistID, trackIDs)
}

// ExportPlaylist exports a playlist as a portable Base64 share code.
func (a *App) ExportPlaylist(playlistID string) (string, error) {
	if a.storage == nil {
		return "", fmt.Errorf("storage service unavailable")
	}
	data, err := a.storage.Load()
	if err != nil {
		return "", err
	}
	for _, pl := range data.Playlists {
		if pl.ID == playlistID {
			exportData := struct {
				Name        string                     `json:"name"`
				Description string                     `json:"description"`
				Tracks      []backend.SearchResultItem `json:"tracks"`
			}{
				Name:        pl.Name,
				Description: pl.Description,
				Tracks:      pl.Tracks,
			}
			raw, err := json.Marshal(exportData)
			if err != nil {
				return "", err
			}
			return base64.StdEncoding.EncodeToString(raw), nil
		}
	}
	return "", fmt.Errorf("playlist not found: %s", playlistID)
}

// ImportPlaylist imports a playlist from a Base64 string or JSON payload.
func (a *App) ImportPlaylist(payload string) (*backend.Playlist, error) {
	if a.storage == nil {
		return nil, fmt.Errorf("storage service unavailable")
	}
	trimmed := strings.TrimSpace(payload)
	trimmed = strings.TrimPrefix(trimmed, "dengerin://playlist/")
	trimmed = strings.TrimPrefix(trimmed, "dengar://playlist/")

	raw, err := base64.StdEncoding.DecodeString(trimmed)
	if err != nil {
		raw = []byte(trimmed)
	}

	var imported struct {
		Name        string                     `json:"name"`
		Description string                     `json:"description"`
		Tracks      []backend.SearchResultItem `json:"tracks"`
	}
	if err := json.Unmarshal(raw, &imported); err != nil {
		return nil, fmt.Errorf("format playlist tidak valid: %v", err)
	}

	if imported.Name == "" {
		imported.Name = "Playlist Impor"
	}

	pl, err := a.storage.CreatePlaylist(imported.Name, imported.Description)
	if err != nil {
		return nil, err
	}

	for _, track := range imported.Tracks {
		_ = a.storage.AddTrackToPlaylist(pl.ID, track)
	}

	updatedData, err := a.storage.Load()
	if err == nil {
		for _, p := range updatedData.Playlists {
			if p.ID == pl.ID {
				return &p, nil
			}
		}
	}

	return pl, nil
}

// ImportExternalPlaylist fetches an external playlist from YouTube or Spotify embed and returns its tracklist.
func (a *App) ImportExternalPlaylist(rawURL string) (*backend.ImportedPlaylistResult, error) {
	if a.playlistImporter == nil {
		return nil, fmt.Errorf("layanan impor playlist tidak tersedia")
	}
	return a.playlistImporter.Import(rawURL)
}

// GetOfflineTracks returns all downloaded tracks currently stored in local audio cache.
func (a *App) GetOfflineTracks() ([]backend.SearchResultItem, error) {
	if a.audioCache == nil {
		return []backend.SearchResultItem{}, nil
	}

	cached := a.audioCache.GetCachedTracks()
	var userData *backend.UserData
	if a.storage != nil {
		userData, _ = a.storage.Load()
	}

	var results []backend.SearchResultItem
	for _, c := range cached {
		item := backend.SearchResultItem{
			ID:                c.VideoID,
			Title:             c.Title,
			UploaderName:      c.Artist,
			Duration:          c.Duration,
			DurationFormatted: backend.FormatDuration(c.Duration),
		}

		// Point to local cover proxy with cache_id and original thumbnail URL as fallback
		originalThumb := ""
		if userData != nil && userData.TrackMeta != nil {
			if meta, ok := userData.TrackMeta[c.VideoID]; ok {
				if item.Title == "" || item.Title == c.VideoID {
					item.Title = meta.Title
				}
				if item.UploaderName == "" {
					item.UploaderName = meta.UploaderName
				}
				if item.Duration == 0 {
					item.Duration = meta.Duration
					item.DurationFormatted = meta.DurationFormatted
				}
				originalThumb = meta.ThumbnailURL
			}
		}
		if originalThumb == "" && c.ThumbnailURL != "" {
			originalThumb = c.ThumbnailURL
		}

		if originalThumb != "" && !strings.HasPrefix(originalThumb, "/api/") {
			item.ThumbnailURL = fmt.Sprintf("/api/cover-proxy?cache_id=%s&url=%s", c.VideoID, url.QueryEscape(originalThumb))
		} else {
			item.ThumbnailURL = fmt.Sprintf("/api/cover-proxy?cache_id=%s", c.VideoID)
		}

		if item.Title == "" {
			item.Title = "Lagu Offline (" + c.VideoID + ")"
		}
		if item.UploaderName == "" {
			item.UploaderName = "Artis Lokal"
		}
		results = append(results, item)
	}
	return results, nil
}

// SaveTrackOffline saves a track permanently for offline listening and downloads its stream.
func (a *App) SaveTrackOffline(item backend.SearchResultItem) error {
	if a.audioCache == nil {
		return fmt.Errorf("layanan cache audio tidak tersedia")
	}

	// If already in cache, just ensure pinned & thumbnail cached
	if _, _, ok := a.audioCache.Get(item.ID); ok {
		if a.storage != nil {
			_ = a.storage.PinTrackOffline(item)
		}
		if item.ThumbnailURL != "" {
			go func() {
				_ = a.audioCache.CacheThumbnail(item.ID, item.ThumbnailURL)
			}()
		}
		return nil
	}

	if a.resolver == nil {
		return fmt.Errorf("layanan streaming tidak tersedia")
	}

	res, err := a.resolver.Resolve(item.ID, false, "high")
	if err != nil || res == nil || res.AudioURL == "" {
		return fmt.Errorf("gagal mendapatkan stream audio untuk disimpan offline")
	}

	a.audioCache.SetPendingMeta(item.ID, backend.AudioCacheMeta{
		VideoID:      item.ID,
		Title:        item.Title,
		Artist:       item.UploaderName,
		ThumbnailURL: item.ThumbnailURL,
		Duration:     item.Duration,
		Format:       res.Format,
	})

	if err := a.audioCache.DownloadAndCommitSync(item.ID, res.AudioURL, item.Title, item.UploaderName, item.Duration, res.Format, item.ThumbnailURL); err != nil {
		return fmt.Errorf("gagal mengunduh audio offline: %w", err)
	}

	if a.storage != nil {
		_ = a.storage.PinTrackOffline(item)
	}

	return nil
}

// RemoveOfflineTrack removes an offline track from cache and unpins it from storage.
func (a *App) RemoveOfflineTrack(videoID string) error {
	if a.storage != nil {
		_ = a.storage.UnpinTrackOffline(videoID)
	}
	if a.audioCache != nil {
		a.audioCache.Purge(videoID)
	}
	return nil
}

// IsTrackOffline checks whether a track is fully cached on disk.
func (a *App) IsTrackOffline(videoID string) bool {
	if a.audioCache == nil {
		return false
	}
	_, _, ok := a.audioCache.Get(videoID)
	return ok
}

// syncOfflineThumbnails scans all offline tracks and caches missing thumbnails.
func (a *App) syncOfflineThumbnails() {
	if a.audioCache == nil {
		return
	}
	fallbackMap := make(map[string]string)
	if a.storage != nil {
		if ud, err := a.storage.Load(); err == nil && ud != nil {
			for vid, meta := range ud.TrackMeta {
				if meta.ThumbnailURL != "" && !strings.HasPrefix(meta.ThumbnailURL, "/api/") {
					fallbackMap[vid] = meta.ThumbnailURL
				}
			}
		}
	}
	a.audioCache.SyncThumbnails(fallbackMap)
}


// GetHomeData returns personalized recommendations and frequently played tracks with 2-hour cache.
func (a *App) GetHomeData() (*HomeData, error) {
	return a.getHomeDataInternal(false)
}

// RefreshHomeData forces fresh recommendations directly from network.
func (a *App) RefreshHomeData() (*HomeData, error) {
	return a.getHomeDataInternal(true)
}

func (a *App) getHomeDataInternal(forceRefresh bool) (*HomeData, error) {
	if a.storage == nil {
		return &HomeData{
			TopPlayed:   []backend.SearchResultItem{},
			Recommended: []backend.SearchResultItem{},
		}, nil
	}

	// Deduplicate concurrent HomeSections / ForYouView requests
	a.recCacheMutex.Lock()
	if a.homeFlight == nil {
		a.homeFlight = backend.NewSingleFlightGroup()
	}
	flight := a.homeFlight
	a.recCacheMutex.Unlock()

	flightKey := "home"
	if forceRefresh {
		flightKey = "home:refresh"
	}

	val, err := flight.Do(flightKey, func() (interface{}, error) {
		result := &HomeData{
			TopPlayed:   a.storage.GetTopPlayed(8),
			Recommended: []backend.SearchResultItem{},
		}

		// Check recommendation in-memory cache (30-minute TTL, can be refreshed manually)
		a.recCacheMutex.Lock()
		if !forceRefresh && len(a.cachedRec) > 0 && time.Since(a.lastRecFetch) < 30*time.Minute {
			result.Recommended = a.cachedRec
			a.recCacheMutex.Unlock()
			return result, nil
		}
		a.recCacheMutex.Unlock()

		searchFn := a.homeSearchFn
		if searchFn == nil && a.search != nil {
			searchFn = a.search.Search
		}
		if searchFn == nil {
			if len(result.TopPlayed) == 0 {
				return nil, fmt.Errorf("layanan pencarian tidak tersedia")
			}
			return result, nil
		}

		userData, _ := a.storage.Load()
		artistMap := make(map[string]int)

		// 1. Top Played: heaviest weight (+3 per track)
		for _, item := range result.TopPlayed {
			if item.UploaderName != "" {
				artistMap[item.UploaderName] += 3
			}
		}

		// 2. Favorites: high affinity (+2 per favorited track)
		if userData != nil {
			for _, item := range userData.Favorites {
				if item.UploaderName != "" {
					artistMap[item.UploaderName] += 2
				}
			}

			// 3. Recent History: (+1 for most recent tracks)
			for i, item := range userData.History {
				if item.UploaderName != "" && i < 10 {
					artistMap[item.UploaderName] += 1
				}
			}
		}

		// Sort artists by affinity score descending (highest affinity first)
		type scoredArtist struct {
			name  string
			score int
		}
		var scoredList []scoredArtist
		for name, score := range artistMap {
			scoredList = append(scoredList, scoredArtist{name: name, score: score})
		}
		sort.Slice(scoredList, func(i, j int) bool {
			return scoredList[i].score > scoredList[j].score
		})

		var topArtists []string
		for i := 0; i < len(scoredList) && i < 6; i++ {
			topArtists = append(topArtists, scoredList[i].name)
		}

		seenIDs := make(map[string]bool)
		for _, item := range result.TopPlayed {
			seenIDs[item.ID] = true
		}

		recTracks := buildRecommendedTracks(topArtists, searchFn, seenIDs)

		if len(recTracks) > 0 {
			a.recCacheMutex.Lock()
			a.cachedRec = recTracks
			a.lastRecFetch = time.Now()
			a.recCacheMutex.Unlock()
		} else if len(result.TopPlayed) == 0 {
			return nil, fmt.Errorf("gagal memuat rekomendasi lagu dari server")
		}

		result.Recommended = recTracks
		return result, nil
	})

	if err != nil {
		return nil, err
	}
	return val.(*HomeData), nil
}

// buildRecommendedTracks builds a diverse, interleaved multi-artist FYP recommendation feed.
// It limits each artist to at most 2 tracks, fetches mixes/related tracks concurrently, and shuffles the result.
func buildRecommendedTracks(
	topArtists []string,
	searchFn func(query, filterType string) (*backend.SearchResponse, error),
	seenIDs map[string]bool,
) []backend.SearchResultItem {
	if seenIDs == nil {
		seenIDs = make(map[string]bool)
	}

	type artistPool struct {
		artist string
		items  []backend.SearchResultItem
	}

	maxArtists := 6
	if len(topArtists) < maxArtists {
		maxArtists = len(topArtists)
	}

	fetchPoolsConcurrently := func(queries []string, labels []string, maxPerPool int) []artistPool {
		if len(queries) == 0 {
			return nil
		}
		raw := make([]artistPool, len(queries))
		sem := make(chan struct{}, 4)
		var wg sync.WaitGroup

		for i, q := range queries {
			wg.Add(1)
			go func(idx int, query, label string) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()

				resp, err := searchFn(query, "music")
				if err == nil && resp != nil && len(resp.Items) > 0 {
					var valid []backend.SearchResultItem
					for _, item := range resp.Items {
						if !seenIDs[item.ID] && backend.IsMusicTrack(item.Title, item.UploaderName, item.Duration, "") {
							valid = append(valid, item)
							if len(valid) >= maxPerPool {
								break
							}
						}
					}
					if len(valid) > 0 {
						raw[idx] = artistPool{artist: label, items: valid}
					}
				}
			}(i, q, labels[i])
		}
		wg.Wait()

		var out []artistPool
		for _, p := range raw {
			if len(p.items) > 0 {
				out = append(out, p)
			}
		}
		return out
	}

	var artistQueries []string
	var artistLabels []string
	for i := 0; i < maxArtists; i++ {
		artist := topArtists[i]
		query := artist
		if i%2 == 1 {
			query = artist + " lagu"
		}
		artistQueries = append(artistQueries, query)
		artistLabels = append(artistLabels, artist)
	}
	pools := fetchPoolsConcurrently(artistQueries, artistLabels, 4)

	// Cold-start fallback if user has few or no artists
	if len(pools) < 3 {
		fallbacks := []string{"Top Hits Indonesia", "Viral Music Hits", "Lagu Populer Indonesia", "Indie Music Indonesia"}
		fbPools := fetchPoolsConcurrently(fallbacks, fallbacks, 3)
		for _, p := range fbPools {
			pools = append(pools, p)
			if len(pools) >= 5 {
				break
			}
		}
	}

	// Multi-artist round-robin interleaving (max 2 songs per artist)
	var interleaved []backend.SearchResultItem
	artistCounts := make(map[string]int)

	for round := 0; round < 2; round++ {
		for _, pool := range pools {
			var picked *backend.SearchResultItem
			for _, item := range pool.items {
				if !seenIDs[item.ID] {
					currentCount := artistCounts[item.UploaderName]
					if currentCount < 2 {
						picked = &item
						break
					}
				}
			}
			if picked != nil {
				seenIDs[picked.ID] = true
				artistCounts[picked.UploaderName]++
				interleaved = append(interleaved, *picked)
				if len(interleaved) >= 16 {
					break
				}
			}
		}
		if len(interleaved) >= 16 {
			break
		}
	}

	// In case we still have room (< 12), fill with any remaining unseen items obeying the cap
	if len(interleaved) < 12 {
		for _, pool := range pools {
			for _, item := range pool.items {
				if !seenIDs[item.ID] && artistCounts[item.UploaderName] < 2 {
					seenIDs[item.ID] = true
					artistCounts[item.UploaderName]++
					interleaved = append(interleaved, item)
					if len(interleaved) >= 16 {
						break
					}
				}
			}
			if len(interleaved) >= 16 {
				break
			}
		}
	}

	// Fisher-Yates dynamic shuffle so feed feels fresh on each refresh
	if len(interleaved) > 1 {
		r := rand.New(rand.NewSource(time.Now().UnixNano()))
		for i := len(interleaved) - 1; i > 0; i-- {
			j := r.Intn(i + 1)
			interleaved[i], interleaved[j] = interleaved[j], interleaved[i]
		}
	}

	return interleaved
}

// isVersionNewer returns true if candidate is strictly newer than current according to semantic versioning.
func isVersionNewer(candidate, current string) bool {
	cleanCandidate := strings.TrimPrefix(strings.TrimSpace(candidate), "v")
	cleanCurrent := strings.TrimPrefix(strings.TrimSpace(current), "v")

	if cleanCandidate == "" || cleanCandidate == cleanCurrent {
		return false
	}

	partsCandidate := strings.Split(cleanCandidate, ".")
	partsCurrent := strings.Split(cleanCurrent, ".")

	maxLen := len(partsCandidate)
	if len(partsCurrent) > maxLen {
		maxLen = len(partsCurrent)
	}

	for i := 0; i < maxLen; i++ {
		var numCand, numCurr int
		if i < len(partsCandidate) {
			numCand, _ = strconv.Atoi(partsCandidate[i])
		}
		if i < len(partsCurrent) {
			numCurr, _ = strconv.Atoi(partsCurrent[i])
		}
		if numCand > numCurr {
			return true
		}
		if numCand < numCurr {
			return false
		}
	}
	return false
}

// CheckForUpdates checks GitHub releases API for newer version of Dengerin.
func (a *App) CheckForUpdates() (*UpdateInfo, error) {
	const currentVersion = "v1.5.0"
	client := &http.Client{Timeout: 6 * time.Second}
	req, err := http.NewRequest("GET", "https://api.github.com/repos/komporkode/dengar/releases/latest", nil)
	if err != nil {
		return &UpdateInfo{CurrentVersion: currentVersion, HasUpdate: false}, nil
	}
	req.Header.Set("User-Agent", "Dengerin-Desktop-App")

	resp, err := client.Do(req)
	if err != nil {
		return &UpdateInfo{CurrentVersion: currentVersion, HasUpdate: false}, nil
	}
	defer resp.Body.Close()

	execPath, _ := os.Executable()
	isInstalled := false
	if execPath != "" {
		execLower := strings.ToLower(execPath)
		execDir := filepath.Dir(execPath)
		// Check standard installation paths or presence of uninstaller in the app directory
		isInstalled = strings.Contains(execLower, "program files") ||
			strings.Contains(execLower, "appdata\\local\\programs") ||
			strings.Contains(execLower, "appdata/local/programs")

		if !isInstalled {
			uninstPath := filepath.Join(execDir, "uninstall.exe")
			if _, err := os.Stat(uninstPath); err == nil {
				isInstalled = true
			}
		}
	}

	if resp.StatusCode == http.StatusForbidden {
		return &UpdateInfo{
			CurrentVersion: currentVersion,
			HasUpdate:      false,
			IsInstalled:    isInstalled,
			ReleaseNotes:   "Limit pemeriksaan GitHub tercapai. Silakan coba lagi beberapa saat lagi.",
		}, fmt.Errorf("limit pemeriksaan GitHub tercapai (rate limit exceeded)")
	}

	if resp.StatusCode != http.StatusOK {
		return &UpdateInfo{CurrentVersion: currentVersion, HasUpdate: false, IsInstalled: isInstalled}, fmt.Errorf("server GitHub merespons HTTP %d", resp.StatusCode)
	}

	var release struct {
		TagName string `json:"tag_name"`
		HTMLURL string `json:"html_url"`
		Body    string `json:"body"`
		PubAt   string `json:"published_at"`
		Assets  []struct {
			Name               string `json:"name"`
			Size               int64  `json:"size"`
			BrowserDownloadURL string `json:"browser_download_url"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&release); err != nil {
		return &UpdateInfo{CurrentVersion: currentVersion, HasUpdate: false, IsInstalled: isInstalled}, nil
	}

	hasUpdate := isVersionNewer(release.TagName, currentVersion)

	var assets []UpdateAsset
	var installerURL, installerFileName string
	var installerSize int64
	var portableURL, portableFileName string
	var portableSize int64

	osKeyword := "windows"
	switch goruntime.GOOS {
	case "darwin":
		osKeyword = "macos"
	case "linux":
		osKeyword = "linux"
	}

	for _, ast := range release.Assets {
		assets = append(assets, UpdateAsset{
			Name:        ast.Name,
			DownloadURL: ast.BrowserDownloadURL,
			Size:        ast.Size,
		})
		nameLower := strings.ToLower(ast.Name)
		if strings.Contains(nameLower, osKeyword) || (goruntime.GOOS == "windows" && (strings.HasSuffix(nameLower, ".exe") || strings.HasSuffix(nameLower, ".zip"))) {
			if strings.HasSuffix(nameLower, ".exe") && (strings.Contains(nameLower, "installer") || strings.Contains(nameLower, "setup")) {
				installerURL = ast.BrowserDownloadURL
				installerFileName = ast.Name
				installerSize = ast.Size
			} else if strings.HasSuffix(nameLower, ".zip") || strings.Contains(nameLower, "portable") {
				portableURL = ast.BrowserDownloadURL
				portableFileName = ast.Name
				portableSize = ast.Size
			} else if installerURL == "" && strings.HasSuffix(nameLower, ".exe") {
				installerURL = ast.BrowserDownloadURL
				installerFileName = ast.Name
				installerSize = ast.Size
			}
		}
	}

	// Select primary download URL matching running mode
	var matchedURL, matchedFileName string
	var matchedSize int64

	if isInstalled && installerURL != "" {
		matchedURL = installerURL
		matchedFileName = installerFileName
		matchedSize = installerSize
	} else if !isInstalled && portableURL != "" {
		matchedURL = portableURL
		matchedFileName = portableFileName
		matchedSize = portableSize
	} else if portableURL != "" {
		matchedURL = portableURL
		matchedFileName = portableFileName
		matchedSize = portableSize
	} else if installerURL != "" {
		matchedURL = installerURL
		matchedFileName = installerFileName
		matchedSize = installerSize
	} else if len(assets) > 0 {
		matchedURL = assets[0].DownloadURL
		matchedFileName = assets[0].Name
		matchedSize = assets[0].Size
	}

	return &UpdateInfo{
		CurrentVersion:    currentVersion,
		LatestVersion:     release.TagName,
		HasUpdate:         hasUpdate,
		ReleaseURL:        release.HTMLURL,
		ReleaseNotes:      release.Body,
		PublishedAt:       release.PubAt,
		DownloadURL:       matchedURL,
		AssetFileName:     matchedFileName,
		AssetSize:         matchedSize,
		Assets:            assets,
		IsInstalled:       isInstalled,
		InstallerURL:      installerURL,
		InstallerFileName: installerFileName,
		InstallerSize:     installerSize,
		PortableURL:       portableURL,
		PortableFileName:  portableFileName,
		PortableSize:      portableSize,
	}, nil
}

// DownloadProgressEvent carries real-time download status to the frontend.
type DownloadProgressEvent struct {
	Downloaded int64  `json:"downloaded"`
	Total      int64  `json:"total"`
	Percent    int    `json:"percent"`
	SpeedBps   int64  `json:"speedBps"`
	SpeedText  string `json:"speedText"`
	FileName   string `json:"fileName"`
}

func formatDownloadSpeed(bytesPerSec int64) string {
	if bytesPerSec <= 0 {
		return ""
	}
	const (
		kb = 1024
		mb = 1024 * kb
	)
	if bytesPerSec >= mb {
		return fmt.Sprintf("%.1f MB/s", float64(bytesPerSec)/float64(mb))
	}
	return fmt.Sprintf("%d KB/s", bytesPerSec/kb)
}

// DownloadUpdate downloads the update file directly to the user's Downloads folder,
// emits live progress events, and returns the full absolute path of the saved file.
func (a *App) DownloadUpdate(downloadURL, fileName string) (string, error) {
	if downloadURL == "" {
		return "", fmt.Errorf("URL unduhan tidak valid atau kosong")
	}

	homeDir, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("tidak dapat menemukan direktori pengguna: %w", err)
	}

	downloadsDir := filepath.Join(homeDir, "Downloads")
	if _, err := os.Stat(downloadsDir); os.IsNotExist(err) {
		downloadsDir = homeDir
	}

	if fileName == "" {
		fileName = "dengerin-update.zip"
	}
	targetPath := filepath.Join(downloadsDir, fileName)

	client := &http.Client{
		Timeout: 10 * time.Minute,
	}

	req, err := http.NewRequest("GET", downloadURL, nil)
	if err != nil {
		return "", fmt.Errorf("gagal membuat request unduhan: %w", err)
	}
	req.Header.Set("User-Agent", "Dengerin-Desktop-App")

	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("koneksi unduhan gagal: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("server merespons dengan status HTTP %d", resp.StatusCode)
	}

	outFile, err := os.Create(targetPath)
	if err != nil {
		return "", fmt.Errorf("gagal membuat file di folder Downloads: %w", err)
	}
	defer outFile.Close()

	total := resp.ContentLength
	buf := make([]byte, 32*1024)
	var downloaded int64
	lastEmitTime := time.Now()
	lastDownloaded := int64(0)
	var currentSpeedText string

	// Emit initial progress event
	wailsRuntime.EventsEmit(a.ctx, "update:download-progress", DownloadProgressEvent{
		Downloaded: 0,
		Total:      total,
		Percent:    0,
		SpeedText:  "Menghubungkan...",
		FileName:   fileName,
	})

	for {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if _, writeErr := outFile.Write(buf[:n]); writeErr != nil {
				return "", fmt.Errorf("gagal menulis file unduhan: %w", writeErr)
			}
			downloaded += int64(n)

			now := time.Now()
			if now.Sub(lastEmitTime) >= 150*time.Millisecond || readErr != nil {
				duration := now.Sub(lastEmitTime).Seconds()
				if duration > 0 {
					speedBps := int64(float64(downloaded-lastDownloaded) / duration)
					currentSpeedText = formatDownloadSpeed(speedBps)
				}
				lastEmitTime = now
				lastDownloaded = downloaded

				percent := 0
				if total > 0 {
					percent = int(float64(downloaded) / float64(total) * 100)
					if percent > 100 {
						percent = 100
					}
				}

				wailsRuntime.EventsEmit(a.ctx, "update:download-progress", DownloadProgressEvent{
					Downloaded: downloaded,
					Total:      total,
					Percent:    percent,
					SpeedText:  currentSpeedText,
					FileName:   fileName,
				})
			}
		}

		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return "", fmt.Errorf("koneksi unduhan terputus: %w", readErr)
		}
	}

	wailsRuntime.EventsEmit(a.ctx, "update:download-complete", targetPath)
	return targetPath, nil
}

// OpenInFolder reveals the downloaded update file in the system file manager (Explorer, Finder, xdg-open).
func (a *App) OpenInFolder(filePath string) error {
	if filePath == "" {
		return fmt.Errorf("file path kosong")
	}

	cleanPath := filepath.Clean(filePath)

	switch goruntime.GOOS {
	case "windows":
		return exec.Command("explorer", "/select,", cleanPath).Start()
	case "darwin":
		return exec.Command("open", "-R", cleanPath).Start()
	default:
		dir := filepath.Dir(cleanPath)
		return exec.Command("xdg-open", dir).Start()
	}
}

// ApplyUpdateAndRestart extracts the updated binary or runs the installer, applies it in-place, and restarts the application.
func (a *App) ApplyUpdateAndRestart(filePath string) error {
	if filePath == "" {
		return fmt.Errorf("path file pembaruan kosong")
	}

	cleanPath := filepath.Clean(filePath)
	if _, err := os.Stat(cleanPath); os.IsNotExist(err) {
		return fmt.Errorf("file pembaruan tidak ditemukan: %s", cleanPath)
	}

	execPath, err := os.Executable()
	if err != nil {
		return fmt.Errorf("gagal mendapatkan path eksekusi aplikasi: %w", err)
	}

	ext := strings.ToLower(filepath.Ext(cleanPath))

	switch goruntime.GOOS {
	case "windows":
		// Case 1: Downloaded asset is an installer (.exe)
		if ext == ".exe" {
			targetDir := filepath.Dir(execPath)
			tempDir := os.TempDir()
			updaterBat := filepath.Join(tempDir, fmt.Sprintf("dengerin_install_%d.bat", time.Now().UnixNano()))
			pid := os.Getpid()

			// Batch script that gracefully waits for the running instance to close,
			// runs the NSIS installer silently (/S) for seamless in-place upgrade,
			// and automatically launches the newly updated Dengerin!
			batContent := fmt.Sprintf(`@echo off
setlocal enabledelayedexpansion

set "PID=%d"
set "INSTALLER=%s"
set "CURR=%s"
set "CURR_DIR=%s"

:: 1. Wait for Dengerin process to terminate cleanly
if not "%%PID%%"=="" (
    for /L %%%%i in (1,1,30) do (
        tasklist /fi "PID eq %%PID%%" 2>NUL | find /I "%%PID%%" >NUL
        if errorlevel 1 goto :proc_done
        timeout /t 1 /nobreak >NUL
    )
)
:proc_done

:: 2. Run installer silently (/S) to upgrade in-place
"!INSTALLER!" /S

:: 3. Wait a brief moment for installer to finish writing files
timeout /t 3 /nobreak >NUL

:: 4. Start the updated application
cd /d "!CURR_DIR!"
if exist "!CURR!" (
    start "" "!CURR!"
) else (
    start "" "!INSTALLER!"
)

:: 5. Self-destruct
(goto) 2>nul & del "%%~f0"
`, pid, cleanPath, execPath, targetDir)

			if err := os.WriteFile(updaterBat, []byte(batContent), 0755); err != nil {
				// Fallback: launch installer directly
				return exec.Command("cmd.exe", "/c", "start", "", cleanPath).Start()
			}

			isProtected := strings.Contains(strings.ToLower(execPath), "program files")
			if isProtected {
				psCmd := fmt.Sprintf(`Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "`+"`\"%s`\""+`" -Verb RunAs`, updaterBat)
				_ = exec.Command("powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-Command", psCmd).Start()
			} else {
				_ = exec.Command("cmd.exe", "/c", updaterBat).Start()
			}

			go func() {
				time.Sleep(400 * time.Millisecond)
				wailsRuntime.Quit(a.ctx)
			}()
			return nil
		}

		// Case 2: Downloaded asset is a .zip archive - extract biner to %TEMP% and run updater
		if ext == ".zip" {
			r, err := zip.OpenReader(cleanPath)
			if err != nil {
				return fmt.Errorf("gagal membuka file zip pembaruan: %w", err)
			}
			defer r.Close()

			tempDir := os.TempDir()
			updateExePath := filepath.Join(tempDir, fmt.Sprintf("dengerin_new_%d.exe", time.Now().UnixNano()))

			var foundExe bool
			for _, f := range r.File {
				nameLower := strings.ToLower(filepath.Base(f.Name))
				if nameLower == "dengerin.exe" || nameLower == "dengar.exe" || strings.HasSuffix(nameLower, ".exe") {
					rc, err := f.Open()
					if err != nil {
						return fmt.Errorf("gagal membaca biner baru dari zip: %w", err)
					}
					outFile, err := os.OpenFile(updateExePath, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, f.Mode())
					if err != nil {
						rc.Close()
						return fmt.Errorf("gagal mengekstrak biner baru: %w", err)
					}
					_, err = io.Copy(outFile, rc)
					outFile.Close()
					rc.Close()
					if err != nil {
						return fmt.Errorf("gagal menyimpan biner baru: %w", err)
					}
					foundExe = true
					break
				}
			}

			if !foundExe {
				// No exe found in zip, fallback to opening folder
				return a.OpenInFolder(cleanPath)
			}

			// Generate robust updater batch script in %TEMP%
			updaterBat := filepath.Join(tempDir, fmt.Sprintf("dengerin_updater_%d.bat", time.Now().UnixNano()))
			pid := os.Getpid()
			baseName := filepath.Base(execPath)
			targetDir := filepath.Dir(execPath)

			batContent := fmt.Sprintf(`@echo off
setlocal enabledelayedexpansion

set "PID=%d"
set "NEW=%s"
set "CURR=%s"
set "CURR_DIR=%s"
set "BACKUP=%s.bak"

:: 1. Wait for Dengerin process to terminate cleanly
if not "%%PID%%"=="" (
    for /L %%%%i in (1,1,30) do (
        tasklist /fi "PID eq %%PID%%" 2>NUL | find /I "%%PID%%" >NUL
        if errorlevel 1 goto :proc_done
        timeout /t 1 /nobreak >NUL
    )
)
:proc_done

:: 2. Robust executable swap with retry and .bak trick for AV file locks
set ATTEMPTS=0
:retry_loop
set /a ATTEMPTS+=1

:: Direct copy attempt (works across different drive volumes C:, D:, etc.)
copy /y "!NEW!" "!CURR!" >NUL 2>&1
if not errorlevel 1 goto :success

:: Rename trick: Windows permits renaming locked/cached binaries even if overwrite is denied
if exist "!BACKUP!" del /f /q "!BACKUP!" >NUL 2>&1
ren "!CURR!" "%s.bak" >NUL 2>&1
if not errorlevel 1 (
    copy /y "!NEW!" "!CURR!" >NUL 2>&1
    if not errorlevel 1 (
        del /f /q "!BACKUP!" >NUL 2>&1
        goto :success
    )
)

if !ATTEMPTS! geq 15 goto :failed
timeout /t 1 /nobreak >NUL
goto :retry_loop

:success
if exist "!BACKUP!" del /f /q "!BACKUP!" >NUL 2>&1
if exist "!NEW!" del /f /q "!NEW!" >NUL 2>&1
cd /d "!CURR_DIR!"
start "" "!CURR!"
goto :cleanup

:failed
if not exist "!CURR!" (
    if exist "!BACKUP!" ren "!BACKUP!" "%s" >NUL 2>&1
)
cd /d "!CURR_DIR!"
start "" "!CURR!"

:cleanup
if exist "!NEW!" del /f /q "!NEW!" >NUL 2>&1
(goto) 2>nul & del "%%~f0"
`, pid, updateExePath, execPath, targetDir, execPath, baseName, baseName)

			if err := os.WriteFile(updaterBat, []byte(batContent), 0755); err != nil {
				return fmt.Errorf("gagal membuat script updater: %w", err)
			}

			// Run updater script: if in Program Files, launch elevated via RunAs
			isProtected := strings.Contains(strings.ToLower(execPath), "program files")
			if isProtected {
				psCmd := fmt.Sprintf(`Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "`+"`\"%s`\""+`" -Verb RunAs`, updaterBat)
				cmd := exec.Command("powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-Command", psCmd)
				if err := cmd.Start(); err != nil {
					_ = exec.Command("cmd.exe", "/c", updaterBat).Start()
				}
			} else {
				cmd := exec.Command("cmd.exe", "/c", updaterBat)
				if err := cmd.Start(); err != nil {
					return fmt.Errorf("gagal mengeksekusi updater: %w", err)
				}
			}

			go func() {
				time.Sleep(400 * time.Millisecond)
				wailsRuntime.Quit(a.ctx)
			}()
			return nil
		}

		return a.OpenInFolder(cleanPath)
	case "darwin":
		if ext == ".dmg" {
			exec.Command("open", cleanPath).Start()
			go func() {
				time.Sleep(400 * time.Millisecond)
				wailsRuntime.Quit(a.ctx)
			}()
			return nil
		}
		return a.OpenInFolder(cleanPath)
	default:
		return a.OpenInFolder(cleanPath)
	}
}
