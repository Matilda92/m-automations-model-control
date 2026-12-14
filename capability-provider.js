const UNKNOWN = 'unknown';

const GENERATION_PARAMETER_NAMES = [
  'temperature',
  'top_p',
  'top_k',
  'min_p',
  'typical_p',
  'repeat_penalty',
  'presence_penalty',
  'frequency_penalty',
  'seed',
  'stop',
  'num_ctx',
  'num_predict'
];

function buildRuntimeParameters() {
  const parameters = {};

  for (const name of GENERATION_PARAMETER_NAMES) {
    parameters[name] = {
      status: 'supported',
      lifecycle: name === 'typical_p' ? 'deprecated' : 'active',
      evidence: {
        basis: 'runtime_documentation',
        verification: 'documented'
      }
    };
  }

  return parameters;
}

function buildModelParameters() {
  const parameters = {};

  for (const name of GENERATION_PARAMETER_NAMES) {
    parameters[name] = {
      status: 'accepted_unverified',
      evidence: {
        apiAccepted: true,
        inferenceCompleted: true,
        testScope: 'combined_request',
        individuallyVerified: false,
        behaviorVerified: false
      }
    };
  }

  parameters.temperature = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_temperature_behavior_probe',
      verifiedConditions: {
        runtimeVersion: '0.40.16',
        model: 'qwen3.5:9b',
        think: false,
        seed: 42,
        testedTemperatures: [0, 1.2],
        temperatureZeroRepeatabilityObserved: true,
        temperatureOnePointTwoRepeatabilityObserved: true,
        outputDifferenceObserved: true
      }
    }
  };
  parameters.seed = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_seed_reproducibility_probe',
      verifiedConditions: {
        runtimeVersion: '0.40.16',
        model: 'qwen3.5:9b',
        think: false,
        temperature: 1.2,
        testedSeeds: [42, 43],
        sameSeedRepeatabilityObserved: true,
        differentSeedOutputVariationObserved: true
      }
    }
  };
  parameters.top_p = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_top_p_behavior_probe',
      verifiedConditions: {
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
    }
  };
  parameters.top_k = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_top_k_behavior_probe',
      verifiedConditions: {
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
    }
  };
  parameters.min_p = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_min_p_behavior_probe',
      verifiedConditions: {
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
    }
  };
  parameters.typical_p = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_typical_p_behavior_probe',
      verifiedConditions: {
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
    }
  };
  parameters.repeat_penalty = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_repeat_penalty_behavior_probe',
      verifiedConditions: {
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
    }
  };
  parameters.presence_penalty = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_presence_penalty_behavior_probe',
      verifiedConditions: {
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
    }
  };
  parameters.frequency_penalty = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_frequency_penalty_behavior_probe',
      verifiedConditions: {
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
    }
  };
  parameters.stop = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_stop_sequence_behavior_probe',
      verifiedConditions: {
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
    }
  };
  parameters.num_ctx = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      runtimeConfigurationVerified: true,
      verifiedContextSize: 4096,
      behaviorVerified: false,
      testScope: 'request_and_runner_verification'
    }
  };
  parameters.num_predict = {
    status: 'supported',
    evidence: {
      apiAccepted: true,
      inferenceCompleted: true,
      individuallyVerified: true,
      behaviorVerified: true,
      testScope: 'individual_num_predict_direct_and_proxy_behavior_probe',
      verifiedConditions: {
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
      }
    }
  };

  return parameters;
}

const OLLAMA_QWEN_35_9B = {
  profileId: 'ollama-0.40.16-qwen3.5-9b',
  runtime: {
    name: 'ollama',
    version: '0.40.16',
    parameters: buildRuntimeParameters(),
    controls: {
      think: {
        status: 'supported',
        evidence: {
          basis: 'runtime_documentation_and_direct_probe'
        }
      }
    }
  },
  model: {
    name: 'qwen3.5:9b',
    architecture: 'qwen35',
    parameters: buildModelParameters(),
    controls: {
      think: {
        status: 'supported',
        acceptedValues: [false, true, 'low', 'high'],
        default: undefined,
        evidence: {
          booleanFalseVerified: true,
          booleanTrueVerified: true,
          namedLowAccepted: true,
          namedHighAccepted: true,
          reasoningOutputVerified: true,
          effortDifferenceVerified: false,
          streaming: {
            low: true,
            high: true,
            booleanTrue: true,
            booleanFalse: true
          }
        }
      }
    }
  }
};

function buildCompatibilityProfile(sourceProfile, targetVersion) {
  const profile = JSON.parse(JSON.stringify(sourceProfile));
  const sourceVersion = sourceProfile.runtime.version;

  profile.profileId = `ollama-${targetVersion}-qwen3.5-9b`;
  profile.runtime.version = targetVersion;

  for (const entry of Object.values(profile.runtime.parameters)) {
    entry.status = 'accepted_unverified';
    entry.evidence = {
      basis: 'prior_version_compatibility_assumption',
      sourceRuntimeVersion: sourceVersion,
      currentRuntimeVerified: false
    };
  }

  profile.runtime.controls.think.status = 'accepted_unverified';
  profile.runtime.controls.think.evidence = {
    basis: 'prior_version_compatibility_assumption',
    sourceRuntimeVersion: sourceVersion,
    currentRuntimeVerified: false
  };

  for (const entry of Object.values(profile.model.parameters)) {
    const historicalEvidence = entry.evidence;
    entry.status = 'accepted_unverified';
    entry.evidence = {
      basis: 'prior_version_model_evidence',
      sourceRuntimeVersion: sourceVersion,
      currentRuntimeVerified: false,
      behaviorVerified: false,
      historicalEvidence
    };
  }

  const historicalThinkEvidence = profile.model.controls.think.evidence;
  profile.model.controls.think.status = 'accepted_unverified';
  profile.model.controls.think.evidence = {
    basis: 'prior_version_model_evidence',
    sourceRuntimeVersion: sourceVersion,
    currentRuntimeVerified: false,
    behaviorVerified: false,
    historicalEvidence: historicalThinkEvidence
  };

  return profile;
}

const OLLAMA_QWEN_35_9B_04019 =
  buildCompatibilityProfile(OLLAMA_QWEN_35_9B, '0.40.19');

const PROFILES = [
  OLLAMA_QWEN_35_9B,
  OLLAMA_QWEN_35_9B_04019
];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function unknownCapabilities({
  runtimeName,
  runtimeVersion,
  modelName
} = {}) {
  return {
    matched: false,
    profileId: null,
    requested: {
      runtimeName: runtimeName || null,
      runtimeVersion: runtimeVersion || null,
      modelName: modelName || null
    },
    runtime: {
      name: runtimeName || null,
      version: runtimeVersion || null,
      parameters: {},
      controls: {}
    },
    model: {
      name: modelName || null,
      parameters: {},
      controls: {}
    },
    reason: 'No exact runtime, version, and model capability profile matched.'
  };
}

function getCapabilities({
  runtimeName,
  runtimeVersion,
  modelName
} = {}) {
  const profile = PROFILES.find(candidate =>
    candidate.runtime.name === String(runtimeName || '').toLowerCase() &&
    candidate.runtime.version === runtimeVersion &&
    candidate.model.name === modelName
  );

  if (!profile) {
    return unknownCapabilities({
      runtimeName,
      runtimeVersion,
      modelName
    });
  }

  return {
    matched: true,
    profileId: profile.profileId,
    runtime: clone(profile.runtime),
    model: clone(profile.model)
  };
}

module.exports = {
  getCapabilities,
  GENERATION_PARAMETER_NAMES
};
