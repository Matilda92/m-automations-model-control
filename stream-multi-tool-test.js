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

async function main() {
  const response = await fetch("http://127.0.0.1:11435/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "qwen3.5:9b-nod",
      stream: true,
      think: false,
      messages: [{
        role: "user",
        content: "Call BOTH tools: look up order MA-1042 and check inventory for SKU-778. Do not answer until both tool calls have been requested."
      }],
      tools
    })
  });

  console.log("HTTP:", response.status);
  console.log("Content-Type:", response.headers.get("content-type"));

  if (!response.ok) {
    console.log(await response.text());
    process.exitCode = 1;
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const calls = {};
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

      for (const call of choice.delta?.tool_calls || []) {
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

  const results = Object.keys(calls)
    .sort((a, b) => Number(a) - Number(b))
    .map(index => ({ index: Number(index), ...calls[index] }));

  console.log("\nTOOL CALLS:");
  console.log(JSON.stringify(results, null, 2));
  console.log("\nFINISH REASON:", finishReason);
  console.log("[DONE] received:", doneReceived);

  const valid =
    results.length === 2 &&
    results[0].index === 0 &&
    results[0].name === "lookup_order" &&
    results[0].id &&
    JSON.parse(results[0].arguments).order_id === "MA-1042" &&
    results[1].index === 1 &&
    results[1].name === "check_inventory" &&
    results[1].id &&
    JSON.parse(results[1].arguments).sku === "SKU-778" &&
    results[0].id !== results[1].id &&
    finishReason === "tool_calls" &&
    doneReceived;

  console.log("\n--- TEST RESULT ---");
  console.log(valid ? "MULTI-TOOL STREAM TEST PASSED" : "MULTI-TOOL STREAM TEST FAILED");

  if (!valid) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});