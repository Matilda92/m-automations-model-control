'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let server;
let baseUrl;

const calls = {
  runtimeInfo: 0,
  models: 0,
  completions: 0,
  streams: 0
};

const mockAdapter = {
  id: 'mock-runtime',
  name: 'Mock Runtime',

  async getRuntimeInfo() {
    calls.runtimeInfo++;
    return {
      runtime: 'mock-runtime',
      name: 'Mock Runtime',
      version: '1.0.0'
    };
  },

  async listModels() {
    calls.models++;
    return [
      {
        id: 'mock-model-1',
        created: 1795279678,
        ownedBy: 'mock-provider'
      }
    ];
  },

  async createChatCompletion({ request, settings, signal }) {
    calls.completions++;

    assert.equal(request.model, 'mock-model-1');
    assert.equal(settings.thinkingEnabled, null);
    assert.ok(signal instanceof AbortSignal);

    return {
      model: 'mock-model-1',
      created: 1795279678,
      message: {
        role: 'assistant',
        content: 'Response from the mock runtime.',
        reasoning: null,
        toolCalls: []
      },
      finishReason: 'stop',
      usage: {
        promptTokens: 10,
        completionTokens: 8,
        totalTokens: 18
      },
      metadata: {
        runtime: 'mock-runtime',
        thinkingRequested: false,
        reasoningAvailable: false,
        timings: {
          totalDurationNs: null,
          loadDurationNs: null,
          promptEvalDurationNs: null,
          evalDurationNs: null
        }
      }
    };
  },

  async *streamChatCompletion({ request, settings, signal }) {
    calls.streams++;

    assert.equal(request.model, 'mock-model-1');
    assert.equal(settings.thinkingEnabled, null);
    assert.ok(signal instanceof AbortSignal);

    yield {
      type: 'message_start',
      data: { role: 'assistant' }
    };

    yield {
      type: 'content_delta',
      data: { content: 'Streamed mock response.' }
    };

    yield {
      type: 'completion',
      data: {
        finishReason: 'stop',
        usage: {
          promptTokens: 10,
          completionTokens: 6,
          totalTokens: 16
        },
        metadata: {
          runtime: 'mock-runtime',
          thinkingRequested: false,
          reasoningAvailable: false,
          timings: {
            totalDurationNs: null,
            loadDurationNs: null,
            promptEvalDurationNs: null,
            evalDurationNs: null
          }
        }
      }
    };
  }
};

before(async () => {
  server = createServer({
    adapter: mockAdapter,
    settings: { thinkingEnabled: false }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  baseUrl = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (!server || !server.listening) return;

  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

test('core operates through the adapter contract without Ollama', async (t) => {
  await t.test('serves local health and injected settings', async () => {
    const response = await fetch(baseUrl + '/health');
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.status, 'ok');
    assert.equal(result.thinking_enabled, false);
  });

  await t.test('uses the adapter for upstream health', async () => {
    const response = await fetch(baseUrl + '/health/upstream');
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(result, {
      status: 'connected',
      runtime: 'Mock Runtime',
      version: '1.0.0'
    });
    assert.equal(calls.runtimeInfo, 1);
  });

  await t.test('maps adapter models to the OpenAI model-list format', async () => {
    const response = await fetch(baseUrl + '/v1/models');
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(result, {
      object: 'list',
      data: [
        {
          id: 'mock-model-1',
          object: 'model',
          created: 1795279678,
          owned_by: 'mock-provider'
        }
      ]
    });
    assert.equal(calls.models, 1);
  });

  await t.test('maps an adapter completion to the OpenAI response format', async () => {
    const response = await fetch(baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'mock-model-1',
        messages: [{ role: 'user', content: 'Hello' }]
      })
    });

    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.model, 'mock-model-1');
    assert.equal(result.choices[0].message.content, 'Response from the mock runtime.');
    assert.equal(result.choices[0].finish_reason, 'stop');
    assert.equal(result.usage.total_tokens, 18);
    assert.equal(result.model_control.runtime, 'mock-runtime');
    assert.equal(calls.completions, 1);
  });

  await t.test('maps normalized adapter stream events to SSE', async () => {
    const response = await fetch(baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'mock-model-1',
        messages: [{ role: 'user', content: 'Hello' }],
        stream: true
      })
    });

    const result = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    assert.match(result, /Streamed mock response\./);
    assert.match(result, /"runtime":"mock-runtime"/);
    assert.match(result, /data: \[DONE\]/);
    assert.equal(calls.streams, 1);
  });
});

