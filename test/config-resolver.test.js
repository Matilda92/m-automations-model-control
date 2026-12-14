const test = require('node:test');
const assert = require('node:assert/strict');

const { resolveConfiguration } = require('../config-resolver');
const { getCapabilities } = require('../capability-provider');

const supportedCapabilities = {
  runtime: {
    parameters: {
      temperature: 'supported'
    }
  },
  model: {
    parameters: {
      temperature: 'supported'
    }
  }
};

function resolve(overrides = {}) {
  return resolveConfiguration({
    model: { id: 'qwen3.5:9b-nod' },
    runtime: { id: 'ollama' },
    requestOverrides: {},
    activeProfile: null,
    modelDefaults: {},
    runtimeDefaults: {},
    capabilities: supportedCapabilities,
    ...overrides
  });
}

test('configuration resolver contract', async (t) => {
  await t.test('request override wins over all other sources', () => {
    const result = resolve({
      requestOverrides: { temperature: 0.7 },
      activeProfile: { id: 'balanced', settings: { temperature: 0.8 } },
      modelDefaults: { temperature: 0.9 },
      runtimeDefaults: { temperature: 1 }
    });

    assert.equal(result.effectiveSettings.temperature, 0.7);
    assert.equal(result.configurationSources.temperature.source, 'request_override');
  });

  await t.test('active profile wins over model and runtime defaults', () => {
    const result = resolve({
      activeProfile: { id: 'balanced', settings: { temperature: 0.8 } },
      modelDefaults: { temperature: 0.9 },
      runtimeDefaults: { temperature: 1 }
    });

    assert.equal(result.effectiveSettings.temperature, 0.8);
    assert.equal(result.configurationSources.temperature.source, 'active_profile');
  });

  await t.test('model default wins over runtime default', () => {
    const result = resolve({
      modelDefaults: { temperature: 0.9 },
      runtimeDefaults: { temperature: 1 }
    });

    assert.equal(result.effectiveSettings.temperature, 0.9);
    assert.equal(result.configurationSources.temperature.source, 'model_default');
  });

  await t.test('runtime default is the final fallback', () => {
    const result = resolve({
      runtimeDefaults: { temperature: 1 }
    });

    assert.equal(result.effectiveSettings.temperature, 1);
    assert.equal(result.configurationSources.temperature.source, 'runtime_default');
  });

  await t.test('verified runtime and model support makes a setting eligible to apply', () => {
    const result = resolve({
      requestOverrides: { temperature: 0.7 }
    });

    assert.equal(result.effectiveSettings.temperature, 0.7);
    assert.equal(result.settingsToApply.temperature, 0.7);
    assert.equal(result.rejectedParameters.length, 0);
    assert.equal(result.warnings.length, 0);
    assert.equal(result.configurationSources.temperature.source, 'request_override');
  });

  await t.test('explicit setting is rejected when the runtime does not support it', () => {
    const result = resolve({
      requestOverrides: { temperature: 0.7 },
      capabilities: {
        runtime: { parameters: { temperature: 'unsupported' } },
        model: { parameters: { temperature: 'supported' } }
      }
    });

    assert.equal(result.settingsToApply.temperature, undefined);
    assert.equal(result.rejectedParameters.length, 1);
    assert.equal(result.rejectedParameters[0].parameter, 'temperature');
  });

  await t.test('explicit setting is rejected when model support is unknown', () => {
    const result = resolve({
      requestOverrides: { temperature: 0.7 },
      capabilities: {
        runtime: { parameters: { temperature: 'supported' } },
        model: { parameters: { temperature: 'unknown' } }
      }
    });

    assert.equal(result.settingsToApply.temperature, undefined);
    assert.equal(result.rejectedParameters.length, 1);
    assert.equal(result.rejectedParameters[0].parameter, 'temperature');
  });

  await t.test('unsupported defaults are skipped and reported as warnings', () => {
    const result = resolve({
      modelDefaults: { temperature: 0.9 },
      capabilities: {
        runtime: { parameters: { temperature: 'unsupported' } },
        model: { parameters: { temperature: 'supported' } }
      }
    });

    assert.equal(result.settingsToApply.temperature, undefined);
    assert.equal(result.rejectedParameters.length, 0);
    assert.equal(result.warnings.length, 1);
    assert.equal(result.warnings[0].parameter, 'temperature');
  });

  await t.test('source tracking records the selected source without claiming runtime application', () => {
    const result = resolve({
      requestOverrides: { temperature: 0.7 }
    });

    assert.equal(result.configurationSources.temperature.source, 'request_override');
    assert.equal(result.configurationSources.temperature.value, 0.7);
    assert.notEqual(result.configurationSources.temperature.status, 'applied');
  });
});
const validationCapabilities = {
  runtime: {
    parameters: {
      temperature: 'supported',
      top_k: 'supported',
      num_predict: 'supported'
    },
    controls: {
      think: 'supported'
    }
  },
  model: {
    parameters: {
      temperature: 'supported',
      top_k: 'supported',
      num_predict: 'supported'
    },
    controls: {
      think: {
        status: 'supported',
        acceptedValues: [false, true, 'low', 'high'],
        default: false
      }
    }
  }
};

