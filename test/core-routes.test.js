'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server');
const { createOllamaAdapter } = require('../ollama-adapter');

let upstreamServer;
let proxyServer;
let baseUrl;
const upstreamPaths = [];
const upstreamChatRequests = [];
const configurationDiagnostics = [];
let diagnosticSinkShouldThrow = false;
let upstreamChatBehavior = 'success';
let notifyUpstreamChatStarted = null;

async function postChat(overrides = {}, signal) {
  return fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'qwen3.5:9b',
      messages: [
        { role: 'user', content: 'Hello' }
      ],
      stream: false,
      ...overrides
    }),
    signal
  });
}

function waitForUpstreamChatStart() {
  return new Promise(resolve => {
    notifyUpstreamChatStarted = resolve;
  });
}

async function waitForMetricsRequestCount(expected) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (proxyServer.getMetrics().totals.requests >= expected) {
      return;
    }

    await new Promise(resolve => setTimeout(resolve, 10));
  }

  throw new Error(`Metrics did not reach ${expected} requests.`);
}

async function waitForHttpMetricsRequestCount(expected) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (proxyServer.getMetrics().httpRequests.totals.requests >= expected) {
      return;
    }

    await new Promise(resolve => setTimeout(resolve, 10));
  }

  throw new Error(`HTTP metrics did not reach ${expected} requests.`);
}

async function assertRouteOutcome({
  stream,
  behavior,
  expectedOutcome,
  expectedStatus,
  cancelClient = false
}) {
  const previousRequests = proxyServer.getMetrics().totals.requests;
  const previousHttpRequests =
    proxyServer.getMetrics().httpRequests.totals.requests;
  upstreamChatBehavior = behavior;

  try {
    if (cancelClient) {
      const upstreamStarted = waitForUpstreamChatStart();
      const controller = new AbortController();
      const pendingRequest = postChat({ stream }, controller.signal);

      await upstreamStarted;
      controller.abort();

      await assert.rejects(
        pendingRequest,
        error => error.name === 'AbortError'
      );
    } else {
      const response = await postChat({ stream });
      assert.equal(response.status, expectedStatus);
    }
  } finally {
    upstreamChatBehavior = 'success';
    notifyUpstreamChatStarted = null;
  }

  await waitForMetricsRequestCount(previousRequests + 1);
  await waitForHttpMetricsRequestCount(previousHttpRequests + 1);

  const snapshot = proxyServer.getMetrics();

  assert.equal(snapshot.totals.requests, previousRequests + 1);
  assert.equal(snapshot.lastRequest.outcome, expectedOutcome);
  assert.equal(snapshot.lastRequest.stream, stream);

  const httpSnapshot = snapshot.httpRequests;

  assert.equal(
    httpSnapshot.totals.requests,
    previousHttpRequests + 1
  );
  assert.equal(
    httpSnapshot.lastRequest.outcome,
    cancelClient ? 'disconnected' : 'completed'
  );
  assert.equal(
    httpSnapshot.lastRequest.statusCode,
    cancelClient ? null : expectedStatus
  );
  assert.ok(httpSnapshot.lastRequest.durationMs >= 0);
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}