test('aborts non-streaming adapter work when the client disconnects', {
  timeout: 3000
}, async () => {
  let startedResolve;
  const started = new Promise((resolve) => {
    startedResolve = resolve;
  });

  const adapter = {
    id: 'disconnect-test',
    name: 'Disconnect Test',

    async getRuntimeInfo() {
      return { runtime: 'disconnect-test', name: 'Disconnect Test', version: '1.0' };
    },

    async listModels() {
      return [];
    },

    async createChatCompletion({ signal }) {
      const aborted = new Promise((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }

        signal.addEventListener('abort', resolve, { once: true });
      });

      startedResolve({ signal, aborted });

      await aborted;
      throw new DOMException('The operation was aborted.', 'AbortError');
    },

    async *streamChatCompletion() {}
  };

  const disconnectServer = createServer({ adapter });

  await new Promise((resolve, reject) => {
    disconnectServer.once('error', reject);
    disconnectServer.listen(0, '127.0.0.1', () => {
      disconnectServer.removeListener('error', reject);
      resolve();
    });
  });

  try {
    const controller = new AbortController();
    const baseUrl = 'http://127.0.0.1:' + disconnectServer.address().port;

    const responsePromise = fetch(baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'disconnect-test-model',
        messages: [{ role: 'user', content: 'Test disconnect' }]
      }),
      signal: controller.signal
    });

    const { signal, aborted } = await started;

    controller.abort();

    await assert.rejects(responsePromise, { name: 'AbortError' });
    await aborted;

    assert.equal(signal.aborted, true);
  } finally {
    await new Promise((resolve, reject) => {
      disconnectServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('aborts streaming adapter work when the client disconnects', {
  timeout: 3000
}, async () => {
  let startedResolve;
  let abortedResolve;
  let stoppedResolve;

  const started = new Promise((resolve) => {
    startedResolve = resolve;
  });

  const stopped = new Promise((resolve) => {
    stoppedResolve = resolve;
  });

  const adapter = {
    id: 'stream-disconnect-test',
    name: 'Stream Disconnect Test',

    async getRuntimeInfo() {
      return {
        runtime: 'stream-disconnect-test',
        name: 'Stream Disconnect Test',
        version: '1.0'
      };
    },

    async listModels() {
      return [];
    },

    async createChatCompletion() {
      throw new Error('Non-streaming completion was not expected.');
    },

    async *streamChatCompletion({ signal }) {
      const aborted = new Promise((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }

        signal.addEventListener('abort', resolve, { once: true });
      });

      abortedResolve = abortedResolve || (() => {});
      startedResolve({ signal, aborted });

      try {
        yield {
          type: 'message_start',
          data: { role: 'assistant' }
        };

        yield {
          type: 'content_delta',
          data: { content: 'Streaming disconnect test.' }
        };

        await aborted;
      } finally {
        stoppedResolve();
      }
    }
  };

  const disconnectServer = createServer({ adapter });

  await new Promise((resolve, reject) => {
    disconnectServer.once('error', reject);
    disconnectServer.listen(0, '127.0.0.1', () => {
      disconnectServer.removeListener('error', reject);
      resolve();
    });
  });

  try {
    const controller = new AbortController();
    const baseUrl = 'http://127.0.0.1:' + disconnectServer.address().port;

    const responsePromise = fetch(baseUrl + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'stream-disconnect-test-model',
        messages: [{ role: 'user', content: 'Test stream disconnect' }],
        stream: true
      }),
      signal: controller.signal
    });

    const { signal, aborted } = await started;
    const response = await responsePromise;

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let received = '';

    while (!received.includes('Streaming disconnect test.')) {
      const { done, value } = await reader.read();

      assert.equal(done, false, 'Stream ended before content was received.');
      received += decoder.decode(value, { stream: true });
    }

    controller.abort();

    await aborted;
    await stopped;

    assert.equal(signal.aborted, true);
    assert.match(received, /Streaming disconnect test\./);
  } finally {
    await new Promise((resolve, reject) => {
      disconnectServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('createServer rejects an incomplete adapter', () => {
  assert.throws(
    () => createServer({ adapter: { id: 'incomplete' } }),
    {
      name: 'TypeError',
      message: 'A valid runtime adapter is required.'
    }
  );
});
