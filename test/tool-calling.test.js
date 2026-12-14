'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server');
const { createOllamaAdapter } = require('../ollama-adapter');

let upstreamServer;
let proxyServer;
let baseUrl;
let upstreamRequests = [];

const tools = [
  {
    type: 'function',
    function: {
      name: 'lookup_order',
      description: 'Look up an order.',
      parameters: {
        type: 'object',
        properties: { order_id: { type: 'string' } },
        required: ['order_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'check_inventory',
      description: 'Check inventory.',
      parameters: {
        type: 'object',
        properties: { sku: { type: 'string' } },
        required: ['sku']
      }
    }
  }
];

const nativeToolCalls = [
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
];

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

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function sendNativeToolResponse(res) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    model: 'qwen3.5:9b',
    message: {
      role: 'assistant',
      content: '',
      tool_calls: nativeToolCalls
    },
    done: true,
    done_reason: 'stop',
    prompt_eval_count: 100,
    eval_count: 30
  }));
}

function sendNativeFinalResponse(res) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    model: 'qwen3.5:9b',
    message: {
      role: 'assistant',
      content: 'Order MA-1042 is shipped. Inventory SKU-778 has 42 units available.'
    },
    done: true,
    done_reason: 'stop',
    prompt_eval_count: 150,
    eval_count: 25
  }));
}

function sendNativeStreamResponse(res) {
  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson'
  });

  const firstEvent = {
    model: 'qwen3.5:9b',
    message: {
      role: 'assistant',
      tool_calls: nativeToolCalls
    },
    done: false
  };

  const finalEvent = {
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
  };

  res.end(
    JSON.stringify(firstEvent) + '\n' +
    JSON.stringify(finalEvent) + '\n'
  );
}

before(async () => {
  upstreamRequests = [];

  upstreamServer = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version: '0.40.16' }));
      return;
    }

    if (req.method !== 'POST' || req.url !== '/api/chat') {
      res.writeHead(404);
      res.end();
      return;
    }

    try {
      const body = await readRequestBody(req);
      upstreamRequests.push(body);

      const hasToolResults = body.messages.some(
        (message) => message.role === 'tool'
      );

      if (body.stream === true) {
        sendNativeStreamResponse(res);
      } else if (hasToolResults) {
        sendNativeFinalResponse(res);
      } else {
        sendNativeToolResponse(res);
      }
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error.message }));
    }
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
    }
  });

  const proxyPort = await listen(proxyServer);
  baseUrl = `http://127.0.0.1:${proxyPort}`;
});

after(async () => {
  await close(proxyServer);
  await close(upstreamServer);
});

