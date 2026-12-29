// The routes outside `api/library/`: the login, and the health of the
// WordPress connection. Their paths are relative to the app's root.

import { createRoute } from '@hono/zod-openapi'
import * as S from '../schemas/index.ts'
import { errorResponses, json, jsonBody } from './responses.ts'

export const getSession = createRoute({
  method: 'get',
  path: '/session',
  tags: ['Session'],
  summary: 'Who is logged in',
  description: 'Renews an aging session cookie.',
  responses: {
    200: json('The user.', S.SessionResponseSchema),
    ...errorResponses('unauthorized'),
  },
})

export const logIn = createRoute({
  method: 'post',
  path: '/session',
  tags: ['Session'],
  summary: 'Log in',
  description: 'Sets the session cookie that every route under `api/` needs.',
  request: { body: jsonBody(S.LoginRequestSchema) },
  responses: {
    200: json('The user.', S.SessionResponseSchema),
    ...errorResponses(
      'invalid_request',
      'invalid_json',
      'invalid_request_body',
      'invalid_credentials',
      'cross_site_request',
      'too_many_attempts',
    ),
  },
})

export const logOut = createRoute({
  method: 'delete',
  path: '/session',
  tags: ['Session'],
  summary: 'Log out',
  responses: {
    204: { description: 'The cookie is cleared.' },
    ...errorResponses('cross_site_request'),
  },
})

export const getStatus = createRoute({
  method: 'get',
  path: '/api/status',
  tags: ['Session'],
  summary: 'Does WordPress accept the Application Password?',
  responses: {
    200: json('The connection.', S.StatusResponseSchema),
    ...errorResponses('unauthorized'),
  },
})
