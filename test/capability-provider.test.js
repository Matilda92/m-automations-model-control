const test = require('node:test');
const assert = require('node:assert/strict');

const {
  getCapabilities,
  GENERATION_PARAMETER_NAMES
} = require('../capability-provider');

const referenceRequest = {
  runtimeName: 'ollama',
  runtimeVersion: '0.40.16',
  modelName: 'qwen3.5:9b'
};

test('matches the exact Ollama and Qwen reference profile', () => {
  const result = getCapabilities(referenceRequest);

  assert.equal(result.matched, true);
  assert.equal(result.profileId, 'ollama-0.40.16-qwen3.5-9b');
  assert.equal(result.runtime.name, 'ollama');
  assert.equal(result.runtime.version, '0.40.16');
  assert.equal(result.model.name, 'qwen3.5:9b');
});

test('returns unknown capabilities for an unverified runtime version', () => {
  const result = getCapabilities({
    ...referenceRequest,
    runtimeVersion: '0.40.17'
  });

  assert.equal(result.matched, false);
  assert.equal(result.runtime.parameters.temperature, undefined);
  assert.equal(result.model.parameters.temperature, undefined);
  assert.match(result.reason, /No exact runtime/);
});

test('returns unknown capabilities for an unverified model', () => {
  const result = getCapabilities({
    ...referenceRequest,
    modelName: 'qwen3.5:9b-nod'
  });

  assert.equal(result.matched, false);
  assert.deepEqual(result.model.parameters, {});
});

test('records all registered generation parameters', () => {
  const result = getCapabilities(referenceRequest);

  assert.deepEqual(
    Object.keys(result.model.parameters).sort(),
    [...GENERATION_PARAMETER_NAMES].sort()
  );
});

test('records num_predict individual behavioral verification through Ollama and the proxy', () => {
  const result = getCapabilities(referenceRequest);
  const numPredict = result.model.parameters.num_predict;

  assert.equal(numPredict.status, 'supported');
  assert.equal(numPredict.evidence.apiAccepted, true);
  assert.equal(numPredict.evidence.inferenceCompleted, true);
  assert.equal(numPredict.evidence.individuallyVerified, true);
  assert.equal(numPredict.evidence.behaviorVerified, true);
  assert.equal(
    numPredict.evidence.testScope,
    'individual_num_predict_direct_and_proxy_behavior_probe'
  );

  assert.deepEqual(numPredict.evidence.verifiedConditions, {
    runtimeVersion: '0.40.16',
    model: 'qwen3.5:9b',
    think: false,
    temperature: 0.2,
    seed: 42,
    liveTestMode: 'non_streaming',
    directOllama: {
      testedNumPredict: [24, 160],
      completionTokensByLimit: {
        '24': 24,
        '160': 128
      },
      finishReasonsByLimit: {
        '24': 'length',
        '160': 'stop'
      },
      repeatedRunsPerLimit: 2,
      repeatabilityObserved: true
    },
    proxy: {
      endpoint: '/v1/chat/completions',
      parameter: 'max_tokens',
      runtimeMapping: 'options.num_predict',
      testedMaxTokens: [24, 160],
      completionTokensByLimit: {
        '24': 24,
        '160': 119
      },
      finishReasonsByLimit: {
        '24': 'length',
        '160': 'stop'
      },
      repeatedRunsPerLimit: 2,
      repeatabilityObserved: true,
      thinkingFalseConfirmed: true
    }
  });
});

test('records individual temperature acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const temperature = result.model.parameters.temperature;

  assert.equal(temperature.status, 'supported');
  assert.equal(temperature.evidence.apiAccepted, true);
  assert.equal(temperature.evidence.inferenceCompleted, true);
  assert.equal(temperature.evidence.individuallyVerified, true);
  assert.equal(temperature.evidence.behaviorVerified, true);
  assert.equal(
    temperature.evidence.testScope,
    'individual_temperature_behavior_probe'
  );

  assert.deepEqual(
    temperature.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      seed: 42,
      testedTemperatures: [0, 1.2],
      temperatureZeroRepeatabilityObserved: true,
      temperatureOnePointTwoRepeatabilityObserved: true,
      outputDifferenceObserved: true
    }
  );
});
test('records individual seed acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const seed = result.model.parameters.seed;

  assert.equal(seed.status, 'supported');
  assert.equal(seed.evidence.apiAccepted, true);
  assert.equal(seed.evidence.inferenceCompleted, true);
  assert.equal(seed.evidence.individuallyVerified, true);
  assert.equal(seed.evidence.behaviorVerified, true);
  assert.equal(
    seed.evidence.testScope,
    'individual_seed_reproducibility_probe'
  );

  assert.deepEqual(
    seed.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      temperature: 1.2,
      testedSeeds: [42, 43],
      sameSeedRepeatabilityObserved: true,
      differentSeedOutputVariationObserved: true
    }
  );
});