async function sendChat(body) {
  return fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

test('tool-calling regression tests', async (t) => {
  await t.test('rejects unsupported tool_choice in non-streaming mode', async () => {
    const beforeCount = upstreamRequests.length;

    const response = await sendChat({
      model: 'qwen3.5:9b',
      messages: [{ role: 'user', content: 'What is 2 + 2?' }],
      tools,
      tool_choice: 'required'
    });

    const result = await response.json();

    assert.equal(response.status, 400);
    assert.equal(result.error.type, 'invalid_request_error');
    assert.equal(result.error.code, 'unsupported_tool_choice');
    assert.equal(result.error.param, 'tool_choice');
    assert.match(result.error.message, /Use 'auto' or omit tool_choice/);
    assert.equal(upstreamRequests.length, beforeCount);
  });

  await t.test('rejects unsupported tool_choice in streaming mode', async () => {
    const beforeCount = upstreamRequests.length;

    const response = await sendChat({
      model: 'qwen3.5:9b',
      messages: [{ role: 'user', content: 'What is 2 + 2?' }],
      tools,
      tool_choice: 'none',
      stream: true
    });

    const result = await response.json();

    assert.equal(response.status, 400);
    assert.equal(result.error.type, 'invalid_request_error');
    assert.equal(result.error.code, 'unsupported_tool_choice');
    assert.equal(result.error.param, 'tool_choice');
    assert.equal(upstreamRequests.length, beforeCount);
  });

  await t.test('accepts tool_choice auto and maps non-streaming tool calls', async () => {
    const response = await sendChat({
      model: 'qwen3.5:9b',
      messages: [{ role: 'user', content: 'Look up order MA-1042 and check SKU-778.' }],
      tools,
      tool_choice: 'auto',
      think: false
    });

    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.object, 'chat.completion');
    assert.equal(result.choices[0].finish_reason, 'tool_calls');

    const calls = result.choices[0].message.tool_calls;
    assert.equal(calls.length, 2);
    assert.equal(calls[0].function.name, 'lookup_order');
    assert.deepEqual(
      JSON.parse(calls[0].function.arguments),
      { order_id: 'MA-1042' }
    );
    assert.equal(calls[1].function.name, 'check_inventory');
    assert.deepEqual(
      JSON.parse(calls[1].function.arguments),
      { sku: 'SKU-778' }
    );

    const forwarded = upstreamRequests.at(-1);
    assert.equal(forwarded.model, 'qwen3.5:9b');
    assert.equal(forwarded.think, false);
    assert.deepEqual(forwarded.tools, tools);
    assert.equal(Object.hasOwn(forwarded, 'tool_choice'), false);
  });

  await t.test('allows tool calls when tool_choice is omitted', async () => {
    const response = await sendChat({
      model: 'qwen3.5:9b',
      messages: [{ role: 'user', content: 'Look up order MA-1042.' }],
      tools,
      think: false
    });

    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.choices[0].finish_reason, 'tool_calls');
    assert.equal(result.choices[0].message.tool_calls.length, 2);
    assert.equal(
      Object.hasOwn(upstreamRequests.at(-1), 'tool_choice'),
      false
    );
  });

  await t.test('streams multiple tool calls with correct indices and finish reason', async () => {
    const response = await sendChat({
      model: 'qwen3.5:9b',
      messages: [{ role: 'user', content: 'Look up order MA-1042 and check SKU-778.' }],
      tools,
      tool_choice: 'auto',
      think: false,
      stream: true
    });

    const streamText = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);

    const data = streamText
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice(6));

    assert.equal(data.at(-1), '[DONE]');

    const chunks = data
      .filter((item) => item !== '[DONE]')
      .map((item) => JSON.parse(item));

    const toolChunk = chunks.find(
      (chunk) => chunk.choices[0].delta.tool_calls
    );

    assert.ok(toolChunk, 'Expected a tool-call delta');

    const calls = toolChunk.choices[0].delta.tool_calls;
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

    const finalChunk = chunks.find(
      (chunk) => chunk.choices[0].finish_reason !== null
    );

    assert.equal(finalChunk.choices[0].finish_reason, 'tool_calls');
    assert.equal(finalChunk.usage.total_tokens, 130);
    assert.equal(
      Object.hasOwn(upstreamRequests.at(-1), 'tool_choice'),
      false
    );
  });

  await t.test('accepts client tool results and returns the assistant final response', async () => {
    const response = await sendChat({
      model: 'qwen3.5:9b',
      messages: [
        { role: 'user', content: 'Look up order MA-1042 and check SKU-778.' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call_order_001',
              type: 'function',
              function: {
                name: 'lookup_order',
                arguments: '{"order_id":"MA-1042"}'
              }
            },
            {
              id: 'call_inventory_002',
              type: 'function',
              function: {
                name: 'check_inventory',
                arguments: '{"sku":"SKU-778"}'
              }
            }
          ]
        },
        {
          role: 'tool',
          tool_call_id: 'call_order_001',
          content: '{"order_id":"MA-1042","status":"shipped"}'
        },
        {
          role: 'tool',
          tool_call_id: 'call_inventory_002',
          content: '{"sku":"SKU-778","quantity":42}'
        }
      ],
      tools,
      think: false
    });

    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.choices[0].message.role, 'assistant');
    assert.match(
      result.choices[0].message.content,
      /Order MA-1042 is shipped/
    );
    assert.match(
      result.choices[0].message.content,
      /42 units available/
    );

    const forwarded = upstreamRequests.at(-1);
    const assistantMessage = forwarded.messages.find(
      (message) => message.role === 'assistant'
    );

    assert.ok(assistantMessage);
    assert.equal(assistantMessage.tool_calls.length, 2);
    assert.deepEqual(
      assistantMessage.tool_calls[0].function.arguments,
      { order_id: 'MA-1042' }
    );

    assert.equal(
      forwarded.messages.filter((message) => message.role === 'tool').length,
      2
    );
  });
});