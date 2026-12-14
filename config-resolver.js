const {
  GENERATION_PARAMETERS,
  MODEL_CONTROLS
} = require('./parameter-registry');

const hasOwn = (object, key) =>
  Object.prototype.hasOwnProperty.call(object || {}, key);

function validateParameter(value, definition) {
  switch (definition.validation) {
    case 'finite_number':
      return typeof value === 'number' && Number.isFinite(value);

    case 'integer':
      return Number.isInteger(value);

    case 'string_or_string_array':
      return typeof value === 'string' ||
        (Array.isArray(value) && value.every(item => typeof item === 'string'));

    default:
      return false;
  }
}

function capabilityEntry(capabilities, layer, category, parameter) {
  return capabilities?.[layer]?.[category]?.[parameter];
}

function capabilityStatus(capabilities, layer, category, parameter) {
  const entry = capabilityEntry(capabilities, layer, category, parameter);

  if (typeof entry === 'string') {
    return entry;
  }

  if (entry && typeof entry === 'object' && typeof entry.status === 'string') {
    return entry.status;
  }

  return 'unknown';
}

function checkCapabilities(capabilities, category, parameter, value) {
  const runtimeEntry = capabilityEntry(
    capabilities, 'runtime', category, parameter
  );
  const modelEntry = capabilityEntry(
    capabilities, 'model', category, parameter
  );

  const runtimeStatus = capabilityStatus(
    capabilities, 'runtime', category, parameter
  );
  const modelStatus = capabilityStatus(
    capabilities, 'model', category, parameter
  );

  const runtimeEvidence =
    runtimeEntry && typeof runtimeEntry === 'object'
      ? runtimeEntry.evidence
      : undefined;
  const modelEvidence =
    modelEntry && typeof modelEntry === 'object'
      ? modelEntry.evidence
      : undefined;

  const eligibleStatuses = ['supported', 'accepted_unverified'];
  const eligibleToForward =
    eligibleStatuses.includes(runtimeStatus) &&
    eligibleStatuses.includes(modelStatus);

  const behaviorVerified =
    category === 'controls' && parameter === 'think'
      ? typeof value === 'boolean' &&
        modelEvidence?.[value ? 'booleanTrueVerified' : 'booleanFalseVerified'] === true &&
        modelEvidence?.reasoningOutputVerified === true
      : modelEvidence?.behaviorVerified === true;

  const fullyVerified =
    runtimeStatus === 'supported' &&
    modelStatus === 'supported' &&
    behaviorVerified;

  return {
    runtimeStatus,
    modelStatus,
    supported: fullyVerified,
    eligibleToForward,
    behaviorVerified,
    evidence: {
      runtime: runtimeEvidence ?? null,
      model: modelEvidence ?? null
    },
    resolutionStatus: fullyVerified
      ? 'eligible_to_apply'
      : 'eligible_to_forward_unverified',
    verificationStatus: fullyVerified
      ? 'verified'
      : 'behavior_unverified'
  };
}

function addRejection(result, parameter, code, message) {
  result.rejectedParameters.push({
    type: 'invalid_request_error',
    code,
    param: parameter,
    parameter,
    message
  });
}

function addWarning(result, parameter, code, message) {
  result.warnings.push({
    parameter,
    code,
    message
  });
}