test('records individual top_p acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const topP = result.model.parameters.top_p;

  assert.equal(topP.status, 'supported');
  assert.equal(topP.evidence.apiAccepted, true);
  assert.equal(topP.evidence.inferenceCompleted, true);
  assert.equal(topP.evidence.individuallyVerified, true);
  assert.equal(topP.evidence.behaviorVerified, true);
  assert.equal(
    topP.evidence.testScope,
    'individual_top_p_behavior_probe'
  );

  assert.deepEqual(
    topP.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      temperature: 1.2,
      seed: 42,
      testedTopP: [0.1, 1.0],
      topPZeroPointOneRepeatabilityObserved: true,
      topPOneRepeatabilityObserved: true,
      outputDifferenceObserved: true
    }
  );
});
test('records individual top_k acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const topK = result.model.parameters.top_k;

  assert.equal(topK.status, 'supported');
  assert.equal(topK.evidence.apiAccepted, true);
  assert.equal(topK.evidence.inferenceCompleted, true);
  assert.equal(topK.evidence.individuallyVerified, true);
  assert.equal(topK.evidence.behaviorVerified, true);
  assert.equal(
    topK.evidence.testScope,
    'individual_top_k_behavior_probe'
  );

  assert.deepEqual(
    topK.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      temperature: 1.2,
      seed: 42,
      testedTopK: [1, 100],
      topKOneRepeatabilityObserved: true,
      topKHundredRepeatabilityObserved: true,
      outputDifferenceObserved: true
    }
  );
});
test('records individual min_p acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const minP = result.model.parameters.min_p;

  assert.equal(minP.status, 'supported');
  assert.equal(minP.evidence.apiAccepted, true);
  assert.equal(minP.evidence.inferenceCompleted, true);
  assert.equal(minP.evidence.individuallyVerified, true);
  assert.equal(minP.evidence.behaviorVerified, true);
  assert.equal(
    minP.evidence.testScope,
    'individual_min_p_behavior_probe'
  );

  assert.deepEqual(
    minP.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      temperature: 1.2,
      seed: 42,
      testedMinP: [0.05, 0.9],
      minPZeroPointZeroFiveRepeatabilityObserved: true,
      minPNineTenthsRepeatabilityObserved: true,
      outputDifferenceObserved: true
    }
  );
});
test('records individual typical_p acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const typicalP = result.model.parameters.typical_p;

  assert.equal(typicalP.status, 'supported');
  assert.equal(typicalP.evidence.apiAccepted, true);
  assert.equal(typicalP.evidence.inferenceCompleted, true);
  assert.equal(typicalP.evidence.individuallyVerified, true);
  assert.equal(typicalP.evidence.behaviorVerified, true);
  assert.equal(
    typicalP.evidence.testScope,
    'individual_typical_p_behavior_probe'
  );

  assert.equal(
    result.runtime.parameters.typical_p.lifecycle,
    'deprecated'
  );

  assert.deepEqual(
    typicalP.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      temperature: 1.2,
      top_p: 1.0,
      top_k: 40,
      seed: 42,
      runtimeLifecycle: 'deprecated',
      testedTypicalP: [1.0, 0.1],
      typicalPOneRepeatabilityObserved: true,
      typicalPPointOneRepeatabilityObserved: true,
      outputDifferenceObserved: true,
      completionTokensAtOne: 94,
      completionTokensAtPointOne: 93,
      completionTokenDifferenceObserved: true,
      directAndProxyOutputsMatched: true,
      runsPerValuePerPath: 2,
      liveTestMode: 'direct_and_proxy_non_streaming'
    }
  );
});
test('records individual repeat_penalty acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const repeatPenalty = result.model.parameters.repeat_penalty;

  assert.equal(repeatPenalty.status, 'supported');
  assert.equal(repeatPenalty.evidence.apiAccepted, true);
  assert.equal(repeatPenalty.evidence.inferenceCompleted, true);
  assert.equal(repeatPenalty.evidence.individuallyVerified, true);
  assert.equal(repeatPenalty.evidence.behaviorVerified, true);
  assert.equal(
    repeatPenalty.evidence.testScope,
    'individual_repeat_penalty_behavior_probe'
  );

  assert.deepEqual(
    repeatPenalty.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      temperature: 1.2,
      seed: 42,
      testedRepeatPenalty: [1.0, 1.8],
      repeatPenaltyOneRepeatabilityObserved: true,
      repeatPenaltyOnePointEightRepeatabilityObserved: true,
      outputDifferenceObserved: true,
      higherPenaltyProducedFragmentedOutput: true,
      higherPenaltyReachedTokenLimit: true
    }
  );
});
test('records individual presence_penalty acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const presencePenalty = result.model.parameters.presence_penalty;

  assert.equal(presencePenalty.status, 'supported');
  assert.equal(presencePenalty.evidence.apiAccepted, true);
  assert.equal(presencePenalty.evidence.inferenceCompleted, true);
  assert.equal(presencePenalty.evidence.individuallyVerified, true);
  assert.equal(presencePenalty.evidence.behaviorVerified, true);
  assert.equal(
    presencePenalty.evidence.testScope,
    'individual_presence_penalty_behavior_probe'
  );

  assert.deepEqual(
    presencePenalty.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      temperature: 1.2,
      seed: 42,
      testedPresencePenalty: [0, 2],
      presencePenaltyZeroRepeatabilityObserved: true,
      presencePenaltyTwoRepeatabilityObserved: true,
      outputDifferenceObserved: true,
      completionTokenDifferenceObserved: true
    }
  );
});
test('records individual frequency_penalty acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const frequencyPenalty = result.model.parameters.frequency_penalty;

  assert.equal(frequencyPenalty.status, 'supported');
  assert.equal(frequencyPenalty.evidence.apiAccepted, true);
  assert.equal(frequencyPenalty.evidence.inferenceCompleted, true);
  assert.equal(frequencyPenalty.evidence.individuallyVerified, true);
  assert.equal(frequencyPenalty.evidence.behaviorVerified, true);
  assert.equal(
    frequencyPenalty.evidence.testScope,
    'individual_frequency_penalty_behavior_probe'
  );

  assert.deepEqual(
    frequencyPenalty.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      temperature: 1.2,
      seed: 42,
      testedFrequencyPenalty: [0, 2],
      frequencyPenaltyZeroRepeatabilityObserved: true,
      frequencyPenaltyTwoRepeatabilityObserved: true,
      outputDifferenceObserved: true,
      completionTokenDifferenceObserved: true
    }
  );
});

