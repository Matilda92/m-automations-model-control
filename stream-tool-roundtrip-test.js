async function streamRequest(payload) {
  const response = await fetch("http://127.0.0.1:11435/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  const calls = new Map();
  let finishReason = null;
  let doneReceived = false;

  function processEvent(event) {
    const line = event.split("\n").find(line => line.startsWith("data:"));
    if (!line) return;

    const data = line.slice(5).trim();
    if (data === "[DONE]") {
      doneReceived = true;
      return;
    }

    const parsed = JSON.parse(data);
    const choice = parsed.choices?.[0];
    if (!choice) return;

    for (const delta of choice.delta?.tool_calls || []) {
      const current = calls.get(delta.index) || {
        id: "",
        type: "function",
        function: { name: "", arguments: "" }
      };

      if (delta.id) current.id = delta.id;
      if (delta.type) current.type = delta.type;
      if (delta.function?.name) current.function.name += delta.function.name;
      if (delta.function?.arguments) current.function.arguments += delta.function.arguments;

      calls.set(delta.index, current);
    }

    if (choice.delta?.content) {
      content += choice.delta.content;
    }

    if (choice.finish_reason) {
      finishReason = choice.finish_reason;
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

  buffer += decoder.decode();
  if (buffer.trim()) processEvent(buffer);

  return {
    content,
    toolCalls: [...calls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, call]) => call),
    finishReason,
    doneReceived
  };
}

(async () => {
  const tools = [{
    type: "function",
    function: {
      name: "lookup_order",
      description: "Look up an order by its order ID.",
      parameters: {
        type: "object",
        properties: {
          order_id: { type: "string" }
        },
        required: ["order_id"]
      }
    }
  }];

  const messages = [{
    role: "user",
    content: "Look up the order status for order MA-1042. You must use the lookup_order tool."
  }];

  console.log("--- PHASE 1: STREAM TOOL CALL ---");

  const first = await streamRequest({
    model: "qwen3.5:9b-nod",
    stream: true,
    think: false,
    messages,
    tools
  });

  console.log("Tool calls:", JSON.stringify(first.toolCalls));
  console.log("Finish reason:", first.finishReason);
  console.log("[DONE]:", first.doneReceived);

  if (first.toolCalls.length !== 1 || first.finishReason !== "tool_calls" || !first.doneReceived) {
    throw new Error("Initial streaming tool-call phase failed.");
  }

  const assistantToolMessage = {
    role: "assistant",
    content: "",
    tool_calls: first.toolCalls
  };

  messages.push(assistantToolMessage);
  messages.push({
    role: "tool",
    tool_call_id: first.toolCalls[0].id,
    content: JSON.stringify({
      order_id: "MA-1042",
      status: "shipped",
      tracking: "TRK-8821"
    })
  });

  console.log("\n--- PHASE 2: STREAM TOOL RESULT ---");

  const second = await streamRequest({
    model: "qwen3.5:9b-nod",
    stream: true,
    think: false,
    messages,
    tools
  });

  console.log("Assistant response:", second.content);
  console.log("Finish reason:", second.finishReason);
  console.log("[DONE]:", second.doneReceived);

  if (!second.content || second.finishReason !== "stop" || !second.doneReceived) {
    throw new Error("Tool-result follow-up streaming phase failed.");
  }

  console.log("\nSTREAMING TOOL ROUND TRIP PASSED.");
})().catch(error => {
  console.error("TEST FAILED:", error);
  process.exitCode = 1;
});