CREATE INDEX IF NOT EXISTS idx_notifications_unread_user ON notifications(user_id) WHERE read_at IS NULL;
