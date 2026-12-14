const GENERATION_PARAMETERS = {
  temperature: {
    type: 'number',
    validation: 'finite_number',
    runtimePath: 'options.temperature',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  top_p: {
    type: 'number',
    validation: 'finite_number',
    runtimePath: 'options.top_p',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  top_k: {
    type: 'integer',
    validation: 'integer',
    runtimePath: 'options.top_k',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  min_p: {
    type: 'number',
    validation: 'finite_number',
    runtimePath: 'options.min_p',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  typical_p: {
    type: 'number',
    validation: 'finite_number',
    runtimePath: 'options.typical_p',
    runtimeStatus: 'deprecated',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  repeat_penalty: {
    type: 'number',
    validation: 'finite_number',
    runtimePath: 'options.repeat_penalty',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  presence_penalty: {
    type: 'number',
    validation: 'finite_number',
    runtimePath: 'options.presence_penalty',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  frequency_penalty: {
    type: 'number',
    validation: 'finite_number',
    runtimePath: 'options.frequency_penalty',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  seed: {
    type: 'integer',
    validation: 'integer',
    runtimePath: 'options.seed',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  stop: {
    type: 'string_or_string_array',
    validation: 'string_or_string_array',
    runtimePath: 'options.stop',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  num_ctx: {
    type: 'integer',
    validation: 'integer',
    runtimePath: 'options.num_ctx',
    runtimeStatus: 'documented_runner_option',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  },
  num_predict: {
    type: 'integer',
    validation: 'integer',
    aliases: ['max_tokens', 'max_completion_tokens'],
    aliasConflictPolicy: 'reject_if_multiple_names_supplied',
    runtimePath: 'options.num_predict',
    runtimeStatus: 'documented',
    modelSupportStatus: 'not_exposed_by_api_show',
    modelSupportVerification: 'runtime_or_model_probe',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    proxyStatus: 'implemented'
  }
};

const MODEL_CONTROLS = {
  think: {
    currentAcceptedTypes: ['boolean', 'string'],
    namedValuesAreModelSpecific: true,
    runtimePath: 'think',
    runtimeDocumentationStatus: 'documented',
    proxyStatus: 'boolean_and_capability_gated_named_values',
    capabilityDiscovery: 'exact_runtime_and_model_profile',
    valueDiscovery: 'explicit_model_control_acceptedValues',
    validation: 'against_runtime_and_model_support_and_model_acceptedValues',
    nullBehavior: 'use_model_default',
    nullBehaviorStatus: 'implemented',
    streamingProxyStatus: 'forwarded_via_shared_request_builder',
    streamingVerification: 'behavior_not_verified'
  }
};

module.exports = {
  GENERATION_PARAMETERS,
  MODEL_CONTROLS
};
