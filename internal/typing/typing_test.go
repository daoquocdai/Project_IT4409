package typing

import "testing"

func TestDecode(t *testing.T) {
	const thread, sender, peer = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
	event, err := Decode(`{"thread_id":"` + thread + `","sender_id":"` + sender + `","recipient_ids":["` + peer + `"]}`)
	if err != nil || event.ThreadID != thread || event.SenderID != sender || len(event.RecipientIDs) != 1 || event.RecipientIDs[0] != peer {
		t.Fatalf("event = %+v, %v", event, err)
	}
	for _, invalid := range []string{
		"", "null", "[]",
		`{"thread_id":"thread","sender_id":"` + sender + `","recipient_ids":["` + peer + `"]}`,
		`{"thread_id":"` + thread + `","sender_id":"","recipient_ids":["` + peer + `"]}`,
		`{"thread_id":"` + thread + `","sender_id":"` + sender + `","recipient_ids":["*"]}`,
		`{"thread_id":"` + thread + `","sender_id":"` + sender + `","recipient_ids":[]}`,
	} {
		if _, err := Decode(invalid); err == nil {
			t.Errorf("accepted %q", invalid)
		}
	}
}
