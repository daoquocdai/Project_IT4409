package model

import "time"

type Peer struct {
	ExternalID string
	Username   string
}

// ReadResult is internal transaction data, returned only after the marker commits.
// PeerExternalID is empty for a group.
type ReadResult struct {
	LastReadSeq      int64
	ThreadExternalID string
	PeerExternalID   string
}

type LastMessage struct {
	Seq              int64
	SenderExternalID string
	Content          string
	RecalledAt       *time.Time
	CreatedAt        time.Time
}

// MaxGroupMembers includes the creator.
const MaxGroupMembers = 100

type Thread struct {
	AvatarVersion   string
	ClearedThrough  int64
	ID              int64
	ExternalID      string
	Kind            string
	Name            string
	Role            string
	MemberCount     int64
	Peer            Peer
	LastSeq         int64
	JoinedSeq       int64
	LastReadSeq     int64
	PeerLastReadSeq int64
	UnreadCount     int64
	LastMessage     *LastMessage
	CreatedAt       time.Time
}

type Member struct {
	Nickname    string
	ExternalID  string
	Username    string
	Role        string
	JoinedSeq   int64
	LastReadSeq int64
}

type MembershipAction string

const (
	AddMember     MembershipAction = "add"
	RemoveMember  MembershipAction = "remove"
	TransferAdmin MembershipAction = "transfer"
	DissolveGroup MembershipAction = "dissolve"
	LeaveGroup    MembershipAction = "leave"
)
