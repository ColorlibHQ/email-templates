-- Run only after listmonk v6.2.0 --install on the disposable workbench DB.
-- psql -v ON_ERROR_STOP=1 -v token="$LISTMONK_TOKEN" ...
BEGIN;

-- Reject an existing installation before removing the installer's demo rows.
DO $$
BEGIN
  IF current_database() <> 'workbench' OR EXISTS (SELECT FROM users) OR EXISTS (SELECT FROM roles)
     OR (SELECT array_agg(email ORDER BY email) FROM subscribers)
        IS DISTINCT FROM ARRAY['anon@example.com', 'john@example.com']
     OR (SELECT array_agg(name ORDER BY id) FROM lists)
        IS DISTINCT FROM ARRAY['Default list', 'Opt-in list']
     OR (SELECT array_agg(name ORDER BY id) FROM campaigns)
        IS DISTINCT FROM ARRAY['Test campaign']
     OR (SELECT count(*) FROM templates) <> 4 THEN
    RAISE EXCEPTION 'Expected a fresh listmonk v6.2.0 installation without admin users';
  END IF;
END $$;

DELETE FROM campaigns WHERE id = 1;
DELETE FROM subscribers WHERE email IN ('john@example.com', 'anon@example.com');
DELETE FROM lists WHERE id = 2;
UPDATE lists SET name = 'Empty test audience' WHERE id = 1;
DELETE FROM templates WHERE id IN (2, 3, 4);
UPDATE templates SET name = 'Workbench HTML', body = '{{ template "content" . }}' WHERE id = 1;

UPDATE settings SET value = '[]' WHERE key IN ('smtp', 'messengers', 'app.notify_emails');
UPDATE settings SET value = 'false' WHERE key IN (
  'app.check_updates', 'app.enable_public_archive', 'app.enable_public_subscription_page',
  'app.send_optin_confirmation'
);
UPDATE settings SET value = '"http://127.0.0.1:19090"' WHERE key = 'app.root_url';
UPDATE settings SET value = '"Workbench <workbench@example.invalid>"' WHERE key = 'app.from_email';

-- Role 1 implicitly grants superadmin access. Leave it unassigned.
INSERT INTO roles (type, name) VALUES ('user', 'Reserved');
WITH api_role AS (
  INSERT INTO roles (type, name, permissions) VALUES ('user', 'Workbench drafts', ARRAY[
    'lists:get_all', 'campaigns:get_all', 'campaigns:manage_all',
    'media:get', 'media:manage', 'templates:get', 'templates:manage'
  ]) RETURNING id
)
INSERT INTO users (username, password, email, name, type, user_role_id, status)
SELECT 'workbench', encode(digest(:'token', 'sha256'), 'hex'), 'workbench@example.invalid',
       'Workbench', 'api', id, 'enabled' FROM api_role
WHERE btrim(:'token') <> ''
RETURNING id AS api_user_id \gset

COMMIT;
