package dto

import (
	"time"

	"github.com/daoquocdai/chat-api/internal/module/thread/model"
)

type CreateDirectRequest struct {
	PeerID string `json:"peer_id"`
}

type CreateGroupRequest struct {
	Name      string   `json:"name"`
	MemberIDs []string `json:"member_ids"`
}

type AddMemberRequest struct {
	UserID string `json:"user_id"`
}

type MemberResponse struct {
	Nickname    string `json:"nickname,omitempty"`
	ID          string `json:"id"`
	Username    string `json:"username"`
	Role        string `json:"role"`
	JoinedSeq   int64  `json:"joined_seq"`
	LastReadSeq int64  `json:"last_read_seq"`
}

type MarkReadRequest struct {
	LastReadSeq *int64 `json:"last_read_seq"`
}

type MarkReadResponse struct {
	LastReadSeq int64 `json:"last_read_seq"`
}

type PeerResponse struct {
	ID       string `json:"id"`
	Username string `json:"username"`
}

type LastMessageResponse struct {
	Seq        int64      `json:"seq"`
	SenderID   string     `json:"sender_id"`
	Content    string     `json:"content"`
	RecalledAt *time.Time `json:"recalled_at"`
	CreatedAt  time.Time  `json:"created_at"`
}

type ThreadResponse struct {
	ClearedThrough  int64                `json:"cleared_through"`
	AvatarVersion   string               `json:"avatar,omitempty"`
	ID              string               `json:"id"`
	Kind            string               `json:"kind"`
	Peer            *PeerResponse        `json:"peer"`
	Name            string               `json:"name,omitempty"`
	Role            string               `json:"role"`
	MemberCount     int64                `json:"member_count"`
	LastSeq         int64                `json:"last_seq"`
	JoinedSeq       int64                `json:"joined_seq"`
	LastReadSeq     int64                `json:"last_read_seq"`
	PeerLastReadSeq int64                `json:"peer_last_read_seq"`
	UnreadCount     int64                `json:"unread_count"`
	LastMessage     *LastMessageResponse `json:"last_message"`
	CreatedAt       time.Time            `json:"created_at"`
}

func ToThreadResponse(thread model.Thread) ThreadResponse {
	response := ThreadResponse{
		ID:              thread.ExternalID,
		Kind:            thread.Kind,
		Name:            thread.Name,
		AvatarVersion:   thread.AvatarVersion,
		ClearedThrough:  thread.ClearedThrough,
		Role:            thread.Role,
		MemberCount:     thread.MemberCount,
		LastSeq:         thread.LastSeq,
		JoinedSeq:       thread.JoinedSeq,
		LastReadSeq:     thread.LastReadSeq,
		PeerLastReadSeq: thread.PeerLastReadSeq,
		UnreadCount:     thread.UnreadCount,
		CreatedAt:       thread.CreatedAt,
	}
	if thread.Kind == "direct" {
		response.Peer = &PeerResponse{ID: thread.Peer.ExternalID, Username: thread.Peer.Username}
	}

	if thread.LastMessage != nil {
		response.LastMessage = &LastMessageResponse{
			Seq:        thread.LastMessage.Seq,
			SenderID:   thread.LastMessage.SenderExternalID,
			Content:    thread.LastMessage.Content,
			RecalledAt: thread.LastMessage.RecalledAt,
			CreatedAt:  thread.LastMessage.CreatedAt,
		}
	}

	return response
}

func ToThreadResponses(threads []model.Thread) []ThreadResponse {
	responses := make([]ThreadResponse, len(threads))
	for i, thread := range threads {
		responses[i] = ToThreadResponse(thread)
	}

	return responses
}
