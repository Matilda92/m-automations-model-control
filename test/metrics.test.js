'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createMetricsStore,
  summarize,
  tokensPerSecond
} = require('../metrics');

test('calculates output tokens per second from evaluation duration', () => {
  assert.equal(tokensPerSecond(50, 2_000_000_000), 25);
});

test('returns null for invalid or unavailable token timing inputs', () => {
  assert.equal(tokensPerSecond(50, 0), null);
  assert.equal(tokensPerSecond(50, null), null);
  assert.equal(tokensPerSecond(-1, 1_000_000_000), null);
  assert.equal(tokensPerSecond(10, -1), null);
});

test('summarizes values using average, median, minimum and maximum', () => {
  assert.deepEqual(summarize([10, 20, 30, 40]), {
    count: 4,
    average: 25,
    median: 25,
    min: 10,
    max: 40
  });
});

test('returns empty summary when no valid measurements exist', () => {
  assert.deepEqual(summarize([null, NaN, Infinity]), {
    count: 0,
    average: null,
    median: null,
    min: null,
    max: null
  });
});

test('records request metrics and calculates inference speeds', () => {
  const store = createMetricsStore({
    clock: () => new Date('2026-11-28T08:00:00.000Z')
  });

  const recorded = store.recordRequest({
    outcome: 'success',
    stream: true,
    durationMs: 2500,
    ttftMs: 400,
    promptTokens: 100,
    completionTokens: 50,
    upstreamTimings: {
      totalDurationNs: 2_400_000_000,
      loadDurationNs: 100_000_000,
      promptEvalDurationNs: 500_000_000,
      evalDurationNs: 2_000_000_000
    }
  });

  assert.equal(recorded.timestamp, '2026-11-28T08:00:00.000Z');
  assert.equal(recorded.totalTokens, 150);
  assert.equal(recorded.promptTokensPerSecond, 200);
  assert.equal(recorded.outputTokensPerSecond, 25);

  const snapshot = store.snapshot();

  assert.deepEqual(snapshot.totals, {
    requests: 1,
    succeeded: 1,
    failed: 0,
    timedOut: 0,
    cancelled: 0
  });

  assert.equal(snapshot.recentStats.durationMs.median, 2500);
  assert.equal(snapshot.recentStats.ttftMs.median, 400);
  assert.equal(
    snapshot.recentStats.outputTokensPerSecond.median,
    25
  );
});

test('classifies failures, timeouts and cancellations separately', () => {
  const store = createMetricsStore();

  store.recordRequest({ outcome: 'failure' });
  store.recordRequest({ outcome: 'timeout' });
  store.recordRequest({ outcome: 'cancelled' });

  assert.deepEqual(store.snapshot().totals, {
    requests: 3,
    succeeded: 0,
    failed: 2,
    timedOut: 1,
    cancelled: 1
  });
});

test('keeps only the configured number of recent samples', () => {
  const store = createMetricsStore({ maxSamples: 2 });

  store.recordRequest({ outcome: 'success', durationMs: 100 });
  store.recordRequest({ outcome: 'failure', durationMs: 200 });
  store.recordRequest({ outcome: 'success', durationMs: 300 });

  const snapshot = store.snapshot();

  assert.equal(snapshot.sampleWindowSize, 2);
  assert.equal(snapshot.maxSamples, 2);
  assert.equal(snapshot.totals.requests, 3);
  assert.equal(snapshot.lastRequest.durationMs, 300);
  assert.equal(snapshot.recentStats.durationMs.count, 1);
  assert.equal(snapshot.recentStats.durationMs.median, 300);
});

test('rejects invalid request outcomes without recording them', () => {
  const store = createMetricsStore();

  assert.throws(
    () => store.recordRequest({ outcome: 'unknown' }),
    /Invalid request outcome/
  );

  assert.equal(store.snapshot().totals.requests, 0);
});

test('rejects an invalid sample window size', () => {
  assert.throws(
    () => createMetricsStore({ maxSamples: 0 }),
    /maxSamples must be a positive integer/
  );
});

