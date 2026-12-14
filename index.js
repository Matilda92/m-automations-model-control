'use strict';

const { createServer } = require('./server');
const { createOllamaAdapter } = require('./ollama-adapter');

const HOST = process.env.PROXY_HOST || '127.0.0.1';
const PORT = Number(process.env.PROXY_PORT || 11435);
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

// Default thinking mode is ON. Set OLLAMA_THINKING=false to disable it.
const THINKING_ENABLED = process.env.OLLAMA_THINKING !== 'false';

const adapter = createOllamaAdapter({
  baseUrl: OLLAMA_URL,
  thinkingEnabled: THINKING_ENABLED
});

const server = createServer({
  adapter,
  settings: {
    thinkingEnabled: THINKING_ENABLED
  },
  diagnosticSink: (record) => console.log(JSON.stringify(record))
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log('------------------------------------------');
    console.log(' M-Automations Model Control');
    console.log(' Local LLM Proxy & Performance Management');
    console.log('------------------------------------------');
    console.log(`Server:   http://${HOST}:${PORT}`);
    console.log(`Upstream: ${OLLAMA_URL}`);
    console.log(`Thinking: ${THINKING_ENABLED ? 'ON' : 'OFF'}`);
    console.log('Status:   Running');
  });
}

module.exports = { server, adapter };