test('records individual stop sequence acceptance and observed behavioral verification', () => {
  const result = getCapabilities(referenceRequest);
  const stop = result.model.parameters.stop;

  assert.equal(stop.status, 'supported');
  assert.equal(stop.evidence.apiAccepted, true);
  assert.equal(stop.evidence.inferenceCompleted, true);
  assert.equal(stop.evidence.individuallyVerified, true);
  assert.equal(stop.evidence.behaviorVerified, true);
  assert.equal(
    stop.evidence.testScope,
    'individual_stop_sequence_behavior_probe'
  );

  assert.deepEqual(
    stop.evidence.verifiedConditions,
    {
      runtimeVersion: '0.40.16',
      model: 'qwen3.5:9b',
      think: false,
      temperature: 0,
      seed: 42,
      testedStopSequence: 'STOPMARK',
      inputType: 'string',
      liveTestMode: 'non_streaming',
      liveTestRuns: 2,
      repeatedStopTerminationObserved: true,
      returnedContentBeforeStopSequence: 'ALPHA',
      stopSequenceSuppressed: true,
      finishReason: 'stop',
      completionTokensWithStop: 4,
      completionTokensWithoutStop: 8,
      outputDifferenceObserved: true,
      completionTokenDifferenceObserved: true
    }
  );
});
test('records num_ctx as verified at the runner configuration level', () => {
  const result = getCapabilities(referenceRequest);
  const numCtx = result.model.parameters.num_ctx;

  assert.equal(numCtx.status, 'supported');
  assert.equal(numCtx.evidence.runtimeConfigurationVerified, true);
  assert.equal(numCtx.evidence.verifiedContextSize, 4096);
});

