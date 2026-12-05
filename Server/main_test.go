package main

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestPlaybackSupportedSites(t *testing.T) {
	paused, episode, voice := true, "2", "Субтитры"
	for _, tt := range []struct {
		name, url, player string
		valid             bool
	}{
		{"BorutoBase", "https://borutobase.ru/anime-seriali/5-one-piece-vse-serii.html", "kodik", true},
		{"YummyAnime Kodik", "https://old.yummyani.me/catalog/item/van-pis-tv", "yummy-kodik", true},
		{"YummyAnime CVH", "https://old.yummyani.me/catalog/item/van-pis-tv", "yummy-cvh", true},
		{"YummyAnime Alloha", "https://old.yummyani.me/catalog/item/van-pis-tv", "yummy-alloha", true},
		{"YummyAnime wrong path", "https://old.yummyani.me/catalog/item/van-pis-tv.", "yummy-kodik", false},
		{"YummyAnime wrong player", "https://old.yummyani.me/catalog/item/van-pis-tv", "kodik", false},
		{"YummyAnime wrong origin", "https://example.com/catalog/item/van-pis-tv", "yummy-kodik", false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			p := playback{URL: tt.url, Player: tt.player, Paused: &paused,
				Selection: selection{Episode: &episode, Voice: &voice}}
			if got := p.valid(); got != tt.valid {
				t.Fatalf("valid() = %v, want %v", got, tt.valid)
			}
		})
	}
}