test('parameter validation and aliases', async (t) => {
  await t.test('rejects a non-finite numeric value', () => {
    const result = resolve({
      requestOverrides: { temperature: NaN },
      capabilities: validationCapabilities
    });

    assert.equal(result.settingsToApply.temperature, undefined);
    assert.ok(result.rejectedParameters.some(
      item => item.parameter === 'temperature'
    ));
  });

  await t.test('rejects a fractional value for an integer parameter', () => {
    const result = resolve({
      requestOverrides: { top_k: 2.5 },
      capabilities: validationCapabilities
    });

    assert.equal(result.settingsToApply.top_k, undefined);
    assert.ok(result.rejectedParameters.some(
      item => item.parameter === 'top_k'
    ));
  });

  await t.test('maps max_tokens to num_predict', () => {
    const result = resolve({
      requestOverrides: { max_tokens: 256 },
      capabilities: validationCapabilities
    });

    assert.equal(result.effectiveSettings.num_predict, 256);
    assert.equal(result.settingsToApply.num_predict, 256);
    assert.equal(result.configurationSources.num_predict.source, 'request_override');
  });

  await t.test('rejects max_tokens and max_completion_tokens when both are supplied', () => {
    const result = resolve({
      requestOverrides: {
        max_tokens: 256,
        max_completion_tokens: 512
      },
      capabilities: validationCapabilities
    });

    assert.equal(result.settingsToApply.num_predict, undefined);
    assert.ok(result.rejectedParameters.some(
      item => item.parameter === 'num_predict'
    ));
  });
});

test('thinking control semantics', async (t) => {
  const thinkingCapabilities = {
    runtime: {
      controls: {
        think: 'supported'
      }
    },
    model: {
      controls: {
        think: {
          status: 'supported',
          acceptedValues: [false, true, 'low', 'high'],
          default: false
        }
      }
    }
  };

  await t.test('omitted think uses the active profile before model default', () => {
    const result = resolve({
      activeProfile: {
        id: 'reasoning-on',
        settings: { think: true }
      },
      modelDefaults: { think: false },
      runtimeDefaults: { think: false },
      capabilities: thinkingCapabilities
    });

    assert.equal(result.effectiveSettings.think, true);
    assert.equal(result.configurationSources.think.source, 'active_profile');
  });

  await t.test('think false explicitly disables thinking', () => {
    const result = resolve({
      requestOverrides: { think: false },
      activeProfile: {
        id: 'reasoning-on',
        settings: { think: true }
      },
      modelDefaults: { think: true },
      runtimeDefaults: { think: true },
      capabilities: thinkingCapabilities
    });

    assert.equal(result.effectiveSettings.think, false);
    assert.equal(result.configurationSources.think.source, 'request_override');
  });

  await t.test('think null bypasses profile and runtime default and uses model default', () => {
    const result = resolve({
      requestOverrides: { think: null },
      activeProfile: {
        id: 'reasoning-on',
        settings: { think: true }
      },
      modelDefaults: { think: true },
      runtimeDefaults: { think: true },
      capabilities: thinkingCapabilities
    });

    assert.equal(result.effectiveSettings.think, false);
    assert.equal(result.configurationSources.think.source, 'model_default');
  });
});

