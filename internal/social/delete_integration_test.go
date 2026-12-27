package social

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/daoquocdai/chat-api/internal/middleware"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

func TestDeletionTransactionIntegration(t *testing.T) {
	url := os.Getenv("DELETE_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set DELETE_TEST_DATABASE_URL to an isolated PostgreSQL database")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	schema := "test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err = pool.Exec(ctx, `CREATE SCHEMA `+schema); err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(ctx, `DROP SCHEMA `+schema+` CASCADE`)
	config, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.RuntimeParams["search_path"] = schema
	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec(ctx, `CREATE TABLE users (id bigint generated always as identity primary key,external_id uuid unique not null,username varchar(50) unique not null,email text unique,email_verified_at timestamptz,auth_credential_hash text not null,auth_version bigint not null default 0,erased boolean not null default false,delete_after timestamptz,account_vault jsonb not null default '{}', kdf jsonb not null default '{}', public_bundle jsonb not null default '{}', wrapped_vault_key jsonb,avatar bytea,avatar_version uuid);
CREATE TABLE prekeys (user_id bigint); CREATE TABLE e2ee_epoch_backups(user_id bigint); CREATE TABLE participants(user_id bigint,nickname text); CREATE TABLE contacts(low_id bigint, high_id bigint);
CREATE TABLE saved_messages(user_id bigint); CREATE TABLE muted_threads(user_id bigint); CREATE TABLE thread_preferences(user_id bigint); CREATE TABLE thread_clearances(user_id bigint);
CREATE TABLE deleted_account_cleanup(user_id uuid primary key, retry_until timestamptz default now()+interval '15 minutes',next_attempt timestamptz default now());`)
	if err != nil {
		t.Fatal(err)
	}
	actor := uuid.NewString()
	credential := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{4}, 32))
	wrong := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{5}, 32))
	hash, err := bcrypt.GenerateFromPassword([]byte(credential), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(ctx, `INSERT INTO users(external_id,username,email,email_verified_at,auth_credential_hash,avatar) VALUES($1,'alice','alice@gmail.com',now(),$2,'abc')`, actor, string(hash))
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(ctx, `INSERT INTO prekeys VALUES(1); INSERT INTO e2ee_epoch_backups VALUES(1); INSERT INTO participants VALUES(1,'name'); INSERT INTO contacts VALUES(1,2);
INSERT INTO saved_messages VALUES(1); INSERT INTO muted_threads VALUES(1); INSERT INTO thread_preferences VALUES(1); INSERT INTO thread_clearances VALUES(1)`)
	if err != nil {
		t.Fatal(err)
	}
	mini := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: mini.Addr()})
	defer client.Close()
	h := Handler{Pool: db, Redis: client}
	gin.SetMode(gin.TestMode)
	send := func(secret string) int {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Set(middleware.AuthenticatedUserIDKey, actor)
		c.Request = httptest.NewRequest(http.MethodDelete, "/account", strings.NewReader(fmt.Sprintf(`{"current_credential":%q}`, secret)))
		h.Delete(c)
		return w.Code
	}
	if status := send(wrong); status != 400 {
		t.Fatalf("wrong password: %d", status)
	}
	var wg sync.WaitGroup
	results := make(chan int, 2)
	for range 2 {
		wg.Add(1)
		go func() { defer wg.Done(); results <- send(credential) }()
	}
	wg.Wait()
	close(results)
	success := 0
	for result := range results {
		if result == 200 {
			success++
		}
	}
	if success != 1 {
		t.Fatalf("concurrent successes: %d", success)
	}
	client.HSet(ctx, "reset:otp:owned", "user", actor)
	client.Set(ctx, "reset:token:owned", actor+"|old-hash", 0)
	client.HSet(ctx, "reset:otp:other", "user", uuid.NewString())
	bad := redis.NewClient(&redis.Options{Addr: "127.0.0.1:1", MaxRetries: -1})
	h.Redis = bad
	if err := h.cleanupDeletedAccount(ctx); err != nil {
		t.Fatalf("could not schedule retry: %v", err)
	}
	bad.Close()
	var dueLater bool
	if err := db.QueryRow(ctx, `SELECT next_attempt>now() FROM deleted_account_cleanup WHERE user_id=$1`, actor).Scan(&dueLater); err != nil || !dueLater {
		t.Fatalf("failed cleanup was not scheduled for retry: %v", err)
	}
	if _, err := db.Exec(ctx, `UPDATE deleted_account_cleanup SET next_attempt=now() WHERE user_id=$1`, actor); err != nil {
		t.Fatal(err)
	}
	h.Redis = client
	if err := h.cleanupDeletedAccount(ctx); err != nil {
		t.Fatalf("cleanup retry failed: %v", err)
	}
	if client.Exists(ctx, "reset:otp:owned", "reset:token:owned").Val() != 0 || client.Exists(ctx, "reset:otp:other").Val() != 1 {
		t.Fatal("cleanup removed wrong keys or failed to remove owned keys")
	}
	// A verification already in flight can create a token after an earlier scan.
	client.Set(ctx, "reset:token:late", actor+"|old-hash", 0)
	if _, err := db.Exec(ctx, `UPDATE deleted_account_cleanup SET next_attempt=now() WHERE user_id=$1`, actor); err != nil {
		t.Fatal(err)
	}
	if err := h.cleanupDeletedAccount(ctx); err != nil || client.Exists(ctx, "reset:token:late").Val() != 0 {
		t.Fatalf("late token was not removed: %v", err)
	}
	var erased bool
	var name string
	var email *string
	var version int64
	var avatar []byte
	err = db.QueryRow(ctx, `SELECT erased,username,email,auth_version,avatar FROM users WHERE external_id=$1`, actor).Scan(&erased, &name, &email, &version, &avatar)
	if err != nil || !erased || email != nil || name == "alice" || version != 1 || avatar != nil {
		t.Fatalf("account not erased: %v", err)
	}
	var remaining int
	err = db.QueryRow(ctx, `SELECT (SELECT count(*) FROM prekeys)+(SELECT count(*) FROM e2ee_epoch_backups)+(SELECT count(*) FROM contacts)+(SELECT count(*) FROM saved_messages)+(SELECT count(*) FROM muted_threads)+(SELECT count(*) FROM thread_preferences)+(SELECT count(*) FROM thread_clearances)`).Scan(&remaining)
	if err != nil || remaining != 0 {
		t.Fatalf("related data remains: %v", err)
	}
	_, err = db.Exec(ctx, `INSERT INTO users(external_id,username,email,auth_credential_hash) VALUES($1,'alice','alice@gmail.com','new')`, uuid.NewString())
	if err != nil {
		t.Fatalf("cannot reuse identities: %v", err)
	}
}
