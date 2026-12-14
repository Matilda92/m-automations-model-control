'use strict';

const VALID_OUTCOMES = new Set([
  'success',
  'failure',
  'timeout',
  'cancelled'
]);

function nonNegativeNumber(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function nonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function tokensPerSecond(tokens, durationNs) {
  if (
    !Number.isInteger(tokens) ||
    tokens < 0 ||
    !Number.isFinite(durationNs) ||
    durationNs <= 0
  ) {
    return null;
  }

  return tokens / (durationNs / 1e9);
}

function summarize(values) {
  const sorted = values
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  if (sorted.length === 0) {
    return {
      count: 0,
      average: null,
      median: null,
      min: null,
      max: null
    };
  }

  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];

  return {
    count: sorted.length,
    average: sorted.reduce((sum, value) => sum + value, 0)
      / sorted.length,
    median,
    min: sorted[0],
    max: sorted[sorted.length - 1]
  };
}

function createMetricsStore({
  maxSamples = 500,
  clock = () => new Date()
} = {}) {
  if (!Number.isInteger(maxSamples) || maxSamples < 1) {
    throw new TypeError('maxSamples must be a positive integer.');
  }

  const totals = {
    requests: 0,
    succeeded: 0,
    failed: 0,
    timedOut: 0,
    cancelled: 0
  };

  const samples = [];
  const httpTotals = {
    requests: 0,
    completed: 0,
    disconnected: 0
  };
  const httpSamples = [];

  function recordRequest(measurement = {}) {
    const outcome = measurement.outcome;

    if (!VALID_OUTCOMES.has(outcome)) {
      throw new TypeError(`Invalid request outcome: ${outcome}`);
    }

    const timings = measurement.upstreamTimings || {};

    const promptTokens = nonNegativeInteger(
      measurement.promptTokens
    );

    const completionTokens = nonNegativeInteger(
      measurement.completionTokens
    );

    const sample = {
      timestamp: clock().toISOString(),
      outcome,
      stream: measurement.stream === true,
      durationMs: nonNegativeNumber(measurement.durationMs),
      ttftMs: nonNegativeNumber(measurement.ttftMs),
      promptTokens,
      completionTokens,
      totalTokens: promptTokens !== null && completionTokens !== null
        ? promptTokens + completionTokens
        : null,
      upstreamTimings: {
        totalDurationNs: nonNegativeNumber(timings.totalDurationNs),
        loadDurationNs: nonNegativeNumber(timings.loadDurationNs),
        promptEvalDurationNs: nonNegativeNumber(
          timings.promptEvalDurationNs
        ),
        evalDurationNs: nonNegativeNumber(timings.evalDurationNs)
      }
    };

    sample.promptTokensPerSecond = tokensPerSecond(
      promptTokens,
      sample.upstreamTimings.promptEvalDurationNs
    );

    sample.outputTokensPerSecond = tokensPerSecond(
      completionTokens,
      sample.upstreamTimings.evalDurationNs
    );

    totals.requests += 1;

    if (outcome === 'success') {
      totals.succeeded += 1;
    } else if (outcome === 'timeout') {
      totals.failed += 1;
      totals.timedOut += 1;
    } else if (outcome === 'failure') {
      totals.failed += 1;
    } else if (outcome === 'cancelled') {
      totals.cancelled += 1;
    }

    samples.push(sample);

    if (samples.length > maxSamples) {
      samples.shift();
    }

    return { ...sample, upstreamTimings: { ...sample.upstreamTimings } };
  }

  function recordHttpRequest(measurement = {}) {
    const outcome = measurement.outcome;

    if (!['completed', 'disconnected'].includes(outcome)) {
      throw new TypeError(`Invalid HTTP request outcome: ${outcome}`);
    }

    const statusCode = measurement.statusCode ?? null;

    if (
      statusCode !== null &&
      (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599)
    ) {
      throw new TypeError('HTTP status code must be an integer from 100 to 599.');
    }

    const sample = {
      timestamp: clock().toISOString(),
      outcome,
      statusCode,
      durationMs: nonNegativeNumber(measurement.durationMs)
    };

    httpTotals.requests += 1;
    httpTotals[outcome] += 1;

    httpSamples.push(sample);

    if (httpSamples.length > maxSamples) {
      httpSamples.shift();
    }

    return { ...sample };
  }

  function snapshot() {
    const successful = samples.filter(
      sample => sample.outcome === 'success'
    );

    const copy = sample => ({
      ...sample,
      upstreamTimings: { ...sample.upstreamTimings }
    });

    return {
      totals: { ...totals },
      sampleWindowSize: samples.length,
      maxSamples,
      recentStats: {
        durationMs: summarize(
          successful.map(sample => sample.durationMs)
        ),
        ttftMs: summarize(
          successful.map(sample => sample.ttftMs)
        ),
        outputTokensPerSecond: summarize(
          successful.map(sample => sample.outputTokensPerSecond)
        ),
        promptTokensPerSecond: summarize(
          successful.map(sample => sample.promptTokensPerSecond)
        )
      },
      lastRequest: samples.length > 0
        ? copy(samples[samples.length - 1])
        : null,
      httpRequests: {
        totals: { ...httpTotals },
        sampleWindowSize: httpSamples.length,
        maxSamples,
        recentStats: {
          durationMs: summarize(
            httpSamples.map(sample => sample.durationMs)
          )
        },
        lastRequest: httpSamples.length > 0
          ? { ...httpSamples[httpSamples.length - 1] }
          : null
      }
    };
  }

  return {
    recordRequest,
    recordHttpRequest,
    snapshot
  };
}

module.exports = {
  createMetricsStore,
  summarize,
  tokensPerSecond
};
