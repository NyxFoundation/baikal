CREATE TRIGGER submission_quota BEFORE INSERT ON submissions
WHEN NOT EXISTS (SELECT 1 FROM submissions WHERE user_id = NEW.user_id AND idempotency_key = NEW.idempotency_key)
  AND EXISTS (SELECT 1 FROM limits WHERE expires > NEW.created AND
    ((key = 'submit:' || NEW.user_id AND count >= 10) OR (key = 'submit:global' AND count >= 100)))
BEGIN SELECT RAISE(ABORT, 'submission_rate_limited'); END;

CREATE TRIGGER submission_charge AFTER INSERT ON submissions
BEGIN
  INSERT INTO limits(key, count, expires) VALUES ('submit:' || NEW.user_id, 1, NEW.created + 86400)
  ON CONFLICT(key) DO UPDATE SET
    count = CASE WHEN expires <= NEW.created THEN 1 ELSE count + 1 END,
    expires = CASE WHEN expires <= NEW.created THEN NEW.created + 86400 ELSE expires END;
  INSERT INTO limits(key, count, expires) VALUES ('submit:global', 1, NEW.created + 86400)
  ON CONFLICT(key) DO UPDATE SET
    count = CASE WHEN expires <= NEW.created THEN 1 ELSE count + 1 END,
    expires = CASE WHEN expires <= NEW.created THEN NEW.created + 86400 ELSE expires END;
END;