test('does not retain arbitrary request content in metric samples', () => {
  const store = createMetricsStore();

  store.recordRequest({
    outcome: 'success',
    prompt: 'private prompt marker',
    response: 'private response marker',
    apiKey: 'private credential marker'
  });

  const serialized = JSON.stringify(store.snapshot());

  assert.equal(serialized.includes('private prompt marker'), false);
  assert.equal(serialized.includes('private response marker'), false);
  assert.equal(serialized.includes('private credential marker'), false);
});


const { createServer } = require('../server');

test('exposes an initial metrics snapshot through the server', () => {
  const adapter = {
    getRuntimeInfo: async () => ({}),
    listModels: async () => [],
    createChatCompletion: async () => ({}),
    streamChatCompletion: async () => {}
  };

  const server = createServer({ adapter });

  assert.equal(typeof server.getMetrics, 'function');

  assert.deepEqual(server.getMetrics().totals, {
    requests: 0,
    succeeded: 0,
    failed: 0,
    timedOut: 0,
    cancelled: 0
  });
});

test('records completed and disconnected HTTP requests independently', () => {
  const store = createMetricsStore({
    clock: () => new Date('2026-11-30T09:00:00.000Z')
  });

  const completed = store.recordHttpRequest({
    outcome: 'completed',
    statusCode: 200,
    durationMs: 1250
  });

  const disconnected = store.recordHttpRequest({
    outcome: 'disconnected',
    durationMs: 800
  });

  assert.equal(completed.timestamp, '2026-11-30T09:00:00.000Z');
  assert.equal(completed.statusCode, 200);
  assert.equal(disconnected.outcome, 'disconnected');

  const snapshot = store.snapshot();

  assert.deepEqual(snapshot.httpRequests.totals, {
    requests: 2,
    completed: 1,
    disconnected: 1
  });

  assert.equal(snapshot.httpRequests.recentStats.durationMs.count, 2);
  assert.equal(snapshot.httpRequests.recentStats.durationMs.average, 1025);
  assert.equal(snapshot.httpRequests.recentStats.durationMs.median, 1025);
  assert.equal(snapshot.httpRequests.lastRequest.outcome, 'disconnected');

  assert.equal(snapshot.totals.requests, 0);
});

test('keeps HTTP request samples within the configured sample window', () => {
  const store = createMetricsStore({ maxSamples: 2 });

  store.recordHttpRequest({
    outcome: 'completed',
    statusCode: 200,
    durationMs: 100
  });

  store.recordHttpRequest({
    outcome: 'disconnected',
    durationMs: 200
  });

  store.recordHttpRequest({
    outcome: 'completed',
    statusCode: 400,
    durationMs: 300
  });

  const snapshot = store.snapshot();

  assert.equal(snapshot.httpRequests.totals.requests, 3);
  assert.equal(snapshot.httpRequests.sampleWindowSize, 2);
  assert.equal(snapshot.httpRequests.maxSamples, 2);
  assert.equal(snapshot.httpRequests.lastRequest.durationMs, 300);
  assert.equal(snapshot.httpRequests.recentStats.durationMs.count, 2);
  assert.equal(snapshot.httpRequests.recentStats.durationMs.median, 250);
});

test('rejects invalid HTTP request outcomes and status codes', () => {
  const store = createMetricsStore();

  assert.throws(
    () => store.recordHttpRequest({ outcome: 'failure' }),
    /Invalid HTTP request outcome/
  );

  assert.throws(
    () => store.recordHttpRequest({
      outcome: 'completed',
      statusCode: 99
    }),
    /HTTP status code must be an integer/
  );

  assert.throws(
    () => store.recordHttpRequest({
      outcome: 'completed',
      statusCode: 600
    }),
    /HTTP status code must be an integer/
  );

  assert.equal(store.snapshot().httpRequests.totals.requests, 0);
});

test('does not retain arbitrary HTTP request content in metric samples', () => {
  const store = createMetricsStore();

  store.recordHttpRequest({
    outcome: 'completed',
    statusCode: 200,
    durationMs: 100,
    prompt: 'private prompt marker',
    response: 'private response marker',
    apiKey: 'private credential marker'
  });

  const serialized = JSON.stringify(store.snapshot());

  assert.equal(serialized.includes('private prompt marker'), false);
  assert.equal(serialized.includes('private response marker'), false);
  assert.equal(serialized.includes('private credential marker'), false);
});