test('resolver rejects unrecognised request parameters', () => {
  const result = resolve({
    requestOverrides: {
      temperature: 0.7,
      imaginary_parameter: 123
    },
    capabilities: supportedCapabilities
  });

  assert.ok(result.rejectedParameters.some(
    item => item.parameter === 'imaginary_parameter'
  ));
  assert.equal(result.settingsToApply.temperature, 0.7);
});

test('named thinking values require explicit model acceptance', async (t) => {
  const capabilities = {
    runtime: { controls: { think: 'supported' } },
    model: {
      controls: {
        think: {
          status: 'supported',
          acceptedValues: [false, true, 'low', 'high'],
          default: false
        }
      }
    }
  };

  await t.test('forwards low and high as accepted but behaviourally unverified', () => {
    for (const value of ['low', 'high']) {
      const result = resolve({
        requestOverrides: { think: value },
        capabilities
      });

      assert.equal(result.settingsToApply.think, value);
      assert.equal(
        result.configurationSources.think.status,
        'eligible_to_forward_unverified'
      );
      assert.equal(
        result.configurationSources.think.valueStatus,
        'accepted_unverified'
      );
      assert.equal(
        result.configurationSources.think.verificationStatus,
        'behavior_unverified'
      );
      assert.equal(
        result.configurationSources.think.modelStatus,
        'supported'
      );
    }
  });

  await t.test('rejects a named value not listed by the model', () => {
    const result = resolve({
      requestOverrides: { think: 'medium' },
      capabilities
    });

    assert.equal(result.settingsToApply.think, undefined);
    assert.ok(result.rejectedParameters.some(
      item =>
        item.parameter === 'think' &&
        item.code === 'invalid_parameter_value'
    ));
  });

  await t.test('rejects named values when acceptedValues is absent', () => {
    const result = resolve({
      requestOverrides: { think: 'high' },
      capabilities: {
        runtime: { controls: { think: 'supported' } },
        model: {
          controls: { think: { status: 'supported', default: false } }
        }
      }
    });

    assert.equal(result.settingsToApply.think, undefined);
    assert.ok(result.rejectedParameters.some(
      item => item.parameter === 'think'
    ));
  });

  await t.test('continues to forward Boolean values', () => {
    const result = resolve({
      requestOverrides: { think: true },
      capabilities
    });

    assert.equal(result.settingsToApply.think, true);
    assert.equal(
      result.configurationSources.think.status,
      'eligible_to_forward_unverified'
    );
    assert.equal(
      result.configurationSources.think.verificationStatus,
      'behavior_unverified'
    );
  });
});

test('think null reports unavailable when model default cannot be discovered', () => {
  const result = resolve({
    requestOverrides: { think: null },
    activeProfile: {
      id: 'reasoning-on',
      settings: { think: true }
    },
    runtimeDefaults: { think: true },
    capabilities: {
      runtime: { controls: { think: 'supported' } },
      model: {
        controls: { think: { status: 'supported' } }
      }
    }
  });

  assert.equal(result.settingsToApply.think, undefined);
  assert.ok(result.warnings.some(
    item => item.code === 'model_default_unavailable'
  ));
});

test('rejection records follow the actionable error contract', () => {
  const result = resolve({
    requestOverrides: {
      temperature: 'not-a-number',
      imaginary_parameter: 123
    },
    capabilities: supportedCapabilities
  });

  assert.equal(result.rejectedParameters.length, 2);

  for (const rejection of result.rejectedParameters) {
    assert.equal(rejection.type, 'invalid_request_error');
    assert.equal(typeof rejection.code, 'string');
    assert.equal(typeof rejection.param, 'string');
    assert.equal(typeof rejection.message, 'string');
    assert.ok(rejection.message.length > 0);
  }

  assert.ok(result.rejectedParameters.some(
    item => item.param === 'temperature'
  ));

  assert.ok(result.rejectedParameters.some(
    item => item.param === 'imaginary_parameter'
  ));
});

