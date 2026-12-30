import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getApiBaseUrl } from '../app/lib/api-base.ts';

test('uses a configured API URL and otherwise requires explicit same-origin mode', () => {
  const oldUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
  const oldMode = process.env.NEXT_PUBLIC_API_SAME_ORIGIN;
  const oldWindow = globalThis.window;
  try {
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    delete process.env.NEXT_PUBLIC_API_SAME_ORIGIN;
    assert.equal(getApiBaseUrl(), null);
    globalThis.window = { location: { origin: 'https://attendance.example' } };
    process.env.NEXT_PUBLIC_API_SAME_ORIGIN = 'true';
    assert.equal(getApiBaseUrl(), 'https://attendance.example');
    process.env.NEXT_PUBLIC_API_BASE_URL = 'https://api.example/';
    assert.equal(getApiBaseUrl(), 'https://api.example');
  } finally {
    if (oldUrl === undefined) delete process.env.NEXT_PUBLIC_API_BASE_URL;
    else process.env.NEXT_PUBLIC_API_BASE_URL = oldUrl;
    if (oldMode === undefined) delete process.env.NEXT_PUBLIC_API_SAME_ORIGIN;
    else process.env.NEXT_PUBLIC_API_SAME_ORIGIN = oldMode;
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
  }
});
