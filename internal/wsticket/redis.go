package wsticket

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/redis/go-redis/v9"
)

const keyPrefix = "mini-hermes:ws-ticket:"

type RedisRepository struct {
	client redis.Cmdable
}

func NewRedisRepository(client redis.Cmdable) *RedisRepository {
	return &RedisRepository{client: client}
}

func (r *RedisRepository) Store(ctx context.Context, ticket string, identity Identity, ttl time.Duration) (bool, error) {
	value, err := json.Marshal(identity)
	if err != nil {
		return false, err
	}
	return r.client.SetNX(ctx, keyPrefix+ticket, value, ttl).Result()
}

// GETDEL removes the ticket in the same Redis operation that returns its owner.
func (r *RedisRepository) Consume(ctx context.Context, ticket string) (Identity, error) {
	value, err := r.client.GetDel(ctx, keyPrefix+ticket).Bytes()
	if errors.Is(err, redis.Nil) {
		return Identity{}, ErrInvalidTicket
	}
	if err != nil {
		return Identity{}, err
	}
	var identity Identity
	if json.Unmarshal(value, &identity) != nil {
		return Identity{}, ErrInvalidTicket
	}
	return identity, nil
}