test('evidence-aware capability decisions', async (t) => {
  await t.test('forwards when runtime and model both report accepted_unverified', () => {
    const result = resolve({
      requestOverrides: { temperature: 0.7 },
      capabilities: {
        runtime: {
          parameters: { temperature: 'accepted_unverified' }
        },
        model: {
          parameters: { temperature: 'accepted_unverified' }
        }
      }
    });

    assert.equal(result.effectiveSettings.temperature, 0.7);
    assert.equal(result.settingsToApply.temperature, 0.7);
    assert.equal(
      result.configurationSources.temperature.status,
      'eligible_to_forward_unverified'
    );
    assert.equal(
      result.configurationSources.temperature.verificationStatus,
      'behavior_unverified'
    );
  });

  await t.test('marks mixed verified and accepted_unverified support as unverified', () => {
    const result = resolve({
      requestOverrides: { temperature: 0.7 },
      capabilities: {
        runtime: {
          parameters: { temperature: 'supported' }
        },
        model: {
          parameters: { temperature: 'accepted_unverified' }
        }
      }
    });

    assert.equal(result.settingsToApply.temperature, 0.7);
    assert.equal(
      result.configurationSources.temperature.status,
      'eligible_to_forward_unverified'
    );
  });

  await t.test('does not mark supported generation parameters verified without behavioural evidence', () => {
    const result = resolve({
      requestOverrides: { temperature: 0.7 },
      capabilities: {
        runtime: {
          parameters: { temperature: 'supported' }
        },
        model: {
          parameters: {
            temperature: {
              status: 'supported',
              evidence: {
                apiAccepted: true,
                inferenceCompleted: true,
                behaviorVerified: false
              }
            }
          }
        }
      }
    });

    const decision = result.configurationSources.temperature;

    assert.equal(result.settingsToApply.temperature, 0.7);
    assert.equal(decision.status, 'eligible_to_forward_unverified');
    assert.equal(decision.verificationStatus, 'behavior_unverified');
    assert.equal(decision.behaviorVerified, false);
    assert.equal(decision.evidence.model.behaviorVerified, false);
  });

  await t.test('verifies Boolean thinking values against their own evidence', () => {
    const capabilities = {
      runtime: {
        controls: { think: 'supported' }
      },
      model: {
        controls: {
          think: {
            status: 'supported',
            acceptedValues: [false, true, 'low', 'high'],
            evidence: {
              booleanTrueVerified: true,
              booleanFalseVerified: true,
              reasoningOutputVerified: true
            }
          }
        }
      }
    };

    for (const value of [true, false]) {
      const result = resolve({
        requestOverrides: { think: value },
        capabilities
      });

      const decision = result.configurationSources.think;

      assert.equal(result.settingsToApply.think, value);
      assert.equal(decision.status, 'eligible_to_apply');
      assert.equal(decision.verificationStatus, 'verified');
      assert.equal(decision.behaviorVerified, true);
    }
  });

  await t.test('does not borrow behavioural evidence from the opposite Boolean value', () => {
    const cases = [
      {
        value: true,
        evidence: {
          booleanTrueVerified: false,
          booleanFalseVerified: true
        }
      },
      {
        value: false,
        evidence: {
          booleanTrueVerified: true,
          booleanFalseVerified: false
        }
      }
    ];

    for (const testCase of cases) {
      const result = resolve({
        requestOverrides: { think: testCase.value },
        capabilities: {
          runtime: {
            controls: { think: 'supported' }
          },
          model: {
            controls: {
              think: {
                status: 'supported',
                acceptedValues: [false, true, 'low', 'high'],
                evidence: testCase.evidence
              }
            }
          }
        }
      });

      const decision = result.configurationSources.think;

      assert.equal(result.settingsToApply.think, testCase.value);
      assert.equal(decision.status, 'eligible_to_forward_unverified');
      assert.equal(decision.verificationStatus, 'behavior_unverified');
      assert.equal(decision.behaviorVerified, false);
    }
  });

  await t.test('does not forward when either capability layer is unknown', () => {
    const result = resolve({
      requestOverrides: { temperature: 0.7 },
      capabilities: {
        runtime: {
          parameters: { temperature: 'supported' }
        },
        model: {
          parameters: { temperature: 'unknown' }
        }
      }
    });

    assert.equal(result.settingsToApply.temperature, undefined);
    assert.equal(result.rejectedParameters.length, 1);
  });

  await t.test('forwards an accepted_unverified default with its verification status', () => {
    const result = resolve({
      modelDefaults: { temperature: 0.7 },
      capabilities: {
        runtime: {
          parameters: { temperature: 'accepted_unverified' }
        },
        model: {
          parameters: { temperature: 'accepted_unverified' }
        }
      }
    });

    assert.equal(result.settingsToApply.temperature, 0.7);
    assert.equal(result.warnings.length, 0);
    assert.equal(
      result.configurationSources.temperature.status,
      'eligible_to_forward_unverified'
    );
  });

  await t.test('uses the same capability decision for thinking controls', () => {
    const result = resolve({
      requestOverrides: { think: false },
      capabilities: {
        runtime: {
          controls: { think: 'accepted_unverified' }
        },
        model: {
          controls: { think: 'accepted_unverified' }
        }
      }
    });

    assert.equal(result.settingsToApply.think, false);
    assert.equal(
      result.configurationSources.think.status,
      'eligible_to_forward_unverified'
    );
  });
});