test('preserves typical_p support while recording its deprecated lifecycle', () => {
  const result = getCapabilities(referenceRequest);

  assert.equal(
    result.runtime.parameters.typical_p.status,
    'supported'
  );
  assert.equal(
    result.runtime.parameters.typical_p.lifecycle,
    'deprecated'
  );
});

test('records thinking values and distinguishes effort verification', () => {
  const result = getCapabilities(referenceRequest);
  const think = result.model.controls.think;

  assert.equal(think.status, 'supported');
  assert.deepEqual(
    think.acceptedValues,
    [false, true, 'low', 'high']
  );
  assert.equal(think.evidence.booleanFalseVerified, true);
  assert.equal(think.evidence.booleanTrueVerified, true);
  assert.equal(think.evidence.namedLowAccepted, true);
  assert.equal(think.evidence.namedHighAccepted, true);
  assert.equal(think.evidence.effortDifferenceVerified, false);
  assert.equal(think.evidence.streaming.low, true);
  assert.equal(think.evidence.streaming.high, true);
  assert.equal(think.evidence.streaming.booleanTrue, true);
  assert.equal(think.evidence.streaming.booleanFalse, true);
});

test('returns independent copies so callers cannot mutate the profile', () => {
  const first = getCapabilities(referenceRequest);
  first.model.parameters.temperature.status = 'unsupported';

  const second = getCapabilities(referenceRequest);

  assert.equal(second.model.parameters.temperature.status, 'supported');
});

test('does not match when required identifiers are missing', () => {
  const result = getCapabilities({
    runtimeName: 'ollama',
    modelName: 'qwen3.5:9b'
  });

  assert.equal(result.matched, false);
});

test('matches the separate Ollama 0.40.19 compatibility profile', () => {
  const result = getCapabilities({
    ...referenceRequest,
    runtimeVersion: '0.40.19'
  });

  assert.equal(result.matched, true);
  assert.equal(result.profileId, 'ollama-0.40.19-qwen3.5-9b');
  assert.equal(result.runtime.version, '0.40.19');
  assert.equal(result.model.name, 'qwen3.5:9b');
});

test('marks 0.40.19 capabilities as provisional without behavioral verification', () => {
  const result = getCapabilities({
    ...referenceRequest,
    runtimeVersion: '0.40.19'
  });

  const temperature = result.model.parameters.temperature;
  const runtimeTemperature = result.runtime.parameters.temperature;
  const think = result.model.controls.think;

  assert.equal(runtimeTemperature.status, 'accepted_unverified');
  assert.equal(temperature.status, 'accepted_unverified');
  assert.equal(temperature.evidence.currentRuntimeVerified, false);
  assert.equal(temperature.evidence.behaviorVerified, false);
  assert.equal(
    temperature.evidence.basis,
    'prior_version_model_evidence'
  );
  assert.equal(
    temperature.evidence.sourceRuntimeVersion,
    '0.40.16'
  );
  assert.equal(
    temperature.evidence.historicalEvidence.behaviorVerified,
    true
  );

  assert.equal(think.status, 'accepted_unverified');
  assert.equal(think.evidence.currentRuntimeVerified, false);
  assert.equal(think.evidence.behaviorVerified, false);
});

test('preserves the original 0.40.16 behavioral evidence', () => {
  const result = getCapabilities(referenceRequest);

  assert.equal(result.matched, true);
  assert.equal(result.profileId, 'ollama-0.40.16-qwen3.5-9b');
  assert.equal(result.runtime.version, '0.40.16');
  assert.equal(result.model.parameters.temperature.status, 'supported');
  assert.equal(
    result.model.parameters.temperature.evidence.behaviorVerified,
    true
  );
  assert.equal(
    result.model.parameters.temperature.evidence.verifiedConditions.runtimeVersion,
    '0.40.16'
  );
});