func TestRoomMembershipAndRecovery(t *testing.T) {
	server := httptest.NewServer(routes())
	t.Cleanup(server.Close)
	dial := func() *websocket.Conn {
		t.Helper()
		conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws", nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = conn.Close() })
		return conn
	}
	write := func(conn *websocket.Conn, req request) {
		t.Helper()
		if err := conn.WriteJSON(req); err != nil {
			t.Fatal(err)
		}
	}
	read := func(conn *websocket.Conn, want string) message {
		t.Helper()
		_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		var got message
		if err := conn.ReadJSON(&got); err != nil {
			t.Fatal(err)
		}
		if got.Type != want {
			t.Fatalf("message type = %q, want %q (code %q)", got.Type, want, got.Code)
		}
		return got
	}

	host, guest := dial(), dial()
	write(host, request{Type: "create"})
	if got := read(host, "error"); got.Code != "invalid_tolerance" {
		t.Fatalf("missing tolerance accepted: %+v", got)
	}
	tolerance := int64(2375)
	write(host, request{Type: "create", ToleranceMS: &tolerance})
	owner := read(host, "joined")
	if owner.Role != "host" || owner.HostToken == "" || owner.Room == "" {
		t.Fatalf("wrong host reply: %+v", owner)
	}
	write(guest, request{Type: "join", Room: owner.Room, HostToken: "wrong"})
	if got := read(guest, "error"); got.Code != "invalid_host_token" {
		t.Fatalf("wrong host credentials accepted: %+v", got)
	}
	write(guest, request{Type: "join", Room: owner.Room})
	if got := read(guest, "joined"); got.Role != "guest" || got.HostToken != "" ||
		got.ToleranceMS == nil || *got.ToleranceMS != tolerance {
		t.Fatalf("wrong guest reply: %+v", got)
	}

	paused, position, season, episode, voice := true, 47.25, "1", "3", "Example"
	state := &playback{
		URL: "https://borutobase.ru/anime-seriali/5-one-piece-vse-serii.html", Player: "videohub",
		Selection: selection{Season: &season, Episode: &episode, Voice: &voice},
		Paused:    &paused, Time: &position,
	}
	write(guest, request{Type: "publish", State: state})
	if got := read(guest, "error"); got.Code != "host_required" {
		t.Fatalf("guest published: %+v", got)
	}
	firstSample := time.Now().Add(-time.Second).UnixMilli()
	write(host, request{Type: "publish", State: state, SampledAt: firstSample})
	read(host, "state")
	received := read(guest, "state").State
	if received == nil || received.Version != 1 || received.Time == nil || *received.Time != position ||
		received.Selection.Episode == nil || *received.Selection.Episode != episode ||
		received.RecordedAt != firstSample {
		t.Fatalf("wrong state: %+v", received)
	}
	write(guest, request{Type: "pause", Paused: &paused, Version: received.Version})
	if got := read(guest, "error"); got.Code != "shared_required" {
		t.Fatalf("viewer changed the host-only room: %+v", got)
	}

	returningGuest, returningHost := dial(), dial()
	write(returningGuest, request{Type: "join", Room: owner.Room})
	if got := read(returningGuest, "joined"); got.State == nil || got.State.Version != 1 {
		t.Fatalf("guest did not receive latest state: %+v", got)
	}
	write(returningHost, request{Type: "join", Room: owner.Room, HostToken: owner.HostToken})
	if got := read(returningHost, "joined"); got.Role != "host" || got.State == nil || got.State.Version != 1 {
		t.Fatalf("host did not recover: %+v", got)
	}
	position = 53
	rate := 1.5
	state.Rate, state.Buffering = &rate, true
	sampledAt := time.Now().Add(-400 * time.Millisecond).UnixMilli()
	write(returningHost, request{Type: "publish", State: state, Seek: true, SampledAt: sampledAt})
	if got := read(returningGuest, "state"); got.State == nil || got.State.Version != 2 ||
		got.State.Time == nil || *got.State.Time != position || got.State.Rate == nil ||
		*got.State.Rate != rate || !got.State.Buffering || got.State.SeekVersion != 2 ||
		got.State.RecordedAt != sampledAt {
		t.Fatalf("wrong recovered broadcast: %+v", got)
	}
	state.Buffering = false
	write(returningHost, request{Type: "publish", State: state})
	if got := read(returningGuest, "state"); got.State == nil || got.State.SeekVersion != 2 || got.State.Buffering {
		t.Fatalf("next sample did not keep seek marker: %+v", got)
	}
	episode = "4"
	write(returningHost, request{Type: "publish", State: state})
	if got := read(returningGuest, "state"); got.State == nil || got.State.SeekVersion != 0 {
		t.Fatalf("seek marker leaked into a different episode: %+v", got)
	}

	sharedHost, peer := dial(), dial()
	write(sharedHost, request{Type: "create", ToleranceMS: &tolerance, Mode: "shared"})
	shared := read(sharedHost, "joined")
	write(peer, request{Type: "join", Room: shared.Room, Mode: "host"})
	if got := read(peer, "joined"); got.Mode != "shared" {
		t.Fatalf("join changed the room mode: %+v", got)
	}
	write(sharedHost, request{Type: "create", ToleranceMS: &tolerance, Mode: "host"})
	if got := read(sharedHost, "error"); got.Code != "already_joined" {
		t.Fatalf("creator changed mode mid-room: %+v", got)
	}

	paused = false
	write(sharedHost, request{Type: "publish", State: state})
	read(sharedHost, "state")
	playing := read(peer, "state").State
	pause := true
	write(peer, request{Type: "pause", Paused: &pause, Version: playing.Version})
	read(peer, "state")
	stopped := read(sharedHost, "state").State
	if !*stopped.Paused || stopped.PauseVersion != stopped.Version || *stopped.Time < position {
		t.Fatalf("peer did not pause room at its current position: %+v", stopped)
	}

	// A sample in flight from before the pause must not win over the peer.
	write(sharedHost, request{Type: "publish", State: state, Version: playing.Version})
	resume := false
	write(sharedHost, request{Type: "pause", Paused: &resume, Version: stopped.Version})
	resumed := read(sharedHost, "state").State
	if *resumed.Paused || resumed.Version != stopped.Version+1 || *resumed.Time != *stopped.Time {
		t.Fatalf("room did not resume from the paused position: %+v", resumed)
	}
	if got := read(peer, "state").State; got.Version != resumed.Version || *got.Paused {
		t.Fatalf("peer did not receive resume: %+v", got)
	}

	// A delayed duplicate from before the resume must not pause both players again.
	write(peer, request{Type: "pause", Paused: &pause, Version: stopped.Version})
	if got := read(peer, "pause-ack"); got.Version != stopped.Version || got.Paused == nil || !*got.Paused {
		t.Fatalf("missing acknowledgment for stale pause: %+v", got)
	}
	write(peer, request{Type: "pause", Paused: &pause, Version: resumed.Version})
	pausedAgain := read(peer, "state").State
	read(sharedHost, "state")
	if !*pausedAgain.Paused || pausedAgain.Version != resumed.Version+1 {
		t.Fatalf("peer could not pause from the current revision: %+v", pausedAgain)
	}
	write(peer, request{Type: "pause", Paused: &resume, Version: pausedAgain.Version})
	if got := read(sharedHost, "state").State; *got.Paused {
		t.Fatalf("participant who paused could not resume: %+v", got)
	}
}

