'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { createMetricsStore } = require('./metrics');
const { resolveConfiguration } = require('./config-resolver');
const { getCapabilities } = require('./capability-provider');
const {
  GENERATION_PARAMETERS,
  MODEL_CONTROLS
} = require('./parameter-registry');

const MAX_BODY_SIZE = 2 * 1024 * 1024;

function createServer({ adapter, settings = {}, diagnosticSink } = {}) {
  if (
    !adapter ||
    typeof adapter.getRuntimeInfo !== 'function' ||
    typeof adapter.listModels !== 'function' ||
    typeof adapter.createChatCompletion !== 'function' ||
    typeof adapter.streamChatCompletion !== 'function'
  ) {
    throw new TypeError('A valid runtime adapter is required.');
  }

  if (diagnosticSink !== undefined && typeof diagnosticSink !== 'function') {
    throw new TypeError('diagnosticSink must be a function when provided.');
  }

  const thinkingEnabled = settings.thinkingEnabled ?? true;
  const metrics = createMetricsStore();

  function recordMetricsSafely(measurement) {
    try {
      metrics.recordRequest(measurement);
    } catch (error) {
      console.error(`[Metrics] ${error.message}`);
    }
  }

  function recordHttpMetricsSafely(measurement) {
    try {
      metrics.recordHttpRequest(measurement);
    } catch (error) {
      console.error(`[HTTP Metrics] ${error.message}`);
    }
  }
  function emitConfigurationDiagnostic(body, runtimeInfo, resolved) {
    if (typeof diagnosticSink !== 'function') return;

    const record = {
      event: 'configuration.resolved',
      request_id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      model: body.model,
      runtime: {
        name: runtimeInfo.name,
        version: runtimeInfo.version
      },
      outcome: resolved.rejectedParameters.length > 0 ? 'rejected' : 'applied',
      effective_settings: resolved.effectiveSettings,
      settings_to_apply: resolved.settingsToApply,
      configuration_sources: resolved.configurationSources,
      warnings: resolved.warnings,
      rejected_parameters: resolved.rejectedParameters
    };

    try {
      diagnosticSink(record);
    } catch {
      console.error('[Configuration diagnostics] Sink failed; request processing will continue.');
    }
  }


  async function prepareChatRequest(body) {
    const runtimeInfo = await adapter.getRuntimeInfo();

    const capabilities = getCapabilities({
      runtimeName: runtimeInfo.name,
      runtimeVersion: runtimeInfo.version,
      modelName: body.model
    });

    const configurationParameterNames = new Set([
      ...Object.keys(GENERATION_PARAMETERS),
      ...Object.values(GENERATION_PARAMETERS).flatMap(
        definition => definition.aliases || []
      ),
      ...Object.keys(MODEL_CONTROLS)
    ]);

    const requestOverrides = {};

    for (const parameter of configurationParameterNames) {
      if (Object.prototype.hasOwnProperty.call(body, parameter)) {
        requestOverrides[parameter] = body[parameter];
      }
    }

    const resolved = resolveConfiguration({
      model: { name: body.model },
      runtime: {
        name: runtimeInfo.name,
        version: runtimeInfo.version
      },
      requestOverrides,
      runtimeDefaults: { think: thinkingEnabled },
      capabilities
    });

    emitConfigurationDiagnostic(body, runtimeInfo, resolved);

    if (resolved.rejectedParameters.length > 0) {
      const rejection = resolved.rejectedParameters[0];
      const error = new Error(rejection.message);
      error.statusCode = 400;
      error.type = rejection.type;
      error.code = rejection.code;
      error.param = rejection.param;
      throw error;
    }

    const preparedRequest = { ...body };

    for (const parameter of configurationParameterNames) {
      delete preparedRequest[parameter];
    }

    Object.assign(preparedRequest, resolved.settingsToApply);

    return preparedRequest;
  }

function sendJson(res, statusCode, data) {
  if (res.headersSent || res.destroyed) return;

  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });

  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;

    if (size > MAX_BODY_SIZE) {
      const error = new Error('Request body exceeds the 2 MB limit.');
      error.statusCode = 413;
      throw error;
    }

    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Request body must contain valid JSON.');
    error.statusCode = 400;
    throw error;
  }
}

