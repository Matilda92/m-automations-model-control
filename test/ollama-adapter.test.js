'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  createOllamaAdapter
} = require('../ollama-adapter');

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function ndjsonResponse(events, status = 200) {
  const body = events.map((event) => JSON.stringify(event)).join('\n') + '\n';

  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/x-ndjson' }
  });
}

function createNativeCompletion(overrides = {}) {
  return {
    model: 'qwen3.5:9b',
    created_at: '2026-11-21T19:47:58.8347118+03:00',
    message: {
      role: 'assistant',
      content: 'Hello.',
      thinking: 'Let me think.',
      tool_calls: []
    },
    done: true,
    done_reason: 'stop',
    prompt_eval_count: 100,
    eval_count: 30,
    total_duration: 1000000,
    load_duration: 100000,
    prompt_eval_duration: 200000,
    eval_duration: 700000,
    ...overrides
  };
}

test('Ollama adapter', async (t) => {
  await t.test('exposes the agreed adapter interface', () => {
    const adapter = createOllamaAdapter();

    assert.equal(adapter.id, 'ollama');
    assert.equal(adapter.name, 'Ollama');
    assert.equal(typeof adapter.getRuntimeInfo, 'function');
    assert.equal(typeof adapter.listModels, 'function');
    assert.equal(typeof adapter.createChatCompletion, 'function');
    assert.equal(typeof adapter.streamChatCompletion, 'function');
  });

  await t.test('retrieves and normalizes runtime information', async () => {
    let capturedUrl;

    const adapter = createOllamaAdapter({
      baseUrl: 'http://ollama.test:11434',
      fetchImpl: async (url) => {
        capturedUrl = url;
        return jsonResponse({ version: '0.40.16' });
      }
    });

    const result = await adapter.getRuntimeInfo();

    assert.equal(capturedUrl, 'http://ollama.test:11434/api/version');
    assert.deepEqual(result, {
      runtime: 'ollama',
      name: 'Ollama',
      version: '0.40.16'
    });
  });

  await t.test('propagates caller cancellation to runtime discovery', async () => {
    const abortController = new AbortController();
    let capturedSignal;

    const adapter = createOllamaAdapter({
      fetchImpl: async (_url, options) => {
        capturedSignal = options.signal;

        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            reject(options.signal.reason);
          }, { once: true });
        });
      }
    });

    const pending = adapter.getRuntimeInfo({
      signal: abortController.signal
    });

    assert.ok(capturedSignal instanceof AbortSignal);
    assert.notEqual(capturedSignal, abortController.signal);

    abortController.abort();

    await assert.rejects(pending, (error) => {
      assert.equal(error.name, 'AbortError');
      return true;
    });

    assert.equal(capturedSignal.aborted, true);
  });
  await t.test('retrieves and normalizes available models', async () => {
    const adapter = createOllamaAdapter({
      baseUrl: 'http://ollama.test:11434',
      fetchImpl: async (url) => {
        assert.equal(url, 'http://ollama.test:11434/api/tags');

        return jsonResponse({
          models: [
            {
              name: 'qwen3.5:9b',
              modified_at: '2026-11-21T19:47:58.8347118+03:00',
              size: 6550825550,
              digest: 'test-digest',
              details: {
                format: 'gguf',
                family: 'qwen35',
                parameter_size: '9.0B',
                quantization_level: 'Q4_K_M'
              },
              capabilities: ['completion', 'tools', 'thinking']
            }
          ]
        });
      }
    });

    const result = await adapter.listModels();

    assert.equal(result.length, 1);
    assert.equal(result[0].id, 'qwen3.5:9b');
    assert.equal(result[0].created, 1795279678);
    assert.equal(result[0].ownedBy, 'library');
    assert.equal(result[0].metadata.size, 6550825550);
    assert.equal(result[0].metadata.digest, 'test-digest');
    assert.deepEqual(
      result[0].metadata.capabilities,
      ['completion', 'tools', 'thinking']
    );
    assert.equal(result[0].metadata.details.family, 'qwen35');
  });

  await t.test('preserves runtime information upstream HTTP errors', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => jsonResponse(
        { error: 'Ollama is unavailable.' },
        503
      )
    });

    await assert.rejects(
      adapter.getRuntimeInfo(),
      (error) => {
        assert.equal(error.statusCode, 503);
        assert.equal(error.type, 'upstream_error');
        assert.equal(error.message, 'Ollama is unavailable.');
        return true;
      }
    );
  });

  await t.test('rejects invalid JSON in runtime information responses', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => new Response('not-json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    });

    await assert.rejects(
      adapter.getRuntimeInfo(),
      (error) => {
        assert.equal(error.statusCode, 502);
        assert.equal(error.type, 'upstream_error');
        assert.equal(error.message, 'Ollama returned an invalid JSON response.');
        return true;
      }
    );
  });

  await t.test('propagates caller cancellation to model listing', async () => {
    const abortController = new AbortController();
    let capturedSignal;

    const adapter = createOllamaAdapter({
      fetchImpl: async (_url, options) => {
        capturedSignal = options.signal;

        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            reject(options.signal.reason);
          }, { once: true });
        });
      }
    });

    const pending = adapter.listModels({
      signal: abortController.signal
    });

    assert.ok(capturedSignal instanceof AbortSignal);
    assert.notEqual(capturedSignal, abortController.signal);

    abortController.abort();

    await assert.rejects(pending, (error) => {
      assert.equal(error.name, 'AbortError');
      return true;
    });

    assert.equal(capturedSignal.aborted, true);
  });
  await t.test('preserves model listing upstream HTTP errors', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => jsonResponse(
        { error: 'Model service unavailable.' },
        503
      )
    });

    await assert.rejects(
      adapter.listModels(),
      (error) => {
        assert.equal(error.statusCode, 503);
        assert.equal(error.type, 'upstream_error');
        assert.equal(error.message, 'Model service unavailable.');
        return true;
      }
    );
  });

  await t.test('rejects invalid JSON in model listing responses', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => new Response('not-json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    });

    await assert.rejects(
      adapter.listModels(),
      (error) => {
        assert.equal(error.statusCode, 502);
        assert.equal(error.type, 'upstream_error');
        assert.equal(error.message, 'Ollama returned an invalid JSON response.');
        return true;
      }
    );
  });

  await t.test('builds the native request and maps generation parameters', async () => {
    let capturedUrl;
    let capturedOptions;

    const adapter = createOllamaAdapter({
      baseUrl: 'http://ollama.test:11434',
      thinkingEnabled: true,
      fetchImpl: async (url, options) => {
        capturedUrl = url;
        capturedOptions = options;

        return jsonResponse(createNativeCompletion({
          message: {
            role: 'assistant',
            content: 'Done.',
            thinking: null
          }
        }));
      }
    });

    await adapter.createChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hello' }],
        think: false,
        temperature: 0.4,
        top_p: 0.9,
        seed: 42,
        stop: 'STOPMARK',
        max_tokens: 250,
        tools: [{ type: 'function', function: { name: 'test' } }],
        format: 'json',
        keep_alive: '5m'
      }
    });

    assert.equal(capturedUrl, 'http://ollama.test:11434/api/chat');

    const native = JSON.parse(capturedOptions.body);

    assert.equal(native.model, 'qwen3.5:9b');
    assert.equal(native.stream, false);
    assert.equal(native.think, false);
    assert.equal(native.options.temperature, 0.4);
    assert.equal(native.options.top_p, 0.9);
    assert.equal(native.options.seed, 42);
    assert.deepEqual(native.options.stop, ['STOPMARK']);
    assert.equal(native.options.num_predict, 250);
    assert.deepEqual(native.tools, [
      { type: 'function', function: { name: 'test' } }
    ]);
    assert.equal(native.format, 'json');
    assert.equal(native.keep_alive, '5m');
  });

  await t.test('preserves stop sequence arrays when building the native request', async () => {
    let captured;

    const adapter = createOllamaAdapter({
      baseUrl: 'http://ollama.test:11434',
      thinkingEnabled: true,
      fetchImpl: async (_url, options) => {
        captured = JSON.parse(options.body);
        return jsonResponse(createNativeCompletion());
      }
    });

    await adapter.createChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hello' }],
        stop: ['STOPMARK', 'OMEGA']
      }
    });

    assert.deepEqual(captured.options.stop, ['STOPMARK', 'OMEGA']);
  });

  await t.test('uses the configured thinking default when no override is supplied', async () => {
    let captured;

    const adapter = createOllamaAdapter({
      thinkingEnabled: false,
      fetchImpl: async (_url, options) => {
        captured = JSON.parse(options.body);
        return jsonResponse(createNativeCompletion());
      }
    });

    await adapter.createChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hello' }]
      }
    });

    assert.equal(captured.think, false);
  });

  await t.test('preserves named thinking values in non-streaming requests', async () => {
    for (const think of ['low', 'high']) {
      let captured;

      const adapter = createOllamaAdapter({
        thinkingEnabled: false,
        fetchImpl: async (_url, options) => {
          captured = JSON.parse(options.body);
          return jsonResponse(createNativeCompletion());
        }
      });

      await adapter.createChatCompletion({
        request: {
          model: 'qwen3.5:9b',
          messages: [{ role: 'user', content: 'Hello' }],
          think
        }
      });

      assert.equal(captured.think, think);
    }
  });

  await t.test('rejects invalid thinking values without making an upstream request', async () => {
    for (const think of ['medium', 1, {}, '']) {
      let fetchCalled = false;

      const adapter = createOllamaAdapter({
        fetchImpl: async () => {
          fetchCalled = true;
          return jsonResponse(createNativeCompletion());
        }
      });

      await assert.rejects(
        adapter.createChatCompletion({
          request: {
            model: 'qwen3.5:9b',
            messages: [{ role: 'user', content: 'Hello' }],
            think
          }
        }),
        (error) => {
          assert.equal(error.statusCode, 400);
          assert.equal(error.code, 'invalid_think_value');
          return true;
        }
      );

      assert.equal(fetchCalled, false);
    }
  });
  await t.test('rejects unsupported tool_choice without making an upstream request', async () => {
    let fetchCalled = false;

    const adapter = createOllamaAdapter({
      fetchImpl: async () => {
        fetchCalled = true;
        return jsonResponse({});
      }
    });

    await assert.rejects(
      adapter.createChatCompletion({
        request: {
          model: 'qwen3.5:9b',
          messages: [{ role: 'user', content: 'Hello' }],
          tool_choice: 'required'
        }
      }),
      (error) => {
        assert.equal(error.statusCode, 400);
        assert.equal(error.code, 'unsupported_tool_choice');
        assert.equal(error.param, 'tool_choice');
        assert.equal(error.type, 'invalid_request_error');
        return true;
      }
    );

    assert.equal(fetchCalled, false);
  });

  await t.test('converts assistant tool-call arguments into native JSON objects', async () => {
    let captured;

    const adapter = createOllamaAdapter({
      fetchImpl: async (_url, options) => {
        captured = JSON.parse(options.body);
        return jsonResponse(createNativeCompletion());
      }
    });

    await adapter.createChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [
          {
            role: 'assistant',
            content: '',
            tool_calls: [
              {
                id: 'call_001',
                type: 'function',
                function: {
                  name: 'lookup_order',
                  arguments: '{"order_id":"MA-1042"}'
                }
              }
            ]
          }
        ]
      }
    });

    assert.deepEqual(
      captured.messages[0].tool_calls[0].function.arguments,
      { order_id: 'MA-1042' }
    );
  });

  await t.test('rejects malformed assistant tool-call arguments', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => jsonResponse(createNativeCompletion())
    });

    await assert.rejects(
      adapter.createChatCompletion({
        request: {
          model: 'qwen3.5:9b',
          messages: [
            {
              role: 'assistant',
              tool_calls: [
                {
                  function: {
                    name: 'lookup_order',
                    arguments: '{invalid-json'
                  }
                }
              ]
            }
          ]
        }
      }),
      (error) => {
        assert.equal(error.statusCode, 400);
        assert.equal(error.type, 'invalid_request_error');
        assert.match(error.message, /Invalid JSON/);
        return true;
      }
    );
  });

  await t.test('propagates caller cancellation to non-streaming chat completion', async () => {
    const abortController = new AbortController();
    let capturedSignal;
    let capturedUrl;

    const adapter = createOllamaAdapter({
      fetchImpl: async (url, options) => {
        capturedUrl = url;
        capturedSignal = options.signal;

        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            reject(options.signal.reason);
          }, { once: true });
        });
      }
    });

    const pending = adapter.createChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hello' }]
      },
      signal: abortController.signal
    });

    assert.equal(capturedUrl, 'http://127.0.0.1:11434/api/chat');
    assert.equal(capturedSignal, abortController.signal);

    abortController.abort();

    await assert.rejects(pending, (error) => {
      assert.equal(error.name, 'AbortError');
      return true;
    });

    assert.equal(capturedSignal.aborted, true);
  });
  await t.test('normalizes a non-streaming completion', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => jsonResponse(createNativeCompletion())
    });

    const result = await adapter.createChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hello' }],
        think: true
      }
    });

    assert.equal(result.model, 'qwen3.5:9b');
    assert.equal(result.created, 1795279678);
    assert.equal(result.message.role, 'assistant');
    assert.equal(result.message.content, 'Hello.');
    assert.equal(result.message.reasoning, 'Let me think.');
    assert.deepEqual(result.message.toolCalls, []);
    assert.equal(result.finishReason, 'stop');

    assert.deepEqual(result.usage, {
      promptTokens: 100,
      completionTokens: 30,
      totalTokens: 130
    });

    assert.equal(result.metadata.runtime, 'ollama');
    assert.equal(result.metadata.thinkingRequested, true);
    assert.equal(result.metadata.reasoningAvailable, true);
    assert.equal(result.metadata.timings.totalDurationNs, 1000000);
    assert.equal(result.metadata.timings.evalDurationNs, 700000);
  });

  await t.test('rejects invalid JSON in a non-streaming response', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => new Response('not-json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    });

    await assert.rejects(
      adapter.createChatCompletion({
        request: {
          model: 'qwen3.5:9b',
          messages: [{ role: 'user', content: 'Hello' }]
        }
      }),
      (error) => {
        assert.equal(error.statusCode, 502);
        assert.equal(error.type, 'upstream_error');
        assert.equal(error.message, 'Ollama returned an invalid JSON response.');
        return true;
      }
    );
  });
  await t.test('normalizes native tool calls and their JSON arguments', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => jsonResponse(createNativeCompletion({
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call_order_001',
              function: {
                name: 'lookup_order',
                arguments: { order_id: 'MA-1042' }
              }
            }
          ]
        }
      }))
    });

    const result = await adapter.createChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Look up the order.' }]
      }
    });

    assert.equal(result.finishReason, 'tool_calls');
    assert.equal(result.message.toolCalls.length, 1);
    assert.equal(result.message.toolCalls[0].id, 'call_order_001');
    assert.equal(result.message.toolCalls[0].function.name, 'lookup_order');
    assert.deepEqual(
      JSON.parse(result.message.toolCalls[0].function.arguments),
      { order_id: 'MA-1042' }
    );
  });

  await t.test('normalizes streaming events and completion metadata', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async (_url, options) => {
        const native = JSON.parse(options.body);

        assert.equal(native.stream, true);
        assert.equal(native.think, false);

        return ndjsonResponse([
          {
            model: 'qwen3.5:9b',
            message: {
              role: 'assistant',
              thinking: 'Reasoning fragment.'
            },
            done: false
          },
          {
            model: 'qwen3.5:9b',
            message: {
              role: 'assistant',
              content: 'Hello.'
            },
            done: false
          },
          {
            model: 'qwen3.5:9b',
            message: { role: 'assistant', content: '' },
            done: true,
            done_reason: 'stop',
            prompt_eval_count: 100,
            eval_count: 30,
            total_duration: 1000000,
            load_duration: 100000,
            prompt_eval_duration: 200000,
            eval_duration: 700000
          }
        ]);
      }
    });

    const events = [];

    for await (const event of adapter.streamChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hello' }],
        think: false
      }
    })) {
      events.push(event);
    }

    assert.deepEqual(
      events.map((event) => event.type),
      [
        'message_start',
        'reasoning_delta',
        'content_delta',
        'completion'
      ]
    );

    assert.deepEqual(events[0].data, { role: 'assistant' });
    assert.equal(events[1].data.reasoning, 'Reasoning fragment.');
    assert.equal(events[2].data.content, 'Hello.');
    assert.equal(events[3].data.finishReason, 'stop');
    assert.equal(events[3].data.usage.totalTokens, 130);
    assert.equal(events[3].data.metadata.thinkingRequested, false);
    assert.equal(events[3].data.metadata.reasoningAvailable, true);
    assert.equal(events[3].data.metadata.timings.totalDurationNs, 1000000);
  });

  await t.test('preserves named thinking values in streaming requests', async () => {
    for (const think of ['low', 'high']) {
      let captured;

      const adapter = createOllamaAdapter({
        thinkingEnabled: false,
        fetchImpl: async (_url, options) => {
          captured = JSON.parse(options.body);

          return ndjsonResponse([
            {
              model: 'qwen3.5:9b',
              message: { role: 'assistant', content: 'Done.' },
              done: false
            },
            {
              model: 'qwen3.5:9b',
              message: { role: 'assistant', content: '' },
              done: true,
              done_reason: 'stop'
            }
          ]);
        }
      });

      for await (const _event of adapter.streamChatCompletion({
        request: {
          model: 'qwen3.5:9b',
          messages: [{ role: 'user', content: 'Hello' }],
          think
        }
      })) {
        // Consume the stream so the request completes.
      }

      assert.equal(captured.think, think);
    }
  });
  await t.test('preserves multiple streaming tool-call IDs and indices', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => ndjsonResponse([
        {
          model: 'qwen3.5:9b',
          message: {
            role: 'assistant',
            tool_calls: [
              {
                id: 'call_order_001',
                function: {
                  index: 0,
                  name: 'lookup_order',
                  arguments: { order_id: 'MA-1042' }
                }
              },
              {
                id: 'call_inventory_002',
                function: {
                  index: 1,
                  name: 'check_inventory',
                  arguments: { sku: 'SKU-778' }
                }
              }
            ]
          },
          done: false
        },
        {
          model: 'qwen3.5:9b',
          message: { role: 'assistant', content: '' },
          done: true,
          done_reason: 'stop'
        }
      ])
    });

    const events = [];

    for await (const event of adapter.streamChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Check these records.' }]
      }
    })) {
      events.push(event);
    }

    const toolEvent = events.find(
      (event) => event.type === 'tool_call_delta'
    );

    assert.ok(toolEvent);

    const calls = toolEvent.data.toolCalls;

    assert.equal(calls.length, 2);
    assert.equal(calls[0].index, 0);
    assert.equal(calls[0].id, 'call_order_001');
    assert.equal(calls[0].function.name, 'lookup_order');
    assert.deepEqual(
      JSON.parse(calls[0].function.arguments),
      { order_id: 'MA-1042' }
    );

    assert.equal(calls[1].index, 1);
    assert.equal(calls[1].id, 'call_inventory_002');
    assert.equal(calls[1].function.name, 'check_inventory');

    const completion = events.find(
      (event) => event.type === 'completion'
    );

    assert.equal(completion.data.finishReason, 'tool_calls');
  });

  await t.test('propagates upstream cancellation without completing the stream', async () => {
    const abortController = new AbortController();
    let capturedSignal;
    let streamController;

    const body = new ReadableStream({
      start(controller) {
        streamController = controller;
      }
    });

    const adapter = createOllamaAdapter({
      fetchImpl: async (_url, options) => {
        capturedSignal = options.signal;

        options.signal.addEventListener('abort', () => {
          streamController.error(
            new DOMException('The operation was aborted.', 'AbortError')
          );
        }, { once: true });

        return new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'application/x-ndjson' }
        });
      }
    });

    const iterator = adapter.streamChatCompletion({
      request: {
        model: 'qwen3.5:9b',
        messages: [{ role: 'user', content: 'Hello' }]
      },
      signal: abortController.signal
    });

    const firstEvent = await iterator.next();

    assert.equal(firstEvent.value.type, 'message_start');
    assert.equal(capturedSignal, abortController.signal);

    const pendingNext = iterator.next();

    abortController.abort();

    await assert.rejects(pendingNext, (error) => {
      assert.equal(error.name, 'AbortError');
      return true;
    });

    assert.equal(abortController.signal.aborted, true);
  });
  await t.test('rejects a streaming response with no body', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => new Response(null, {
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson' }
      })
    });

    await assert.rejects(async () => {
      for await (const event of adapter.streamChatCompletion({
        request: {
          model: 'qwen3.5:9b',
          messages: [{ role: 'user', content: 'Hello' }]
        }
      })) {
        // Consume the stream.
      }
    }, (error) => {
      assert.equal(error.statusCode, 502);
      assert.equal(error.type, 'upstream_error');
      assert.equal(error.message, 'Ollama returned an empty streaming response.');
      return true;
    });
  });
  await t.test('rejects malformed streaming JSON events', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => new Response(
        '{"message": {"content": "Hello"}}\nnot-json\n',
        {
          status: 200,
          headers: { 'Content-Type': 'application/x-ndjson' }
        }
      )
    });

    const events = [];

    await assert.rejects(async () => {
      for await (const event of adapter.streamChatCompletion({
        request: {
          model: 'qwen3.5:9b',
          messages: [{ role: 'user', content: 'Hello' }]
        }
      })) {
        events.push(event);
      }
    }, /invalid streaming JSON event/);

    assert.equal(events[0].type, 'message_start');
  });

  await t.test('rejects streams that end before a completion event', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => ndjsonResponse([
        {
          model: 'qwen3.5:9b',
          message: { role: 'assistant', content: 'Partial response.' },
          done: false
        }
      ])
    });

    await assert.rejects(async () => {
      for await (const event of adapter.streamChatCompletion({
        request: {
          model: 'qwen3.5:9b',
          messages: [{ role: 'user', content: 'Hello' }]
        }
      })) {
        // Consume the stream.
      }
    }, /ended before completion/);
  });

  await t.test('preserves upstream HTTP errors', async () => {
    const adapter = createOllamaAdapter({
      fetchImpl: async () => jsonResponse(
        { error: 'Model not found.' },
        404
      )
    });

    await assert.rejects(
      adapter.createChatCompletion({
        request: {
          model: 'missing-model',
          messages: [{ role: 'user', content: 'Hello' }]
        }
      }),
      (error) => {
        assert.equal(error.statusCode, 404);
        assert.equal(error.type, 'upstream_error');
        assert.equal(error.message, 'Model not found.');
        return true;
      }
    );
  });
});
