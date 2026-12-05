package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"log"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

const (
	roomTTL        = 6 * time.Hour
	maxRooms       = 1000
	maxMembers     = 32
	modeHost       = "host"
	modeShared     = "shared"
	rosterInterval = 500 * time.Millisecond
)

type selection struct {
	Season  *string `json:"season"`
	Episode *string `json:"episode"`
	Voice   *string `json:"voice"`
}

type playback struct {
	URL       string    `json:"url"`
	Player    string    `json:"player"`
	Selection selection `json:"selection"`
	Time      *float64  `json:"time"`
	Paused    *bool     `json:"paused"`
	Rate      *float64  `json:"rate,omitempty"`
	Buffering bool      `json:"buffering,omitempty"`
}

func (p *playback) valid() bool {
	if p == nil || p.Paused == nil {
		return false
	}
	u, err := url.Parse(p.URL)
	if err != nil || u.Scheme != "https" || u.User != nil ||
		u.ForceQuery || u.RawQuery != "" || u.Fragment != "" || len(p.URL) > 1024 {
		return false
	}
	switch u.Host {
	case "borutobase.ru":
		name, ok := strings.CutPrefix(u.Path, "/anime-seriali/")
		if !ok || !strings.HasSuffix(name, ".html") || strings.Contains(name, "/") ||
			(p.Player != "kodik" && p.Player != "videohub") {
			return false
		}
	case "old.yummyani.me":
		name, ok := strings.CutPrefix(u.Path, "/catalog/item/")
		if !ok || name == "" || strings.ContainsFunc(name, func(r rune) bool {
			return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_')
		}) || p.Selection.Season != nil || p.Selection.Episode == nil || p.Selection.Voice == nil {
			return false
		}
		switch p.Player {
		case "yummy-kodik", "yummy-cvh", "yummy-alloha":
		default:
			return false
		}
	default:
		return false
	}
	for _, field := range []*string{p.Selection.Season, p.Selection.Episode, p.Selection.Voice} {
		if field != nil && (len(*field) == 0 || len(*field) > 256) {
			return false
		}
	}
	return (p.Time == nil || (*p.Time >= 0 && *p.Time <= 86400)) &&
		(p.Rate == nil || (*p.Rate > 0 && *p.Rate <= 16))
}

func (p playback) sameSource(other playback) bool {
	value := func(field *string) string {
		if field == nil {
			return ""
		}
		return *field
	}
	return p.URL == other.URL && p.Player == other.Player &&
		value(p.Selection.Season) == value(other.Selection.Season) &&
		value(p.Selection.Episode) == value(other.Selection.Episode) &&
		value(p.Selection.Voice) == value(other.Selection.Voice)
}

type snapshot struct {
	playback
	Version      uint64 `json:"version"`
	RecordedAt   int64  `json:"recordedAt"`
	SeekVersion  uint64 `json:"seekVersion,omitempty"`
	PauseVersion uint64 `json:"pauseVersion,omitempty"`
}

type presence struct {
	Season  string `json:"season"`
	Episode string `json:"episode"`
	Time    *int   `json:"time"`
	Paused  *bool  `json:"paused"`
}

type participant struct {
	ID       uint64   `json:"id"`
	Nickname string   `json:"nickname"`
	Role     string   `json:"role"`
	Presence presence `json:"presence"`
}

type request struct {
	Type        string    `json:"type"`
	Room        string    `json:"room"`
	HostToken   string    `json:"hostToken"`
	ToleranceMS *int64    `json:"toleranceMs"`
	Mode        string    `json:"mode"`
	Paused      *bool     `json:"paused"`
	Version     uint64    `json:"version"`
	ClientTime  int64     `json:"clientTime"`
	SampledAt   int64     `json:"sampledAt"`
	Seek        bool      `json:"seek"`
	State       *playback `json:"state"`
	Nickname    string    `json:"nickname"`
	Roster      bool      `json:"roster"`
	Presence    *presence `json:"presence"`
}

