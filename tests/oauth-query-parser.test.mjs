import assert from 'node:assert/strict';
import { test } from 'node:test';
import OAuthClient from 'intuit-oauth';

test('Intuit OAuth encodes authorization and decodes a callback without sending a request', async () => {
  const redirectUri = 'http://localhost:8000/callback';
  const oauth = new OAuthClient({
    clientId: 'offline client',
    clientSecret: 'offline secret',
    environment: 'sandbox',
    redirectUri,
  });
  const state = 'offline+/state & check';
  const scope = [OAuthClient.scopes.Accounting, OAuthClient.scopes.OpenId];
  const authorization = new URL(oauth.authorizeUri({ scope, state }));
  assert.deepEqual(Object.fromEntries(authorization.searchParams), {
    response_type: 'code',
    client_id: 'offline client',
    redirect_uri: redirectUri,
    scope: scope.join(' '),
    state,
  });

  const code = 'offline+/authorization code';
  let tokenRequest;
  oauth.getTokenRequest = async (request) => {
    tokenRequest = request;
    return { json: { access_token: 'offline access token' } };
  };
  const callback = new URL(redirectUri);
  callback.search = new URLSearchParams({ code, state, realmId: '12345' });
  await oauth.createToken(callback.href);
  assert.equal(oauth.getToken().state, state);
  assert.equal(oauth.getToken().realmId, '12345');
  assert.equal(tokenRequest?.method, 'POST');
  assert.deepEqual(tokenRequest?.data, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });
});