function close(server) {
  if (!server || !server.listening) return Promise.resolve();

  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

function sendJson(res, data) {
  res.writeHead(200, {
    'Content-Type': 'application/json'
  });
  res.end(JSON.stringify(data));
}

before(async () => {
  upstreamServer = http.createServer((req, res) => {
    upstreamPaths.push(req.url);

    if (req.method === 'GET' && req.url === '/api/version') {
      sendJson(res, { version: '0.40.16' });
      return;
    }

    if (req.method === 'GET' && req.url === '/api/tags') {
      sendJson(res, {
        models: [
          {
            name: 'qwen3.5:9b',
            modified_at: '2026-11-21T19:47:58.8347118+03:00',
            size: 6550825550,
            digest: 'test-digest',
            details: {
              format: 'gguf',
              family: 'qwen35'
            },
            capabilities: ['completion', 'tools', 'thinking']
          }
        ]
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/api/chat') {
      const chunks = [];

      req.on('data', chunk => chunks.push(chunk));

      req.on('end', () => {
        const chatRequest = JSON.parse(
          Buffer.concat(chunks).toString('utf8')
        );

        upstreamChatRequests.push(chatRequest);
        notifyUpstreamChatStarted?.();
        notifyUpstreamChatStarted = null;

        if (
          upstreamChatBehavior === 'failure' ||
          upstreamChatBehavior === 'timeout'
        ) {
          const status = upstreamChatBehavior === 'timeout' ? 504 : 500;

          res.writeHead(status, {
            'Content-Type': 'application/json'
          });
          res.end(JSON.stringify({
            error: status === 504
              ? 'Simulated upstream timeout'
              : 'Simulated upstream failure'
          }));
          return;
        }

        if (upstreamChatBehavior === 'hold') {
          return;
        }

        const completion = {
          model: 'qwen3.5:9b',
          created_at: '2026-11-21T19:47:58.8347118+03:00',
          message: {
            role: 'assistant',
            content: chatRequest.stream
              ? 'Streamed hello.'
              : 'Hello there.',
            thinking: 'The user greeted me.'
          },
          done: true,
          done_reason: 'stop',
          prompt_eval_count: 12,
          eval_count: 5,
          total_duration: 1000000,
          load_duration: 100000,
          prompt_eval_duration: 200000,
          eval_duration: 300000
        };

        if (chatRequest.stream === true) {
          res.writeHead(200, {
            'Content-Type': 'application/x-ndjson'
          });
          res.end(`${JSON.stringify(completion)}\n`);
          return;
        }

        sendJson(res, completion);
      });

      return;
    }

    res.writeHead(404, {
      'Content-Type': 'application/json'
    });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  const upstreamPort = await listen(upstreamServer);

  const adapter = createOllamaAdapter({
    baseUrl: `http://127.0.0.1:${upstreamPort}`,
    thinkingEnabled: true
  });

  proxyServer = createServer({
    adapter,
    settings: {
      thinkingEnabled: true
    },
    diagnosticSink: (record) => {
      if (diagnosticSinkShouldThrow) {
        throw new Error('Simulated diagnostic sink failure');
      }
      configurationDiagnostics.push(record);
    }
  });

  const proxyPort = await listen(proxyServer);
  baseUrl = `http://127.0.0.1:${proxyPort}`;
});

after(async () => {
  await close(proxyServer);
  await close(upstreamServer);
});

test('core HTTP routes', async (t) => {
  await t.test('GET /health/upstream uses runtime information', async () => {
    const response = await fetch(`${baseUrl}/health/upstream`);
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(result, {
      status: 'connected',
      runtime: 'Ollama',
      version: '0.40.16'
    });

    assert.ok(upstreamPaths.includes('/api/version'));
  });

  await t.test('GET /v1/models maps normalized models to OpenAI format', async () => {
    const response = await fetch(`${baseUrl}/v1/models`);
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(result, {
      object: 'list',
      data: [
        {
          id: 'qwen3.5:9b',
          object: 'model',
          created: 1795279678,
          owned_by: 'library'
        }
      ]
    });

    assert.ok(upstreamPaths.includes('/api/tags'));
  });

  await t.test('POST /v1/chat/completions maps normalized completion to OpenAI format', async () => {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'qwen3.5:9b',
        messages: [
          { role: 'user', content: 'Hello' }
        ],
        stream: false
      })
    });

    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.object, 'chat.completion');
    assert.match(result.id, /^chatcmpl-[a-f0-9]+$/);
    assert.equal(result.created, 1795279678);
    assert.equal(result.model, 'qwen3.5:9b');

    assert.deepEqual(result.choices, [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: 'Hello there.',
          reasoning: 'The user greeted me.'
        },
        finish_reason: 'stop'
      }
    ]);

    assert.deepEqual(result.usage, {
      prompt_tokens: 12,
      completion_tokens: 5,
      total_tokens: 17
    });

    assert.deepEqual(result.model_control, {
      runtime: 'ollama',
      thinking: true,
      reasoning_available: true,
      timings: {
        total_duration_ns: 1000000,
        load_duration_ns: 100000,
        prompt_eval_duration_ns: 200000,
        eval_duration_ns: 300000
      }
    });

    assert.ok(upstreamPaths.includes('/api/chat'));
    assert.equal(
      upstreamChatRequests[upstreamChatRequests.length - 1].think,
      true
    );
  });

  await t.test('explicit think false reaches Ollama unchanged', async () => {
    const response = await postChat({ think: false });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.model_control.thinking, false);
    assert.equal(
      upstreamChatRequests[upstreamChatRequests.length - 1].think,
      false
    );
  });

  await t.test('explicit think true reaches Ollama unchanged', async () => {
    const response = await postChat({ think: true });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.model_control.thinking, true);
    assert.equal(
      upstreamChatRequests[upstreamChatRequests.length - 1].think,
      true
    );
  });

  await t.test('accepted unverified think low is forwarded unchanged', async () => {
    const response = await postChat({ think: 'low' });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(
      upstreamChatRequests[upstreamChatRequests.length - 1].think,
      'low'
    );
    assert.equal(result.model_control.thinking, 'low');
  });

  await t.test('accepted unverified think high is forwarded unchanged', async () => {
    const response = await postChat({ think: 'high' });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(
      upstreamChatRequests[upstreamChatRequests.length - 1].think,
      'high'
    );
    assert.equal(result.model_control.thinking, 'high');
  });

  await t.test('explicit think null suppresses runtime default when model default is unavailable', async () => {
    const response = await postChat({ think: null });
    const result = await response.json();
    const upstreamRequest =
      upstreamChatRequests[upstreamChatRequests.length - 1];

    assert.equal(response.status, 200);
    assert.equal(
      Object.prototype.hasOwnProperty.call(upstreamRequest, 'think'),
      false
    );
    assert.equal(result.model_control.thinking, undefined);
  });

  await t.test('invalid think medium is rejected before reaching Ollama', async () => {
    const requestsBefore = upstreamChatRequests.length;

    const response = await postChat({ think: 'medium' });
    const result = await response.json();

    assert.equal(response.status, 400);
    assert.equal(result.error.code, 'invalid_parameter_value');
    assert.equal(result.error.param, 'think');
    assert.equal(upstreamChatRequests.length, requestsBefore);
  });

  await t.test('unknown model with explicit think is rejected before reaching Ollama', async () => {
    const requestsBefore = upstreamChatRequests.length;

    const response = await postChat({
      model: 'unknown-test-model',
      think: true
    });
    const result = await response.json();

    assert.equal(response.status, 400);
    assert.equal(
      result.error.code,
      'unsupported_or_unverified_parameter'
    );
    assert.equal(result.error.param, 'think');
    assert.equal(upstreamChatRequests.length, requestsBefore);
  });

  await t.test('generation parameters are resolved and forwarded to Ollama', async () => {
    const response = await postChat({
      temperature: 0.4,
      top_k: 32,
      stop: 'END',
      format: 'json',
      keep_alive: '5m'
    });

    const upstreamRequest =
      upstreamChatRequests[upstreamChatRequests.length - 1];

    assert.equal(response.status, 200);
    assert.deepEqual(upstreamRequest.options, {
      temperature: 0.4,
      top_k: 32,
      stop: ['END']
    });
    assert.equal(upstreamRequest.format, 'json');
    assert.equal(upstreamRequest.keep_alive, '5m');
  });

  await t.test('max_tokens is normalized to num_predict', async () => {
    const response = await postChat({ max_tokens: 24 });
    const upstreamRequest =
      upstreamChatRequests[upstreamChatRequests.length - 1];

    assert.equal(response.status, 200);
    assert.equal(upstreamRequest.options.num_predict, 24);
    assert.equal(
      Object.prototype.hasOwnProperty.call(upstreamRequest, 'max_tokens'),
      false
    );
  });

  await t.test('conflicting token aliases are rejected before reaching Ollama', async () => {
    const requestsBefore = upstreamChatRequests.length;

    const response = await postChat({
      max_tokens: 24,
      max_completion_tokens: 48
    });
    const result = await response.json();

    assert.equal(response.status, 400);
    assert.equal(result.error.code, 'conflicting_parameter_aliases');
    assert.equal(result.error.param, 'num_predict');
    assert.equal(upstreamChatRequests.length, requestsBefore);
  });

  await t.test('invalid generation parameter values are rejected before reaching Ollama', async () => {
    const requestsBefore = upstreamChatRequests.length;

    const response = await postChat({ top_k: 2.5 });
    const result = await response.json();

    assert.equal(response.status, 400);
    assert.equal(result.error.code, 'invalid_parameter_value');
    assert.equal(result.error.param, 'top_k');
    assert.equal(upstreamChatRequests.length, requestsBefore);
  });

  await t.test('unknown model generation parameters are rejected before reaching Ollama', async () => {
    const requestsBefore = upstreamChatRequests.length;

    const response = await postChat({
      model: 'unknown-test-model',
      temperature: 0.7
    });
    const result = await response.json();

    assert.equal(response.status, 400);
    assert.equal(
      result.error.code,
      'unsupported_or_unverified_parameter'
    );
    assert.equal(result.error.param, 'temperature');
    assert.equal(upstreamChatRequests.length, requestsBefore);
  });

  await t.test('generation parameters are forwarded through streaming', async () => {
    const response = await postChat({
      stream: true,
      temperature: 0.6
    });

    const result = await response.text();
    const upstreamRequest =
      upstreamChatRequests[upstreamChatRequests.length - 1];

    assert.equal(response.status, 200);
    assert.equal(upstreamRequest.stream, true);
    assert.equal(upstreamRequest.options.temperature, 0.6);
    assert.match(result, /\[DONE\]/);
  });
  await t.test('streaming think low reaches Ollama and returns SSE', async () => {
    const response = await postChat({
      stream: true,
      think: 'low'
    });

    const result = await response.text();
    const upstreamRequest =
      upstreamChatRequests[upstreamChatRequests.length - 1];

    assert.equal(response.status, 200);
    assert.match(
      response.headers.get('content-type'),
      /text\/event-stream/
    );

    assert.equal(upstreamRequest.stream, true);
    assert.equal(upstreamRequest.think, 'low');
    assert.match(result, /Streamed hello\./);
    assert.match(result, /\[DONE\]/);
  });

  await t.test('configuration diagnostics record successful resolution without prompt content', async () => {
    const marker = 'PRIVATE-PROMPT-CONTENT-DO-NOT-LOG';
    const response = await postChat({
      messages: [{ role: 'user', content: marker }],
      temperature: 0.42,
      think: 'low'
    });

    assert.equal(response.status, 200);

    const record = configurationDiagnostics[configurationDiagnostics.length - 1];

    assert.equal(record.event, 'configuration.resolved');
    assert.equal(record.outcome, 'applied');
    assert.equal(record.model, 'qwen3.5:9b');
    assert.equal(record.runtime.name, 'Ollama');
    assert.equal(typeof record.timestamp, 'string');
    assert.match(record.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    assert.equal(record.effective_settings.temperature, 0.42);
    assert.equal(record.configuration_sources.think.valueStatus, 'accepted_unverified');
    assert.equal(record.configuration_sources.think.verificationStatus, 'behavior_unverified');
    assert.equal(JSON.stringify(record).includes(marker), false);

    const firstRequestId = record.request_id;
    const secondResponse = await postChat();
    assert.equal(secondResponse.status, 200);
    await secondResponse.json();

    const secondRecord = configurationDiagnostics[configurationDiagnostics.length - 1];
    assert.notEqual(secondRecord.request_id, firstRequestId);
  });

  await t.test('configuration diagnostics record rejected resolution', async () => {
    const response = await postChat({ think: 'medium' });

    assert.equal(response.status, 400);

    const record = configurationDiagnostics[configurationDiagnostics.length - 1];

    assert.equal(record.event, 'configuration.resolved');
    assert.equal(record.outcome, 'rejected');
    assert.ok(record.rejected_parameters.length > 0);
  });

  await t.test('configuration diagnostics are emitted for streaming requests', async () => {
    const response = await postChat({
      stream: true,
      temperature: 0.6
    });

    assert.equal(response.status, 200);
    await response.text();

    const record = configurationDiagnostics[configurationDiagnostics.length - 1];

    assert.equal(record.event, 'configuration.resolved');
    assert.equal(record.outcome, 'applied');
    assert.equal(record.effective_settings.temperature, 0.6);
  });

  await t.test('diagnostic sink failure does not interrupt chat processing', async () => {
    diagnosticSinkShouldThrow = true;

    let response;
    try {
      response = await postChat();
    } finally {
      diagnosticSinkShouldThrow = false;
    }

    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.choices[0].message.content, 'Hello there.');
  });
  await t.test('invalid chat request is measured by HTTP metrics only', async () => {
    const before = proxyServer.getMetrics();
    const expectedHttpRequests = before.httpRequests.totals.requests + 1;

    const response = await postChat({ messages: 'invalid' });

    assert.equal(response.status, 400);
    await response.text();

    await waitForHttpMetricsRequestCount(expectedHttpRequests);

    const after = proxyServer.getMetrics();

    assert.equal(after.totals.requests, before.totals.requests);
    assert.equal(
      after.httpRequests.totals.requests,
      expectedHttpRequests
    );
    assert.equal(after.httpRequests.lastRequest.outcome, 'completed');
    assert.equal(after.httpRequests.lastRequest.statusCode, 400);
    assert.ok(after.httpRequests.lastRequest.durationMs >= 0);
  });

  await t.test('non-streaming upstream failure is recorded', async () => {
    await assertRouteOutcome({
      stream: false,
      behavior: 'failure',
      expectedOutcome: 'failure',
      expectedStatus: 500
    });
  });

  await t.test('non-streaming upstream HTTP 504 is recorded as timeout', async () => {
    await assertRouteOutcome({
      stream: false,
      behavior: 'timeout',
      expectedOutcome: 'timeout',
      expectedStatus: 504
    });
  });

  await t.test('non-streaming client disconnect is recorded as cancellation', async () => {
    await assertRouteOutcome({
      stream: false,
      behavior: 'hold',
      expectedOutcome: 'cancelled',
      cancelClient: true
    });
  });

  await t.test('streaming upstream failure is recorded', async () => {
    await assertRouteOutcome({
      stream: true,
      behavior: 'failure',
      expectedOutcome: 'failure',
      expectedStatus: 500
    });
  });

  await t.test('streaming upstream HTTP 504 is recorded as timeout', async () => {
    await assertRouteOutcome({
      stream: true,
      behavior: 'timeout',
      expectedOutcome: 'timeout',
      expectedStatus: 504
    });
  });

  await t.test('streaming client disconnect is recorded as cancellation', async () => {
    await assertRouteOutcome({
      stream: true,
      behavior: 'hold',
      expectedOutcome: 'cancelled',
      cancelClient: true
    });
  });
});