test('integrates the real provider profile with evidence-aware resolution', () => {
  const capabilities = getCapabilities({
    runtimeName: 'ollama',
    runtimeVersion: '0.40.16',
    modelName: 'qwen3.5:9b'
  });

  assert.equal(capabilities.matched, true);

  const result = resolve({
    requestOverrides: { temperature: 0.7 },
    capabilities
  });

  assert.equal(result.effectiveSettings.temperature, 0.7);
  assert.equal(result.settingsToApply.temperature, 0.7);
  assert.equal(result.rejectedParameters.length, 0);

  const decision = result.configurationSources.temperature;

  assert.equal(decision.runtimeStatus, 'supported');
  assert.equal(decision.modelStatus, 'supported');
  assert.equal(decision.status, 'eligible_to_apply');
  assert.equal(decision.verificationStatus, 'verified');

  const evidence = capabilities.model.parameters.temperature.evidence;

  assert.equal(evidence.apiAccepted, true);
  assert.equal(evidence.inferenceCompleted, true);
  assert.equal(evidence.individuallyVerified, true);
  assert.equal(evidence.behaviorVerified, true);
});

test('forwards num_ctx without claiming behavioural verification', () => {
  const capabilities = getCapabilities({
    runtimeName: 'ollama',
    runtimeVersion: '0.40.16',
    modelName: 'qwen3.5:9b'
  });

  assert.equal(capabilities.matched, true);

  const result = resolve({
    requestOverrides: { num_ctx: 4096 },
    capabilities
  });

  const decision = result.configurationSources.num_ctx;
  const evidence = capabilities.model.parameters.num_ctx.evidence;

  assert.equal(result.settingsToApply.num_ctx, 4096);
  assert.equal(decision.runtimeStatus, 'supported');
  assert.equal(decision.modelStatus, 'supported');
  assert.equal(decision.status, 'eligible_to_forward_unverified');
  assert.equal(decision.verificationStatus, 'behavior_unverified');
  assert.equal(decision.behaviorVerified, false);
  assert.equal(evidence.runtimeConfigurationVerified, true);
  assert.equal(evidence.behaviorVerified, false);
});
