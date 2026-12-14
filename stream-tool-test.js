(async () => {
  const response = await fetch("http://127.0.0.1:11435/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "qwen3.5:9b-nod",
      stream: true,
      think: false,
      messages: [{
        role: "user",
        content: "Look up the order status for order MA-1042. You must use the lookup_order tool."
      }],
      tools: [{
        type: "function",
        function: {
          name: "lookup_order",
          description: "Look up an order by its order ID.",
          parameters: {
            type: "object",
            properties: {
              order_id: { type: "string", description: "The order ID to look up." }
            },
            required: ["order_id"]
          }
        }
      }]
    })
  });

  console.log("HTTP:", response.status);
  console.log("Content-Type:", response.headers.get("content-type"));

  if (!response.ok) {
    console.log(await response.text());
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let toolCalls = [];
  let finishReason = null;
  let doneReceived = false;

  function processEvent(event) {
    const line = event.split("\n").find(line => line.startsWith("data:"));
    if (!line) return;

    const data = line.slice(5).trim();

    if (data === "[DONE]") {
      doneReceived = true;
      console.log("Received [DONE]");
      return;
    }

    const parsed = JSON.parse(data);
    const choice = parsed.choices?.[0];

    if (choice?.delta?.tool_calls) {
      toolCalls.push(...choice.delta.tool_calls);
      console.log("TOOL CALL DELTA:", JSON.stringify(choice.delta.tool_calls));
    }

    if (choice?.finish_reason) {
      finishReason = choice.finish_reason;
      console.log("FINISH REASON:", finishReason);
    }

    if (parsed.usage) {
      console.log("USAGE:", JSON.stringify(parsed.usage));
    }

    if (parsed.model_control) {
      console.log("MODEL CONTROL:", JSON.stringify(parsed.model_control));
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

  console.log("\n--- TEST SUMMARY ---");
  console.log("Tool calls received:", toolCalls.length);
  console.log("Finish reason:", finishReason);
  console.log("[DONE] received:", doneReceived);
})().catch(console.error);