type message struct {
	Type          string        `json:"type"`
	Room          string        `json:"room,omitempty"`
	Role          string        `json:"role,omitempty"`
	HostToken     string        `json:"hostToken,omitempty"`
	ToleranceMS   *int64        `json:"toleranceMs,omitempty"`
	Mode          string        `json:"mode,omitempty"`
	State         *snapshot     `json:"state,omitempty"`
	ClientTime    int64         `json:"clientTime,omitempty"`
	ServerTime    int64         `json:"serverTime,omitempty"`
	Code          string        `json:"code,omitempty"`
	ParticipantID uint64        `json:"participantId,omitempty"`
	Version       uint64        `json:"version,omitempty"`
	Paused        *bool         `json:"paused,omitempty"`
	Participants  []participant `json:"participants,omitempty"`
}

type client struct {
	conn        *websocket.Conn
	out         chan message
	room        *room
	profile     participant
	wantsRoster bool
}

func (c *client) send(m message) {
	select {
	case c.out <- m:
	default:
		_ = c.conn.Close()
	}
}

type room struct {
	id                string
	token             string
	toleranceMS       int64
	mode              string
	members           map[*client]struct{}
	host              *client
	state             *snapshot
	sourceVersion     uint64
	emptySince        time.Time
	nextParticipantID uint64
	rosterTimer       *time.Timer
	rosterDirty       bool
}

func (r *room) broadcast() {
	for member := range r.members {
		member.send(message{Type: "state", State: r.state})
	}
}

type hub struct {
	mu    sync.Mutex
	rooms map[string]*room
}

func (r *room) roster() []participant {
	entries := make([]participant, 0, len(r.members))
	for c := range r.members {
		entries = append(entries, c.profile)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].ID < entries[j].ID })
	return entries
}

// Called with the hub mutex held. Coalesce arrivals, departures and samples
// so every subscriber gets at most one roster update per half second.
func (h *hub) scheduleRoster(r *room) {
	if r.rosterTimer != nil {
		return
	}
	r.rosterTimer = time.AfterFunc(rosterInterval, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		r.rosterTimer = nil
		var recipients []*client
		for c := range r.members {
			if c.wantsRoster {
				recipients = append(recipients, c)
			}
		}
		if len(recipients) == 0 {
			return
		}
		if r.rosterDirty {
			update := message{Type: "roster", Participants: r.roster()}
			for _, c := range recipients {
				c.send(update)
			}
			r.rosterDirty = false
		}
		h.scheduleRoster(r)
	})
}

func validNickname(s string) bool {
	size := utf8.RuneCountInString(s)
	return size >= 2 && size <= 20 && !strings.ContainsFunc(s, func(r rune) bool {
		return !(r >= '0' && r <= '9' || unicode.IsLetter(r) && unicode.In(r, unicode.Latin, unicode.Cyrillic))
	})
}

func randomNickname() string {
	var name [6]byte
	_, _ = rand.Read(name[:])
	for i := range name {
		name[i] = 'a' + name[i]%26
	}
	return string(name[:])
}

func secret(size int) string {
	raw := make([]byte, size)
	_, _ = rand.Read(raw)
	return base64.RawURLEncoding.EncodeToString(raw)
}

func failure(c *client, code string) {
	c.send(message{Type: "error", Code: code})
}

func (h *hub) remove(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if r := c.room; r != nil {
		delete(r.members, c)
		r.rosterDirty = true
		if r.host == c {
			r.host = nil
		}
		if len(r.members) == 0 {
			r.emptySince = time.Now()
		}
	}
}

func (h *hub) clean(now time.Time) {
	for id, r := range h.rooms {
		if len(r.members) == 0 && now.Sub(r.emptySince) >= roomTTL {
			delete(h.rooms, id)
		}
	}
}