function resolveConfiguration({
  model = {},
  runtime = {},
  requestOverrides = {},
  activeProfile = null,
  modelDefaults = {},
  runtimeDefaults = {},
  capabilities = {}
} = {}) {
  const result = {
    effectiveSettings: {},
    settingsToApply: {},
    rejectedParameters: [],
    warnings: [],
    configurationSources: {}
  };

  const knownRequestParameters = new Set([
    ...Object.keys(GENERATION_PARAMETERS),
    ...Object.values(GENERATION_PARAMETERS).flatMap(
      definition => definition.aliases || []
    ),
    ...Object.keys(MODEL_CONTROLS)
  ]);

  for (const parameter of Object.keys(requestOverrides || {})) {
    if (!knownRequestParameters.has(parameter)) {
      addRejection(
        result,
        parameter,
        'unknown_parameter',
        `The parameter '${parameter}' is not recognised by this proxy. ` +
        'Remove this field or use a supported parameter, then retry.'
      );
    }
  }

  const profileSettings = activeProfile?.settings || {};

  for (const [parameter, definition] of Object.entries(GENERATION_PARAMETERS)) {
    const names = [parameter, ...(definition.aliases || [])];
    const suppliedNames = names.filter(name => hasOwn(requestOverrides, name));

    if (suppliedNames.length > 1) {
      const message =
        `Conflicting values were supplied for ${suppliedNames.join(' and ')}. ` +
        `Supply only one of these fields and retry.`;

      addRejection(result, parameter, 'conflicting_parameter_aliases', message);
      result.configurationSources[parameter] = {
        source: 'request_override',
        value: undefined,
        status: 'rejected',
        suppliedNames
      };
      continue;
    }

    let source;
    let value;
    let explicitRequest = false;

    if (suppliedNames.length === 1) {
      source = 'request_override';
      value = requestOverrides[suppliedNames[0]];
      explicitRequest = true;
    } else if (hasOwn(profileSettings, parameter)) {
      source = 'active_profile';
      value = profileSettings[parameter];
    } else if (hasOwn(modelDefaults, parameter)) {
      source = 'model_default';
      value = modelDefaults[parameter];
    } else if (hasOwn(runtimeDefaults, parameter)) {
      source = 'runtime_default';
      value = runtimeDefaults[parameter];
    } else {
      continue;
    }

    if (!validateParameter(value, definition)) {
      const message =
        `The value supplied for '${parameter}' is invalid. ` +
        `Expected ${definition.type}. Correct the value and retry.`;

      if (explicitRequest) {
        addRejection(result, parameter, 'invalid_parameter_value', message);
      } else {
        addWarning(result, parameter, 'invalid_default_value', message);
      }

      result.configurationSources[parameter] = {
        source,
        value,
        status: explicitRequest ? 'rejected' : 'skipped_invalid'
      };
      continue;
    }

    const support = checkCapabilities(
      capabilities, 'parameters', parameter
    );

    if (!support.eligibleToForward) {
      const message =
        `The setting '${parameter}' cannot be applied because support is ` +
        `not verified for both the selected runtime and model ` +
        `(runtime: ${support.runtimeStatus}, model: ${support.modelStatus}).` +
        (explicitRequest
          ? ' Remove or change this parameter and retry.'
          : ' Verify support before enabling this default.');

      if (explicitRequest) {
        addRejection(
          result,
          parameter,
          'unsupported_or_unverified_parameter',
          message
        );
      } else {
        addWarning(
          result,
          parameter,
          'unsupported_or_unverified_default',
          message
        );
      }

      result.configurationSources[parameter] = {
        source,
        value,
        status: explicitRequest ? 'rejected' : 'skipped_unsupported',
        runtimeStatus: support.runtimeStatus,
        modelStatus: support.modelStatus,
        verificationStatus: support.verificationStatus,
        behaviorVerified: support.behaviorVerified,
        evidence: support.evidence
      };
      continue;
    }

    result.effectiveSettings[parameter] = value;
    result.settingsToApply[parameter] = value;
    result.configurationSources[parameter] = {
      source,
      value,
      status: support.resolutionStatus,
      runtimeStatus: support.runtimeStatus,
      modelStatus: support.modelStatus,
      verificationStatus: support.verificationStatus,
      behaviorVerified: support.behaviorVerified,
      evidence: support.evidence
    };
  }

  resolveThinking({
    result,
    requestOverrides,
    profileSettings,
    modelDefaults,
    runtimeDefaults,
    capabilities
  });

  return result;
}

