package service

import (
	"context"
	"strings"
	"unicode/utf8"

	messagemodel "github.com/daoquocdai/chat-api/internal/module/message/model"
	"github.com/daoquocdai/chat-api/internal/module/thread/model"
)

func groupName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if !utf8.ValidString(name) || utf8.RuneCountInString(name) < 1 || utf8.RuneCountInString(name) > 100 || strings.ContainsRune(name, '\x00') {
		return "", model.ErrInvalidGroupName
	}
	return name, nil
}

func (s *Service) CreateGroup(ctx context.Context, actorExternalID, name string, memberExternalIDs []string) (model.Thread, error) {
	name, err := groupName(name)
	if err != nil {
		return model.Thread{}, err
	}
	if len(memberExternalIDs) >= model.MaxGroupMembers {
		return model.Thread{}, model.ErrGroupTooLarge
	}
	// Validate the full list before touching persistence.
	memberExternalIDs = append([]string(nil), memberExternalIDs...)
	seen := make(map[string]bool, len(memberExternalIDs))
	for i, id := range memberExternalIDs {
		id = strings.ToLower(strings.TrimSpace(id))
		if id == "" || seen[id] {
			return model.Thread{}, model.ErrInvalidMemberIDs
		}
		seen[id] = true
		memberExternalIDs[i] = id
	}
	actor, err := s.users.GetByExternalID(ctx, actorExternalID)
	if err != nil {
		return model.Thread{}, err
	}
	memberIDs := make([]int64, 0, len(memberExternalIDs))
	internalIDs := map[int64]bool{actor.ID: true}
	for _, externalID := range memberExternalIDs {
		member, err := s.users.GetByExternalID(ctx, externalID)
		if err != nil {
			return model.Thread{}, err
		}
		if internalIDs[member.ID] {
			return model.Thread{}, model.ErrInvalidMemberIDs
		}
		internalIDs[member.ID] = true
		memberIDs = append(memberIDs, member.ID)
	}
	thread, message, err := s.repository.CreateGroup(ctx, actor.ID, name, memberIDs, actor.Username+" đã tạo nhóm "+name)
	if err != nil {
		return model.Thread{}, err
	}
	if err := s.publisher.PublishMessage(ctx, message); err != nil {
		return thread, err
	}
	return thread, nil
}

func (s *Service) RenameGroup(ctx context.Context, actorExternalID, threadExternalID, name string) (messagemodel.Message, error) {
	name, err := groupName(name)
	if err != nil {
		return messagemodel.Message{}, err
	}
	threadExternalID = strings.TrimSpace(threadExternalID)
	if threadExternalID == "" {
		return messagemodel.Message{}, model.ErrThreadIDRequired
	}
	actor, err := s.users.GetByExternalID(ctx, actorExternalID)
	if err != nil {
		return messagemodel.Message{}, err
	}
	message, err := s.repository.RenameGroup(ctx, threadExternalID, actor.ID, name, actor.Username+" đã đổi tên nhóm thành "+name)
	if err != nil {
		return messagemodel.Message{}, err
	}
	return message, s.publisher.PublishMessage(ctx, message)
}

func (s *Service) AddMember(ctx context.Context, actorExternalID, threadExternalID, targetExternalID string) (messagemodel.Message, error) {
	return s.changeMember(ctx, actorExternalID, threadExternalID, targetExternalID, model.AddMember)
}

func (s *Service) RemoveMember(ctx context.Context, actorExternalID, threadExternalID, targetExternalID string) (messagemodel.Message, error) {
	return s.changeMember(ctx, actorExternalID, threadExternalID, targetExternalID, model.RemoveMember)
}

func (s *Service) ManageGroup(ctx context.Context, actor, thread, target string) (messagemodel.Message, error) {
	if target == "" {
		return s.changeMember(ctx, actor, thread, actor, model.DissolveGroup)
	}
	return s.changeMember(ctx, actor, thread, target, model.TransferAdmin)
}

func (s *Service) Leave(ctx context.Context, actorExternalID, threadExternalID string) (messagemodel.Message, error) {
	return s.changeMember(ctx, actorExternalID, threadExternalID, actorExternalID, model.LeaveGroup)
}

func (s *Service) changeMember(ctx context.Context, actorExternalID, threadExternalID, targetExternalID string, action model.MembershipAction) (messagemodel.Message, error) {
	threadExternalID = strings.TrimSpace(threadExternalID)
	if threadExternalID == "" {
		return messagemodel.Message{}, model.ErrThreadIDRequired
	}
	targetExternalID = strings.TrimSpace(targetExternalID)
	if targetExternalID == "" {
		return messagemodel.Message{}, model.ErrInvalidMemberIDs
	}
	actor, err := s.users.GetByExternalID(ctx, actorExternalID)
	if err != nil {
		return messagemodel.Message{}, err
	}
	target := actor
	if targetExternalID != actorExternalID {
		target, err = s.users.GetByExternalID(ctx, targetExternalID)
		if err != nil {
			return messagemodel.Message{}, err
		}
	}
	content := actor.Username + " đã rời nhóm"
	if action == model.AddMember {
		content = actor.Username + " đã thêm " + target.Username
	}
	if action == model.RemoveMember {
		content = actor.Username + " đã xóa " + target.Username + " khỏi nhóm"
	}
	if action == model.TransferAdmin {
		content = actor.Username + " đã chuyển quyền quản trị cho " + target.Username
	}
	if action == model.DissolveGroup {
		content = actor.Username + " đã giải tán nhóm"
	}
	message, err := s.repository.ChangeMember(ctx, threadExternalID, actor.ID, target.ID, action, content)
	if err != nil {
		return messagemodel.Message{}, err
	}
	if err := s.publisher.PublishMessage(ctx, message); err != nil {
		return message, err
	}
	return message, nil
}

func (s *Service) Members(ctx context.Context, actorExternalID, threadExternalID string) ([]model.Member, error) {
	threadExternalID = strings.TrimSpace(threadExternalID)
	if threadExternalID == "" {
		return nil, model.ErrThreadIDRequired
	}
	actor, err := s.users.GetByExternalID(ctx, actorExternalID)
	if err != nil {
		return nil, err
	}
	members, err := s.repository.ListMembers(ctx, threadExternalID, actor.ID)
	if err != nil {
		return nil, err
	}
	if members == nil {
		members = []model.Member{}
	}
	return members, nil
}
