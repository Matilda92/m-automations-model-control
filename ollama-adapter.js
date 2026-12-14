'use strict';

const crypto = require('node:crypto');

function createOllamaAdapter({
  baseUrl = 'http://127.0.0.1:11434',
  thinkingEnabled = true,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('A fetch implementation is required.');
  }

  const runtime = {
    id: 'ollama',
    name: 'Ollama'
  };

  function createError(message, {
    statusCode,
    code,
    param,
    type
  } = {}) {
    const error = new Error(message);

    if (statusCode !== undefined) error.statusCode = statusCode;
    if (code !== undefined) error.code = code;
    if (param !== undefined) error.param = param;
    if (type !== undefined) error.type = type;

    return error;
  }

  function createRequestSignal(signal, timeoutMs) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);

    return signal
      ? AbortSignal.any([signal, timeoutSignal])
      : timeoutSignal;
  }

  async function readUpstreamError(response, fallback) {
    const responseText = await response.text();
    let message = responseText || fallback;

    try {
      const parsed = JSON.parse(responseText);
      message = parsed.error || message;
    } catch {
      // Preserve the original upstream response text.
    }

    return createError(message, {
      statusCode: response.status,
      type: 'upstream_error'
    });
  }

  function buildNativeRequest(request, settings = {}) {
    if (
      request.tool_choice !== undefined &&
      request.tool_choice !== 'auto'
    ) {
      throw createError(
        "This adapter currently supports only tool_choice: 'auto'. Ollama does not reliably enforce 'none', 'required', or function-specific tool selection. Use 'auto' or omit tool_choice, then retry.",
        {
          statusCode: 400,
          code: 'unsupported_tool_choice',
          param: 'tool_choice',
          type: 'invalid_request_error'
        }
      );
    }

    const options = {};
    const optionNames = [
      'temperature', 'top_p', 'top_k', 'min_p', 'typical_p',
      'repeat_penalty', 'presence_penalty', 'frequency_penalty',
      'seed', 'stop', 'num_ctx', 'num_predict'
    ];

    for (const name of optionNames) {
      if (request[name] !== undefined) {
        options[name] = name === 'stop' && typeof request[name] === 'string'
          ? [request[name]]
          : request[name];
      }
    }

    if (request.max_tokens !== undefined) {
      options.num_predict = request.max_tokens;
    } else if (request.max_completion_tokens !== undefined) {
      options.num_predict = request.max_completion_tokens;
    }

    const messages = request.messages.map((message, messageIndex) => {
      if (
        message.role !== 'assistant' ||
        !Array.isArray(message.tool_calls)
      ) {
        return message;
      }

      const toolCalls = message.tool_calls.map((toolCall, toolIndex) => {
        const args = toolCall.function?.arguments;
        let parsedArguments = args;

        if (typeof args === 'string') {
          try {
            parsedArguments = JSON.parse(args);
          } catch {
            throw createError(
              `Invalid JSON in messages[${messageIndex}].tool_calls[${toolIndex}].function.arguments. Provide valid JSON and retry.`,
              {
                statusCode: 400,
                param: `messages[${messageIndex}].tool_calls[${toolIndex}].function.arguments`,
                type: 'invalid_request_error'
              }
            );
          }
        }

        if (
          parsedArguments === null ||
          typeof parsedArguments !== 'object' ||
          Array.isArray(parsedArguments)
        ) {
          throw createError(
            `Tool-call arguments at messages[${messageIndex}].tool_calls[${toolIndex}] must be a JSON object.`,
            {
              statusCode: 400,
              param: `messages[${messageIndex}].tool_calls[${toolIndex}].function.arguments`,
              type: 'invalid_request_error'
            }
          );
        }

        return {
          ...toolCall,
          function: {
            ...toolCall.function,
            arguments: parsedArguments
          }
        };
      });

      return {
        ...message,
        tool_calls: toolCalls
      };
    });

    const configuredThinking = settings.thinkingEnabled === null
      ? undefined
      : (settings.thinkingEnabled ?? thinkingEnabled);
    let effectiveThinking = configuredThinking;

    if (request.think !== undefined && request.think !== null) {
      const validThinkingValues = [false, true, 'low', 'high'];

      if (!validThinkingValues.includes(request.think)) {
        throw createError(
          "Invalid value for 'think'. Supported values are false, true, 'low', and 'high'.",
          {
            statusCode: 400,
            code: 'invalid_think_value',
            param: 'think',
            type: 'invalid_request_error'
          }
        );
      }

      effectiveThinking = request.think;
    }

    const nativeRequest = {
      model: request.model,
      messages,
      stream: false
    };

    if (typeof effectiveThinking !== 'undefined') {
      nativeRequest.think = effectiveThinking;
    }

    if (Object.keys(options).length > 0) {
      nativeRequest.options = options;
    }

    if (Array.isArray(request.tools) && request.tools.length > 0) {
      nativeRequest.tools = request.tools;
    }

    if (request.format !== undefined) {
      nativeRequest.format = request.format;
    }

    if (request.keep_alive !== undefined) {
      nativeRequest.keep_alive = request.keep_alive;
    }

    return nativeRequest;
  }

  function mapFinishReason(reason) {
    if (reason === 'length') return 'length';
    if (reason === 'tool_calls') return 'tool_calls';
    return 'stop';
  }

  function normalizeCompletion(native, thinkingRequested) {
    const nativeMessage = native.message || {};
    const nativeToolCalls = nativeMessage.tool_calls;

    const toolCalls = Array.isArray(nativeToolCalls)
      ? nativeToolCalls.map((toolCall) => {
          const args = toolCall.function?.arguments ?? {};

          return {
            id: toolCall.id ||
              `call_${crypto.randomUUID().replace(/-/g, '')}`,
            type: 'function',
            function: {
              name: toolCall.function?.name,
              arguments: typeof args === 'string'
                ? args
                : JSON.stringify(args)
            }
          };
        })
      : [];

    const promptTokens = native.prompt_eval_count || 0;
    const completionTokens = native.eval_count || 0;
    const reasoningAvailable = Boolean(nativeMessage.thinking);

    const message = {
      role: nativeMessage.role || 'assistant',
      content: nativeMessage.content ?? '',
      reasoning: nativeMessage.thinking ?? null,
      toolCalls
    };

    const createdAt = native.created_at
      ? Date.parse(native.created_at)
      : NaN;

    return {
      model: native.model,
      created: Number.isFinite(createdAt)
        ? Math.floor(createdAt / 1000)
        : undefined,
      message,
      finishReason: toolCalls.length > 0
        ? 'tool_calls'
        : mapFinishReason(native.done_reason),
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens
      },
      metadata: {
        runtime: runtime.id,
        thinkingRequested,
        reasoningAvailable,
        timings: {
          totalDurationNs: native.total_duration ?? null,
          loadDurationNs: native.load_duration ?? null,
          promptEvalDurationNs: native.prompt_eval_duration ?? null,
          evalDurationNs: native.eval_duration ?? null
        }
      }
    };
  }

  async function getRuntimeInfo({ signal } = {}) {
    const response = await fetchImpl(`${baseUrl}/api/version`, {
      signal: createRequestSignal(signal, 5000)
    });

    if (!response.ok) {
      throw await readUpstreamError(
        response,
        `Ollama returned HTTP ${response.status}`
      );
    }

    let info;

    try {
      info = await response.json();
    } catch {
      throw createError(
        'Ollama returned an invalid JSON response.',
        { statusCode: 502, type: 'upstream_error' }
      );
    }

    return {
      runtime: runtime.id,
      name: runtime.name,
      version: info.version
    };
  }

  async function listModels({ signal } = {}) {
    const response = await fetchImpl(`${baseUrl}/api/tags`, {
      signal: createRequestSignal(signal, 5000)
    });

    if (!response.ok) {
      throw await readUpstreamError(
        response,
        `Ollama returned HTTP ${response.status}`
      );
    }

    let result;

    try {
      result = await response.json();
    } catch {
      throw createError(
        'Ollama returned an invalid JSON response.',
        { statusCode: 502, type: 'upstream_error' }
      );
    }

    return (result.models || []).map((model) => {
      const modifiedAt = model.modified_at || null;
      const modifiedTimestamp = modifiedAt
        ? Date.parse(modifiedAt)
        : NaN;

      return {
        id: model.name || model.model,
        created: Number.isFinite(modifiedTimestamp)
          ? Math.floor(modifiedTimestamp / 1000)
          : undefined,
        ownedBy: 'library',
        metadata: {
          modifiedAt,
          size: model.size ?? null,
          digest: model.digest ?? null,
          details: model.details ?? null,
          capabilities: model.capabilities ?? []
        }
      };
    });
  }

  async function createChatCompletion({
    request,
    settings,
    signal
  }) {
    const nativeRequest = buildNativeRequest(request, settings);
    const thinkingRequested = nativeRequest.think;

    const response = await fetchImpl(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(nativeRequest),
      signal
    });

    const responseText = await response.text();

    if (!response.ok) {
      let message = responseText ||
        `Ollama returned HTTP ${response.status}`;

      try {
        const parsed = JSON.parse(responseText);
        message = parsed.error || message;
      } catch {
        // Keep the original upstream error text.
      }

      throw createError(message, {
        statusCode: response.status,
        type: 'upstream_error'
      });
    }

    let nativeResponse;

    try {
      nativeResponse = JSON.parse(responseText);
    } catch {
      throw createError(
        'Ollama returned an invalid JSON response.',
        { statusCode: 502, type: 'upstream_error' }
      );
    }

    return normalizeCompletion(nativeResponse, thinkingRequested);
  }

  async function* streamChatCompletion({
    request,
    settings,
    signal
  }) {
    const nativeRequest = buildNativeRequest(request, settings);
    nativeRequest.stream = true;

    const thinkingRequested = nativeRequest.think;

    const response = await fetchImpl(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson'
      },
      body: JSON.stringify(nativeRequest),
      signal
    });

    if (!response.ok) {
      throw await readUpstreamError(
        response,
        `Ollama returned HTTP ${response.status}`
      );
    }

    if (!response.body) {
      throw createError(
        'Ollama returned an empty streaming response.',
        { statusCode: 502, type: 'upstream_error' }
      );
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    let reasoningSeen = false;
    let toolCallsSeen = false;

    function normalizeEvent(native) {
      const events = [];

      if (
        Array.isArray(native.message?.tool_calls) &&
        native.message.tool_calls.length > 0
      ) {
        toolCallsSeen = true;

        const toolCalls = native.message.tool_calls.map(
          (toolCall, index) => ({
            index: Number.isInteger(toolCall.function?.index)
              ? toolCall.function.index
              : index,
            id: toolCall.id ||
              `call_${crypto.randomUUID().replace(/-/g, '')}`,
            type: 'function',
            function: {
              name: toolCall.function?.name,
              arguments: JSON.stringify(
                toolCall.function?.arguments ?? {}
              )
            }
          })
        );

        events.push({
          type: 'tool_call_delta',
          data: { toolCalls }
        });
      }

      if (native.message?.thinking) {
        reasoningSeen = true;

        events.push({
          type: 'reasoning_delta',
          data: { reasoning: native.message.thinking }
        });
      }

      if (native.message?.content) {
        events.push({
          type: 'content_delta',
          data: { content: native.message.content }
        });
      }

      if (native.done === true) {
        const promptTokens = native.prompt_eval_count || 0;
        const completionTokens = native.eval_count || 0;

        events.push({
          type: 'completion',
          data: {
            finishReason: toolCallsSeen
              ? 'tool_calls'
              : mapFinishReason(native.done_reason),
            usage: {
              promptTokens,
              completionTokens,
              totalTokens: promptTokens + completionTokens
            },
            metadata: {
              runtime: runtime.id,
              thinkingRequested,
              reasoningAvailable: reasoningSeen,
              timings: {
                totalDurationNs: native.total_duration ?? null,
                loadDurationNs: native.load_duration ?? null,
                promptEvalDurationNs:
                  native.prompt_eval_duration ?? null,
                evalDurationNs: native.eval_duration ?? null
              }
            }
          }
        });

        finished = true;
      }

      return events;
    }

    function parseLine(line) {
      const trimmed = line.trim();
      if (!trimmed) return [];

      let native;

      try {
        native = JSON.parse(trimmed);
      } catch {
        throw createError(
          'Ollama returned an invalid streaming JSON event.',
          { type: 'upstream_error' }
        );
      }

      return normalizeEvent(native);
    }

    yield {
      type: 'message_start',
      data: { role: 'assistant' }
    };

    for await (const chunk of response.body) {
      if (signal?.aborted) return;

      buffer += decoder.decode(chunk, { stream: true });

      let newlineIndex;

      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);

        const events = parseLine(line);

        for (const event of events) {
          yield event;
        }

        if (finished) return;
      }
    }

    buffer += decoder.decode();

    if (buffer.trim()) {
      const events = parseLine(buffer);

      for (const event of events) {
        yield event;
      }
    }

    if (!finished && !signal?.aborted) {
      throw createError(
        'Ollama streaming response ended before completion.',
        { type: 'upstream_error' }
      );
    }
  }

  return {
    ...runtime,
    getRuntimeInfo,
    listModels,
    createChatCompletion,
    streamChatCompletion
  };
}

module.exports = { createOllamaAdapter };