function resolveThinking({
  result,
  requestOverrides,
  profileSettings,
  modelDefaults,
  runtimeDefaults,
  capabilities
}) {
  if (!MODEL_CONTROLS.think) {
    return;
  }

  const modelControl = capabilities?.model?.controls?.think;
  const modelCapabilityDefault =
    modelControl && typeof modelControl === 'object'
      ? modelControl.default
      : undefined;

  let source;
  let value;
  let explicitRequest = false;

  if (hasOwn(requestOverrides, 'think')) {
    explicitRequest = true;

    if (requestOverrides.think === null) {
      source = 'model_default';
      value = modelCapabilityDefault;

      if (typeof value === 'undefined') {
        addWarning(
          result,
          'think',
          'model_default_unavailable',
          'think was set to null, but the model default could not be ' +
          'verified. No thinking setting will be applied.'
        );

        result.configurationSources.think = {
          source: 'model_default',
          value: undefined,
          status: 'unavailable'
        };
        return;
      }
    } else {
      source = 'request_override';
      value = requestOverrides.think;
    }
  } else if (hasOwn(profileSettings, 'think')) {
    source = 'active_profile';
    value = profileSettings.think;
  } else if (hasOwn(modelDefaults, 'think')) {
    source = 'model_default';
    value = modelDefaults.think;
  } else if (typeof modelCapabilityDefault !== 'undefined') {
    source = 'model_default';
    value = modelCapabilityDefault;
  } else if (hasOwn(runtimeDefaults, 'think')) {
    source = 'runtime_default';
    value = runtimeDefaults.think;
  } else {
    return;
  }

  const acceptedValues = Array.isArray(modelControl?.acceptedValues)
    ? modelControl.acceptedValues
    : undefined;

  const isBoolean = typeof value === 'boolean';
  const isNamedValue =
    typeof value === 'string' &&
    acceptedValues?.includes(value) === true;

  const valueListedButNotAccepted =
    acceptedValues !== undefined &&
    !acceptedValues.includes(value);

  if (
    (!isBoolean && !isNamedValue) ||
    valueListedButNotAccepted
  ) {
    const message =
      "The value supplied for 'think' is invalid or is not explicitly " +
      "listed as accepted by the selected model.";

    if (explicitRequest) {
      addRejection(result, 'think', 'invalid_parameter_value', message);
    } else {
      addWarning(result, 'think', 'invalid_default_value', message);
    }

    result.configurationSources.think = {
      source,
      value,
      status: explicitRequest ? 'rejected' : 'skipped_invalid'
    };
    return;
  }

  const support = checkCapabilities(
    capabilities, 'controls', 'think', value
  );

  if (!support.eligibleToForward) {
    const message =
      `The thinking control cannot be applied because support is not ` +
      `verified for both the selected runtime and model ` +
      `(runtime: ${support.runtimeStatus}, model: ${support.modelStatus}).` +
      (explicitRequest
        ? ' Remove or change the think setting and retry.'
        : ' Verify support before enabling this default.');

    if (explicitRequest) {
      addRejection(
        result,
        'think',
        'unsupported_or_unverified_parameter',
        message
      );
    } else {
      addWarning(
        result,
        'think',
        'unsupported_or_unverified_default',
        message
      );
    }

    result.configurationSources.think = {
      source,
      value,
      status: explicitRequest ? 'rejected' : 'skipped_unsupported',
      runtimeStatus: support.runtimeStatus,
      modelStatus: support.modelStatus,
      verificationStatus: support.verificationStatus,
      behaviorVerified: support.behaviorVerified,
      evidence: support.evidence
    };
    return;
  }

  const namedValue = typeof value === 'string';

  result.effectiveSettings.think = value;
  result.settingsToApply.think = value;
  result.configurationSources.think = {
    source,
    value,
    status: namedValue
      ? 'eligible_to_forward_unverified'
      : support.resolutionStatus,
    runtimeStatus: support.runtimeStatus,
    modelStatus: support.modelStatus,
    verificationStatus: namedValue
      ? 'behavior_unverified'
      : support.verificationStatus,
    behaviorVerified: namedValue ? false : support.behaviorVerified,
    evidence: support.evidence,
    ...(namedValue
      ? { valueStatus: 'accepted_unverified' }
      : {})
  };
}
module.exports = {
  resolveConfiguration
};