function mapNativeResponse(completion) {
  const message = {
    role: completion.message.role || 'assistant',
    content: completion.message.content ?? ''
  };

  if (completion.message.reasoning) {
    message.reasoning = completion.message.reasoning;
  }

  if (
    Array.isArray(completion.message.toolCalls) &&
    completion.message.toolCalls.length > 0
  ) {
    message.tool_calls = completion.message.toolCalls;
  }

  const timings = completion.metadata.timings;

  return {
    id: `chatcmpl-${crypto.randomUUID().replace(/-/g, '')}`,
    object: 'chat.completion',
    created: completion.created ?? Math.floor(Date.now() / 1000),
    model: completion.model,
    choices: [
      {
        index: 0,
        message,
        finish_reason: completion.finishReason
      }
    ],
    usage: {
      prompt_tokens: completion.usage.promptTokens,
      completion_tokens: completion.usage.completionTokens,
      total_tokens: completion.usage.totalTokens
    },
    model_control: {
      runtime: completion.metadata.runtime,
      thinking: completion.metadata.thinkingRequested,
      reasoning_available: completion.metadata.reasoningAvailable,
      timings: {
        total_duration_ns: timings.totalDurationNs,
        load_duration_ns: timings.loadDurationNs,
        prompt_eval_duration_ns: timings.promptEvalDurationNs,
        eval_duration_ns: timings.evalDurationNs
      }
    }
  };
}