func TestRoomRoster(t *testing.T) {
	server := httptest.NewServer(routes())
	t.Cleanup(server.Close)
	dial := func() *websocket.Conn {
		t.Helper()
		conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws", nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = conn.Close() })
		return conn
	}
	write := func(conn *websocket.Conn, req request) {
		t.Helper()
		if err := conn.WriteJSON(req); err != nil {
			t.Fatal(err)
		}
	}
	read := func(conn *websocket.Conn, accept func(message) bool) message {
		t.Helper()
		_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
		for {
			var msg message
			if err := conn.ReadJSON(&msg); err != nil {
				t.Fatal(err)
			}
			if accept(msg) {
				return msg
			}
		}
	}
	typeIs := func(want string) func(message) bool {
		return func(msg message) bool { return msg.Type == want }
	}
	host, guest := dial(), dial()
	tolerance := int64(1000)
	write(host, request{Type: "create", ToleranceMS: &tolerance, Nickname: "А", Roster: true})
	if got := read(host, typeIs("error")); got.Code != "invalid_nickname" {
		t.Fatalf("short nickname accepted: %+v", got)
	}
	write(host, request{Type: "create", ToleranceMS: &tolerance, Nickname: "МойНик", Roster: true})
	joined := read(host, typeIs("joined"))
	if len(joined.Participants) != 1 || joined.Participants[0].Role != "host" ||
		joined.ParticipantID == 0 || joined.ParticipantID != joined.Participants[0].ID {
		t.Fatalf("wrong initial roster: %+v", joined.Participants)
	}
	write(guest, request{Type: "join", Room: joined.Room, Nickname: "МойНик", Roster: true})
	if got := read(guest, typeIs("joined")); len(got.Participants) != 2 || got.Participants[1].Nickname != "МойНик" ||
		got.ParticipantID != got.Participants[1].ID || got.ParticipantID == joined.ParticipantID {
		t.Fatalf("missing guest: %+v", got.Participants)
	}
	timecode, paused := 896, false
	write(guest, request{Type: "presence", Nickname: "Новый9", Presence: &presence{
		Season: "1", Episode: "14", Time: &timecode, Paused: &paused,
	}})
	update := read(host, func(msg message) bool {
		return msg.Type == "roster" && len(msg.Participants) == 2 && msg.Participants[1].Nickname == "Новый9"
	})
	got := update.Participants[1].Presence
	if got.Season != "1" || got.Episode != "14" || got.Time == nil || *got.Time != timecode ||
		got.Paused == nil || *got.Paused {
		t.Fatalf("wrong guest presence: %+v", got)
	}
	_ = guest.Close()
	read(host, func(msg message) bool { return msg.Type == "roster" && len(msg.Participants) == 1 })
}
