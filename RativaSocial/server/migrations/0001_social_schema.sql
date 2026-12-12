-- Rativa Social database. This migration belongs ONLY to a new SOCIAL_DB binding.
-- Never apply it to Portal, Snack, or Polis databases.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS social_users (
  portal_user_id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  profile_visibility TEXT NOT NULL DEFAULT 'public'
    CHECK (profile_visibility IN ('public','private')),
  bio TEXT NOT NULL DEFAULT '',
  avatar_key TEXT,
  message_policy TEXT NOT NULL DEFAULT 'friends'
    CHECK (message_policy IN ('everyone','followers','friends','nobody')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS social_posts (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  body TEXT NOT NULL DEFAULT '',
  media_key TEXT,
  visibility TEXT NOT NULL DEFAULT 'followers'
    CHECK (visibility IN ('public','followers','friends')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT,
  CHECK (length(body) <= 5000)
);

CREATE TABLE IF NOT EXISTS social_stories (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  media_key TEXT,
  caption TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  CHECK (length(caption) <= 1000)
);

CREATE TABLE IF NOT EXISTS social_follows (
  follower_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  followed_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (follower_id, followed_id),
  CHECK (follower_id <> followed_id)
);

CREATE TABLE IF NOT EXISTS social_friendships (
  requester_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  addressee_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id)
);

CREATE TABLE IF NOT EXISTS social_blocks (
  blocker_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE TABLE IF NOT EXISTS social_messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  read_at TEXT,
  CHECK (length(body) BETWEEN 1 AND 4000),
  CHECK (sender_id <> recipient_id)
);

CREATE TABLE IF NOT EXISTS social_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('user','post','story','message')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','resolved','dismissed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS social_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES social_users(portal_user_id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES social_users(portal_user_id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  target_id TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_social_posts_author_created ON social_posts(author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_social_posts_feed ON social_posts(visibility, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_social_stories_expiry ON social_stories(expires_at);
CREATE INDEX IF NOT EXISTS idx_social_follows_target ON social_follows(followed_id, status);
CREATE INDEX IF NOT EXISTS idx_social_friends_addressee ON social_friendships(addressee_id, status);
CREATE INDEX IF NOT EXISTS idx_social_messages_inbox ON social_messages(recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_social_messages_thread ON social_messages(sender_id, recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_social_notifications_user ON social_notifications(user_id, created_at DESC);