async function nativeChat(req, res, body) {
  const startedAt = performance.now();
  const controller = new AbortController();

  let outcome = 'failure';
  let completion = null;

  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    completion = await adapter.createChatCompletion({
      request: body,
      settings: {
        thinkingEnabled: null
      },
      signal: controller.signal
    });

    sendJson(res, 200, mapNativeResponse(completion));
    outcome = 'success';
  } catch (error) {
    if (controller.signal.aborted || res.destroyed) {
      outcome = 'cancelled';
      return;
    }

    if (
      error.statusCode === 504 ||
      error.code === 'ETIMEDOUT' ||
      error.code === 'ESOCKETTIMEDOUT'
    ) {
      outcome = 'timeout';
    }

    console.error(`[Native adapter] ${error.message}`);

    sendJson(res, error.statusCode || 502, {
      error: {
        message: error.message,
        type: error.type || (
          error.statusCode ? 'invalid_request_error' : 'upstream_error'
        ),
        code: error.code,
        param: error.param
      }
    });
  } finally {
    recordMetricsSafely({
      outcome,
      stream: false,
      durationMs: performance.now() - startedAt,
      promptTokens: completion?.usage?.promptTokens,
      completionTokens: completion?.usage?.completionTokens,
      upstreamTimings: completion?.metadata?.timings
    });
  }
}
async function nativeStreamChat(req, res, body) {
  const startedAt = performance.now();
  const controller = new AbortController();

  let outcome = 'failure';
  let ttftMs = null;
  let completionData = null;

  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const stream = adapter.streamChatCompletion({
      request: body,
      settings: {
        thinkingEnabled: null
      },
      signal: controller.signal
    });

    const completionId = `chatcmpl-${crypto.randomUUID().replace(/-/g, '')}`;
    const created = Math.floor(Date.now() / 1000);

    const emit = (data) => {
      if (!res.destroyed && !res.writableEnded) {
        res.write(`data: ${data === '[DONE]' ? '[DONE]' : JSON.stringify(data)}\n\n`);
      }
    };

    const makeChunk = (delta, finishReason = null) => ({
      id: completionId,
      object: 'chat.completion.chunk',
      created,
      model: body.model,
      system_fingerprint: `fp_${adapter.id}`,
      choices: [{
        index: 0,
        delta,
        finish_reason: finishReason
      }]
    });

    let completionSeen = false;

    for await (const event of stream) {
      if (controller.signal.aborted || res.destroyed) {
        outcome = 'cancelled';
        return;
      }

      if (!res.headersSent) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
      }

      switch (event.type) {
        case 'message_start':
          emit(makeChunk({ role: event.data.role || 'assistant' }));
          break;

        case 'content_delta':
          if (ttftMs === null) {
            ttftMs = performance.now() - startedAt;
          }

          emit(makeChunk({
            content: event.data.content
          }));
          break;

        case 'reasoning_delta':
          if (ttftMs === null) {
            ttftMs = performance.now() - startedAt;
          }

          emit(makeChunk({
            reasoning: event.data.reasoning
          }));
          break;

        case 'tool_call_delta':
          emit(makeChunk({
            tool_calls: event.data.toolCalls
          }));
          break;

        case 'completion': {
          const { finishReason, usage, metadata } = event.data;
          const timings = metadata.timings;

          completionData = event.data;

          emit({
            ...makeChunk({}, finishReason),
            usage: {
              prompt_tokens: usage.promptTokens,
              completion_tokens: usage.completionTokens,
              total_tokens: usage.totalTokens
            },
            model_control: {
              runtime: metadata.runtime,
              thinking: metadata.thinkingRequested,
              reasoning_available: metadata.reasoningAvailable,
              timings: {
                total_duration_ns: timings.totalDurationNs,
                load_duration_ns: timings.loadDurationNs,
                prompt_eval_duration_ns: timings.promptEvalDurationNs,
                eval_duration_ns: timings.evalDurationNs
              }
            }
          });

          emit('[DONE]');
          completionSeen = true;
          break;
        }

        default:
          throw new Error(`Unsupported adapter stream event: ${event.type}`);
      }

      if (completionSeen) break;
    }

    if (!completionSeen && !controller.signal.aborted && !res.destroyed) {
      throw new Error('Adapter streaming response ended before completion.');
    }

    if (!completionSeen) {
      outcome = 'cancelled';
    } else {
      outcome = 'success';
    }

    if (!res.writableEnded && !res.destroyed) {
      res.end();
    }
  } catch (error) {
    if (controller.signal.aborted || res.destroyed) {
      outcome = 'cancelled';
      return;
    }

    if (
      error.statusCode === 504 ||
      error.code === 'ETIMEDOUT' ||
      error.code === 'ESOCKETTIMEDOUT'
    ) {
      outcome = 'timeout';
    }

    console.error(`[Native streaming adapter] ${error.message}`);

    if (!res.headersSent) {
      sendJson(res, error.statusCode || 502, {
        error: {
          message: error.message,
          type: error.type || (
            error.statusCode ? 'invalid_request_error' : 'upstream_error'
          ),
          code: error.code,
          param: error.param
        }
      });
    } else {
      res.write(`data: ${JSON.stringify({
        error: {
          message: error.message,
          type: 'stream_error'
        }
      })}\n\n`);

      res.end();
    }
  } finally {
    recordMetricsSafely({
      outcome,
      stream: true,
      durationMs: performance.now() - startedAt,
      ttftMs,
      promptTokens: completionData?.usage?.promptTokens,
      completionTokens: completionData?.usage?.completionTokens,
      upstreamTimings: completionData?.metadata?.timings
    });
  }
}
  const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, {
      status: 'ok',
      service: 'M-Automations Model Control',
      version: '0.1.0',
      thinking_enabled: thinkingEnabled
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/health/upstream') {
    try {
      const runtimeInfo = await adapter.getRuntimeInfo();

      sendJson(res, 200, {
        status: 'connected',
        runtime: runtimeInfo.name,
        version: runtimeInfo.version
      });
    } catch (error) {
      sendJson(res, 503, {
        status: 'disconnected',
        runtime: adapter.name || adapter.id || 'upstream',
        error: error.message
      });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/v1/models') {
    try {
      const models = await adapter.listModels();

      sendJson(res, 200, {
        object: 'list',
        data: models.map((model) => ({
          id: model.id,
          object: 'model',
          created: model.created,
          owned_by: model.ownedBy
        }))
      });
    } catch (error) {
      sendJson(res, error.statusCode || 502, {
        error: {
          message: error.message,
          type: 'upstream_error'
        }
      });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    const requestStartedAt = performance.now();
    let responseRecorded = false;

    function recordHttpRequest(outcome) {
      if (responseRecorded) return;
      responseRecorded = true;

      recordHttpMetricsSafely({
        outcome,
        statusCode: res.headersSent ? res.statusCode : null,
        durationMs: performance.now() - requestStartedAt
      });
    }

    res.once('finish', () => {
      recordHttpRequest('completed');
    });

    res.once('close', () => {
      if (!res.writableFinished) {
        recordHttpRequest('disconnected');
      }
    });
    try {
      const body = await readJsonBody(req);

      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, {
          error: { message: 'Request body must be a JSON object.' }
        });
        return;
      }

      if (typeof body.model !== 'string' || !body.model.trim()) {
        sendJson(res, 400, {
          error: { message: 'A model name is required.' }
        });
        return;
      }

      if (!Array.isArray(body.messages)) {
        sendJson(res, 400, {
          error: { message: 'The messages field must be an array.' }
        });
        return;
      }

      const preparedBody = await prepareChatRequest(body);

      if (body.stream === true) {
        await nativeStreamChat(req, res, preparedBody);
        return;
      }

      await nativeChat(req, res, preparedBody);
    } catch (error) {
      sendJson(res, error.statusCode || 502, {
        error: {
          message: error.message,
          type: error.type || (
            error.statusCode && error.statusCode < 500
              ? 'invalid_request_error'
              : 'upstream_error'
          ),
          code: error.code,
          param: error.param
        }
      });
    }
    return;
  }

  sendJson(res, 404, {
    error: {
      message: 'Route not found.',
      type: 'not_found'
    }
  });
});

  server.getMetrics = () => metrics.snapshot();
  return server;
}

module.exports = { createServer };
