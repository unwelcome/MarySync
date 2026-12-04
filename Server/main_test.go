package main

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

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
}
