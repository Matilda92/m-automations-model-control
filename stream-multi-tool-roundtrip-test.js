const tools = [
  {
    type: "function",
    function: {
      name: "lookup_order",
      description: "Look up an order by its order ID.",
      parameters: {
        type: "object",
        properties: { order_id: { type: "string" } },
        required: ["order_id"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "check_inventory",
      description: "Check available inventory for a product SKU.",
      parameters: {
        type: "object",
        properties: { sku: { type: "string" } },
        required: ["sku"]
      }
    }
  }
];

async function streamRequest(messages, includeTools = false) {
  const response = await fetch("http://127.0.0.1:11435/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "qwen3.5:9b-nod",
      stream: true,
      think: false,
      messages,
      ...(includeTools ? { tools } : {})
    })
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const calls = {};
  let content = "";
  let finishReason = null;
  let doneReceived = false;

  function processEvent(event) {
    for (const line of event.split("\n")) {
      if (!line.startsWith("data: ")) continue;

      const data = line.slice(6).trim();
      if (data === "[DONE]") {
        doneReceived = true;
        continue;
      }

      let chunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }

      const choice = chunk.choices?.[0];
      if (!choice) continue;

      if (choice.finish_reason) finishReason = choice.finish_reason;

      const delta = choice.delta || {};
      if (delta.content) content += delta.content;

      for (const call of delta.tool_calls || []) {
        const index = call.index;
        calls[index] ??= {
          id: call.id,
          type: call.type,
          name: call.function?.name,
          arguments: ""
        };

        if (call.id) calls[index].id = call.id;
        if (call.type) calls[index].type = call.type;
        if (call.function?.name) calls[index].name = call.function.name;
        if (call.function?.arguments) {
          calls[index].arguments += call.function.arguments;
        }
      }
    }
  }

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop();

    for (const event of events) processEvent(event);
  }

  if (buffer.trim()) processEvent(buffer);

  return {
    calls: Object.keys(calls)
      .sort((a, b) => Number(a) - Number(b))
      .map(index => ({ index: Number(index), ...calls[index] })),
    content,
    finishReason,
    doneReceived
  };
}

async function main() {
  console.log("--- PHASE 1: REQUEST BOTH TOOLS ---");

  const first = await streamRequest([{
    role: "user",
    content: "Call BOTH tools: look up order MA-1042 and check inventory for SKU-778. Do not answer until both calls have been requested."
  }], true);

  console.log("Tool calls:", JSON.stringify(first.calls, null, 2));
  console.log("Finish reason:", first.finishReason);
  console.log("[DONE]:", first.doneReceived);

  if (
    first.calls.length !== 2 ||
    first.finishReason !== "tool_calls" ||
    !first.doneReceived
  ) {
    throw new Error("Phase 1 failed: expected two completed tool calls.");
  }

  const orderCall = first.calls.find(c => c.name === "lookup_order");
  const inventoryCall = first.calls.find(c => c.name === "check_inventory");

  if (!orderCall || !inventoryCall) {
    throw new Error("Expected tool calls were not both received.");
  }

  console.log("\n--- PHASE 2: CLIENT RETURNS BOTH TOOL RESULTS ---");

  const second = await streamRequest([
    {
      role: "user",
      content: "Call BOTH tools: look up order MA-1042 and check inventory for SKU-778."
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: orderCall.id,
          type: "function",
          function: {
            name: orderCall.name,
            arguments: orderCall.arguments
          }
        },
        {
          id: inventoryCall.id,
          type: "function",
          function: {
            name: inventoryCall.name,
            arguments: inventoryCall.arguments
          }
        }
      ]
    },
    {
      role: "tool",
      tool_call_id: orderCall.id,
      content: JSON.stringify({
        order_id: "MA-1042",
        status: "shipped",
        tracking: "TRK-8821"
      })
    },
    {
      role: "tool",
      tool_call_id: inventoryCall.id,
      content: JSON.stringify({
        sku: "SKU-778",
        available: 42,
        warehouse: "Nairobi"
      })
    }
  ]);

  console.log("Assistant response:", second.content);
  console.log("Finish reason:", second.finishReason);
  console.log("[DONE]:", second.doneReceived);

  const answer = second.content.toLowerCase();
  const valid =
    answer.includes("shipped") &&
    answer.includes("trk-8821") &&
    answer.includes("42") &&
    second.finishReason === "stop" &&
    second.doneReceived;

  console.log("\n--- TEST RESULT ---");
  console.log(valid
    ? "MULTI-TOOL STREAMING ROUND TRIP PASSED"
    : "MULTI-TOOL STREAMING ROUND TRIP FAILED");

  if (!valid) process.exitCode = 1;
}

main().catch(error => {
  console.error("\nTEST ERROR:", error);
  process.exitCode = 1;
});