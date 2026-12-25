package model

import "github.com/daoquocdai/chat-api/internal/e2ee"

// NormalizeUsername trims and validates a raw username using the canonical E2EE account rules.
func NormalizeUsername(username string) (string, error) {
	username, err := e2ee.NormalizeAccountUsername(username)
	if err != nil {
		return "", ErrInvalidUsername
	}

	return username, nil
}
