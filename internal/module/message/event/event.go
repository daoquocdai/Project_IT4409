package event

import (
	"time"

	"github.com/daoquocdai/chat-api/internal/module/message/model"
)

const MessageCreatedType = "message.created"
const MessageRecalledType = "message.recalled"

type MessageCreated struct {
	Revision      int32
	ReplyTo       string
	MessageID     string
	ThreadID      string
	ThreadKind    string
	SenderID      string
	RecipientIDs  []string
	Seq           int64
	Kind          string
	ContentFormat string
	Content       string
	CreatedAt     time.Time
}

type MessageRecalled struct {
	EventID      string
	ChangeSeq    int64
	MessageID    string
	ThreadID     string
	SenderID     string
	RecipientIDs []string
	RecalledAt   time.Time
}

func FromMessage(message model.Message, recipients []string) MessageCreated {
	return MessageCreated{
		MessageID: message.ExternalID, ThreadID: message.ThreadExternalID, ThreadKind: message.ThreadKind,
		SenderID: message.SenderExternalID, RecipientIDs: recipients,
		Seq: message.Seq, Kind: message.Kind, ContentFormat: message.ContentFormat,
		Revision: message.Revision, Content: message.Content, ReplyTo: message.ReplyTo, CreatedAt: message.CreatedAt,
	}
}