func (h *hub) handle(c *client, req request) {
	now := time.Now()
	if req.Type == "ping" {
		c.send(message{Type: "pong", ClientTime: req.ClientTime, ServerTime: now.UnixMilli()})
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	switch req.Type {
	case "create", "join":
		if c.room != nil {
			failure(c, "already_joined")
			return
		}
		if req.Nickname != "" && !validNickname(req.Nickname) {
			failure(c, "invalid_nickname")
			return
		}
		h.clean(now)
		var r *room
		var owner bool
		if req.Type == "create" {
			if req.Mode == "" {
				req.Mode = modeHost
			}
			if req.Mode != modeHost && req.Mode != modeShared {
				failure(c, "invalid_mode")
				return
			}
			if req.ToleranceMS == nil || *req.ToleranceMS < 0 || *req.ToleranceMS > 1<<53-1 {
				failure(c, "invalid_tolerance")
				return
			}
			if len(h.rooms) >= maxRooms {
				failure(c, "room_limit")
				return
			}
			r = &room{
				id: secret(18), token: secret(32), toleranceMS: *req.ToleranceMS, mode: req.Mode,
				members: make(map[*client]struct{}),
			}
			h.rooms[r.id] = r
			owner = true
		} else {
			r = h.rooms[req.Room]
			if r == nil {
				failure(c, "room_missing")
				return
			}
			if req.HostToken != "" {
				owner = subtle.ConstantTimeCompare([]byte(req.HostToken), []byte(r.token)) == 1
				if !owner {
					failure(c, "invalid_host_token")
					return
				}
			}
			if len(r.members) >= maxMembers && !(owner && r.host != nil) {
				failure(c, "room_full")
				return
			}
		}
		ack := message{Type: "joined", Room: r.id, Role: "guest", ToleranceMS: &r.toleranceMS, Mode: r.mode, State: r.state}
		if owner {
			if r.host != nil {
				delete(r.members, r.host)
				_ = r.host.conn.Close()
			}
			r.host = c
			ack.Role, ack.HostToken = "host", r.token
		}
		c.room = r
		r.members[c] = struct{}{}
		nickname := req.Nickname
		if nickname == "" {
			nickname = randomNickname()
		}
		r.nextParticipantID++
		c.profile = participant{ID: r.nextParticipantID, Nickname: nickname, Role: ack.Role}
		c.wantsRoster = req.Roster
		r.rosterDirty = true
		if c.wantsRoster {
			ack.ParticipantID = c.profile.ID
			ack.Participants = r.roster()
			h.scheduleRoster(r)
		}
		c.send(ack)
	case "presence":
		r := c.room
		if r == nil || !c.wantsRoster {
			return
		}
		if _, joined := r.members[c]; !joined {
			return
		}
		if !validNickname(req.Nickname) {
			failure(c, "invalid_nickname")
			return
		}
		if p := req.Presence; p != nil {
			if len(p.Season) > 256 || len(p.Episode) > 256 ||
				p.Time != nil && (*p.Time < 0 || *p.Time > 86400) {
				failure(c, "invalid_presence")
				return
			}
			c.profile.Presence = *p
		}
		c.profile.Nickname = req.Nickname
		r.rosterDirty = true
	case "publish":
		r := c.room
		if r == nil || r.host != c {
			failure(c, "host_required")
			return
		}
		if !req.State.valid() {
			failure(c, "invalid_state")
			return
		}
		version := uint64(1)
		var seekVersion uint64
		var pauseVersion uint64
		sameSource := r.state != nil && r.state.playback.sameSource(*req.State)
		if r.state != nil {
			version = r.state.Version + 1
			if sameSource {
				seekVersion = r.state.SeekVersion
				pauseVersion = r.state.PauseVersion
				// Samples taken before the creator has applied a shared pause
				// cannot move the authoritative clock or undo that pause.
				if r.mode == modeShared && (*r.state.Paused != *req.State.Paused || req.Version < pauseVersion) {
					return
				}
			}
		}
		if !sameSource {
			r.sourceVersion = version
		}
		if req.Seek && req.State.Time != nil {
			seekVersion = version
		}
		recordedAt := now.UnixMilli()
		if req.SampledAt >= now.Add(-5*time.Second).UnixMilli() && req.SampledAt <= recordedAt {
			recordedAt = req.SampledAt
			if r.state != nil && recordedAt < r.state.RecordedAt {
				recordedAt = r.state.RecordedAt
			}
		}
		r.state = &snapshot{playback: *req.State, Version: version, RecordedAt: recordedAt,
			SeekVersion: seekVersion, PauseVersion: pauseVersion}
		r.broadcast()
	case "pause":
		r := c.room
		if r == nil || r.mode != modeShared {
			failure(c, "shared_required")
			return
		}
		if _, joined := r.members[c]; !joined {
			return
		}
		if req.Paused == nil || r.state == nil || req.Version < r.sourceVersion || req.Version > r.state.Version {
			failure(c, "stale_playback")
			return
		}
		if req.Version < r.state.PauseVersion || *r.state.Paused == *req.Paused {
			c.send(message{Type: "pause-ack", Version: req.Version, Paused: req.Paused})
			return
		}
		next := *r.state
		if next.Time != nil && !*next.Paused && !next.Buffering {
			rate := 1.0
			if next.Rate != nil {
				rate = *next.Rate
			}
			position := min(86400, *next.Time+float64(max(0, now.UnixMilli()-next.RecordedAt))/1000*rate)
			next.Time = &position
		}
		next.Paused, next.RecordedAt = req.Paused, now.UnixMilli()
		if !*req.Paused {
			next.Buffering = false
		}
		next.Version++
		next.PauseVersion = next.Version
		r.state = &next
		r.broadcast()
	default:
		failure(c, "unknown_command")
	}
}

var upgrader = websocket.Upgrader{
	HandshakeTimeout: 5 * time.Second,
	CheckOrigin: func(r *http.Request) bool {
		origin := r.Header.Get("Origin")
		return origin == "" || strings.HasPrefix(origin, "chrome-extension://")
	},
}

func (h *hub) ws(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	c := &client{conn: conn, out: make(chan message, 16)}
	defer conn.Close()
	defer close(c.out)
	defer h.remove(c)
	conn.SetReadLimit(8 * 1024)
	go func() {
		for event := range c.out {
			_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := conn.WriteJSON(event); err != nil {
				_ = conn.Close()
				return
			}
		}
	}()
	deadline := time.Now().Add(10 * time.Second)
	for {
		if c.room != nil {
			deadline = time.Now().Add(45 * time.Second)
		}
		_ = conn.SetReadDeadline(deadline)
		var req request
		if err := conn.ReadJSON(&req); err != nil {
			return
		}
		h.handle(c, req)
	}
}

func routes() http.Handler {
	h := &hub{rooms: make(map[string]*room)}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /ws", h.ws)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /join", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Referrer-Policy", "no-referrer")
		_, _ = w.Write([]byte(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Комната MarySync</title><h1>Комната MarySync</h1><p>Скопируйте адрес этой страницы целиком. Откройте страницу аниме на BorutoBase или YummyAnime, вставьте адрес в поле «Ссылка-приглашение» расширения MarySync и нажмите «Войти».</p>`))
	})
	return mux
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "healthcheck" {
		client := http.Client{Timeout: 2 * time.Second}
		res, err := client.Get("http://127.0.0.1:8080/healthz")
		if err != nil || res.StatusCode != http.StatusOK {
			os.Exit(1)
		}
		_ = res.Body.Close()
		return
	}
	s := &http.Server{
		Addr: ":8080", Handler: routes(),
		ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second,
	}
	log.Printf("MarySync listening on %s", s.Addr)
	log.Fatal(s.ListenAndServe())
}
