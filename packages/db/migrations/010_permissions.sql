-- Requested scopes are not proof that the provider granted all of them.
ALTER TABLE oauth_grants ADD COLUMN scopes_verified boolean NOT NULL DEFAULT false;
